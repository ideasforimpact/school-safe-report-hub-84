import { format } from 'date-fns';
import type { ServerFilters } from '@/types/incidentFilters';
import { deriveActiveTab, QUICK_TABS, type QuickTabId } from './quickTabs';
import { PRESET_DURATION_DAYS, addDays } from './dateRangePresets';

export type FilterChipField = 'status' | 'priority' | 'location' | 'facility' | 'category' | 'subcategory' | 'date';

const tabLabel = (tabId: QuickTabId): string => QUICK_TABS.find((t) => t.id === tabId)?.label ?? tabId;

export function countActiveFilters(filters: ServerFilters): number {
  let count = 0;
  if ((filters.status ?? []).length > 0) count++;
  if ((filters.priority ?? []).length > 0) count++;
  if (filters.location) count++;
  if ((filters.facility ?? []).length > 0) count++;
  if (filters.category) count++;
  if ((filters.subcategory ?? []).length > 0) count++;
  if (filters.dateFrom || filters.dateTo) count++;
  return count;
}

export interface FilterChip {
  field: FilterChipField;
  label: string;
  displayValue: string;
  fullValues: string[];
}

// Defensively coerces to an array — a value that's supposed to be
// string[] can still arrive as a bare string (e.g. an older saved filter
// stored before this field became multi-select); never crash the chip row
// over it.
const collapseMultiValue = (values: unknown): { displayValue: string; fullValues: string[] } => {
  const list = Array.isArray(values) ? values : values ? [String(values)] : [];
  return { displayValue: list.join(', '), fullValues: list };
};

const formatDateChip = (dateFrom?: string, dateTo?: string, datePreset?: ServerFilters['datePreset']): string => {
  const fmt = (d: string) => format(new Date(d), 'LLL d, yyyy');
  // A remembered relative preset reconstructs its real end date from its
  // fixed duration — never "today" — so the chip reads the same whether
  // it's checked the moment it's picked or reopened days later.
  const resolvedTo = !dateTo && dateFrom && datePreset ? addDays(dateFrom, PRESET_DURATION_DAYS[datePreset]) : dateTo;
  if (dateFrom && resolvedTo) return `${fmt(dateFrom)} - ${fmt(resolvedTo)}`;
  if (dateFrom) return `From ${fmt(dateFrom)}`;
  if (resolvedTo) return `Until ${fmt(resolvedTo)}`;
  return '';
};

const statusChipValue = (
  filters: ServerFilters,
  availableStatuses?: string[]
): { displayValue: string; fullValues: string[] } => {
  const activeTab = deriveActiveTab(filters, availableStatuses);
  if (activeTab && activeTab !== 'all') {
    return { displayValue: tabLabel(activeTab), fullValues: filters.status ?? [] };
  }
  return collapseMultiValue(filters.status ?? []);
};

// Fixed order per AC8: Status, Priority, Location, Facility, Category,
// Subcategory, Date. Search is deliberately never included.
export function buildFilterChips(filters: ServerFilters, availableStatuses?: string[]): FilterChip[] {
  const chips: FilterChip[] = [];

  if ((filters.status ?? []).length > 0) {
    const { displayValue, fullValues } = statusChipValue(filters, availableStatuses);
    chips.push({ field: 'status', label: 'Status', displayValue, fullValues });
  }
  if ((filters.priority ?? []).length > 0) {
    const { displayValue, fullValues } = collapseMultiValue(filters.priority!);
    chips.push({ field: 'priority', label: 'Priority', displayValue, fullValues });
  }
  if (filters.location) {
    chips.push({ field: 'location', label: 'Location', displayValue: filters.location, fullValues: [filters.location] });
  }
  if ((filters.facility ?? []).length > 0) {
    const { displayValue, fullValues } = collapseMultiValue(filters.facility!);
    chips.push({ field: 'facility', label: 'Facility', displayValue, fullValues });
  }
  if (filters.category) {
    chips.push({ field: 'category', label: 'Category', displayValue: filters.category, fullValues: [filters.category] });
  }
  if ((filters.subcategory ?? []).length > 0) {
    const { displayValue, fullValues } = collapseMultiValue(filters.subcategory!);
    chips.push({ field: 'subcategory', label: 'Subcategory', displayValue, fullValues });
  }
  if (filters.dateFrom || filters.dateTo) {
    const displayValue = formatDateChip(filters.dateFrom, filters.dateTo, filters.datePreset);
    chips.push({ field: 'date', label: 'Date', displayValue, fullValues: [displayValue] });
  }

  return chips;
}

// Clears every filter field but leaves search and sort untouched — those
// aren't "filters" in the chip-row sense (AC8 explicitly excludes search).
export function clearAllFilters(filters: ServerFilters): ServerFilters {
  return {
    ...filters,
    status: [],
    overdueOnly: false,
    priority: [],
    location: '',
    facility: [],
    category: '',
    subcategory: [],
    dateFrom: '',
    dateTo: '',
    datePreset: undefined,
  };
}

export function clearFilterField(filters: ServerFilters, field: FilterChipField): ServerFilters {
  switch (field) {
    case 'status':
      return { ...filters, status: [], overdueOnly: false };
    case 'priority':
      return { ...filters, priority: [] };
    case 'location':
      return { ...filters, location: '' };
    case 'facility':
      return { ...filters, facility: [] };
    case 'category':
      return { ...filters, category: '', subcategory: [] };
    case 'subcategory':
      return { ...filters, subcategory: [] };
    case 'date':
      return { ...filters, dateFrom: '', dateTo: '', datePreset: undefined };
    default:
      return filters;
  }
}
