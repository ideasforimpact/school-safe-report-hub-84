import { supabase } from '@/integrations/supabase/client';
import { normalizeServerFilters, type ServerFilters, type SavedIncidentFilter } from '@/types/incidentFilters';

interface SavedFilterRow {
  id: string;
  name: string;
  filters: ServerFilters;
  created_by: string;
  created_at: string;
  updated_at: string;
}

const toModel = (row: SavedFilterRow): SavedIncidentFilter => ({
  id: row.id,
  name: row.name,
  // Normalized so an older saved filter (stored before a field's shape
  // changed, e.g. facility string -> string[]) can never hand the rest of
  // the app data in a shape it no longer expects.
  filters: normalizeServerFilters(row.filters),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by,
});

async function invoke(body: Record<string, unknown>): Promise<{ data?: SavedFilterRow | SavedFilterRow[]; error?: string }> {
  const { data, error } = await supabase.functions.invoke('saved-filters-management', { body });
  if (error) {
    const context = (error as { context?: Response }).context;
    let specificMessage: string | undefined;
    if (context) {
      try {
        const body = await context.clone().json();
        specificMessage = body?.error;
      } catch {
        // Response body wasn't JSON — fall back to the generic message below.
      }
    }
    throw new Error(specificMessage || error.message || 'Saved filters request failed');
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export const savedFiltersService = {
  async list(clientId: string): Promise<SavedIncidentFilter[]> {
    const result = await invoke({ operation: 'list', clientId });
    return ((result.data as SavedFilterRow[]) ?? []).map(toModel);
  },

  async create(clientId: string, employeeId: string, name: string, filters: ServerFilters): Promise<SavedIncidentFilter> {
    const result = await invoke({ operation: 'create', clientId, employeeId, name, filters });
    return toModel(result.data as SavedFilterRow);
  },

  async update(
    clientId: string,
    employeeId: string,
    id: string,
    patch: { name?: string; filters?: ServerFilters }
  ): Promise<SavedIncidentFilter> {
    const result = await invoke({ operation: 'update', clientId, employeeId, id, ...patch });
    return toModel(result.data as SavedFilterRow);
  },

  async remove(clientId: string, employeeId: string, id: string): Promise<void> {
    await invoke({ operation: 'delete', clientId, employeeId, id });
  },
};
