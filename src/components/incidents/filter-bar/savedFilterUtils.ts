import type { ServerFilters } from '@/types/incidentFilters';

// The fields a saved filter actually captures — search/sort are excluded so
// unrelated in-progress typing doesn't spuriously mark a saved filter as
// "modified".
const normalize = (filters: ServerFilters) =>
  JSON.stringify({
    category: filters.category || '',
    subcategory: [...(filters.subcategory ?? [])].sort(),
    status: [...(filters.status ?? [])].sort(),
    overdueOnly: filters.overdueOnly ?? false,
    priority: [...(filters.priority ?? [])].sort(),
    location: filters.location || '',
    facility: [...(filters.facility ?? [])].sort(),
    dateFrom: filters.dateFrom || '',
    dateTo: filters.dateTo || '',
    datePreset: filters.datePreset || '',
  });

export function filtersEqual(a: ServerFilters, b: ServerFilters): boolean {
  return normalize(a) === normalize(b);
}
