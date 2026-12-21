import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getSupabaseUrl, getSupabaseServiceRoleKey } from '../_shared/env.ts'
import { validateIPWhitelist } from '../_shared/safe-school/ipValidator.ts'
import { encryptDocNumber, isMaskedDocNumber, maskDocNumber } from '../_shared/docNumberCrypto.ts'
 
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
 
serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }
 
  try {
    const supabaseClient = createClient(
      getSupabaseUrl(),
      getSupabaseServiceRoleKey()
    )
 
    console.log("Auth header present:", req.headers.get('Authorization') ? 'Yes' : 'No');
 
    const rawBody = await req.text();
    console.log("Raw request body:", rawBody);
 
    const requestData = JSON.parse(rawBody);
    const { operation, employee, id, employees, clientId } = requestData;
    
    // #974: employee payload may carry Aadhaar/PAN, so log only its id
    console.log("Request data parsed successfully:", { operation, employeeId: employee?.id, id, employees: employees?.length, clientId });
 
    console.log("Handling operation:", operation);
 
    // Validate client exists for operations that need it
    if (operation === 'create' || operation === 'update' || operation === 'bulk_import' || operation === 'list' || operation === 'check_duplicates') {
      // Extract clientId from different possible locations
      let validationClientId = null;
      
      if (clientId) {
        validationClientId = clientId;
      } else if (employee?.clientId) {
        validationClientId = employee.clientId;
      } else if (employee?.client_id) {
        validationClientId = employee.client_id;
      }
      
      console.log("Extracted clientId for validation:", validationClientId);
      
      if (!validationClientId) {
        console.error("No client ID found for operation:", operation);
        return new Response(
          JSON.stringify({
            error: "Client ID is required",
            details: `No clientId found for operation: ${operation}`
          }),
          {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          }
        );
      }
 
      console.log("Validating client with ID:", validationClientId);
 
      const { data: client, error: clientError } = await supabaseClient
        .from('clients')
        .select('id')
        .eq('id', validationClientId)
        .single();
 
      if (clientError || !client) {
        console.error("Client validation error:", clientError);
        return new Response(
          JSON.stringify({
            error: "Invalid client ID",
            details: `Client with ID ${validationClientId} not found`
          }),
          {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          }
        );
      }
      
      console.log("Client validation successful for:", validationClientId);
 
      // Validate IP whitelist
      const url = new URL(req.url);
      const ipValidation = await validateIPWhitelist(
        supabaseClient,
        req,
        validationClientId,
        url.pathname
      );
      
      if (!ipValidation.allowed) {
        return new Response(
          JSON.stringify({
            error: 'IP_NOT_WHITELISTED',
            message: 'Access denied. Your IP address is not whitelisted for this client.'
          }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }
 
    switch (operation) {
      case 'get_reference_data':
        return await handleGetReferenceData(supabaseClient);
      case 'find_by_employee_id':
        return await handleFindByEmployeeId(supabaseClient, requestData);
      case 'list_departments':
        return await handleListDepartments(supabaseClient);
      case 'list_employee_types':
        return await handleListEmployeeTypes(supabaseClient);
      case 'get_employee':
        return await handleGetEmployee(supabaseClient, requestData)
      case 'get_permissions':
        return await handleGetPermissions(supabaseClient, requestData);
      case 'list':
        return await handleList(supabaseClient, requestData);
      case 'create':
        return await handleCreate(supabaseClient, employee);
      case 'update':
        return await handleUpdate(supabaseClient, employee);
      case 'delete':
        return await handleDelete(supabaseClient, id);
      case 'deactivate':
        return await handleDeactivate(supabaseClient, id);
      case 'reactivate':
        return await handleReactivate(supabaseClient, id);
      case 'bulk_import':
        return await handleBulkImport(supabaseClient, employees, clientId);
      case 'check_duplicates':
        return await handleCheckDuplicates(supabaseClient, requestData);
      case 'get_module_access':
        return await handleGetModuleAccess(supabaseClient, requestData);
      default:
        console.error("Invalid operation received:", operation);
        return new Response(
          JSON.stringify({
            error: "Invalid operation",
            details: `Operation '${operation}' is not supported. Supported operations: create, update, delete, deactivate, reactivate, bulk_import`
          }),
          {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          }
        );
    }
  } catch (error) {
    console.error("Error in employee-management function:", error);
    return new Response(
      JSON.stringify({
        error: "Internal server error",
        details: error.message
      }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
});
 
// Helper function to map employee_type text to UUID
async function getEmployeeTypeId(supabaseClient: any, employeeType: string): Promise<string | null> {
  // If it's already a UUID, return it
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(employeeType)) {
    return employeeType;
  }
 
  // Normalize the text value
  const normalizedType = employeeType.toLowerCase().trim();
  
  // Map common variations
  const typeMapping: Record<string, string> = {
    'permanent': 'permanent',
    'contract': 'contract',
    'consultant': 'consultant',
    'part_time': 'part_time',
    'part-time': 'part_time',
    'parttime': 'part_time',
    'full-time': 'permanent',
    'fulltime': 'permanent',
    'intern': 'consultant' // Map intern to consultant as fallback
  };
 
  const mappedType = typeMapping[normalizedType] || normalizedType;
 
  // Fetch the employee_type ID from the database
  const { data: employeeTypeData, error } = await supabaseClient
    .from('employee_type')
    .select('id')
    .eq('type_name', mappedType)
    .maybeSingle();
 
  if (error) {
    console.error("Error fetching employee_type:", error);
    return null;
  }
 
  if (!employeeTypeData) {
    console.warn(`Employee type '${employeeType}' not found, returning null`);
    return null;
  }
 
  return employeeTypeData.id;
}
 
// Helper function to map department text to UUID
async function getDepartmentId(supabaseClient: any, department: string): Promise<string | null> {
  // If it's already a UUID, return it
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(department)) {
    return department;
  }
 
  // Normalize the text value
  const normalizedDept = department.toLowerCase().trim();
  
  // Map common variations
  const deptMapping: Record<string, string> = {
    'admin': 'admin',
    'administration': 'admin',
    'teaching': 'teaching',
    'security': 'security',
    'maintenance': 'maintenance',
    'transport': 'transport',
    'management': 'management',
    'operations': 'admin' // Map operations to admin as fallback
  };
 
  const mappedDept = deptMapping[normalizedDept] || normalizedDept;
 
  // Fetch the employee_departments ID from the database
  const { data: departmentData, error } = await supabaseClient
    .from('employee_departments')
    .select('id')
    .eq('department_name', mappedDept)
    .maybeSingle();
 
  if (error) {
    console.error("Error fetching employee_departments:", error);
    return null;
  }
 
  if (!departmentData) {
    console.warn(`Department '${department}' not found, returning null`);
    return null;
  }
 
  return departmentData.id;
}
 
async function insertEmployeePersonalDetails(
  supabaseClient: any,
  employeeId: string,
  clientId: string | null | undefined,
  employee: any
) {
  let resolvedClientId = clientId;
  if (!resolvedClientId) {
    const { data: employeeRow } = await supabaseClient
      .from('employees')
      .select('client_id')
      .eq('id', employeeId)
      .maybeSingle();
    resolvedClientId = employeeRow?.client_id ?? null;
  }
  if (!resolvedClientId) {
    throw new Error(`Missing client_id for employee personal details upsert: ${employeeId}`);
  }
 
  const nestedPersonal = employee.personalDetails || {};
  const normalizeOptional = (value: any) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'string' && value.trim() === '') return null;
    return value;
  };
  const personalDetails = {
  employee_id: employeeId,
    client_id: resolvedClientId,
  middle_name: normalizeOptional(nestedPersonal.middleName ?? employee.middleName),
  father_name: normalizeOptional(nestedPersonal.fatherName ?? employee.fatherName),
  gender: normalizeOptional(nestedPersonal.gender ?? employee.gender),
  dob: normalizeOptional(nestedPersonal.dob ?? employee.dob),
  religion: normalizeOptional(nestedPersonal.religion ?? employee.religion),
  nationality: normalizeOptional(nestedPersonal.nationality ?? employee.nationality),
  blood_group: normalizeOptional(nestedPersonal.bloodGroup ?? employee.bloodGroup),
  residence_address: normalizeOptional(nestedPersonal.residenceAddress ?? employee.residenceAddress),
  experience: normalizeOptional(nestedPersonal.experience ?? employee.experience),
  qualification: normalizeOptional(nestedPersonal.qualification ?? employee.qualification),
    updated_at: new Date().toISOString(),
};
 
  const { error } = await supabaseClient
    .from('employee_personal_details')
    .upsert(personalDetails, { onConflict: 'employee_id' });
 
  if (error) {
    console.error('Error inserting employee personal details:', error);
    throw error;
  }
}
 
