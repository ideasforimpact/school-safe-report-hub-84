import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.43.1";
import { logVerificationError, logVerificationSuccess } from "../_shared/verificationAuditlog.ts";
import { recordEmployeeVerificationApiCall } from "../_shared/employeeVerificationApiCalls.ts";
import { decryptDocNumber, maskDocNumber, maskIdFieldsDeep } from "../_shared/docNumberCrypto.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders, status: 204 });
  }

  try {
    const body = await req.json();
    const { action, documentId, verification_notes, verified_by_employee_id, reject_reason } = body;

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    const environment = Deno.env.get("ENVIRONMENT") || "development";
    const baseUrl = Deno.env.get("SUREPASS_PRODUCTION_BASE_URL") || "https://kyc-api.surepass.io";
    const apiKey = Deno.env.get("SUREPASS_PRODUCTION_API_KEY");
    
    // Validate required environment variables
    if (!baseUrl) {
      return new Response(
        JSON.stringify({ 
          success: false,
          error: "Verification service configuration error. Please contact administrator.",
          errorCode: "CONFIG_ERROR"
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    
    if (!apiKey) {
      return new Response(
        JSON.stringify({ 
          success: false,
          error: "Authentication configuration error. Please contact administrator.",
          errorCode: "AUTH_CONFIG_ERROR"
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    // Status ids
    const fetchStatusId = async (name: string) => {
      const { data, error } = await supabase.from('document_status').select('id').eq('name', name).single();
      if (error) throw error;
      return data?.id as string;
    };

    const governanceStatusId = await fetchStatusId('governance');
    const rejectedStatusId = await fetchStatusId('rejected');
    const manualStatusId = await fetchStatusId('manual');
    const inProgessStatusId  = await fetchStatusId('in-progress');
    const pendingStatusId = await fetchStatusId('pending');

    if (action === 'apiVerify') {
      if (!documentId) {
        return new Response(JSON.stringify({ error: 'Document ID is required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }

      const { data: document, error: docError } = await supabase
        .from('employee_documents')
        .select('document_number, params, employee_docs_log, employee_id, document_type_id')
        .eq('id', documentId)
        .single();
      if (docError || !document) {
        return new Response(JSON.stringify({ error: 'Document not found' }), { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }

      // #974: passport file number is stored encrypted; decrypt only for the provider call
      const fileNumber = await decryptDocNumber(document.document_number); // passport file number
      const dob = document.params?.DOB;
      const existingLogs = document.employee_docs_log || [];
      const employeeId = document.employee_id;
      let documentTypeId = document.document_type_id;
      if (!documentTypeId) {
        // Fallback: resolve passport document_type_id by name
        const { data: passportType, error: passportTypeError } = await supabase
          .from("employee_document_type")
          .select("id")
          .eq("name", "PASSPORT")
          .single();

        if (!passportTypeError && passportType?.id) {
          documentTypeId = passportType.id;
        } else {
          console.warn("Passport verification: unable to resolve document_type_id", {
            documentId,
            passportTypeError,
          });
        }
      }
      if (!fileNumber || !dob) {
        return new Response(JSON.stringify({ error: 'File number and DOB are required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }

      let apiCallOutcomeRecorded = false;
      const safeRecord = async (isSuccess: boolean) => {
        try {
          await recordEmployeeVerificationApiCall({
            supabase,
            employeeId,
            documentId,
            documentTypeId: documentTypeId ?? null,
            provider: "surepass",
            primaryProvider: "surepass",
            isMultiple: false,
            isSuccess,
          });
        } catch (e) {
          console.error("Passport API call counter record failed:", e);
        } finally {
          apiCallOutcomeRecorded = true;
        }
      };

      try {
        console.log("Making request to Surepass API to verify passport with:", {
          fileNumber: maskDocNumber(fileNumber),
          dob,
          baseUrl
        });

        const response = await fetch(`${baseUrl}/api/v1/passport/passport/passport-details`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`
          },
          body: JSON.stringify({ id_number: fileNumber, dob })
        });

          
        // Check if response is OK before parsing JSON
        if (!response.ok) {
          const errorText = await response.text();
          let errorData;
          try {
            errorData = JSON.parse(errorText);
          } catch {
            errorData = { message: errorText || `HTTP ${response.status}: ${response.statusText}` };
          }

          const logEntry = {
            timestamp: new Date().toISOString(),
            action: 'verify_passport_api_error',
            response: { error: errorData.message || `HTTP ${response.status}`, status: response.status }
          };

          const isSensitiveError = response.status === 401 || response.status === 429;
          await supabase.from('employee_documents').update({
            employee_docs_log: [...existingLogs, logEntry],
            api_verification_status: 'failed',
            verification_status: isSensitiveError ? 'pending' : 'in-progress',
            document_status_id: isSensitiveError ? pendingStatusId : inProgessStatusId,
            api_verification_method: 'api',
            api_verification_date: null
          }).eq('id', documentId);

          const IN_PROGRESS_MESSAGE = "Your verification request is being processed. In some cases, additional checks are required to ensure accuracy and compliance.";
          let userFriendlyError = isSensitiveError ? "Passport verification failed. Please try again." : IN_PROGRESS_MESSAGE;
          let errorCode = "PASSPORT_VERIFICATION_FAILED";
          let error_key: string | undefined;

          if (response.status === 401) {
            userFriendlyError = "Authentication failed. Please contact administrator.";
            errorCode = "AUTH_ERROR";
          } else if (response.status === 429) {
            userFriendlyError = "Too many verification attempts. Please try again after some time.";
            errorCode = "API_LIMIT_EXCEEDED";
          } else {
            error_key = "in-progress";
          }
          await logVerificationError(supabase, {
            employeeId,
            documentId,
            provider: 'surepass',
            statusCode: response.status,
            message: response.statusText,
            response: response,
            bothFallback: false,
            documentTypeId: documentTypeId ?? undefined,
            documentTypeName: 'PASSPORT',
            documentNumber: fileNumber
          });

          // API call failed (HTTP not OK) => failed++
          await safeRecord(false);

          return new Response(
            JSON.stringify({
              success: false,
              error: userFriendlyError,
              errorCode: errorCode,
              originalError: errorData.message,
              status_code: response.status,
              ...(error_key !== undefined && { error_key })
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        // Parse JSON response
        let apiResponse;
        try {
          // #974: logic below only reads success/status_code/message, so mask the file number
          // before the response is logged, persisted or returned
          apiResponse = maskIdFieldsDeep(await response.json());
        } catch (parseError: any) {
          // If JSON parsing fails, it's likely a connection/network issue
          const logEntry = {
            timestamp: new Date().toISOString(),
            action: 'verify_passport_api_error',
            response: { error: 'Failed to parse API response', parseError: parseError.message }
          };

          await supabase.from('employee_documents').update({
            employee_docs_log: [...existingLogs, logEntry],
            api_verification_status: 'failed',
            verification_status:'in-progress',
            document_status_id: inProgessStatusId,
            api_verification_method: 'api',
            api_verification_date: null
          }).eq('id', documentId);

          // Unable to parse Surepass response => failed++
          await safeRecord(false);

          return new Response(
            JSON.stringify({
              success: false,
              error: "Verification service returned invalid response. Please try again.",
              errorCode: "INVALID_RESPONSE",
              originalError: parseError.message
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        console.log("Surepass API passport verification response:", apiResponse);

        // Always append a log entry
        const logEntry = { timestamp: new Date().toISOString(), action: 'verify_passport_api', response: apiResponse };

        // On success (status_code 200), persist api_* columns and keep verification pending
        if (apiResponse?.success && apiResponse?.status_code === 200) {
          await safeRecord(true);

          await supabase.from('employee_documents').update({
            verification_status: 'pending',
            employee_docs_log: [...existingLogs, logEntry],
            api_response_data: apiResponse,
            api_verification_status: 'completed',
            api_verification_method: 'api',
            api_verification_date: new Date().toISOString()
          }).eq('id', documentId);
          
          await logVerificationSuccess(supabase, {
            employeeId,
            documentId,
            provider: 'surepass',
            statusCode: apiResponse.status_code,
            response: apiResponse,
            documentTypeId: documentTypeId ?? undefined,
            documentTypeName: 'PASSPORT',
            documentNumber: fileNumber
          });

          return new Response(
            JSON.stringify({
              success: true,
              data: apiResponse,
              message: "Passport API verification completed. Please review the response."
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        } else {
          // API response indicates failure/in-progress => failed++
          await safeRecord(false);

          // Parse specific error types for user-friendly messages; use in-progress message only when status_code indicates processing
          const IN_PROGRESS_MSG = "Your verification request is being processed. In some cases, additional checks are required to ensure accuracy and compliance.";
          const statusCode = apiResponse?.status_code;
          let userFriendlyError = IN_PROGRESS_MSG;
          let errorCode = "PASSPORT_VERIFICATION_FAILED";
          let error_key: string | undefined = isInProgressStatus ? "in-progress" : undefined;

          if (apiResponse?.message) {
            const message = apiResponse.message.toLowerCase();
            if (message.includes('invalid passport') || message.includes('not found')) {
              userFriendlyError = "This Passport number is not found in government records";
              errorCode = "PASSPORT_INVALID";
              error_key = 'failed';
            } else if (message.includes('format') || message.includes('pattern')) {
              userFriendlyError = "Please enter a valid Passport file number";
              errorCode = "PASSPORT_INVALID_FORMAT";
              error_key = 'failed';
            } else if (message.includes('dob') || message.includes('date of birth')) {
              userFriendlyError = "Date of birth doesn't match with Passport records";
              errorCode = "PASSPORT_DOB_MISMATCH";
              error_key = 'failed';
            }
          }

          if (apiResponse?.success === false) {
            await logVerificationError(supabase, {
              employeeId,
              documentId,
              provider: 'surepass',
              statusCode: apiResponse?.status_code,
              message: apiResponse?.message,
              response: apiResponse,
              bothFallback: false,
              documentTypeId: documentTypeId ?? undefined,
              documentTypeName: 'PASSPORT',
              documentNumber: fileNumber
            });
          }

          return new Response(
            JSON.stringify({
              success: false,
              error: userFriendlyError,
              errorCode: errorCode,
              originalError: apiResponse?.message,
              data: apiResponse,
              status_code: apiResponse?.status_code,
              ...(error_key !== undefined && { error_key })
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
      } catch (error: any) {
        console.error("Error verifying Passport with Surepass API:", error);

        // Only count failed when we haven't already recorded based on API response.
        if (!apiCallOutcomeRecorded) {
          await safeRecord(false);
        }

        // API call failed completely - set to failed status
        await supabase.from('employee_documents').update({
          employee_docs_log: [...existingLogs, {
            timestamp: new Date().toISOString(),
            action: 'verify_passport_api_error',
            response: { error: error.message, stack: error.stack }
          }],
          api_verification_status: 'failed',
          api_verification_method: 'api',
          api_verification_date: null
        }).eq('id', documentId);

        // Detect connection/timeout errors and provide user-friendly messages
        let userFriendlyError = "Something went wrong during Passport verification. Please try again.";
        let errorCode = "INTERNAL_ERROR";

        const errorMessage = error.message?.toLowerCase() || '';
        
        if (errorMessage.includes('connection reset') || 
            errorMessage.includes('connection') || 
            errorMessage.includes('timeout') ||
            errorMessage.includes('connect') ||
            errorMessage.includes('reset by peer')) {
          userFriendlyError = "Verification service is temporarily unavailable. Please try again.";
          errorCode = "CONNECTION_TIMEOUT";
        } else if (errorMessage.includes('429') || errorMessage.includes('limit')) {
          userFriendlyError = "Too many verification attempts. Please try again after some time.";
          errorCode = "API_LIMIT_EXCEEDED";
        } else if (errorMessage.includes('dns') || errorMessage.includes('resolve')) {
          userFriendlyError = "Unable to reach verification service. Please check your connection and try again.";
          errorCode = "NETWORK_ERROR";
        }

        await logVerificationError(supabase, {
          employeeId,
          documentId,
          provider: "surepass",
          message: (error as Error).message,
          response: { error: (error as Error).message },
          bothFallback: false,
          documentTypeId: documentTypeId ?? undefined,
          documentTypeName: 'PASSPORT',
          documentNumber: fileNumber
        });

        return new Response(
          JSON.stringify({
            success: false,
            error: userFriendlyError,
            errorCode: errorCode,
            originalError: error.message,
            message: userFriendlyError
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    if (action === 'manualVerify') {
      if (!documentId) {
        return new Response(JSON.stringify({ error: 'Document ID is required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }

      const { data: existing, error: docError } = await supabase.from('employee_documents').select('employee_docs_log').eq('id', documentId).single();
      const logs = existing?.employee_docs_log || [];

      await supabase.from('employee_documents').update({
        document_status_id: manualStatusId,
        verification_status: 'verified',
        verified_by: verified_by_employee_id || null,
        employee_docs_log: [...logs, { timestamp: new Date().toISOString(), action: 'verify_passport_manual', notes: verification_notes || 'Document manually verified by staff.' }]
      }).eq('id', documentId);

      return new Response(JSON.stringify({ success: true }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    if (action === 'approveAfterApi') {
      if (!documentId) {
        return new Response(JSON.stringify({ error: 'Document ID is required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      if (!verified_by_employee_id) {
        return new Response(JSON.stringify({ error: 'Employee ID is required for approval' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      await supabase.from('employee_documents').update({
        document_status_id: governanceStatusId,
        verification_status: 'verified',
        verified_by: verified_by_employee_id,
        employee_docs_log: [...( (await supabase.from('employee_documents').select('employee_docs_log').eq('id', documentId).single()).data?.employee_docs_log || []), { timestamp: new Date().toISOString(), action: 'approve_after_api', notes: verification_notes || 'Approved after Passport API check' } ]
      }).eq('id', documentId);

      return new Response(JSON.stringify({ success: true }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    if (action === 'reject') {
      if (!documentId) {
        return new Response(JSON.stringify({ error: 'Document ID is required' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      const { data: existing, error: docError } = await supabase.from('employee_documents').select('employee_docs_log').eq('id', documentId).single();
      const logs = existing?.employee_docs_log || [];

      await supabase.from('employee_documents').update({
        document_status_id: rejectedStatusId,
        verification_status: 'failed',
        verified_by: verified_by_employee_id || null,
        reject_reason: reject_reason || 'Document verification rejected by staff.',
        api_verification_date: null,
        employee_docs_log: [...logs, { timestamp: new Date().toISOString(), action: 'reject_passport', notes: reject_reason || 'Document verification rejected by staff.' }]
      }).eq('id', documentId);

      return new Response(JSON.stringify({ success: true }), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    return new Response(JSON.stringify({ error: 'Invalid action' }), { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || 'Unexpected error' }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});


