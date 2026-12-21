export type SortField = 'date' | 'ticket_id' | 'priority' | 'category' | 'facility' | 'status';
export type SortDirection = 'asc' | 'desc';

export interface ServerFilters {
  search?: string;
  category?: string;
  subcategory?: string[];
  status?: string[];
  priority?: string[];
  location?: string;
  facility?: string[];
  dateFrom?: string;
  dateTo?: string;
  /** Which relative preset (if any) produced dateFrom/dateTo — remembered so
   * a saved "Last 7 days" filter still displays as "Last 7 days" (with its
   * real from–to span) even once its frozen dateFrom no longer matches a
   * freshly computed "today minus 7 days". Undefined for "All time", a
   * genuine custom range, or data saved before this field existed. */
  datePreset?: 'last7' | 'last30' | 'last90';
  sortField?: SortField;
  sortDirection?: SortDirection;
  overdueOnly?: boolean;
}

export const DEFAULT_SORT_FIELD: SortField = 'date';
export const DEFAULT_SORT_DIRECTION: SortDirection = 'desc';

export const emptyFilters = (): ServerFilters => ({
  search: '',
  category: '',
  subcategory: [],
  status: [],
  priority: [],
  location: '',
  facility: [],
  dateFrom: '',
  dateTo: '',
  sortField: DEFAULT_SORT_FIELD,
  sortDirection: DEFAULT_SORT_DIRECTION,
  overdueOnly: false,
});

export interface TabCounts {
  all: number;
  open: number;
  closed: number;
  aging: number;
}

// Fallback guess used only before the real status list has loaded (e.g. the
// very first request on mount, before `config.statuses` arrives). Once real
// options are available, `getOpenBucketStatuses` below is used instead.
// This app only ever has two incident statuses — Open and Closed — so the
// fallback is just "Open"; it previously also guessed at "New"/"In
// Progress"/"On Hold", which don't exist here and would "select" statuses
// that don't exist — invisible in any checkbox list built from the real
// options, but still counted in chip text.
export const OPEN_BUCKET_STATUSES = ['Open'];
export const CLOSED_STATUS = 'Closed';

// "Open" means "every real status except Closed" — computed from the
// client's actual status options so the Open/Overdue tabs never select a
// status name that doesn't exist for this client. Falls back to the
// hardcoded guess above only when the real list isn't available yet.
export function getOpenBucketStatuses(availableStatuses?: string[]): string[] {
  if (!availableStatuses || availableStatuses.length === 0) return OPEN_BUCKET_STATUSES;
  return availableStatuses.filter((s) => s !== CLOSED_STATUS);
}
export const AGING_DAYS_THRESHOLD = 30;

export interface SavedIncidentFilter {
  id: string;
  name: string;
  filters: ServerFilters;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

const asArray = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  if (typeof v === 'string' && v) return [v];
  return [];
};

const asScalar = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
  return '';
};

/**
 * Saved filters are stored as an opaque JSONB blob, so an older saved
 * filter can carry a field in whatever shape `ServerFilters` used AT THE
 * TIME it was saved (e.g. `facility` was once a single string, now it's
 * string[]) — applying it would otherwise hand raw, wrongly-shaped data
 * straight to code that assumes the CURRENT shape (e.g. `.join()` on what
 * turns out to be a string, not an array), crashing the page. Call this on
 * every saved filter's `filters` the moment it's read from the server, so
 * the rest of the app only ever sees the current shape.
 */
export function normalizeServerFilters(raw: unknown): ServerFilters {
  const f = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    search: typeof f.search === 'string' ? f.search : '',
    category: asScalar(f.category),
    subcategory: asArray(f.subcategory),
    status: asArray(f.status),
    priority: asArray(f.priority),
    location: asScalar(f.location),
    facility: asArray(f.facility),
    dateFrom: typeof f.dateFrom === 'string' ? f.dateFrom : '',
    dateTo: typeof f.dateTo === 'string' ? f.dateTo : '',
    datePreset: (f.datePreset === 'last7' || f.datePreset === 'last30' || f.datePreset === 'last90') ? f.datePreset : undefined,
    sortField: (typeof f.sortField === 'string' ? f.sortField : DEFAULT_SORT_FIELD) as SortField,
    sortDirection: (f.sortDirection === 'asc' || f.sortDirection === 'desc' ? f.sortDirection : DEFAULT_SORT_DIRECTION),
    overdueOnly: typeof f.overdueOnly === 'boolean' ? f.overdueOnly : false,
  };
}
