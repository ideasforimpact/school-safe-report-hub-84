
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getSupabaseUrl, getSupabaseServiceRoleKey } from '../_shared/env.ts';
import { validateIPWhitelist } from '../_shared/safe-school/ipValidator.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// Full id+ticket_id+created_at read for the Incident Details ticket rail —
// returns every incident in the caller's permission scope in one call
// (ascending by created_at, tiebroken by id), so the rail never paginates.
// Scoping mirrors fetch-incidents/index.ts's default list branch — keep the
// `isAdmin` OR-filter in sync if either changes.
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      getSupabaseUrl(),
      getSupabaseServiceRoleKey()
    );

    const body = await req.json();
    const { clientId, employeeId, isSuperAdmin, hasIncidentAdmin } = body;

    if (!clientId) {
      throw new Error('Client ID is required');
    }

    // Validate IP whitelist
    const url = new URL(req.url);
    const ipValidation = await validateIPWhitelist(supabaseClient, req, clientId, url.pathname);
    if (!ipValidation.allowed) {
      return new Response(
        JSON.stringify({ error: 'IP_NOT_WHITELISTED', message: 'Access denied. Your IP address is not whitelisted for this client.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const isAdmin = isSuperAdmin === true || hasIncidentAdmin === true;
    const scopeFilter = `created_by.eq.${employeeId},assigned_to.eq.${employeeId}`;

    let query = supabaseClient
      .from('incidents')
      .select('id, ticket_id, created_at')
      .eq('client_id', clientId);
    if (!isAdmin && employeeId) query = query.or(scopeFilter);

    const { data, error } = await query
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });
    if (error) throw error;

    return new Response(JSON.stringify({
      success: true,
      data: data || [],
    }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error) {
    console.error('Error in fetch-incident-ticket-rail function:', error);
    return new Response(
      JSON.stringify({ error: error.message || 'An unexpected error occurred' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
