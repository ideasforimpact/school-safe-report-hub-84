import { useCallback, useEffect, useState } from 'react';
import { savedFiltersService } from '@/services/incident/savedFiltersService';
import type { ServerFilters, SavedIncidentFilter } from '@/types/incidentFilters';

export function useSavedFilters(clientId?: string, employeeId?: string) {
  const [savedFilters, setSavedFilters] = useState<SavedIncidentFilter[]>([]);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    if (!clientId) {
      setSavedFilters([]);
      return;
    }
    setLoading(true);
    try {
      const list = await savedFiltersService.list(clientId);
      setSavedFilters(list);
    } catch (error) {
      console.error('Failed to load saved filters:', error);
    } finally {
      setLoading(false);
    }
  }, [clientId]);

  // Reload whenever the client identity changes — this is also the hook
  // point for AC18 (saved filters reset on client-context switch).
  useEffect(() => {
    reload();
  }, [reload]);

  const create = useCallback(
    async (name: string, filters: ServerFilters): Promise<SavedIncidentFilter> => {
      if (!clientId || !employeeId) throw new Error('Missing client/employee context');
      const created = await savedFiltersService.create(clientId, employeeId, name, filters);
      setSavedFilters((prev) => [...prev, created]);
      return created;
    },
    [clientId, employeeId]
  );

  const update = useCallback(
    async (id: string, patch: { name?: string; filters?: ServerFilters }): Promise<SavedIncidentFilter> => {
      if (!clientId || !employeeId) throw new Error('Missing client/employee context');
      const updated = await savedFiltersService.update(clientId, employeeId, id, patch);
      setSavedFilters((prev) => prev.map((f) => (f.id === id ? updated : f)));
      return updated;
    },
    [clientId, employeeId]
  );

  const remove = useCallback(
    async (id: string): Promise<void> => {
      if (!clientId || !employeeId) throw new Error('Missing client/employee context');
      await savedFiltersService.remove(clientId, employeeId, id);
      setSavedFilters((prev) => prev.filter((f) => f.id !== id));
    },
    [clientId, employeeId]
  );

  return { savedFilters, loading, reload, create, update, remove };
}
