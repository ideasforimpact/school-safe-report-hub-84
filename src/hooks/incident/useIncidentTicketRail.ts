import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/auth/useAuth';
import { useIncidentPermissions } from '@/utils/incidentPermissions';
import { incidentDataService, TicketBatchItem } from '@/services/incident/incidentDataService';

// Drives the Incident Details ticket navigation rail — loads every incident
// ticket in the caller's permission scope in one call. No pagination: the
// full list is fetched upfront and re-fetched only if the client changes.
export const useIncidentTicketRail = (selectedIncidentId?: string) => {
  const { employeeData } = useAuth();
  const { isSuperAdmin, hasIncidentAdmin, currentEmployeeId } = useIncidentPermissions();
  const clientId = employeeData?.clientId;
  const isAdmin = isSuperAdmin || hasIncidentAdmin;

  const [tickets, setTickets] = useState<TicketBatchItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Guards against re-fetching on every re-render, keyed by clientId so a
  // super-admin switching clients still gets a fresh load.
  const loadedForClientRef = useRef<string | null>(null);
  // Guards the "missing ticket" refetch below against retrying forever on
  // a genuinely bad id.
  const retriedForMissingIdRef = useRef<string | null>(null);

  const loadAll = useCallback(async (force = false) => {
    if (!clientId || (!force && loadedForClientRef.current === clientId)) return;
    loadedForClientRef.current = clientId;

    setIsLoading(true);
    setError(null);
    try {
      const response = await incidentDataService.fetchAllIncidentTickets({
        clientId,
        employeeId: currentEmployeeId,
        isAdmin,
      });
      setTickets(response.data);
    } catch (err) {
      loadedForClientRef.current = null; // allow retry
      const message = err instanceof Error ? err.message : 'Failed to load ticket list';
      setError(message);
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  }, [clientId, currentEmployeeId, isAdmin]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // The list is fetched once and cached — if an incident was created after
  // that (e.g. a concurrent bulk import) and the user opens it directly,
  // it won't be in the cache. Refetch once to pick it up rather than
  // leaving it silently unhighlighted and unreachable in the rail.
  useEffect(() => {
    if (!selectedIncidentId || isLoading || tickets.length === 0) return;
    const found = tickets.some((t) => t.id === selectedIncidentId);
    if (!found && retriedForMissingIdRef.current !== selectedIncidentId) {
      retriedForMissingIdRef.current = selectedIncidentId;
      loadAll(true);
    }
  }, [selectedIncidentId, tickets, isLoading, loadAll]);

  const retry = useCallback(() => {
    loadedForClientRef.current = null;
    loadAll(true);
  }, [loadAll]);

  return {
    tickets,
    isLoading,
    error,
    retry,
  };
};
