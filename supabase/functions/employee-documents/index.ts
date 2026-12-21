import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.43.1";
import { v4 as uuidv4 } from "https://esm.sh/uuid@10.0.0";
import { encryptDocNumber, isProtectedDocType, maskDocNumber, maskIdFieldsDeep } from "../_shared/docNumberCrypto.ts";

type SupabaseClient = ReturnType<typeof createClient>;
type CorsHeaders = Record<string, string>;

// #974: Aadhaar, PAN, Passport and Voter ID numbers are never returned in full.
// Driving Licence and other types are returned unchanged.
function exposeDocNumber(typeName: string | null | undefined, value: string | null | undefined): string {
  if (!value) return '';
  return isProtectedDocType(typeName) ? (maskDocNumber(value) || '') : value;
}

function exposeIdJson<T>(typeName: string | null | undefined, value: T): T {
  return isProtectedDocType(typeName) ? maskIdFieldsDeep(value) : value;
}

interface DocumentData {
  documentImage: string;
  documentNumber?: string;
  documentStatusId?: string;
  documentTypeId?: string;
  params?: Record<string, unknown>;
  useBankStatementStorage?: boolean;
  [key: string]: unknown;
}

interface RequestBody {
  employeeId?: string;
  clientId?: string;
  documentData?: DocumentData;
  action?: string;
  timeframe?: string;
  documentId?: string;
  verificationStatus?: string;
  verificationNotes?: string;
  documentStatusId?: string;
  documentNumber?: string;
  otp?: string;
  txnId?: string;
}

