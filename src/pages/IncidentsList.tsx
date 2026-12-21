
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Layout from '@/components/layout/Layout';
import { IncidentRecord } from '@/services/incidentService';
import { incidentDataService } from '@/services/incident/incidentDataService';
import LazyIncidentsTable from '@/components/incidents/LazyIncidentsTable';
import IncidentsHeader from '@/components/incidents/IncidentsHeader';
import IncidentsFilterBar from '@/components/incidents/filter-bar/IncidentsFilterBar';
import { useEmployeeStore } from '@/store/EmployeeContext';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { isEmployeeSuperAdmin } from '@/store/employeeSelectors';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useRealTimeSubHook } from '@/hooks/useRealTimeSubHook';
import Loader from '@/components/common/Loader';
import { ensureMinDuration } from '@/lib/utils';
import { emptyFilters, OPEN_BUCKET_STATUSES, CLOSED_STATUS, type ServerFilters, type TabCounts } from '@/types/incidentFilters';
import { useSavedFilters } from '@/hooks/useSavedFilters';

interface PaginationInfo {
  currentPage: number;
  totalPages: number;
  totalCount: number;
  hasMore: boolean;
  pageSize: number;
}

const IncidentsList = () => {
  // All incidents loaded from server (based on current filters)
  const [allIncidents, setAllIncidents] = useState<IncidentRecord[]>([]);
  // Original incidents (unfiltered) - preserved for restoration
  const [originalIncidents, setOriginalIncidents] = useState<IncidentRecord[]>([]);
  // Currently displayed incidents (client-side pagination slice)
  const [displayedIncidents, setDisplayedIncidents] = useState<IncidentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [showLoader, setShowLoader] = useState(true);
  const [hasFetched, setHasFetched] = useState(false);
  const [pagination, setPagination] = useState<PaginationInfo>({
    currentPage: 1,
    totalPages: 0,
    totalCount: 0,
    hasMore: false,
    pageSize: 10
  });

  // Server-side filters - Open bucket is the default (AC2)
  const [filters, setFilters] = useState<ServerFilters>({
    ...emptyFilters(),
    status: [...OPEN_BUCKET_STATUSES],
  });
  const [config, setConfig] = useState<{
    categories?: { id: string; name: string }[];
    subcategories?: { id: string; name: string; category_id?: string }[];
    priorities?: { name: string }[];
    locations?: { id: string; name: string }[];
    statuses?: { name: string }[];
    facilities?: { id: string; name: string; campus_id?: string }[];
    dateSpan?: { min: string | null; max: string | null };
  } | null>(null);
  const [globalStats, setGlobalStats] = useState({ total: 0, open: 0, closed: 0 });
  const [tabCounts, setTabCounts] = useState<TabCounts | null>(null);
  const [countsLoading, setCountsLoading] = useState(false);
  // Which saved filter (if any) is currently applied — persists through
  // incidental edits (search, panel Apply, chip removal) so those show up as
  // a "modified" state on the saved-filter tab rather than silently
  // detaching from it; only picking a different tab (built-in or another
  // saved filter) or Clear filters actually clears it.
  const [activeSavedFilterId, setActiveSavedFilterId] = useState<string | null>(null);

  const { state: employeeState } = useEmployeeStore();
  const { user, employeeData: authEmployeeData } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const clientId = employeeState.employeeData?.clientId || authEmployeeData?.clientId;
  const employeeDataForSavedFilters = employeeState.employeeData || authEmployeeData;
  const employeeIdForSavedFilters = employeeDataForSavedFilters?.id as string | undefined;
  const {
    savedFilters,
    create: createSavedFilter,
    update: updateSavedFilter,
    remove: deleteSavedFilter,
  } = useSavedFilters(clientId, employeeIdForSavedFilters);

  const initFetchKeyRef = useRef<string | null>(null);
  // Tracks when the most recent intentional fetch completed so realtime events
  // arriving immediately after don't trigger a redundant second fetch.
  const lastFetchCompletedAtRef = useRef<number>(Date.now());
  // Guards against a slower in-flight fetch (e.g. a realtime-triggered refresh)
  // resolving after a newer one (e.g. a pagination click) and clobbering its
  // result or prematurely clearing the loading spinner.
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!loading) {
      setTimeout(() => setShowLoader(false), 300);
    }
  }, [loading]);

  // Check admin access
  const isSuperAdmin = isEmployeeSuperAdmin(employeeState);
  const hasIncidentAdmin = React.useMemo(() => {
    if (isSuperAdmin) return true;
    const incidentsModule = employeeState.configuredModules?.find(
      module => module.name.toLowerCase() === 'incidents'
    );
    return incidentsModule?.accessLevel?.is_admin === true;
  }, [isSuperAdmin, employeeState.configuredModules]);


  // Fetch global stats (unaffected by page filters) so the stats box always shows totals
  useEffect(() => {
    const clientId = employeeState.employeeData?.clientId || authEmployeeData?.clientId;
    const employeeDataForStats = employeeState.employeeData || authEmployeeData;
    if (!clientId || !employeeDataForStats) return;

    incidentDataService.getIncidentStats(clientId, employeeDataForStats, hasIncidentAdmin).then(stats => {
      setGlobalStats({ total: stats.total, open: stats.open, closed: stats.closed });
    });
  }, [employeeState.employeeData?.clientId, authEmployeeData?.clientId, hasIncidentAdmin, authEmployeeData, employeeState.employeeData]);

  // Main fetch function with server-side filtering and pagination
  const fetchIncidents = useCallback(async (
    serverFilters: ServerFilters = {},
    forceRefresh = false,
    page = 1
  ) => {
    const myRequestId = ++requestIdRef.current;
    try {
      setLoading(true);
      setHasFetched(false);
      // Get client ID
      let clientId = employeeState.employeeData?.clientId || authEmployeeData?.clientId;

      if (!clientId && user?.email) {
        const { data: empData, error } = await supabase
          .from('employees')
          .select('client_id')
          .eq('email', user.email.toLowerCase())
          .maybeSingle();

        if (empData) {
          clientId = empData.client_id;
        }
      }

      if (!clientId) {
        return;
      }

      const employeeDataForFiltering = employeeState.employeeData || authEmployeeData;

      // Call the service to fetch paginated data from server. Wrapped with a
      // minimum duration so the loading spinner is reliably visible even when
      // the response is very fast (e.g. a warm local/cached response) —
      // otherwise pagination clicks can resolve within a single frame and the
      // spinner never appears to flash.
      // Also carries the quick-tab bucket counts back in this SAME response
      // (server-computed alongside the list), so applying a filter is exactly
      // one network call — no separate tab-counts request.
      setCountsLoading(true);
      const response = await ensureMinDuration(incidentDataService.fetchIncidentsForClientWithFilters(
        clientId,
        forceRefresh,
        employeeDataForFiltering,
        hasIncidentAdmin,
        { page, pageSize: pagination.pageSize },
        serverFilters,
        false
      ));

      // A newer fetch (e.g. a pagination click) was issued while this one was
      // in flight — drop this stale result instead of clobbering the newer one.
      if (myRequestId !== requestIdRef.current) return;

      if (response.config) {
        setConfig(response.config);
      }
      if (response.tabCounts) {
        setTabCounts(response.tabCounts);
      }

      console.log(`✅ Server returned ${response.data.length} incidents (Total matching: ${response.totalCount})`);

      setOriginalIncidents(response.data);
      setAllIncidents(response.data);

      // Update pagination state from server response
      setPagination({
        currentPage: response.currentPage,
        totalPages: response.totalPages,
        totalCount: response.totalCount,
        hasMore: response.hasMore,
        pageSize: pagination.pageSize
      });

      setDisplayedIncidents(response.data);

    } catch (error) {
      if (myRequestId !== requestIdRef.current) return;
      console.error('❌ Error fetching incidents:', error);
      toast.error('Failed to load incidents. Please try again.');
    } finally {
      if (myRequestId === requestIdRef.current) {
        setLoading(false);
        setCountsLoading(false);
        setHasFetched(true);
        lastFetchCompletedAtRef.current = Date.now();
      }
    }
  }, [
    user?.email,
    hasIncidentAdmin,
    authEmployeeData,
    employeeState.employeeData,
    pagination.pageSize,
  ]);

  // Whole-object filter update: every trigger in the new filter bar (search,
  // a quick tab, Filters panel Apply, a chip's remove, sort) replaces the
  // full ServerFilters at once and fires exactly ONE network call — the tab
  // counts come back in that same fetchIncidents response.
  const handleFiltersChange = useCallback((next: ServerFilters, savedFilterId?: string | null) => {
    setFilters(next);
    // undefined = leave whatever saved-filter selection was active alone
    // (search, panel Apply, chip removal); an explicit id or null replaces it.
    if (savedFilterId !== undefined) setActiveSavedFilterId(savedFilterId);
    fetchIncidents(next, true, 1);
  }, [fetchIncidents]);

  // Pagination handlers
  const goToPage = useCallback((page: number) => {
    if (page === pagination.currentPage) return;
    if (page >= 1 && page <= pagination.totalPages && !loading) {
      fetchIncidents(filters, false, page);
    }
  }, [pagination.currentPage, pagination.totalPages, loading, filters, fetchIncidents]);

  // Initial fetch and navigation handling with improved logic
  useEffect(() => {
    const clientIdentity = employeeState.employeeData?.clientId || authEmployeeData?.clientId || user?.email || '';
    if (!clientIdentity || !employeeState.configuredModules) return;

    const filterParam = searchParams.get('filter');
    // Open is the default active tab (AC2) — a bare visit or ?filter=open
    // both land on the Open bucket; ?filter=closed (e.g. a dashboard link)
    // lands on Closed instead.
    const initialStatus = filterParam === 'closed' ? [CLOSED_STATUS] : [...OPEN_BUCKET_STATUSES];
    const tableFilters: ServerFilters = { ...emptyFilters(), status: initialStatus };

   // Include admin access in the key so scope changes trigger a fresh fetch.
    const initKey = `${clientIdentity}_${location.pathname}_${initialStatus.join(',')}_${hasIncidentAdmin}`;
    if (initFetchKeyRef.current === initKey) return;

    // Only proceed if we have a proper identity
    if (!clientIdentity) return;

    initFetchKeyRef.current = initKey;

    setFilters(tableFilters);
    // A client-context switch invalidates whatever saved filter was applied
    // under the previous client (AC18) — useSavedFilters reloads its own
    // list separately, keyed off the same clientId.
    setActiveSavedFilterId(null);

    // Initial fetch
    fetchIncidents(tableFilters, true);
  }, [
    employeeState.employeeData?.clientId,
    authEmployeeData?.clientId,
    user?.email,
    employeeState.configuredModules,
    hasIncidentAdmin,
    location.pathname,
    searchParams,
    // fetchIncidents is safe to include: initFetchKeyRef guards the actual
    // fetch call, so extra effect re-runs from an unstable reference are no-ops.
    fetchIncidents,
  ]);

  console.log('📋 IncidentsList render (EAGER LOADING) - Current page:', pagination.currentPage, 'Total pages:', pagination.totalPages);
  console.log('📊 Total incidents cached:', allIncidents.length, 'Currently displayed:', displayedIncidents.length);
  console.log('🔍 Active filters:', filters);

