import type { ServerFilters } from '@/types/incidentFilters';
import { CLOSED_STATUS, getOpenBucketStatuses } from '@/types/incidentFilters';

export type QuickTabId = 'all' | 'open' | 'closed' | 'aging';

export const QUICK_TABS: { id: QuickTabId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'closed', label: 'Closed' },
  { id: 'aging', label: 'Overdue (30+ Days)' },
];

const sortedEqual = (a: string[], b: string[]): boolean => {
  if (a.length !== b.length) return false;
  const as = [...a].sort();
  const bs = [...b].sort();
  return as.every((v, i) => v === bs[i]);
};

/** Reads which quick tab (if any) the currently applied filters correspond
 * to. `availableStatuses` should be the client's real status options
 * (e.g. dbStatusOptions) so "Open" is recognized correctly even for a
 * client whose status taxonomy doesn't match the hardcoded fallback guess. */
export function deriveActiveTab(filters: ServerFilters, availableStatuses?: string[]): QuickTabId | null {
  const status = filters.status ?? [];
  if (status.length === 0) return 'all';
  if (sortedEqual(status, [CLOSED_STATUS])) return 'closed';
  if (sortedEqual(status, getOpenBucketStatuses(availableStatuses))) {
    return filters.overdueOnly ? 'aging' : 'open';
  }
  return null;
}

/** "Open" is "every real status except Closed" (see getOpenBucketStatuses)
 * — pass the client's real status options so this never selects a status
 * name that doesn't exist for this client (which would silently sit in the
 * filter, invisible to every checkbox built from those same real options,
 * while still inflating "N selected" chip counts). */
export function statusPatchForTab(tab: QuickTabId, availableStatuses?: string[]): Partial<ServerFilters> {
  const openBucket = getOpenBucketStatuses(availableStatuses);
  switch (tab) {
    case 'all':
      return { status: [], overdueOnly: false };
    case 'open':
      return { status: openBucket, overdueOnly: false };
    case 'closed':
      return { status: [CLOSED_STATUS], overdueOnly: false };
    case 'aging':
      return { status: openBucket, overdueOnly: true };
  }
}