// CORS headers setup
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
};

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { 
      headers: corsHeaders,
      status: 204
    });
  }

  // Initialize Supabase client
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  
  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // Handle document operations based on the method
  try {
    // Use POST method for both listing documents and uploading
    if (req.method === "POST") {
      const body = await req.json();
      const { employeeId, clientId, documentData, action, timeframe } = body;

      // Handle Aadhar OTP operations
      if (action === 'requestAadharOtp') {
        return await handleAadharOtpRequest(body, corsHeaders);
      } else if (action === 'verifyAadharOtp') {
        return await handleAadharOtpVerify(body, supabase, corsHeaders);
      } else if (action === 'getDocumentTypes') {
        return await handleGetDocumentTypes(supabase, corsHeaders);
      } else if (action === 'getDocumentStatuses') {
        return await handleGetDocumentStatuses(supabase, corsHeaders);
      } else if (action === 'getDocumentReferenceData') {
        // Returns both documentTypes and documentStatuses in a single call
        return await handleGetDocumentReferenceData(supabase, corsHeaders);
      } else if (action === 'getDocumentComments') {
        const { documentId } = body;
        return await handleGetDocumentComments(documentId, supabase, corsHeaders);
      } else if (action === 'updateVerification') {
        // POST-based verification update (same logic as PUT handler)
        const { documentId, verificationStatus, verificationNotes, documentStatusId } = body;
        return await handleUpdateVerificationStatus(employeeId, documentId, verificationStatus, verificationNotes, documentStatusId, supabase, corsHeaders);
      } else if (action === 'deleteDocument') {
        // Soft delete — marks as deleted but preserves the record for audit/history
        const { documentId } = body;
        return await handleSoftDeleteDocument(employeeId, documentId, supabase, corsHeaders);
      } else if (action === 'purgeDocument') {
        // Hard delete — used only for rollback when an upload fails mid-way
        const { documentId } = body;
        return await handleDocumentDelete(employeeId, documentId, supabase, corsHeaders);
      }

      // If documentData is provided, it's an upload operation
      if (documentData) {
        // Check if this is a bank statement analysis upload
        if (documentData.useBankStatementStorage) {
          return await handleBankStatementAnalysisUpload(employeeId, documentData, supabase, corsHeaders);
        } else {
          return await handleDocumentUpload(employeeId, documentData, supabase, corsHeaders);
        }
      }
      // Otherwise it's a list operation
      else if (employeeId) {
        return await handleListDocuments(employeeId, clientId || null, supabase, corsHeaders, timeframe);
      }
      else {
        return new Response(
          JSON.stringify({ error: "Missing required parameters" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }
    
    // DELETE operation with proper CORS headers
    if (req.method === "DELETE") {
      const body = await req.json();
      const { employeeId, documentId } = body;
      return await handleDocumentDelete(employeeId, documentId, supabase, corsHeaders);
    }

    // PUT method for updating document verification status
    if (req.method === "PUT") {
      const body = await req.json();
      const { employeeId, documentId, verificationStatus, verificationNotes, documentStatusId } = body;
      
      if (documentId && (verificationStatus || documentStatusId)) {
        return await handleUpdateVerificationStatus(
          employeeId, 
          documentId, 
          verificationStatus, 
          verificationNotes,
          documentStatusId,
          supabase, 
          corsHeaders
        );
      }
    }

    return new Response(
      JSON.stringify({ error: "Method not allowed" }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error processing request:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

// New function to handle Bank Statement Analysis uploads
async function handleBankStatementAnalysisUpload(employeeId: string, documentData: DocumentData, supabase: SupabaseClient, corsHeaders: CorsHeaders) {
  if (!employeeId || !documentData) {
    return new Response(
      JSON.stringify({ error: "Missing required fields" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
  
  try {
    console.log("Handling Bank Statement Analysis upload for employee:", employeeId);
    
    // Get employee details to fetch client_id
    const { data: employeeData, error: employeeError } = await supabase
      .from('employees')
      .select('client_id')
      .eq('id', employeeId)
      .single();
    
    if (employeeError || !employeeData) {
      throw new Error("Could not fetch employee details");
    }
    
    const clientId = employeeData.client_id;
    console.log("Employee client_id:", clientId);
    
    // Call the other-document-verification function to handle the upload
    const otherDocVerificationUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/other-document-verification`;
    const functionResponse = await fetch(otherDocVerificationUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`
      },
      body: JSON.stringify({
        action: 'processBankStatementAnalysis',
        employeeId: employeeId,
        clientId: clientId,
        documentImage: documentData.documentImage,
        documentTypeId: documentData.documentTypeId,
        params: documentData.params || { selected: 'bank_statement_analysis' }
      })
    });
    
    if (!functionResponse.ok) {
      const errorData = await functionResponse.json().catch(() => ({}));
      throw new Error(errorData.error || "Failed to process bank statement analysis");
    }
    
    const result = await functionResponse.json();
    console.log("Bank statement analysis processed successfully");
    
    return new Response(
      JSON.stringify(result),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error in bank statement analysis upload:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

// New function to handle getting document types
async function handleGetDocumentTypes(supabase: SupabaseClient, corsHeaders: CorsHeaders) {
  try {
    const { data, error } = await supabase
      .from('employee_document_type')
      .select('*');
    
    if (error) {
      throw error;
    }
    
    return new Response(
      JSON.stringify({ documentTypes: data }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error retrieving document types:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

// New function to handle getting document statuses
async function handleGetDocumentStatuses(supabase: SupabaseClient, corsHeaders: CorsHeaders) {
  try {
    const { data, error } = await supabase
      .from('document_status')
      .select('*');

    if (error) {
      throw error;
    }

    return new Response(
      JSON.stringify({ documentStatuses: data }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error retrieving document statuses:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

// Combined: returns both documentTypes and documentStatuses in a single call
async function handleGetDocumentReferenceData(supabase: SupabaseClient, corsHeaders: CorsHeaders) {
  try {
    const [typesResult, statusesResult] = await Promise.all([
      supabase.from('employee_document_type').select('*').order('name', { ascending: true }),
      supabase.from('document_status').select('*').order('name', { ascending: true }),
    ]);

    if (typesResult.error) throw typesResult.error;
    if (statusesResult.error) throw statusesResult.error;

    return new Response(
      JSON.stringify({
        documentTypes: typesResult.data || [],
        documentStatuses: statusesResult.data || [],
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Error retrieving document reference data:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
}

// Update the verification status function
async function handleUpdateVerificationStatus(
  employeeId: string,
  documentId: string,
  verificationStatus: string | undefined,
  verificationNotes: string | undefined,
  documentStatusId: string | undefined,
  supabase: SupabaseClient,
  corsHeaders: CorsHeaders
) {
  if (!employeeId || !documentId || (!verificationStatus && !documentStatusId)) {
    return new Response(
      JSON.stringify({ error: "Missing required fields" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
  
  try {
    // Prepare update object with only fields that exist in the table
    const updateObject: Record<string, unknown> = {};
    
    if (verificationStatus) {
      updateObject.verification_status = verificationStatus;
    }
    
    if (documentStatusId) {
      updateObject.document_status_id = documentStatusId;
    }
    
    // Add other fields that exist in the table
    updateObject.updated_at = new Date().toISOString();
    
    // Add verification notes to employee_docs_log if provided
    if (verificationNotes) {
      // Get current document to access its log
      const { data: currentDoc, error: fetchError } = await supabase
        .from('employee_documents')
        .select('employee_docs_log')
        .eq('id', documentId)
        .single();
      
      if (fetchError) {
        throw fetchError;
      }
      
      // Prepare log entry
      const logEntry = {
        timestamp: new Date().toISOString(),
        action: `verification_${verificationStatus}`,
        response: {
          notes: verificationNotes,
          status: verificationStatus
        }
      };
      
      // Update the logs array
      let currentLogs = currentDoc.employee_docs_log || [];
      if (!Array.isArray(currentLogs)) {
        currentLogs = [];
      }
      
      updateObject.employee_docs_log = [...currentLogs, logEntry];
    }
    
    // Update individual document record
    const { data: updateData, error: updateError } = await supabase
      .from('employee_documents')
      .update(updateObject)
      .eq('id', documentId)
      .select('*, document_status:document_status_id(*), document_type:document_type_id(*)')
      .single();
    
    if (updateError) {
      throw updateError;
    }
    
    // Check all employee documents to update overall status
    const { data: employeeDocs, error: fetchError } = await supabase
      .from('employee_documents')
      .select('*')
      .eq('employee_id', employeeId)
      .eq('is_delete', 0);
    
    if (fetchError) {
      throw fetchError;
    }
    
    // Determine overall employee verification status
    let overallStatus = 'pending';
    const allVerified = employeeDocs.every(doc => doc.verification_status === 'verified');
    const anyFailed = employeeDocs.some(doc => doc.verification_status === 'failed');
    
    if (anyFailed) {
      overallStatus = 'failed';
    } else if (allVerified) {
      overallStatus = 'verified';
    }
    
    // Update employee status
    await supabase
      .from('employees')
      .update({ status: overallStatus })
      .eq('id', employeeId);
    
    // Process the returned document for consistent frontend structure
    const processedDocument = {
      id: updateData.id,
      employeeId: updateData.employee_id,
      documentTypeId: updateData.document_type_id,
      documentTypeName: updateData.document_type?.name || '',
      documentNumber: exposeDocNumber(updateData.document_type?.name, updateData.document_number),
      documentImage: updateData.document_url ? 
        (updateData.document_url.startsWith('https://') ? 
          updateData.document_url : 
          `${Deno.env.get('SUPABASE_URL') || Deno.env.get('URL') || ''}/storage/v1/object/public/employee-documents/${updateData.document_url}`
        ) : '',
      verificationStatus: updateData.verification_status,
      documentStatusId: updateData.document_status_id,
      documentStatusName: updateData.document_status?.name || '',
      employee_docs_log: exposeIdJson(updateData.document_type?.name, updateData.employee_docs_log || []),
      createdAt: updateData.created_at,
      updatedAt: updateData.updated_at
    };
    
    return new Response(
      JSON.stringify({ 
        success: true,
        status: verificationStatus,
        document: processedDocument
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error updating document verification status:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

async function handleDocumentUpload(employeeId: string, documentData: DocumentData, supabase: SupabaseClient, corsHeaders: CorsHeaders) {
  if (!employeeId || !documentData) {
    return new Response(
      JSON.stringify({ error: "Missing required fields" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
  
  try {
    console.log("Handling document upload for employee:", employeeId);
    
    // Upload the document image to storage first
    const { documentImage, documentNumber, documentStatusId, params, ...restDocumentData } = documentData;
    
    // Generate a unique file path
    const timestamp = new Date().getTime();
    const filePath = `${employeeId}/${restDocumentData.documentTypeId}_${timestamp}`;
    
    console.log("Generated file path:", filePath);
    
    // Extract the base64 content and content type
    const base64Regex = /^data:([^;]+);base64,(.+)$/;
    const matches = documentImage.match(base64Regex);
    
    if (!matches || matches.length !== 3) {
      throw new Error("Invalid base64 image format");
    }
    
    const contentType = matches[1];
    const base64Content = matches[2];
    const binaryData = Uint8Array.from(atob(base64Content), c => c.charCodeAt(0));
    
    // Upload to storage
    console.log("Uploading file to storage...");
    const { data: uploadData, error: uploadError } = await supabase
      .storage
      .from('employee-documents')
      .upload(filePath, binaryData, {
        contentType,
        upsert: true
      });
    
    if (uploadError) {
      console.error("Storage upload error:", uploadError);
      throw uploadError;
    }
    
    console.log("File uploaded successfully:", uploadData);
    
    // Get pending document status ID if none is provided
    let pendingStatusId = documentStatusId;
    if (!pendingStatusId) {
      const { data: statusData, error: statusError } = await supabase
        .from('document_status')
        .select('id')
        .eq('name', 'pending')
        .maybeSingle();
      
      if (statusError) {
        console.error("Error getting pending status ID:", statusError);
      } else {
        pendingStatusId = statusData?.id;
      }
    }
    
    console.log("Using document status ID:", pendingStatusId);
    
    // #974: Aadhaar, PAN, Passport and Voter ID numbers are encrypted at rest.
    // Other types (incl. Driving Licence) are stored as before.
    const { data: uploadDocType } = await supabase
      .from('employee_document_type')
      .select('name')
      .eq('id', restDocumentData.documentTypeId)
      .maybeSingle();
    const plainTextDocNumber = isProtectedDocType(uploadDocType?.name)
      ? await encryptDocNumber(documentNumber)
      : documentNumber;
    
    // Add initial log entry for document creation
    const initialLogEntry = {
      timestamp: new Date().toISOString(),
      action: "document_created",
      response: {
        documentTypeId: restDocumentData.documentTypeId,
        documentStatusId: pendingStatusId
      }
    };
    
    // Insert new document record with only the columns that exist in the table
    const newDocumentRecord = {
      employee_id: employeeId,
      document_type_id: restDocumentData.documentTypeId,
      document_number: plainTextDocNumber, // Encrypted for #974 gov IDs, plaintext otherwise
      document_url: filePath,
      verification_status: 'pending',
      document_status_id: pendingStatusId, // Added document_status_id pointing to pending status
      employee_docs_log: [initialLogEntry], // Add initial log entry
      params: params || {}, // Add params with DOB for driving license
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    
    console.log("Creating document record:", {
      employeeId: newDocumentRecord.employee_id,
      documentTypeId: newDocumentRecord.document_type_id,
      filePath: newDocumentRecord.document_url,
      hasDocNumber: !!plainTextDocNumber,
      documentStatusId: newDocumentRecord.document_status_id,
      params: JSON.stringify(newDocumentRecord.params)
    });
    
    // Insert the document record
    const { data: insertData, error: insertError } = await supabase
      .from('employee_documents')
      .insert(newDocumentRecord)
      .select('*, document_status:document_status_id(*), document_type:document_type_id(*)')
      .single();
    
    if (insertError) {
      // If database insertion fails, try to delete the uploaded file
      await supabase.storage.from('employee-documents').remove([filePath]);
      throw insertError;
    }
    
    console.log("Document uploaded and saved successfully");
    
    // For UI display, prepare the document object with related data
    const documentResponse = {
      id: insertData.id,
      employeeId: insertData.employee_id,
      documentTypeId: insertData.document_type_id,
      documentTypeName: insertData.document_type?.name || '',
      documentNumber: exposeDocNumber(insertData.document_type?.name, documentNumber),
      documentImage: `${Deno.env.get('SUPABASE_URL') || Deno.env.get('URL') || ''}/storage/v1/object/public/employee-documents/${filePath}`,
      verificationStatus: insertData.verification_status,
      documentStatusId: insertData.document_status_id,
      documentStatusName: insertData.document_status?.name || '',
      employee_docs_log: insertData.employee_docs_log || [],
      params: insertData.params || {}, // Include params in the response
      createdAt: insertData.created_at,
      updatedAt: insertData.updated_at
    };
    
    return new Response(
      JSON.stringify({ 
        success: true, 
        document: documentResponse
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error uploading document:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

async function handleGetDocumentComments(documentId: string, supabase: SupabaseClient, corsHeaders: CorsHeaders) {
  if (!documentId) {
    return new Response(
      JSON.stringify({ error: 'documentId is required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
  try {
    const { data, error } = await supabase
      .from('employee_documents')
      .select('comments')
      .eq('id', documentId)
      .maybeSingle();
    if (error) throw error;
    const comments = Array.isArray(data?.comments) ? data.comments : [];
    return new Response(
      JSON.stringify({ comments }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Error fetching document comments:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
}

async function handleListDocuments(employeeId: string, clientId: string | null, supabase: SupabaseClient, corsHeaders: CorsHeaders, timeframe: string | null = null) {
  try {
    // If clientId provided, verify the employee belongs to this client
    if (clientId) {
      const { data: empCheck, error: empErr } = await supabase
        .from('employees')
        .select('id')
        .eq('id', employeeId)
        .eq('client_id', clientId)
        .maybeSingle();
      if (empErr || !empCheck) {
        return new Response(
          JSON.stringify({ error: 'Employee not found or access denied' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    let query = supabase
      .from('employee_documents')
      .select('*, document_status:document_status_id(*), document_type:document_type_id(*)')
      .eq('employee_id', employeeId)
      .eq('is_delete', 0);

    // Apply time filtering if provided
    if (timeframe) {
      const now = new Date();
      let startDate;
      
      // Calculate start date based on timeframe
      switch(timeframe) {
        case 'today':
          startDate = new Date(now.setHours(0, 0, 0, 0));
          break;
        case 'week': {
          const day = now.getDay();
          const diff = now.getDate() - day + (day === 0 ? -6 : 1);
          startDate = new Date(now.setDate(diff));
          startDate.setHours(0, 0, 0, 0);
          break;
        }
        case 'month':
          startDate = new Date(now.getFullYear(), now.getMonth(), 1);
          break;
        case 'year':
          startDate = new Date(now.getFullYear(), 0, 1);
          break;
        default:
          // If timeframe is a number, interpret as days
          if (!isNaN(Number(timeframe))) {
            startDate = new Date();
            startDate.setDate(startDate.getDate() - Number(timeframe));
          }
      }
      
      if (startDate) {
        query = query.gte('created_at', startDate.toISOString());
      }
    }

    // Sort by created_at in descending order (newest first)
    query = query.order('created_at', { ascending: false });
    
    // Execute the query
    const { data, error } = await query;
    if (error) throw error;

    // Join the latest successful verification response per document (quickekyc/surepass
    // providers write this on every API verification call — see _shared/verificationAuditlog.ts)
    const documentIds = data.map(doc => doc.id);
    const latestSuccessLogByDocId: Record<string, unknown> = {};
    if (documentIds.length > 0) {
      const { data: auditRows, error: auditError } = await supabase
        .from('employee_verification_audit_log')
        .select('document_id, latest_success_log')
        .in('document_id', documentIds);

      if (auditError) {
        console.error('Error fetching employee verification audit logs:', auditError);
      } else {
        for (const row of auditRows || []) {
          latestSuccessLogByDocId[row.document_id] = row.latest_success_log;
        }
      }
    }

    const storageBase = Deno.env.get('PUBLIC_STORAGE_BASE_URL') ||
      `${Deno.env.get('SUPABASE_URL') || ''}/storage/v1/object/public`;

    const processedDocuments = data.map(doc => {
      let documentUrl = doc.document_url;
      if (documentUrl && !documentUrl.startsWith('https://') && !documentUrl.startsWith('data:')) {
        documentUrl = `${storageBase}/employee-documents/${documentUrl}`;
      }

      return {
        id: doc.id,
        employeeId: doc.employee_id,
        documentTypeId: doc.document_type_id || '',
        documentTypeName: doc.document_type?.name || '',
        documentNumber: exposeDocNumber(doc.document_type?.name, doc.document_number),
        documentImage: documentUrl,
        verificationStatus: doc.verification_status || 'pending',
        documentStatusId: doc.document_status_id,
        documentStatusName: doc.document_status?.name || '',
        verifiedByEmployeeId: doc.verified_by || null,
        rejectReason: doc.reject_reason || null,
        apiResponseData: exposeIdJson(doc.document_type?.name, doc.api_response_data || null),
        apiVerificationStatus: doc.api_verification_status || null,
        apiVerificationDate: doc.api_verification_date || null,
        apiVerificationMethod: doc.api_verification_method || null,
        params: doc.params || {}, // Include params in the response
        latestSuccessLog: exposeIdJson(doc.document_type?.name, latestSuccessLogByDocId[doc.id] || null),
        employee_docs_log: exposeIdJson(doc.document_type?.name, Array.isArray(doc.employee_docs_log) ? doc.employee_docs_log : []),
        documents_files: Array.isArray(doc.documents_files) ? doc.documents_files : [],
        comments: Array.isArray(doc.comments) ? doc.comments : [],
        personalInfo: doc.personal_info || null,
        lastOtpGenerated: doc.last_otp_generated || null,
        cronActivate: doc.cron_activate || false,
        cronActivatedDate: doc.cron_activated_date || null,
        cronUpdatedDate: doc.cron_updated_date || null,
        cronLog: Array.isArray(doc.cron_log) ? doc.cron_log : [],
        createdAt: doc.created_at,
        updatedAt: doc.updated_at
      };
    });

    return new Response(
      JSON.stringify({ documents: processedDocuments }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error retrieving documents:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

// Soft delete: marks the record as deleted (is_delete=1) while preserving it for audit/history
async function handleSoftDeleteDocument(employeeId: string | undefined, documentId: string, supabase: SupabaseClient, corsHeaders: CorsHeaders) {
  if (!documentId) {
    return new Response(
      JSON.stringify({ error: 'documentId is required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
  try {
    let updateQuery = supabase
      .from('employee_documents')
      .update({ is_delete: 1, updated_at: new Date().toISOString() })
      .eq('id', documentId);
    if (employeeId) updateQuery = updateQuery.eq('employee_id', employeeId);

    const { error } = await updateQuery;
    if (error) throw error;

    // Recompute employee verification status after soft delete
    if (employeeId) {
      await updateEmployeeVerificationStatus(employeeId, supabase);
    }

    return new Response(
      JSON.stringify({ success: true }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Error soft-deleting document:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
}

async function handleDocumentDelete(employeeId: string | undefined, documentId: string, supabase: SupabaseClient, corsHeaders: CorsHeaders) {
  if (!documentId) {
    return new Response(
      JSON.stringify({ error: "documentId is required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  try {
    // Fetch the document by ID; apply employeeId filter only when provided
    let fetchQuery = supabase
      .from('employee_documents')
      .select('*')
      .eq('id', documentId);
    if (employeeId) fetchQuery = fetchQuery.eq('employee_id', employeeId);

    const { data: documentToDelete, error: fetchError } = await fetchQuery.single();
    
    if (fetchError) {
      throw fetchError;
    }
    
    if (!documentToDelete) {
      return new Response(
        JSON.stringify({ error: "Document not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    
    // Delete the file from storage if document_url exists
    if (documentToDelete.document_url) {
      // Check if it's a bank statement analysis document
      if (documentToDelete.document_url.includes('bank-statement-analysis')) {
        // Extract path from full URL for bank statement analysis
        const urlParts = documentToDelete.document_url.split('/');
        const pathIndex = urlParts.findIndex(part => part === 'bank-statement-analysis');
        if (pathIndex > -1 && pathIndex < urlParts.length - 1) {
          const filePath = urlParts.slice(pathIndex + 1).join('/');
          const { error: storageError } = await supabase
            .storage
            .from('bank-statement-analysis')
            .remove([filePath]);
          
          if (storageError) {
            console.error("Error deleting bank statement file from storage:", storageError);
          }
        }
      } else {
        // Regular employee documents
        const { error: storageError } = await supabase
          .storage
          .from('employee-documents')
          .remove([documentToDelete.document_url]);
        
        if (storageError) {
          console.error("Error deleting file from storage:", storageError);
        }
      }
    }
    
    // Delete the document record
    const { error: deleteError } = await supabase
      .from('employee_documents')
      .delete()
      .eq('id', documentId);
    
    if (deleteError) {
      throw deleteError;
    }
    
    // Update employee verification status based on remaining documents
    if (employeeId) {
      await updateEmployeeVerificationStatus(employeeId, supabase);
    }
    
    return new Response(
      JSON.stringify({ success: true }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("Error deleting document:", error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

// Add a helper function to update employee verification status
async function updateEmployeeVerificationStatus(employeeId: string, supabase: SupabaseClient) {
  try {
    // Check remaining documents for verification status
    const { data: remainingDocs } = await supabase
      .from('employee_documents')
      .select('verification_status')
      .eq('employee_id', employeeId);
    
    // Determine overall employee verification status
    let newStatus = 'pending';
    
    if (remainingDocs && remainingDocs.length > 0) {
      const allVerified = remainingDocs.every(doc => doc.verification_status === 'verified');
      const anyFailed = remainingDocs.some(doc => doc.verification_status === 'failed');
      
      if (anyFailed) {
        newStatus = 'failed';
      } else if (allVerified) {
        newStatus = 'verified';
      }
    }
    
    // Update employee status
    await supabase
      .from('employees')
      .update({ status: newStatus })
      .eq('id', employeeId);
      
    return newStatus;
  } catch (error) {
    console.error("Error updating employee verification status:", error);
    throw error;
  }
}

// Function to handle Aadhar OTP requests
async function handleAadharOtpRequest(body: RequestBody, corsHeaders: CorsHeaders) {
  const { documentNumber } = body;
  
  if (!documentNumber) {
    return new Response(
      JSON.stringify({ error: "Aadhar number is required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
  
  try {
    // In a real implementation, this would call the Aadhar API
    // For this demo, we'll simulate a successful OTP request
    
    // Simulated API call delay
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    // Generate a mock transaction ID
    const txnId = uuidv4();
    
    // In a production environment, you would call the actual Aadhar API:
    // const surepassApiKey = Deno.env.get("SUREPASS_API_KEY");
    // const surepassUrl = Deno.env.get("SUREPASS_BASE_URL");
    
    // const response = await fetch(`${surepassUrl}/api/v1/aadhaar-v2/generate-otp`, {
    //   method: 'POST',
    //   headers: {
    //     'Content-Type': 'application/json',
    //     'Authorization': `Bearer ${surepassApiKey}`
    //   },
    //   body: JSON.stringify({ aadhaar_number: documentNumber })
    // });
    // const data = await response.json();
    
    return new Response(
      JSON.stringify({ 
        success: true, 
        message: "OTP sent successfully to registered mobile number",
        txnId
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message || "Failed to request OTP" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}

// Function to handle Aadhar OTP verification
async function handleAadharOtpVerify(body: RequestBody, supabase: SupabaseClient, corsHeaders: CorsHeaders) {
  const { otp, txnId, documentId } = body;
  
  if (!otp || !txnId || !documentId) {
    return new Response(
      JSON.stringify({ error: "OTP, transaction ID, and document ID are required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
  
  try {
    // In a real implementation, this would verify the OTP with Aadhar API
    // For this demo, we'll simulate OTP verification and update the document status
    
    // Simulated API call delay
    await new Promise(resolve => setTimeout(resolve, 1500));
    
    // In a production environment, you would call the actual Aadhar API:
    // const surepassApiKey = Deno.env.get("SUREPASS_API_KEY");
    // const surepassUrl = Deno.env.get("SUREPASS_BASE_URL");
    
    // const response = await fetch(`${surepassUrl}/api/v1/aadhaar-v2/submit-otp`, {
    //   method: 'POST',
    //   headers: {
    //     'Content-Type': 'application/json',
    //     'Authorization': `Bearer ${surepassApiKey}`
    //   },
    //   body: JSON.stringify({ 
    //     otp,
    //     txn_id: txnId
    //   })
    // });
    // const verifyData = await response.json();
    
    // For demonstration, accept any 6-digit OTP where the digits add up to a multiple of 5
    const otpSum = otp.split('').reduce((sum, digit) => sum + parseInt(digit), 0);
    const isValidOtp = otpSum % 5 === 0;
    
    if (!isValidOtp) {
      return new Response(
        JSON.stringify({ 
          success: false, 
          message: "Invalid OTP. Please try again." 
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    
    // Get the document to verify
    const { data: docData, error: docError } = await supabase
      .from('employee_documents')
      .select('*')
      .eq('id', documentId)
      .single();
    
    if (docError) {
      throw docError;
    }
    
    if (!docData) {
      return new Response(
        JSON.stringify({ error: "Document not found" }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    
    // Get the governance document status ID
    const { data: governanceStatus, error: statusError } = await supabase
      .from('document_status')
      .select('id')
      .eq('name', 'governance')
      .maybeSingle();
      
    const governanceStatusId = governanceStatus?.id;
    
    // Create log entry for Aadhar verification
    const verificationLogEntry = {
      timestamp: new Date().toISOString(),
      action: "aadhar_verification",
      response: {
        txnId,
        method: "api",
        status: "verified"
      }
    };
    
    // Current logs
    const currentLogs = docData.employee_docs_log || [];
    const updatedLogs = Array.isArray(currentLogs) ? [...currentLogs, verificationLogEntry] : [verificationLogEntry];
    
    // Update the document verification status
    const { data: updatedDoc, error: updateError } = await supabase
      .from('employee_documents')
      .update({
        verification_status: 'verified',
        document_status_id: governanceStatusId, // Set to governance status
        last_otp_generated: new Date().toISOString(),
        employee_docs_log: updatedLogs
      })
      .eq('id', documentId)
      .select('*, document_status:document_status_id(*), document_type:document_type_id(*)')
      .single();
    
    if (updateError) {
      throw updateError;
    }
    
    // Check if all employee documents are now verified
    const { data: employeeDocs } = await supabase
      .from('employee_documents')
      .select('verification_status')
      .eq('employee_id', docData.employee_id);
    
    const allVerified = employeeDocs.every(doc => doc.verification_status === 'verified');
    
    // Update employee status if all docs are verified
    if (allVerified) {
      await supabase
        .from('employees')
        .update({ status: 'verified' })
        .eq('id', docData.employee_id);
    }
    const storageBaseUrl =  Deno.env.get('PUBLIC_STORAGE_BASE_URL');
    // Process the document to match frontend expected structure
    let documentUrl = updatedDoc.document_url;
    if (documentUrl && !documentUrl.startsWith('data:') && !documentUrl.startsWith('https://')) {
      documentUrl = `${storageBaseUrl}/employee-documents/${documentUrl}`;
    }
    
    const processedDocument = {
      id: updatedDoc.id,
      employeeId: updatedDoc.employee_id,
      documentTypeId: updatedDoc.document_type_id,
      documentTypeName: updatedDoc.document_type?.name || '',
      documentNumber: exposeDocNumber(updatedDoc.document_type?.name, updatedDoc.document_number),
      documentImage: documentUrl,
      verificationStatus: updatedDoc.verification_status,
      documentStatusId: updatedDoc.document_status_id,
      documentStatusName: updatedDoc.document_status?.name || '',
      employee_docs_log: exposeIdJson(updatedDoc.document_type?.name, updatedDoc.employee_docs_log),
      params: updatedDoc.params || {}, // Include params in the response
      createdAt: updatedDoc.created_at,
      updatedAt: updatedDoc.updated_at
    };
    
    return new Response(
      JSON.stringify({ 
        success: true,
        message: "Aadhar verification completed successfully",
        document: processedDocument
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message || "Failed to verify OTP" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
}