const incidentAnalyticsStats = useMemo(() => {
  return {
    total: originalIncidents.length,
    open: originalIncidents.filter(i => i.status === 'Open').length,
    closed: originalIncidents.filter(i => i.status === 'Closed').length,
  };
}, [originalIncidents]);
  const handleIncidentsRealtime = useCallback(() => {
    // Skip if a fresh fetch just completed within the last 3 seconds to avoid
    // a duplicate request when realtime fires immediately after initial load.
    if (Date.now() - lastFetchCompletedAtRef.current < 3000) return;
    fetchIncidents(filters, true);
  }, [fetchIncidents, filters]);

  const refreshIncidents = useCallback(async () => {
    // Refresh incidents with current filters
    await fetchIncidents(filters, true);
  }, [fetchIncidents, filters]);

  const dbCategoryOptions = useMemo(
    () => {
      if (config?.categories) return Array.from(new Set(config.categories.map((c) => c.name).filter(Boolean))).sort();
      return Array.from(new Set(originalIncidents.map((inc) => inc.category).filter(Boolean))).sort();
    },
    [originalIncidents, config]
  );
  const dbPriorityOptions = useMemo(
    () => {
      if (config?.priorities) return Array.from(new Set(config.priorities.map((p) => p.name).filter(Boolean))).sort();
      return Array.from(new Set(originalIncidents.map((inc) => inc.priority).filter(Boolean))).sort();
    },
    [originalIncidents, config]
  );
  const dbLocationOptions = useMemo(
    () => {
      if (config?.locations) return Array.from(new Set(config.locations.map((l) => l.name).filter(Boolean))).sort();
      return Array.from(new Set(originalIncidents.map((inc) => inc.location).filter(Boolean))).sort();
    },
    [originalIncidents, config]
  );
  const dbStatusOptions = useMemo(() => {
    if (config?.statuses) return Array.from(new Set(config.statuses.map((s) => s.name).filter(Boolean))).sort();
    return Array.from(new Set(originalIncidents.map((inc) => inc.status).filter(Boolean))).sort();
  }, [originalIncidents, config]);
  const dbFacilityOptions = useMemo(
    () => {
      if (config?.facilities) return Array.from(new Set(config.facilities.map((f) => f.name).filter(Boolean))).sort();
      return Array.from(new Set(originalIncidents.map((inc) => inc.facility).filter(Boolean))).sort();
    },
    [originalIncidents, config]
  );
  // Flat list of every subcategory name — the Subcategory multi-select's
  // fallback when no Category is selected yet (same pattern as
  // dbFacilityOptions for Facility).
  const dbSubcategoryOptions = useMemo(
    () => {
      if (config?.subcategories) return Array.from(new Set(config.subcategories.map((s) => s.name).filter(Boolean))).sort();
      return Array.from(new Set(originalIncidents.map((inc) => inc.subcategory).filter(Boolean))).sort();
    },
    [originalIncidents, config]
  );
  // category name -> its subcategory names, for the Filters panel's
  // Category → Subcategory dependent dropdown (AC7).
  const dbSubcategoriesByCategory = useMemo(() => {
    const map: Record<string, string[]> = {};
    if (!config?.categories || !config?.subcategories) return map;

    const categoryNameById = new Map<string, string>();
    config.categories.forEach((c) => categoryNameById.set(c.id, c.name));

    config.subcategories.forEach((s) => {
      if (!s.category_id) return;
      const categoryName = categoryNameById.get(s.category_id);
      if (!categoryName) return;
      if (!map[categoryName]) map[categoryName] = [];
      if (!map[categoryName].includes(s.name)) map[categoryName].push(s.name);
    });

    return map;
  }, [config]);

  // location name -> its facility names, for the Filters panel's
  // Location → Facility dependent checkbox grid.
  const dbFacilitiesByLocation = useMemo(() => {
    const map: Record<string, string[]> = {};
    if (!config?.locations || !config?.facilities) return map;

    const locationNameById = new Map<string, string>();
    config.locations.forEach((l) => locationNameById.set(l.id, l.name));

    config.facilities.forEach((f) => {
      if (!f.campus_id) return;
      const locationName = locationNameById.get(f.campus_id);
      if (!locationName) return;
      if (!map[locationName]) map[locationName] = [];
      if (!map[locationName].includes(f.name)) map[locationName].push(f.name);
    });

    return map;
  }, [config]);

  useRealTimeSubHook({
    channelName: 'incidents-realtime',
    events: '*',
    table: 'incidents',
    enabled: true,
    onPayload: handleIncidentsRealtime,
  });

  if (showLoader) {
    return (
      <Layout>
        <div className="flex items-center justify-center min-h-[calc(100vh-5rem)]">
          <Loader text="Loading incidents..." />
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="space-y-6 p-6 w-full">
        <div className="bg-gradient-to-r from-blue-50 to-transparent p-4 rounded-lg border border-blue-100 mx-6">
          <div className="w-full">
            <IncidentsHeader hasIncidentAdmin={hasIncidentAdmin} />
            <div className="mt-4 flex gap-96">
              <div className='ms-16'>
                <p className="text-sm text-gray-500">Total Incidents</p>
                <p className="text-3xl font-semibold text-gray-900">
                  {globalStats.total}
                </p>
              </div>

              <div>
                <p className="text-sm text-gray-500">Open Incidents</p>
                <p className="text-3xl font-semibold text-orange-600">
                  {globalStats.open}
                </p>
              </div>

              <div>
                <p className="text-sm text-gray-500">Closed Incidents</p>
                <p className="text-3xl font-semibold text-green-600">
                  {globalStats.closed}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="w-full px-4 sm:px-6 lg:px-8 space-y-6">
          <IncidentsFilterBar
            filters={filters}
            onFiltersChange={handleFiltersChange}
            resultCount={pagination.totalCount}
            tabCounts={tabCounts}
            countsLoading={countsLoading}
            statusOptions={dbStatusOptions}
            priorityOptions={dbPriorityOptions}
            locationOptions={dbLocationOptions}
            facilityOptions={dbFacilityOptions}
            facilitiesByLocation={dbFacilitiesByLocation}
            categoryOptions={dbCategoryOptions}
            subcategoryOptions={dbSubcategoryOptions}
            subcategoriesByCategory={dbSubcategoriesByCategory}
            dataSpan={config?.dateSpan}
            savedFilters={savedFilters}
            activeSavedFilterId={activeSavedFilterId}
            currentEmployeeId={employeeIdForSavedFilters}
            onCreateSavedFilter={createSavedFilter}
            onUpdateSavedFilter={updateSavedFilter}
            onDeleteSavedFilter={deleteSavedFilter}
          >
            <LazyIncidentsTable
              incidents={displayedIncidents}
              loading={loading}
              hasFetched={hasFetched}
              pagination={pagination}
              onPageChange={goToPage}
              onRefreshIncidents={refreshIncidents}
            />
          </IncidentsFilterBar>
        </div>
      </div>
    </Layout>
  );
};

export default IncidentsList;
