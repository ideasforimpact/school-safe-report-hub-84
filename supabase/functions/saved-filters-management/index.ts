import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSupabaseUrl, getSupabaseServiceRoleKey } from '../_shared/env.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(getSupabaseUrl(), getSupabaseServiceRoleKey());

    const body = await req.json();
    const { operation, clientId, employeeId, id, name, filters } = body;

    if (!clientId) return jsonResponse({ error: 'Client ID is required' }, 400);
    if (operation === 'list') {
      const { data, error } = await supabaseClient
        .from('saved_incident_filters')
        .select('id, name, filters, created_by, created_at, updated_at')
        .eq('client_id', clientId)
        .order('created_at', { ascending: true });

      if (error) throw error;
      return jsonResponse({ success: true, data });
    }

    // ── create ───────────────────────────────────────────────────────────
    if (operation === 'create') {
      if (!employeeId) return jsonResponse({ error: 'Employee ID is required' }, 400);

      const trimmedName: string = (name ?? '').trim();
      if (!trimmedName) return jsonResponse({ error: 'Filter name is required' }, 400);

      const { data: existing, error: dupError } = await supabaseClient
        .from('saved_incident_filters')
        .select('id, name')
        .eq('client_id', clientId)
        .ilike('name', trimmedName)
        .maybeSingle();
      if (dupError) throw dupError;

      if (existing) {
        return jsonResponse(
          { error: `A saved filter named "${existing.name}" already exists.` },
          400
        );
      }

      const { data, error } = await supabaseClient
        .from('saved_incident_filters')
        .insert({
          client_id: clientId,
          created_by: employeeId,
          name: trimmedName,
          filters: filters ?? {},
        })
        .select('id, name, filters, created_by, created_at, updated_at')
        .single();

      if (error) throw error;
      return jsonResponse({ success: true, data });
    }

    // ── update ───────────────────────────────────────────────────────────
    // Editing is restricted to whoever created the filter, even though
    // everyone under the client can see and apply it.
    if (operation === 'update') {
      if (!id) return jsonResponse({ error: 'Filter ID is required' }, 400);
      if (!employeeId) return jsonResponse({ error: 'Employee ID is required' }, 400);

      const { data: owned, error: ownedError } = await supabaseClient
        .from('saved_incident_filters')
        .select('id')
        .eq('id', id)
        .eq('client_id', clientId)
        .eq('created_by', employeeId)
        .maybeSingle();
      if (ownedError) throw ownedError;
      if (!owned) return jsonResponse({ error: 'Only the employee who created this filter can edit it.' }, 403);

      const updatePayload: Record<string, unknown> = {};

      if (name !== undefined) {
        const trimmedName: string = (name ?? '').trim();
        if (!trimmedName) return jsonResponse({ error: 'Filter name is required' }, 400);

        const { data: existing, error: dupError } = await supabaseClient
          .from('saved_incident_filters')
          .select('id, name')
          .eq('client_id', clientId)
          .ilike('name', trimmedName)
          .neq('id', id)
          .maybeSingle();
        if (dupError) throw dupError;

        if (existing) {
          return jsonResponse(
            { error: `A saved filter named "${existing.name}" already exists.` },
            400
          );
        }

        updatePayload.name = trimmedName;
      }

      if (filters !== undefined) updatePayload.filters = filters;

      const { data, error } = await supabaseClient
        .from('saved_incident_filters')
        .update(updatePayload)
        .eq('id', id)
        .select('id, name, filters, created_by, created_at, updated_at')
        .single();

      if (error) throw error;
      return jsonResponse({ success: true, data });
    }

    // ── delete ───────────────────────────────────────────────────────────
    // Same as update — only the creator can delete it.
    if (operation === 'delete') {
      if (!id) return jsonResponse({ error: 'Filter ID is required' }, 400);
      if (!employeeId) return jsonResponse({ error: 'Employee ID is required' }, 400);

      const { data: owned, error: ownedError } = await supabaseClient
        .from('saved_incident_filters')
        .select('id')
        .eq('id', id)
        .eq('client_id', clientId)
        .eq('created_by', employeeId)
        .maybeSingle();
      if (ownedError) throw ownedError;
      if (!owned) return jsonResponse({ error: 'Only the employee who created this filter can delete it.' }, 403);

      const { error } = await supabaseClient
        .from('saved_incident_filters')
        .delete()
        .eq('id', id)
        .eq('client_id', clientId)
        .eq('created_by', employeeId);

      if (error) throw error;
      return jsonResponse({ success: true });
    }

    return jsonResponse({ error: `Unknown operation: ${operation}` }, 400);
  } catch (error) {
    console.error('saved-filters-management error:', error);
    return jsonResponse({ error: error instanceof Error ? error.message : 'Unknown error' }, 400);
  }
});