async function insertEmployeeOtherDetails(
  supabaseClient: any,
  employeeId: string,
  clientId: string | null | undefined,
  employee: any
) {
  let resolvedClientId = clientId;
  if (!resolvedClientId) {
    const { data: employeeRow } = await supabaseClient
      .from('employees')
      .select('client_id')
      .eq('id', employeeId)
      .maybeSingle();
    resolvedClientId = employeeRow?.client_id ?? null;
  }
  if (!resolvedClientId) {
    throw new Error(`Missing client_id for employee other details upsert: ${employeeId}`);
  }
 
  const nestedProfessional = employee.professionalOtherDetails || {};
  const normalizeOptional = (value: any) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'string' && value.trim() === '') return null;
    return value;
  };
  // #974: Aadhaar/PAN are stored encrypted. The UI only ever receives the masked
  // value (XXXX1234); if that comes back unchanged on update, keep the stored value.
  const incomingAadhaar = normalizeOptional(nestedProfessional.aadharNo ?? employee.aadharNo);
  const incomingPan = normalizeOptional(nestedProfessional.panNo ?? employee.panNo);
  let existingOther: { aadhaar_number?: string | null; pan_number?: string | null } | null = null;
  if (isMaskedDocNumber(incomingAadhaar) || isMaskedDocNumber(incomingPan)) {
    const { data } = await supabaseClient
      .from('employee_other_details')
      .select('aadhaar_number, pan_number')
      .eq('employee_id', employeeId)
      .maybeSingle();
    existingOther = data;
  }
  const resolveIdNumber = async (incoming: any, existing: string | null | undefined) => {
    if (incoming === null) return null;
    if (isMaskedDocNumber(incoming)) return existing ?? null;
    return await encryptDocNumber(String(incoming));
  };

  const otherDetails = {
  employee_id: employeeId,
    client_id: resolvedClientId,
  aadhaar_number: await resolveIdNumber(incomingAadhaar, existingOther?.aadhaar_number),
  pan_number: await resolveIdNumber(incomingPan, existingOther?.pan_number),
  esi_number: normalizeOptional(nestedProfessional.esiNo ?? employee.esiNo),
  pf_number: normalizeOptional(nestedProfessional.pfNo ?? employee.pfNo),
  exit_date: normalizeOptional(nestedProfessional.exitDate ?? employee.exitDate),
  biometric_user_id: normalizeOptional(nestedProfessional.biometricUserId ?? employee.biometricUserId),
    updated_at: new Date().toISOString(),
};
 
  const { error } = await supabaseClient
    .from('employee_other_details')
    .upsert(otherDetails, { onConflict: 'employee_id' });
 
  if (error) {
    console.error('Error inserting employee other details:', error);
    throw error;
  }
}
 
