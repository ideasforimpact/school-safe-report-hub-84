import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.0.0";
import { validateIPWhitelist } from '../_shared/safe-school/ipValidator.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, path, id, client-id",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
};

const supabaseClient = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
);

interface RequestBody {
  client_id?: string;
  page?: number;
  search?: string;
  status?: string;
  created_by?: string;
  assigned_to?: string;
  target_date_from?: string | null;
  target_date_to?: string | null;
  assessment_id_url?: string | null;
  is_admin?: boolean;
  employee_id?: string | null;
  include_meta?: boolean;
  assessment_id?: string;
  client_type_id?: string;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders, status: 204 });
  }
  try {
    const path = req.headers.get("path") || "list";
    let body: RequestBody = {};
    if (req.method !== "GET" && req.method !== "OPTIONS") {
      body = await req.json();
    }
    const clientIdForValidation = body.client_id || req.headers.get("client-id") || "";
    if (clientIdForValidation) {
      const url = new URL(req.url);
      const ipValidation = await validateIPWhitelist(supabaseClient, req, clientIdForValidation, url.pathname);
      if (!ipValidation.allowed) {
        return new Response(
          JSON.stringify({ error: 'IP_NOT_WHITELISTED', message: 'Access denied. Your IP address is not whitelisted.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }
    switch (path) {
      case "get":          return await handleGet(body);
      case "employees":    return await handleEmployees(body);
      case "names":        return await handleNames(body);
      case "audit-logs":   return await handleAuditLogs(body);
      case "templates":    return await handleTemplates(body);
      case "categories":   return await handleCategories();
      case "category":     return await handleCategoryById(body);
      case "create-form":  return await handleCreateForm(body);
      default:             return await handleList(body);
    }
  } catch (error) {
    console.error("Error processing request:", error);
    return new Response(
      JSON.stringify({ error: (error as Error).message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});

// ─── list ────────────────────────────────────────────────────────────────────

const PAGE_SIZE = 10;

interface PersonName {
  first_name: string;
  last_name: string;
}

interface CurrentAttempt {
  answers: unknown;
  score: number | null;
  is_reworked?: boolean;
}

interface AssessmentRow {
  id: string;
  assessment_id: string;
  name: string;
  status: string;
  target_completion_date: string | null;
  created_by: string;
  assigned_to: string;
  template_id: string;
  created_at: string;
  client_id: string;
  creator: PersonName | null;
  assignee: PersonName | null;
  template: { questions: unknown } | null;
  // Submission content (answers/score/is_reworked) lives on the current attempt
  current_attempt: CurrentAttempt | CurrentAttempt[] | null;
}

interface ListResponse {
  assessments: unknown[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  statusCounts?: {
    total: number;
    new: number;
    draft: number;
    submitted: number;
    completed: number;
  };
  creators?: { id: string; name: string }[];
  assignees?: { id: string; name: string }[];
}

async function handleList(body: RequestBody): Promise<Response> {
  const {
    client_id,
    page = 1,
    search = "",
    status = "all",
    created_by = "all",
    assigned_to = "all",
    target_date_from = null,
    target_date_to = null,
    assessment_id_url = null,
    is_admin = false,
    employee_id = null,
    include_meta = false,
  } = body;

  if (!client_id) {
    return new Response(
      JSON.stringify({ error: "client_id is required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const buildBaseQuery = () =>
    supabaseClient
      .from("assessments")
      .select(
        `id,assessment_id,name,status,target_completion_date,created_by,assigned_to,` +
        `template_id,created_at,client_id,` +
        `creator:employees!assessments_created_by_fkey(first_name,last_name),` +
        `assignee:employees!assessments_assigned_to_fkey(first_name,last_name),` +
        `template:assessment_templates(questions),` +
        `current_attempt:assessment_attempts!inner(answers,score,is_reworked)`,
        { count: 'exact' }
      )
      .eq("client_id", client_id)
      .eq("current_attempt.is_current", true);

  const applyFilters = (q: ReturnType<typeof buildBaseQuery>) => {
    if (!is_admin && employee_id) {
      q = q.or(`created_by.eq.${employee_id},assigned_to.eq.${employee_id}`);
    }
    if (assessment_id_url) {
      q = q.eq("id", assessment_id_url);
    } else if (search) {
      q = q.ilike("name", `%${search}%`);
    }
    if (status === "active") {
      // "Active" = Submitted (any date) + New/Draft not yet past their due date —
      // mirrors the overdue split in dashboard-stats/index.ts so this filter matches
      // the dashboard's "Active Assessments" count exactly (past-due New/Draft are
      // "Overdue" there, not "Active").
      const todayStr = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD
      q = q.or(
        `status.ilike.submitted,` +
        `and(status.ilike.new,or(target_completion_date.is.null,target_completion_date.gte.${todayStr})),` +
        `and(status.ilike.draft,or(target_completion_date.is.null,target_completion_date.gte.${todayStr}))`
      );
    } else if (status !== "all") {
      q = q.ilike("status", status);
    }
    if (created_by !== "all") q = q.eq("created_by", created_by);
    if (assigned_to !== "all") q = q.eq("assigned_to", assigned_to);
    if (target_date_from)     q = q.gte("target_completion_date", target_date_from);
    if (target_date_to)       q = q.lte("target_completion_date", target_date_to);
    return q;
  };

  const from = (page - 1) * PAGE_SIZE;
  const to = from + PAGE_SIZE - 1;

  let pageQuery = buildBaseQuery();

  pageQuery = applyFilters(pageQuery);
  pageQuery = pageQuery.order("created_at", { ascending: false }).range(from, to);

  const { data, error, count } = await pageQuery;

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const totalCount = count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const assessments = (data || []).map((a: AssessmentRow) => {
    // PostgREST embeds a to-many relation as an array even though the partial
    // unique index guarantees at most one is_current row per assessment.
    const currentAttempt = Array.isArray(a.current_attempt) ? a.current_attempt[0] : a.current_attempt;
    const { current_attempt, ...rest } = a;
    return {
      ...rest,
      answers: Array.isArray(currentAttempt?.answers) ? currentAttempt.answers : [],
      score: currentAttempt?.score ?? null,
      is_reworked: currentAttempt?.is_reworked ?? false,
      creator_name: a.creator ? `${a.creator.first_name} ${a.creator.last_name}` : 'Unknown',
      assignee_name: a.assignee ? `${a.assignee.first_name} ${a.assignee.last_name}` : 'Unassigned',
      template: a.template
        ? { questions: Array.isArray(a.template.questions) ? a.template.questions : [] }
        : undefined,
    };
  });

  const response: ListResponse = { assessments, totalCount, page, pageSize: PAGE_SIZE, totalPages };

  if (include_meta) {
    let statusQuery = supabaseClient
      .from("assessments")
      .select("status")
      .eq("client_id", client_id);
    if (!is_admin && employee_id) {
      statusQuery = statusQuery.or(`created_by.eq.${employee_id},assigned_to.eq.${employee_id}`);
    }
    const { data: allStatuses } = await statusQuery;
    const statuses: { status: string }[] = allStatuses || [];
    response.statusCounts = {
      total: statuses.length,
      new: statuses.filter((a) => a.status === 'New').length,
      draft: statuses.filter((a) => a.status === 'Draft').length,
      submitted: statuses.filter((a) => a.status === 'Submitted').length,
      completed: statuses.filter((a) => a.status === 'Completed').length,
    };

    let metaQuery = supabaseClient
      .from("assessments")
      .select(
        `created_by,assigned_to,` +
        `creator:employees!assessments_created_by_fkey(first_name,last_name),` +
        `assignee:employees!assessments_assigned_to_fkey(first_name,last_name)`
      )
      .eq("client_id", client_id);
    if (!is_admin && employee_id) {
      metaQuery = metaQuery.or(`created_by.eq.${employee_id},assigned_to.eq.${employee_id}`);
    }
    const { data: metaData } = await metaQuery;

    const creatorsMap = new Map<string, string>();
    const assigneesMap = new Map<string, string>();
    (metaData || []).forEach((a: { created_by: string; assigned_to: string; creator: PersonName | null; assignee: PersonName | null }) => {
      if (a.created_by && a.creator) {
        creatorsMap.set(a.created_by, `${a.creator.first_name} ${a.creator.last_name}`);
      }
      if (a.assigned_to && a.assignee) {
        assigneesMap.set(a.assigned_to, `${a.assignee.first_name} ${a.assignee.last_name}`);
      }
    });
    response.creators  = Array.from(creatorsMap.entries()).map(([id, name]) => ({ id, name }));
    response.assignees = Array.from(assigneesMap.entries()).map(([id, name]) => ({ id, name }));
  }

  return new Response(
    JSON.stringify(response),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ─── get ─────────────────────────────────────────────────────────────────────

async function handleGet(body: RequestBody): Promise<Response> {
  const { assessment_id, client_id } = body;

  if (!client_id || !assessment_id) {
    return new Response(
      JSON.stringify({ error: "client_id and assessment_id are required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const { data, error } = await supabaseClient
    .from("assessments")
    .select(
      `id,assessment_id,name,status,target_completion_date,created_at,` +
      `created_by,assigned_to,template_id,` +
      `creator:employees!assessments_created_by_fkey(first_name,last_name),` +
      `assignee:employees!assessments_assigned_to_fkey(first_name,last_name),` +
      `template:assessment_templates(id,title,description,questions,client_id),` +
      `current_attempt:assessment_attempts!inner(` +
        `score,answers,completed_on,closure_comments,closure_attachment,` +
        `is_reworked,rework_comments,rework_attachments,submit_comment,submit_attachment,` +
        `completed_by,completed_by_employee:employees!assessment_attempts_completed_by_fkey(first_name,last_name)` +
      `)`
    )
    .eq("assessment_id", assessment_id)
    .eq("client_id", client_id)
    .eq("current_attempt.is_current", true)
    .single();

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const rawAttempt = (data as { current_attempt?: unknown }).current_attempt;
  const currentAttempt = Array.isArray(rawAttempt) ? rawAttempt[0] : rawAttempt;
  const { current_attempt, ...assessmentRest } = data as Record<string, unknown>;
  const assessment = { ...assessmentRest, ...(currentAttempt as Record<string, unknown> | undefined) };

  return new Response(
    JSON.stringify({ assessment }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ─── employees ───────────────────────────────────────────────────────────────

async function handleEmployees(body: any): Promise<Response> {
  const { client_id } = body;

  if (!client_id) {
    return new Response(
      JSON.stringify({ error: "client_id is required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const { data, error } = await supabaseClient
    .from("employees")
    .select(`id,first_name,last_name,email,aadhar_verified_name,department,employee_departments:department(id,department_name)`)
    .eq("client_id", client_id)
    .eq("status", true)
    .eq("is_secondary_super_admin", false)
    .not("email", "is", null)
    .order("first_name");

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ employees: data || [] }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ─── names ───────────────────────────────────────────────────────────────────

async function handleNames(body: any): Promise<Response> {
  const { client_id } = body;

  if (!client_id) {
    return new Response(
      JSON.stringify({ error: "client_id is required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const { data, error } = await supabaseClient
    .from("assessments")
    .select("name")
    .eq("client_id", client_id);

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ names: (data || []).map((a: any) => a.name.toLowerCase()) }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ─── create-form (employees + names in one call) ─────────────────────────────

async function handleCreateForm(body: any): Promise<Response> {
  const { client_id } = body;

  if (!client_id) {
    return new Response(
      JSON.stringify({ error: "client_id is required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const [employeesResult, namesResult] = await Promise.all([
    supabaseClient
      .from("employees")
      .select(`id,first_name,last_name,email,aadhar_verified_name,department,employee_departments:department(id,department_name)`)
      .eq("client_id", client_id)
      .eq("status", true)
      .eq("is_secondary_super_admin", false)
      .not("email", "is", null)
      .order("first_name"),
    supabaseClient
      .from("assessments")
      .select("name")
      .eq("client_id", client_id),
  ]);

  if (employeesResult.error) {
    return new Response(
      JSON.stringify({ error: employeesResult.error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  if (namesResult.error) {
    return new Response(
      JSON.stringify({ error: namesResult.error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({
      employees: employeesResult.data || [],
      names: (namesResult.data || []).map((a: any) => a.name.toLowerCase()),
    }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ─── templates ───────────────────────────────────────────────────────────────

async function handleTemplates(body: RequestBody): Promise<Response> {
  const { client_id, client_type_id } = body;

  if (!client_id) {
    return new Response(
      JSON.stringify({ error: "client_id is required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  let query = supabaseClient
    .from("assessment_templates")
    .select(`id,title,description,category_id,is_active,questions,created_at,created_by,template_categories(id,name,description)`)
    .eq("client_id", client_id);

  if (client_type_id) {
    query = query.eq("client_type_id", client_type_id);
  }

  const { data, error } = await query.order("created_at", { ascending: false });

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ templates: data || [] }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ─── categories ──────────────────────────────────────────────────────────────

async function handleCategories(): Promise<Response> {
  const { data, error } = await supabaseClient
    .from("template_categories")
    .select("name")
    .order("name", { ascending: true });

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ categories: (data || []).map((c: any) => c.name) }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ─── category (single, by id) ────────────────────────────────────────────────

async function handleCategoryById(body: any): Promise<Response> {
  const { id } = body;

  if (!id) {
    return new Response(
      JSON.stringify({ error: "id is required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const { data, error } = await supabaseClient
    .from("template_categories")
    .select("name")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  return new Response(
    JSON.stringify({ name: data?.name ?? null }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}

// ─── audit-logs ──────────────────────────────────────────────────────────────

async function handleAuditLogs(body: any): Promise<Response> {
  const { assessment_id } = body;

  if (!assessment_id) {
    return new Response(
      JSON.stringify({ error: "assessment_id is required" }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const { data: auditData, error: auditError } = await supabaseClient
    .from("assessment_audit_log")
    .select("*")
    .eq("assessment_id", assessment_id)
    .order("changed_at", { ascending: false });

  if (auditError) {
    return new Response(
      JSON.stringify({ error: auditError.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  if (!auditData || auditData.length === 0) {
    return new Response(
      JSON.stringify({ logs: [] }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const userIds = [...new Set(auditData.map((log: any) => log.changed_by).filter(Boolean))];
  const { data: userData } = await supabaseClient
    .from("employees")
    .select("user_id, first_name, last_name, email")
    .in("user_id", userIds);

  const userMap = new Map<string, any>();
  (userData || []).forEach((user: any) => {
    userMap.set(user.user_id, {
      first_name: user.first_name,
      last_name: user.last_name,
      email: user.email,
    });
  });

  const logs = auditData.map((log: any) => ({
    ...log,
    changed_by_user: log.changed_by ? userMap.get(log.changed_by) : undefined,
  }));

  return new Response(
    JSON.stringify({ logs }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
}
