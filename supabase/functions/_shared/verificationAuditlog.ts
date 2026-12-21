import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { isProtectedDocType, maskDocNumber, maskIdFieldsDeep } from './docNumberCrypto.ts';
type Provider = 'quickekyc' | 'surepass';

interface AuditPayload {
  employeeId: string;
  documentId: string;
  provider: Provider;
  statusCode?: number;
  message?: string;
  response?: unknown;
  /** Optional: related document type (employee_document_type.id) */
  documentTypeId?: string;
  /** Optional: human-readable document type name (e.g. AADHAAR, PAN, DL, VOTER_ID) */
  documentTypeName?: string;
  /**
   * Optional: primary document number / identifier used for verification
   *   - Aadhaar: aadhar_no
   *   - PAN: pan_number
   *   - Driving License: license_no
   *   - Voter ID: voter_id
   */
  documentNumber?: string;
  /**
   * Optional: any extra context required for debugging (e.g. DOB for DL).
   * This is stored only inside the JSON logs and does not affect existing flows.
   */
  documentContext?: Record<string, unknown>;
  /** When true, indicates primary provider failed and secondary (fallback) was used. Default false. */
  bothFallback?: boolean;
}

// #974: never persist/log full Aadhaar, PAN, Passport or Voter ID numbers (DL unchanged)
function protectPayload(payload: AuditPayload): AuditPayload {
  if (!isProtectedDocType(payload.documentTypeName)) return payload;
  return {
    ...payload,
    documentNumber: maskDocNumber(payload.documentNumber) ?? undefined,
    response: maskIdFieldsDeep(payload.response),
  };
}

function getDateHourKey() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}`;
}


/**
 * Store SUCCESS audit log
 */
export async function logVerificationSuccess(
  supabase: SupabaseClient,
  rawPayload: AuditPayload
) {
  const payload = protectPayload(rawPayload);
  const dateHourKey = getDateHourKey();
  
  const successPayload = {
    provider: payload.provider,
    status_code: payload.statusCode,
    response: payload.response,
    // Optional metadata for richer audit visibility
    document_type_id: payload.documentTypeId,
    document_type_name: payload.documentTypeName,
    document_number: payload.documentNumber,
    document_context: payload.documentContext
  };
  console.log('payload gave success',payload);

  const { data: existing } = await supabase
    .from('employee_verification_audit_log')
    .select('audit_success_log')
    .eq('employee_id', payload.employeeId)
    .eq('document_id', payload.documentId)
    .maybeSingle();

  const auditLog =
    typeof existing?.audit_success_log === 'object' &&
    !Array.isArray(existing.audit_success_log)
      ? existing.audit_success_log
      : {};

  const updatedAuditLog = {
    ...auditLog,
    [dateHourKey]: [
      ...(Array.isArray(auditLog?.[dateHourKey])
        ? auditLog[dateHourKey]
        : []),
      successPayload
    ]
  };


  await supabase
    .from('employee_verification_audit_log')
    .upsert(
      {
        employee_id: payload.employeeId,
        document_id: payload.documentId,
        provider: payload.provider,
        document_type_id: payload.documentTypeId,
        latest_success_log: successPayload,
        audit_success_log: updatedAuditLog,
        latest_status_code: payload.statusCode,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'employee_id,document_id' }
    );
}


/**
 * Store ERROR audit log + both_fallback detection
 */
export async function logVerificationError(
  supabase: SupabaseClient,
  rawPayload: AuditPayload
) {
  const payload = protectPayload(rawPayload);
  const dateHourKey = getDateHourKey();

  const errorPayload = {
    provider: payload.provider,
    status_code: payload.statusCode,
    message: payload.message,
    // Optional metadata for richer audit visibility
    document_type_id: payload.documentTypeId,
    document_type_name: payload.documentTypeName,
    document_number: payload.documentNumber,
    document_context: payload.documentContext
  };
  console.log('error payload for all the verification',errorPayload);
  
  const { data: existing } = await supabase
    .from('employee_verification_audit_log')
    .select('audit_error_log')
    .eq('employee_id', payload.employeeId)
    .eq('document_id', payload.documentId)
    .maybeSingle();

  const auditLog =
    typeof existing?.audit_error_log === 'object' &&
    !Array.isArray(existing.audit_error_log)
      ? existing.audit_error_log
      : {};

  const updatedAuditLog = {
    ...auditLog,
    [dateHourKey]: [
      ...(Array.isArray(auditLog?.[dateHourKey])
        ? auditLog[dateHourKey]
        : []),
      errorPayload
    ]
  };


  // Detect both-provider fallback from audit log when not provided in payload (default false)
  const providers = new Set<string>();
  Object.values(updatedAuditLog).forEach((entries: unknown) => {
    if (Array.isArray(entries)) {
      entries.forEach((entry: { provider?: string }) => {
        if (entry?.provider) providers.add(entry.provider);
      });
    }
  });
  const bothFallback =
    payload.bothFallback === true ? true : false
  await supabase
    .from('employee_verification_audit_log')
    .upsert(
      {
        employee_id: payload.employeeId,
        document_id: payload.documentId,
        provider: payload.provider,
        document_type_id: payload.documentTypeId,
        latest_error_log: errorPayload,
        audit_error_log: updatedAuditLog,
        both_fallback: bothFallback,
        latest_status_code: payload.statusCode,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'employee_id,document_id' }
    );

  return bothFallback;
}