function sanitizeFilename(filename: string): string {
  const lastDotIndex = filename.lastIndexOf('.');
  const name = lastDotIndex > 0 ? filename.substring(0, lastDotIndex) : filename;
  const extension = lastDotIndex > 0 ? filename.substring(lastDotIndex) : '';
 
  const sanitizedName = name
    .replace(/ /g, '_')
    .replace(/[()]/g, '_')
    .replace(/[–—]/g, '-')
    .replace(/[[\]{}#%^&*+=|<>?/\\]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
 
  return sanitizedName + extension;
}
 
async function uploadEmployeeProfileDocuments(
  supabaseClient: any,
  clientId: string,
  employeeKey: string,
  documents: any[]
) {
  if (!Array.isArray(documents) || documents.length === 0) return [];
 
  const bucketName = 'employee_profile_documents';
  const now = new Date().toISOString();
  const processedDocuments: any[] = [];
 
  for (const doc of documents) {
    if (!doc || !doc.key) continue;
 
    const normalizedDoc = {
      key: doc.key,
      fileName: doc.fileName || 'document',
      uploadedAt: doc.uploadedAt || now,
    } as any;
 
    const fileData = typeof doc.fileData === 'string' ? doc.fileData : '';
    if (!fileData) {
      const existingPath =
        doc.filePath || doc.file_path || doc.storagePath || doc.storage_path || undefined;
      processedDocuments.push({
        ...normalizedDoc,
        ...(existingPath ? { filePath: existingPath } : {}),
      });
      continue;
    }
 
    let bytes: Uint8Array;
    try {
      const binary = atob(fileData);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } catch (error) {
      console.error('Invalid base64 document payload:', error);
      throw new Error(`Invalid file data for ${doc.key}`);
    }
 
    const safeFileName = sanitizeFilename(String(doc.fileName || 'document'));
    const storagePath = `${clientId}/${employeeKey}/${doc.key}/${Date.now()}_${safeFileName}`;
 
    const { error: uploadError } = await supabaseClient.storage
      .from(bucketName)
      .upload(storagePath, bytes, {
        upsert: false,
        contentType: doc.contentType || 'application/octet-stream',
      });
 
    if (uploadError) {
      console.error(`Failed to upload ${doc.key}:`, uploadError);
      throw new Error(`Failed to upload ${doc.key}`);
    }
 
    processedDocuments.push({
      ...normalizedDoc,
      filePath: storagePath,
    });
  }
 
  // Store only the compact shape in employees.documents and keep one row per doc key.
  const byKey = new Map<string, { key: string; fileName: string; filePath?: string; uploadedAt: string }>();
  for (const doc of processedDocuments) {
    const key = String(doc?.key || '').trim();
    if (!key) continue;
    const fileName = String(doc?.fileName || 'document').trim() || 'document';
    const filePath = (doc?.filePath || doc?.file_path || '').trim() || undefined;
    const uploadedAt = String(doc?.uploadedAt || now);
 
    byKey.set(key, {
      key,
      fileName,
      ...(filePath ? { filePath } : {}),
      uploadedAt,
    });
  }
 
  return Array.from(byKey.values());
}
 
async function handleBulkImport(supabaseClient: any, employees: any[], clientId: string) {
  console.log("Processing bulk import for", employees?.length, "employees with clientId:", clientId);
  
  if (!Array.isArray(employees) || employees.length === 0) {
    return new Response(
      JSON.stringify({
        success: false,
        error: "Employees array is required and must not be empty",
      }),
      {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
 
  // Collect non-empty emails and employee IDs for duplicate checks
  const emails = employees
    .map(e => e.email?.toLowerCase())
    .filter((email: string | undefined) => !!email);
  const employeeIds = employees
    .map(e => e.employeeId)
    .filter((id: string | undefined) => !!id);
 
  let existingEmployees: any[] = [];
  let fetchError: any = null;

  try {
    const [emailResult, employeeIdResult] = await Promise.all([
      emails.length
        ? supabaseClient
            .from("employees")
            .select("email, employee_id")
            .eq("client_id", clientId)
            .in("email", emails)
        : Promise.resolve({ data: [], error: null }),

      employeeIds.length
        ? supabaseClient
            .from("employees")
            .select("email, employee_id")
            .eq("client_id", clientId)
            .in("employee_id", employeeIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (emailResult.error) throw emailResult.error;
    if (employeeIdResult.error) throw employeeIdResult.error;

    const uniqueEmployees = new Map();

    [...(emailResult.data || []), ...(employeeIdResult.data || [])].forEach(
      (emp) => {
        uniqueEmployees.set(`${emp.email}-${emp.employee_id}`, emp);
      }
    );

    existingEmployees = [...uniqueEmployees.values()];
  } catch (error) {
    fetchError = error;
  }

  if (fetchError) {
    console.error("Duplicate check failed:", fetchError);
    return new Response(
      JSON.stringify({
        success: false,
        error: "Failed to check existing employees",
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
 
  const existingEmailSet = new Set(
    (existingEmployees || []).map(e => e.email?.toLowerCase())
  );
  const existingIdSet = new Set(
    (existingEmployees || []).map(e => e.employee_id)
  );
 
  const insertPayload: any[] = [];
  const errors: string[] = [];
 
  for (const emp of employees) {
    // Employee ID is required; email is optional
    if (!emp.employeeId) {
      errors.push("Missing employeeId");
      continue;
    }
 
    // Map employee_type and department only when explicitly provided (omit or empty = null)
    const hasEmpType = emp.employeeType !== undefined && emp.employeeType !== null && String(emp.employeeType).trim() !== '';
    const hasDept = emp.department !== undefined && emp.department !== null && String(emp.department).trim() !== '';
    const employeeTypeId = hasEmpType ? await getEmployeeTypeId(supabaseClient, emp.employeeType) : null;
    const departmentId = hasDept ? await getDepartmentId(supabaseClient, emp.department) : null;
    insertPayload.push({
      employee_id: emp.employeeId,
      first_name: emp.firstName,
      last_name: emp.lastName || null,
      email: emp.email || null,
      employee_type: employeeTypeId,
      department: departmentId,
      designation: emp.designation || null,
      joining_date: emp.joiningDate,
      phone: emp.phone || null,
      status: true,
      client_id: clientId,
      user_id: emp.user_id || null,
      is_super_admin: emp.is_super_admin || false,
      is_cpd_involved: emp.is_cpd_involved === true,
      documents: Array.isArray(emp.documents) ? emp.documents : [],
    });
  }
  
  let insertedEmployees: any[] = [];
 
  if (insertPayload.length > 0) {
    const { data, error: insertError } = await supabaseClient
      .from("employees")
      .insert(insertPayload)
      .select("id, employee_id");
 
    if (insertError) {
      console.error("Insert failed:", insertError);
      return new Response(
        JSON.stringify({
          success: false,
          error: "Failed to insert employees",
        }),
        {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }
 
    insertedEmployees = data || [];
  }
 
  for (let i = 0; i < insertedEmployees.length; i++) {
    const emp = employees[i];
    const employeeId = insertedEmployees[i]?.id;
 
    if (!employeeId) continue;
 
    await insertEmployeePersonalDetails(supabaseClient, employeeId, clientId, emp);
    await insertEmployeeOtherDetails(supabaseClient, employeeId, clientId, emp);
 
    if (Array.isArray(emp.moduleAccessPayload)) {
      await handleEmployeeModuleAccess(supabaseClient, employeeId, emp.moduleAccessPayload);
    }
  }
 
 
  return new Response(
    JSON.stringify({
      success: true,
      received: employees.length,
      inserted: insertedEmployees.length,
      skipped: errors.length,
      errors,
    }),
    {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    }
  );
}

// Bulk pre-import duplicate check — used by the Import Employees "Verify" step
// to flag employee IDs / emails that already exist for this client, in one call.
async function handleCheckDuplicates(supabaseClient: any, requestData: any) {
  const { clientId, employeeIds, emails } = requestData;

  if (!clientId) {
    return new Response(
      JSON.stringify({ error: 'clientId is required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const validEmployeeIds = [...new Set(
    (Array.isArray(employeeIds) ? employeeIds : [])
      .filter((id: unknown): id is string => typeof id === 'string' && id.trim() !== '')
  )];
  const validEmails = [...new Set(
    (Array.isArray(emails) ? emails : [])
      .filter((email: unknown): email is string => typeof email === 'string' && email.trim() !== '')
      .map((email: string) => email.trim().toLowerCase())
  )];

  try {
    const [idResult, emailResult] = await Promise.all([
      validEmployeeIds.length
        ? supabaseClient.from('employees').select('employee_id').eq('client_id', clientId).in('employee_id', validEmployeeIds)
        : Promise.resolve({ data: [], error: null }),
      validEmails.length
        ? supabaseClient.from('employees').select('email').eq('client_id', clientId).in('email', validEmails)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (idResult.error) throw idResult.error;
    if (emailResult.error) throw emailResult.error;

    return new Response(
      JSON.stringify({
        success: true,
        duplicateEmployeeIds: (idResult.data || []).map((row: any) => row.employee_id),
        duplicateEmails: (emailResult.data || []).map((row: any) => (row.email || '').toLowerCase()),
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Error checking duplicates:', error);
    return new Response(
      JSON.stringify({ success: false, error: 'Failed to check duplicates' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
}

// Module access for one employee — mirrors the client-side getModuleAccessForUser
// logic (super admins get all enabled client modules; regular employees get
// their assigned employee_modules rows), used by the Edit User dialog.
async function handleGetModuleAccess(supabaseClient: any, requestData: any) {
  const { employeeId, clientId, isSuperAdmin } = requestData;

  if (!employeeId) {
    return new Response(
      JSON.stringify({ error: 'employeeId is required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  try {
    if (isSuperAdmin && clientId) {
      const { data, error } = await supabaseClient
        .from('client_modules')
        .select('module_id, modules(name)')
        .eq('client_id', clientId)
        .eq('enabled', true);

      if (error) throw error;

      const modules = (data || []).map((item: any) => ({
        name: item.modules?.name ?? 'Unknown',
        key: item.module_id,
        module_id: item.module_id,
        employeeId,
        enabled: true,
        level: { is_admin: true },
      }));

      return new Response(
        JSON.stringify({ success: true, modules }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const { data, error } = await supabaseClient
      .from('employee_modules')
      .select('*, modules(id, name)')
      .eq('employee_id', employeeId);

    if (error) throw error;

    const modules = (data || []).map((item: any) => {
      const levelObject = item.level && typeof item.level === 'object' && !Array.isArray(item.level) ? item.level : {};
      return {
        name: item.modules?.name || 'Unknown Module',
        key: item.module_id,
        module_id: item.module_id,
        employeeId,
        enabled: true,
        level: { is_admin: levelObject.is_admin ?? false },
      };
    });

    return new Response(
      JSON.stringify({ success: true, modules }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Error fetching module access:', error);
    return new Response(
      JSON.stringify({ success: false, error: 'Failed to fetch module access' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
}

async function handleGetEmployee(supabaseClient: any, requestData: any) {
  const { employeeId, clientId, requesterId, isAdmin } = requestData;

  if (!employeeId || !clientId) {
    return new Response(
      JSON.stringify({ error: 'employeeId and clientId are required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // Non-admin employees can only access their own profile in Employee Verification.
  if (isAdmin !== true && requesterId && requesterId !== employeeId) {
    return new Response(
      JSON.stringify({ error: 'Not authorized to view this employee' }),
      { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const { data, error } = await supabaseClient
    .from('employees')
    .select('*, employee_type:employee_type(id, type_name), department:employee_departments(id, department_name), personal_details:employee_personal_details(*), other_details:employee_other_details(*)')
    .eq('id', employeeId)
    .eq('client_id', clientId)
    .eq('is_secondary_super_admin', false) // Secondary super admins are hidden from employee verification
    .maybeSingle();

  if (error) {
    console.error('Error fetching employee:', error);
    return new Response(
      JSON.stringify({ error: 'Failed to fetch employee' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  if (!data) {
    return new Response(
      JSON.stringify({ error: 'Employee not found' }),
      { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // #974: only the last 4 digits of Aadhaar/PAN ever leave the server
  const maskOther = (row: any) => row && ({
    ...row,
    aadhaar_number: maskDocNumber(row.aadhaar_number),
    pan_number: maskDocNumber(row.pan_number),
  });
  if (data.other_details) {
    data.other_details = Array.isArray(data.other_details)
      ? data.other_details.map(maskOther)
      : maskOther(data.other_details);
  }

  return new Response(
    JSON.stringify({ employee: data }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

// Mirrors src/hooks/useEmployeeData.ts's fetchConfiguredModules exactly (same
// super-admin/employee-module-filtering/sort/default-dashboard-fallback logic)
// — this is the app's sidebar/module-access bootstrap, so it must stay in sync.
async function handleGetPermissions(supabaseClient: any, requestData: any) {
  const { employeeId, clientId } = requestData;

  if (!employeeId || !clientId) {
    return new Response(
      JSON.stringify({ error: 'employeeId and clientId are required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const { data: employeeData, error: employeeError } = await supabaseClient
    .from('employees')
    .select('is_super_admin')
    .eq('id', employeeId)
    .maybeSingle();

  if (employeeError) {
    return new Response(
      JSON.stringify({ error: employeeError.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  const isSuperAdmin = employeeData?.is_super_admin || false;

  const mapModule = (cm: any, accessLevel: any) => {
    const moduleObj = cm.modules;
    if (!moduleObj) return null;
    return {
      id: moduleObj.id,
      name: moduleObj.name,
      // Must match the module key derived during login to keep ModuleGuard working.
      key: moduleObj.name.toLowerCase().replace(/\s+/g, '_'),
      icon: moduleObj.icon || '',
      level: moduleObj.level,
      enabled: true,
      accessLevel: accessLevel || {},
      order: moduleObj.order || 999,
      url: moduleObj.url || `/${moduleObj.name.toLowerCase().replace(/\s+/g, '-')}`,
    };
  };

  let configuredModules: any[] = [];

  const { data: clientModules, error: clientModulesError } = await supabaseClient
    .from('client_modules')
    .select('id, module_id, enabled, access_level, modules(id, name, icon, level, order, url)')
    .eq('client_id', clientId)
    .eq('enabled', true);

  if (clientModulesError) {
    return new Response(
      JSON.stringify({ error: clientModulesError.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  if (isSuperAdmin) {
    configuredModules = (clientModules ?? [])
      .map((cm: any) => mapModule(cm, cm.access_level))
      .filter(Boolean);
  } else {
    const { data: employeeModules, error: employeeModulesError } = await supabaseClient
      .from('employee_modules')
      .select('module_id, level')
      .eq('employee_id', employeeId);

    if (employeeModulesError) {
      return new Response(
        JSON.stringify({ error: employeeModulesError.message }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const employeeModuleMap = new Map();
    (employeeModules ?? []).forEach((em: any) => employeeModuleMap.set(em.module_id, em.level));

    configuredModules = (clientModules ?? [])
      .map((cm: any) => {
        const moduleObj = cm.modules;
        if (!moduleObj) return null;

        const hasAccess = (employeeModules ?? []).some((em: any) => em.module_id === moduleObj.id) ||
          (employeeModules ?? []).length === 0;
        if (!hasAccess && (employeeModules ?? []).length > 0) return null;

        return mapModule(cm, employeeModuleMap.get(moduleObj.id) || cm.access_level);
      })
      .filter(Boolean);
  }

  configuredModules.sort((a: any, b: any) => {
    if (a.order === null || a.order === undefined) return 1;
    if (b.order === null || b.order === undefined) return -1;
    return a.order - b.order;
  });

  if (configuredModules.length === 0) {
    configuredModules = [{
      id: 'dashboard-default',
      name: 'Dashboard',
      key: 'dashboard',
      icon: 'LayoutDashboard',
      level: 'client',
      enabled: true,
      accessLevel: {},
      order: 1,
      url: '/dashboard',
    }];
  }

  return new Response(
    JSON.stringify({ isSuperAdmin, configuredModules }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

async function handleList(supabaseClient: any, requestData: any) {
  const clientId = requestData.clientId;
  const page = Math.max(1, Number(requestData.page || 1));
  const pageSize = Math.max(1, Number(requestData.pageSize || 10));
  const filters = requestData.filters || {};
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  // Non-admins can only view their own profile in Employee Verification.
  // Apply this restriction only when called from Employee Verification.
  const moduleContext = requestData.moduleContext;
  const employeeId = requestData.employeeId;
  const isAdmin = requestData.isAdmin === true;
  const scopeToSelf = moduleContext === 'employee_verification' && !isAdmin && !!employeeId;

  const toLabel = (value: string) =>
    value.split('_').filter(Boolean).map((p: string) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');

  const normalizeStatus = (status: string | null | undefined) => {
    if (!status) return 'pending';
    const n = status.toLowerCase();
    if (n === 'verified' || n === 'completed') return 'verified';
    if (n === 'failed' || n === 'rejected') return 'failed';
    if (n === 'in-progress') return 'in-progress';
    return 'pending';
  };

  // Drivers must have a verified Driving License before they can count as
  // "verified" — mirrors the badge rule in EmployeesList.tsx so that server-side
  // filtering/stats always agree with what the row itself displays.
  const normalizeTypeKey = (name: string | null | undefined) =>
    (name || '').toLowerCase().replace(/[\s_]+/g, '');

  // Accepts either an array of selected values or the legacy single scalar
  // ('all' or one id/status) so client and edge function can roll out independently.
  const toFilterList = (value: unknown): string[] => {
    if (Array.isArray(value)) return value.filter(Boolean) as string[];
    if (value && value !== 'all') return [value as string];
    return [];
  };

  const departmentIds = toFilterList(filters.departmentId);
  const documentTypeIds = toFilterList(filters.documentTypeId);
  const documentStatuses = toFilterList(filters.documentStatus);

  // === Pre-filters for document type and document status ===
  let docTypeEmpIds: string[] | null = null;
  let docStatusEmpIds: string[] | null = null;

  if (documentTypeIds.length > 0) {
    const { data: dtRows } = await supabaseClient
      .from('employee_documents')
      .select('employee_id')
      .in('document_type_id', documentTypeIds)
      .eq('is_delete', 0);
    docTypeEmpIds = [...new Set((dtRows || []).map((d: any) => d.employee_id).filter(Boolean))] as string[];
  }

  if (documentStatuses.length > 0) {
    const { data: allEmpRows } = await supabaseClient
      .from('employees')
      .select('id, department:employee_departments(department_name)')
      .eq('client_id', clientId)
      .eq('status', true);
    const allClientEmpIds: string[] = (allEmpRows || []).map((e: any) => e.id);
    const departmentByEmp = new Map<string, string>();
    (allEmpRows || []).forEach((e: any) => {
      departmentByEmp.set(e.id, (e.department?.department_name || '').toLowerCase());
    });

    if (allClientEmpIds.length > 0) {
      const { data: allDocs } = await supabaseClient
        .from('employee_documents')
        .select('employee_id, verification_status, document_type:document_type_id(name)')
        .in('employee_id', allClientEmpIds)
        .eq('is_delete', 0);

      const statusByEmp = new Map<string, string[]>();
      const licenseVerifiedByEmp = new Set<string>();
      (allDocs || []).forEach((doc: any) => {
        if (!statusByEmp.has(doc.employee_id)) statusByEmp.set(doc.employee_id, []);
        const status = doc.verification_status || 'pending';
        statusByEmp.get(doc.employee_id)!.push(status);
        if (normalizeTypeKey(doc?.document_type?.name) === 'drivinglicense' &&
          (status === 'verified' || status === 'completed')) {
          licenseVerifiedByEmp.add(doc.employee_id);
        }
      });

      docStatusEmpIds = [];
      const requestedStatuses = new Set(documentStatuses);
      allClientEmpIds.forEach((empId: string) => {
        const statuses = statusByEmp.get(empId) || [];
        const hasFailed = statuses.some((s: string) => s === 'failed' || s === 'rejected');
        const hasPending = statuses.some((s: string) => s === 'pending' || s === 'in-progress');
        const hasVerified = statuses.some((s: string) => s === 'verified' || s === 'completed');
        const hasAny = statuses.length > 0;
        const isDriver = departmentByEmp.get(empId) === 'driver';
        const driverForcesPending = hasAny && isDriver && !licenseVerifiedByEmp.has(empId) && !hasFailed && !hasPending;
        const effectivePending = hasPending || driverForcesPending;
        const matches =
          (requestedStatuses.has('failed') && hasFailed) ||
          (requestedStatuses.has('no-documents') && !hasAny) ||
          (requestedStatuses.has('pending') && !hasFailed && effectivePending) ||
          (requestedStatuses.has('verified') && !hasFailed && !effectivePending && hasVerified);
        if (matches) docStatusEmpIds!.push(empId);
      });
    } else {
      docStatusEmpIds = [];
    }
  }

  // === Build main paginated query ===
  let query = supabaseClient
    .from('employees')
    .select('*, employee_type:employee_type(id, type_name), department:employee_departments(id, department_name), personal_details:employee_personal_details(*), other_details:employee_other_details(*)', { count: 'exact' })
    .eq('client_id', clientId)
    .eq('is_secondary_super_admin', false);

  if (scopeToSelf) query = query.eq('id', employeeId);

  // Employee Verification never sends `status` and expects active-only (existing
  // behaviour). User Management sends it explicitly and expects 'all' to include
  // both active and inactive employees.
  if (!filters.status || filters.status === 'active') {
    query = query.eq('status', true);
  } else if (filters.status === 'inactive') {
    query = query.eq('status', false);
  }

  if (departmentIds.length > 0) {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validDepartmentIds = departmentIds.filter((id: string) => uuidRegex.test(id));
    if (validDepartmentIds.length > 0) {
      query = query.in('department', validDepartmentIds);
    }
  }

  if (filters.joiningDateFrom) {
    query = query.gte('joining_date', filters.joiningDateFrom);
  }

  if (filters.joiningDateTo) {
    query = query.lte('joining_date', filters.joiningDateTo);
  }

  if (filters.search && String(filters.search).trim()) {
    const term = String(filters.search).trim().replace(/[%_]/g, '');
    query = query.or(`first_name.ilike.%${term}%,last_name.ilike.%${term}%,email.ilike.%${term}%,employee_id.ilike.%${term}%`);
  }

  const emptyOk = { employees: [], total: 0, stats: null };
  if (docTypeEmpIds !== null) {
    if (docTypeEmpIds.length === 0) return new Response(JSON.stringify(emptyOk), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    query = query.in('id', docTypeEmpIds);
  }
  if (docStatusEmpIds !== null) {
    if (docStatusEmpIds.length === 0) return new Response(JSON.stringify(emptyOk), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    query = query.in('id', docStatusEmpIds);
  }

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .range(from, to);

  if (error) {
    console.error("Error listing employees:", error);
    return new Response(
      JSON.stringify({ error: "Failed to fetch employees" }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }

  const employees = data || [];
  const employeeIds: string[] = employees.map((e: any) => e.id).filter(Boolean);

  // === Fetch documents for current page ===
  const documentsByEmployee = new Map<string, any[]>();
  if (employeeIds.length > 0) {
    const { data: documentsData, error: documentsError } = await supabaseClient
      .from('employee_documents')
      .select('id, employee_id, verification_status, params, document_type_id, personal_info, document_type:document_type_id(name)')
      .in('employee_id', employeeIds)
      .eq('is_delete', 0);

    if (!documentsError) {
      (documentsData || []).forEach((doc: any) => {
        const empId = doc.employee_id;
        if (!empId) return;
        const typeName = doc?.document_type?.name;
        const selected = doc?.params?.selected;
        const displayName = toLabel(typeName || selected || 'document');
        const docs = documentsByEmployee.get(empId) || [];
        docs.push({
          id: doc.id,
          documentTypeId: doc.document_type_id || '',
          documentTypeName: displayName,
          verificationStatus: normalizeStatus(doc.verification_status),
          personalInfo: doc.personal_info || null,
        });
        documentsByEmployee.set(empId, docs);
      });
    } else {
      console.error("Error listing employee document summaries:", documentsError);
    }
  }

  // === Global stats (employee verification counts) — only when requested ===
  // Requested on initial page load (includeStats: true) to populate the header counters.
  // Subsequent pagination/filter calls skip this to avoid redundant queries.
  let globalStats: { totalEmployees: number; verifiedEmployees: number; unverifiedEmployees: number; noDocumentsEmployees: number } | null = null;
  if (requestData.includeStats === true) {
    try {
      let totalActiveQuery = supabaseClient
        .from('employees')
        .select('id', { count: 'exact', head: true })
        .eq('client_id', clientId)
        .eq('status', true)
        .eq('is_secondary_super_admin', false);
      if (scopeToSelf) totalActiveQuery = totalActiveQuery.eq('id', employeeId);
      const { count: totalActive } = await totalActiveQuery;

      let allEmpForStatsQuery = supabaseClient
        .from('employees')
        .select('id, department:employee_departments(department_name)')
        .eq('client_id', clientId)
        .eq('status', true)
        .eq('is_secondary_super_admin', false);
      if (scopeToSelf) allEmpForStatsQuery = allEmpForStatsQuery.eq('id', employeeId);
      const { data: allEmpForStats } = await allEmpForStatsQuery;

      const allEmpIdsForStats: string[] = (allEmpForStats || []).map((e: any) => e.id);
      const departmentByEmpForStats = new Map<string, string>();
      (allEmpForStats || []).forEach((e: any) => {
        departmentByEmpForStats.set(e.id, (e.department?.department_name || '').toLowerCase());
      });
      let verifiedCount = 0;
      let unverifiedCount = 0;
      let noDocumentsCount = allEmpIdsForStats.length;

      if (allEmpIdsForStats.length > 0) {
        const { data: allDocsForStats } = await supabaseClient
          .from('employee_documents')
          .select('employee_id, verification_status, document_type:document_type_id(name)')
          .in('employee_id', allEmpIdsForStats)
          .eq('is_delete', 0);

        const docsByEmpForStats = new Map<string, string[]>();
        const licenseVerifiedForStats = new Set<string>();
        (allDocsForStats || []).forEach((d: any) => {
          if (!docsByEmpForStats.has(d.employee_id)) docsByEmpForStats.set(d.employee_id, []);
          const status = d.verification_status || 'pending';
          docsByEmpForStats.get(d.employee_id)!.push(status);
          if (normalizeTypeKey(d?.document_type?.name) === 'drivinglicense' &&
            (status === 'verified' || status === 'completed')) {
            licenseVerifiedForStats.add(d.employee_id);
          }
        });

        // "Unverified" here means "not fully verified" — it covers both failed
        // and pending documents, unlike the "documentStatus" list filter above
        // which keeps Failed and Pending as separate dropdown options.
        docsByEmpForStats.forEach((statuses, empId) => {
          const hasFailed = statuses.some((s: string) => s === 'failed' || s === 'rejected');
          const hasPending = statuses.some((s: string) => s === 'pending' || s === 'in-progress');
          const hasVerified = statuses.some((s: string) => s === 'verified' || s === 'completed');
          const isDriver = departmentByEmpForStats.get(empId) === 'driver';
          const driverForcesPending = isDriver && !licenseVerifiedForStats.has(empId) && !hasFailed && !hasPending;
          const effectivePending = hasPending || driverForcesPending;
          if (!hasFailed && !effectivePending && hasVerified) verifiedCount++;
          else if (hasFailed || effectivePending) unverifiedCount++;
        });
        noDocumentsCount = allEmpIdsForStats.length - docsByEmpForStats.size;
      }

      const totalEmployees = totalActive || 0;
      globalStats = {
        totalEmployees,
        verifiedEmployees: verifiedCount,
        unverifiedEmployees: unverifiedCount,
        noDocumentsEmployees: noDocumentsCount,
      };
    } catch (statsErr) {
      console.error("Error computing global stats:", statsErr);
    }
  }

  // === Compose final response ===
  // personal_details/other_details come back from the join as snake_case rows
  // (or null if none exist yet) — map them into the camelCase shape the
  // frontend forms/list read (personalDetails.gender, etc.), same shape
  // handleGetEmployee and handleUpdate already use.
  const employeesWithData = employees.map((employee: any) => {
    const personal = employee.personal_details || {};
    const other = employee.other_details || {};
    return {
      ...employee,
      documentSummaries: documentsByEmployee.get(employee.id) || [],
      personalDetails: {
        middleName: personal.middle_name || '',
        fatherName: personal.father_name || '',
        gender: personal.gender || '',
        dob: personal.dob || '',
        religion: personal.religion || '',
        nationality: personal.nationality || '',
        bloodGroup: personal.blood_group || '',
        residenceAddress: personal.residence_address || '',
        experience: personal.experience || '',
        qualification: personal.qualification || '',
      },
      professionalOtherDetails: {
        // #974: only the last 4 digits ever leave the server
        aadharNo: maskDocNumber(other.aadhaar_number) || '',
        panNo: maskDocNumber(other.pan_number) || '',
        esiNo: other.esi_number || '',
        pfNo: other.pf_number || '',
        exitDate: other.exit_date || '',
        biometricUserId: other.biometric_user_id || '',
      },
    };
  });

  return new Response(
    JSON.stringify({ employees: employeesWithData, total: count || 0, stats: globalStats }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

// Look up an employee by their human-readable employee_id field (e.g. "EMP001")
async function handleFindByEmployeeId(supabaseClient: any, requestData: any) {
  const { employeeId, clientId } = requestData;
  if (!employeeId) {
    return new Response(
      JSON.stringify({ error: 'employeeId is required' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  let query = supabaseClient
    .from('employees')
    .select('id, employee_id, first_name, last_name, status')
    .eq('employee_id', employeeId)
    .eq('is_secondary_super_admin', false);

  if (clientId) query = query.eq('client_id', clientId);

  const { data, error } = await query.maybeSingle();

  if (error) {
    return new Response(
      JSON.stringify({ error: 'Failed to query employee' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  return new Response(
    JSON.stringify({ found: !!data, employee: data || null }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

// Single call that returns both departments and employee types
async function handleGetReferenceData(supabaseClient: any) {
  const [depsResult, typesResult] = await Promise.all([
    supabaseClient.from('employee_departments').select('*').order('department_name', { ascending: true }),
    supabaseClient.from('employee_type').select('*').order('type_name', { ascending: true }),
  ]);

  if (depsResult.error) {
    console.error('Error fetching departments:', depsResult.error);
    return new Response(
      JSON.stringify({ error: 'Failed to fetch reference data' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
  if (typesResult.error) {
    console.error('Error fetching employee types:', typesResult.error);
    return new Response(
      JSON.stringify({ error: 'Failed to fetch reference data' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  return new Response(
    JSON.stringify({
      departments: depsResult.data || [],
      employeeTypes: typesResult.data || [],
    }),
    {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    }
  );
}

async function handleListDepartments(supabaseClient: any) {
  const { data, error } = await supabaseClient
    .from('employee_departments')
    .select('*')
    .order('department_name', { ascending: true });

  if (error) {
    console.error("Error listing employee_departments:", error);
    return new Response(
      JSON.stringify({ error: "Failed to fetch departments" }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }

  return new Response(
    JSON.stringify({ departments: data || [] }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

async function handleListEmployeeTypes(supabaseClient: any) {
  const { data, error } = await supabaseClient
    .from('employee_type')
    .select('*')
    .order('type_name', { ascending: true });

  if (error) {
    console.error('Error listing employee types:', error);
    return new Response(
      JSON.stringify({ error: 'Failed to fetch employee types' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  return new Response(
    JSON.stringify({ employeeTypes: data || [] }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

async function handleCreate(supabaseClient: any, employee: any) {
  const clientId = employee.clientId || employee.client_id;
  
  console.log("Creating employee with clientId:", clientId);
  
  // Check for duplicate email within the same client (only if email is provided)
  if (employee.email) {
    console.log("Checking for existing email", employee.email, "for client", clientId);
    const { data: existingEmailEmployee, error: emailCheckError } = await supabaseClient
      .from('employees')
      .select('id')
      .eq('email', employee.email)
      .eq('client_id', clientId)
      .maybeSingle();
 
    if (emailCheckError) {
      console.error("Error checking for existing employee email:", emailCheckError);
      return new Response(
        JSON.stringify({ error: "Error checking for existing employee email" }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
 
    console.log("Email", employee.email, "exists for client", clientId + ":", !!existingEmailEmployee);
 
    if (existingEmailEmployee) {
      const errorMessage = `An employee with email ${employee.email} already exists for this client.`;
      return new Response(
        JSON.stringify({
          error: errorMessage,
          code: "DUPLICATE_EMAIL"
        }),
        {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
  }
 
  // Check for duplicate Employee ID within the same client
  console.log("Checking for existing employee ID", employee.employeeId, "for client", clientId);
  const { data: existingEmployeeIdEmployee, error: employeeIdCheckError } = await supabaseClient
    .from('employees')
    .select('id')
    .eq('employee_id', employee.employeeId)
    .eq('client_id', clientId)
    .maybeSingle();
 
  if (employeeIdCheckError) {
    console.error("Error checking for existing employee ID:", employeeIdCheckError);
    return new Response(
      JSON.stringify({ error: "Error checking for existing employee ID" }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
 
  console.log("Employee ID", employee.employeeId, "exists for client", clientId + ":", !!existingEmployeeIdEmployee);
 
  if (existingEmployeeIdEmployee) {
    const errorMessage = `An employee with Employee ID ${employee.employeeId} already exists for this client.`;
    return new Response(
      JSON.stringify({
        error: errorMessage,
        code: "DUPLICATE_EMPLOYEE_ID"
      }),
      {
        status: 409,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
 
  // Map employee_type and department only when explicitly provided (omit or empty = null)
  const hasEmployeeType = employee.employeeType !== undefined && employee.employeeType !== null && String(employee.employeeType).trim() !== '';
  const hasDepartment = employee.department !== undefined && employee.department !== null && String(employee.department).trim() !== '';
  const employeeTypeId = hasEmployeeType ? await getEmployeeTypeId(supabaseClient, employee.employeeType) : null;
  const departmentId = hasDepartment ? await getDepartmentId(supabaseClient, employee.department) : null;
  const processedDocuments = await uploadEmployeeProfileDocuments(
    supabaseClient,
    clientId,
    employee.employeeId || employee.id,
    Array.isArray(employee.documents) ? employee.documents : []
  );
 
  // Create employee record
  const employeeData = {
    employee_id: employee.employeeId,
    first_name: employee.firstName,
    last_name: employee.lastName,
    email: employee.email || null,
    phone: employee.phone || null,
    designation: employee.designation || null,
    employee_type: employeeTypeId,
    department: departmentId,
    joining_date: employee.joiningDate,
    status: true,
    client_id: clientId,
    user_id: employee.user_id || null,
    is_super_admin: employee.is_super_admin || false,
    is_cpd_involved: employee.is_cpd_involved === true,
    documents: processedDocuments
  };
 
  console.log("Creating employee with data:", employeeData);
 
  const { data: newEmployee, error: createError } = await supabaseClient
    .from('employees')
    .insert(employeeData)
    .select('*')
    .single();
 
  if (createError) {
    console.error("Error creating employee:", createError);
    
    // Handle database-level constraint violations
    if (createError.message.includes('duplicate') && createError.message.includes('email')) {
      const errorMessage = `An employee with email ${employee.email} already exists for this client.`;
      return new Response(
        JSON.stringify({
          error: errorMessage,
          code: "DUPLICATE_EMAIL"
        }),
        {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
    
    if (createError.message.includes('duplicate') && createError.message.includes('employee_id')) {
      const errorMessage = `An employee with Employee ID ${employee.employeeId} already exists for this client.`;
      return new Response(
        JSON.stringify({
          error: errorMessage,
          code: "DUPLICATE_EMPLOYEE_ID"
        }),
        {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
    
    return new Response(
      JSON.stringify({ error: "Failed to create employee" }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
 
  console.log("Employee created successfully:", newEmployee);
 
  await insertEmployeePersonalDetails(supabaseClient, newEmployee.id, clientId, employee);
  await insertEmployeeOtherDetails(supabaseClient, newEmployee.id, clientId, employee);
 
  // Handle module access if provided
  if (employee.moduleAccessPayload && Array.isArray(employee.moduleAccessPayload)) {
    await handleEmployeeModuleAccess(supabaseClient, newEmployee.id, employee.moduleAccessPayload);
  }
 
  return new Response(
    JSON.stringify({ data: newEmployee }),
    {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    }
  );
}
 
async function handleUpdate(supabaseClient: any, employee: any) {
  const clientId = employee.clientId || employee.client_id;
  
  console.log("Updating employee with ID:", employee.id, "clientId:", clientId);
 
  // Check for duplicate email within the same client (excluding current employee, only if email is provided)
  if (employee.email) {
    console.log("Checking for existing email", employee.email, "for client", clientId);
    const { data: existingEmailEmployee, error: emailCheckError } = await supabaseClient
      .from('employees')
      .select('id')
      .eq('email', employee.email)
      .eq('client_id', clientId)
      .neq('id', employee.id)
      .maybeSingle();
 
    if (emailCheckError) {
      console.error("Error checking for existing employee email:", emailCheckError);
      return new Response(
        JSON.stringify({ error: "Error checking for existing employee email" }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
 
    console.log("Email", employee.email, "exists for client", clientId + ":", !!existingEmailEmployee);
 
    if (existingEmailEmployee) {
      const errorMessage = `An employee with email ${employee.email} already exists for this client.`;
      return new Response(
        JSON.stringify({
          error: errorMessage,
          code: "DUPLICATE_EMAIL"
        }),
        {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
  }
 
  // Check for duplicate Employee ID within the same client (excluding current employee)
  if (employee.employeeId) {
    console.log("Checking for existing employee ID", employee.employeeId, "for client", clientId);
    const { data: existingEmployeeIdEmployee, error: employeeIdCheckError } = await supabaseClient
      .from('employees')
      .select('id')
      .eq('employee_id', employee.employeeId)
      .eq('client_id', clientId)
      .neq('id', employee.id)
      .maybeSingle();
 
    if (employeeIdCheckError) {
      console.error("Error checking for existing employee ID:", employeeIdCheckError);
      return new Response(
        JSON.stringify({ error: "Error checking for existing employee ID" }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
 
    console.log("Employee ID", employee.employeeId, "exists for client", clientId + ":", !!existingEmployeeIdEmployee);
 
    if (existingEmployeeIdEmployee) {
      const errorMessage = `An employee with Employee ID ${employee.employeeId} already exists for this client.`;
      return new Response(
        JSON.stringify({
          error: errorMessage,
          code: "DUPLICATE_EMPLOYEE_ID"
        }),
        {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
  }
 
  // Map employee_type and department only when explicitly provided (omit or empty = null)
  const hasEmployeeType = employee.employeeType !== undefined && employee.employeeType !== null && String(employee.employeeType).trim() !== '';
  const hasDepartment = employee.department !== undefined && employee.department !== null && String(employee.department).trim() !== '';
  const employeeTypeId = hasEmployeeType ? await getEmployeeTypeId(supabaseClient, employee.employeeType) : null;
  const departmentId = hasDepartment ? await getDepartmentId(supabaseClient, employee.department) : null;
  const processedDocuments = await uploadEmployeeProfileDocuments(
    supabaseClient,
    clientId,
    employee.employeeId || employee.id,
    Array.isArray(employee.documents) ? employee.documents : []
  );
 
  // Update employee record (nullable employee_type and department)
  const updateData: any = {
    first_name: employee.firstName,
    last_name: employee.lastName,
    phone: employee.phone || null,
    designation: employee.designation || null,
    joining_date: employee.joiningDate,
    employee_type: employeeTypeId,
    department: departmentId
  };
  if (employee.email !== undefined) {
    updateData.email = employee.email || null;
  }
  if (employee.employeeId) {
    updateData.employee_id = employee.employeeId;
  }
  if (employee.is_cpd_involved !== undefined) {
    updateData.is_cpd_involved = employee.is_cpd_involved === true;
  }
  if (employee.documents !== undefined) {
    updateData.documents = processedDocuments;
  }
 
  console.log("Update data:", updateData);
 
  const { data: updatedEmployee, error: updateError } = await supabaseClient
    .from('employees')
    .update(updateData)
    .eq('id', employee.id)
    .select('*')
    .single();
 
  if (updateError) {
    console.error("Error updating employee:", updateError);
    
    // Handle database-level constraint violations
    if (updateError.message.includes('duplicate') && updateError.message.includes('email')) {
      const errorMessage = `An employee with email ${employee.email} already exists for this client.`;
      return new Response(
        JSON.stringify({
          error: errorMessage,
          code: "DUPLICATE_EMAIL"
        }),
        {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
    
    if (updateError.message.includes('duplicate') && updateError.message.includes('employee_id')) {
      const errorMessage = `An employee with Employee ID ${employee.employeeId} already exists for this client.`;
      return new Response(
        JSON.stringify({
          error: errorMessage,
          code: "DUPLICATE_EMPLOYEE_ID"
        }),
        {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      );
    }
    
    return new Response(
      JSON.stringify({ error: "Failed to update employee" }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
 
  console.log("Employee updated successfully:", updatedEmployee);
 
  await insertEmployeePersonalDetails(supabaseClient, employee.id, clientId, employee);
  await insertEmployeeOtherDetails(supabaseClient, employee.id, clientId, employee);
 
  // Handle module access update if provided
  if (employee.moduleAccessPayload !== undefined) {
    await handleEmployeeModuleAccess(supabaseClient, employee.id, employee.moduleAccessPayload);
  } else {
    console.log("No moduleAccessPayload provided, skipping module update");
  }
 
  return new Response(
    JSON.stringify({ data: updatedEmployee }),
    {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    }
  );
}
async function handleEmployeeModuleAccess(supabaseClient: any, employeeId: string, moduleAccessPayload: any[]) {
  try {
    // First, delete all existing module access for this employee
    console.log("Deleting all module access for employee:", employeeId);
    const { error: deleteError } = await supabaseClient
      .from('employee_modules')
      .delete()
      .eq('employee_id', employeeId);
 
    if (deleteError) {
      console.error("Error deleting existing module access:", deleteError);
      return;
    }
 
    console.log("Successfully deleted all module access for employee:", employeeId);
 
    if (moduleAccessPayload && moduleAccessPayload.length > 0) {
      const moduleEntries = moduleAccessPayload
        .filter(moduleAccess => !!moduleAccess.module_id)
        .map(moduleAccess => {
          let isAdmin = false;
 
          if (moduleAccess.level?.is_admin === true) {
            isAdmin = true;
          }
          
          const moduleId = moduleAccess.module_id;
 
          if (!moduleId) {
            console.error("Module entry missing module_id:", moduleAccess);
            return null;
          }
 
          return {
            employee_id: employeeId,
            module_id: moduleId,
            level: { is_admin: isAdmin }
          };
        })
        .filter(entry => entry !== null);
 
    console.log("Adding module entries:", moduleEntries);
 
      if (moduleEntries.length > 0) {
        const { error: insertError } = await supabaseClient
          .from('employee_modules')
          .insert(moduleEntries);
 
        if (insertError) {
          console.error("Error inserting module entries:", insertError);
          return;
        }
 
        console.log("Successfully added module access for employee:", employeeId);
      } else {
        console.log("No enabled modules to add for employee:", employeeId);
      }
    } else {
      console.log("No module access payload or empty array provided for employee:", employeeId);
    }
  } catch (error) {
    console.error("Error updating module access:", error);
  }
}
 
async function handleDelete(supabaseClient: any, employeeId: string) {
  console.log("Deleting employee with ID:", employeeId);
 
  // First, delete all module permissions for this employee
  const { error: moduleError } = await supabaseClient
    .from('employee_modules')
    .delete()
    .eq('employee_id', employeeId);
 
  if (moduleError) {
    console.error("Error deleting employee module permissions:", moduleError);
  }
 
  // Then delete the employee
  const { error: deleteError } = await supabaseClient
    .from('employees')
    .delete()
    .eq('id', employeeId);
 
  if (deleteError) {
    console.error("Error deleting employee:", deleteError);
    return new Response(
      JSON.stringify({ error: "Failed to delete employee" }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
 
  return new Response(
    JSON.stringify({ success: true }),
    {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    }
  );
}
 
async function handleDeactivate(supabaseClient: any, employeeId: string) {
  console.log("Deactivating employee with ID:", employeeId);
 
  const { data: deactivatedEmployee, error: deactivateError } = await supabaseClient
    .from('employees')
    .update({ status: false })
    .eq('id', employeeId)
    .select('*')
    .single();
 
  if (deactivateError) {
    console.error("Error deactivating employee:", deactivateError);
    return new Response(
      JSON.stringify({ error: "Failed to deactivate employee" }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
 
  // Clear all module permissions for deactivated employee
  const { error: moduleError } = await supabaseClient
    .from('employee_modules')
    .delete()
    .eq('employee_id', employeeId);
 
  if (moduleError) {
    console.error("Error removing module permissions:", moduleError);
  }
 
  return new Response(
    JSON.stringify({ data: deactivatedEmployee }),
    {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    }
  );
}
 
async function handleReactivate(supabaseClient: any, employeeId: string) {
  console.log("Reactivating employee with ID:", employeeId);
 
  const { data: reactivatedEmployee, error: reactivateError } = await supabaseClient
    .from('employees')
    .update({ status: true })
    .eq('id', employeeId)
    .select('*')
    .single();
 
  if (reactivateError) {
    console.error("Error reactivating employee:", reactivateError);
    return new Response(
      JSON.stringify({ error: "Failed to reactivate employee" }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    );
  }
 
  return new Response(
    JSON.stringify({ data: reactivatedEmployee }),
    {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    }
  );
}
 