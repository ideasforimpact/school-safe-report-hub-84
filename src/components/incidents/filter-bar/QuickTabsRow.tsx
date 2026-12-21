import React from 'react';
import { Check, ChevronDown, Pencil, Plus } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import type { ServerFilters, TabCounts, SavedIncidentFilter } from '@/types/incidentFilters';
import { QUICK_TABS, deriveActiveTab, statusPatchForTab, type QuickTabId } from './quickTabs';
import { filtersEqual } from './savedFilterUtils';

// Each built-in tab gets its own color when active — an outlined pill (no
// fill) instead of one shared solid-blue "active" look, so All/Open/Closed/
// Aging read apart from each other at a glance.
const ACTIVE_TAB_STYLES: Record<QuickTabId, { pill: string; badge: string }> = {
  all: { pill: 'border-2 border-blue-600 text-blue-700 bg-white', badge: 'bg-blue-50 text-blue-700' },
  open: { pill: 'border-2 border-red-500 text-red-600 bg-white', badge: 'bg-red-50 text-red-600' },
  closed: { pill: 'border-2 border-green-500 text-green-600 bg-white', badge: 'bg-green-50 text-green-600' },
  aging: { pill: 'border-2 border-orange-500 text-orange-600 bg-white', badge: 'bg-orange-50 text-orange-600' },
};

interface QuickTabsRowProps {
  filters: ServerFilters;
  onFiltersChange: (next: ServerFilters, savedFilterId?: string | null) => void;
  counts: TabCounts | null;
  countsLoading: boolean;
  savedFilters: SavedIncidentFilter[];
  activeSavedFilterId: string | null;
  currentEmployeeId?: string;
  /** The client's real status options — so "Open" means every actual status
   * except Closed, not a hardcoded guess that may not match what this
   * client has actually configured. */
  statusOptions?: string[];
  onApplySavedFilter: (filter: SavedIncidentFilter) => void;
  onAddNewSavedFilter: () => void;
  onEditSavedFilter: (filter: SavedIncidentFilter) => void;
}

const QuickTabsRow: React.FC<QuickTabsRowProps> = ({
  filters,
  onFiltersChange,
  counts,
  countsLoading,
  savedFilters,
  activeSavedFilterId,
  currentEmployeeId,
  statusOptions,
  onApplySavedFilter,
  onAddNewSavedFilter,
  onEditSavedFilter,
}) => {
  const builtInActiveTab = activeSavedFilterId ? null : deriveActiveTab(filters, statusOptions);

  const handleTabClick = (tab: QuickTabId) => {
    const patch = statusPatchForTab(tab, statusOptions);
    // Leaving a saved filter for a built-in tab: don't carry over its other
    // fields (priority, location, facility, category, subcategory, date) —
    // they came from that saved preset, not anything chosen in this
    // session, so "Closed" here should mean just Closed.
    const next: ServerFilters = activeSavedFilterId
      ? {
          ...filters,
          priority: [],
          location: '',
          facility: [],
          category: '',
          subcategory: [],
          dateFrom: '',
          dateTo: '',
          datePreset: undefined,
          ...patch,
        }
      : { ...filters, ...patch };

    // Clicking a built-in tab always leaves any saved-filter selection behind.
    onFiltersChange(next, null);
  };

  const activeSavedFilter = savedFilters.find((f) => f.id === activeSavedFilterId) ?? null;
  const isModified = activeSavedFilter ? !filtersEqual(filters, activeSavedFilter.filters) : false;
  const isOwnFilter = (saved: SavedIncidentFilter) => !!currentEmployeeId && saved.createdBy === currentEmployeeId;

  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="tablist"
        className={`flex items-center gap-1.5 bg-white border border-gray-200 rounded-lg p-1.5 overflow-x-auto transition-opacity ${countsLoading ? 'opacity-70' : ''}`}
      >
        {QUICK_TABS.map((tab) => {
          const count = counts?.[tab.id] ?? null;
          const isActive = builtInActiveTab === tab.id;
          const activeStyle = ACTIVE_TAB_STYLES[tab.id];

          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => handleTabClick(tab.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-md border-2 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                isActive ? activeStyle.pill : 'border-transparent text-gray-900 hover:bg-gray-50'
              }`}
            >
              {tab.label}
              <span
                className={`inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full text-xs font-bold ${
                  isActive ? activeStyle.badge : 'bg-gray-100 text-gray-600'
                }`}
              >
                {count ?? '–'}
              </span>
            </button>
          );
        })}

        {/* Only the currently-active saved filter shows here, right next to
            the built-in tabs — every other saved filter stays inside the
            dropdown below and never clutters this row. */}
        {activeSavedFilter && (
          <button
            type="button"
            role="tab"
            aria-selected
            onClick={() => onApplySavedFilter(activeSavedFilter)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-md text-sm font-semibold whitespace-nowrap bg-blue-600 text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            {activeSavedFilter.name}
            {isModified && (
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-300" title="Modified" />
            )}
          </button>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-gray-300 text-sm font-semibold text-gray-900 hover:bg-gray-50 whitespace-nowrap"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              Saved filters
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64 bg-white">
            {savedFilters.length > 0 ? (
              savedFilters.map((saved) => {
                const isActive = activeSavedFilterId === saved.id;
                return (
                  <DropdownMenuItem
                    key={saved.id}
                    onClick={() => onApplySavedFilter(saved)}
                    className={`flex items-center justify-between gap-2 ${isActive ? 'bg-blue-50 text-blue-700' : ''}`}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      {isActive && <Check className="h-3.5 w-3.5 shrink-0" />}
                      <span className="truncate">{saved.name}</span>
                    </span>
                    {/* Only the creator gets an edit pencil — everyone else can
                        still see and apply the filter, just not change it. */}
                    {isOwnFilter(saved) && (
                      <Pencil
                        className="h-3.5 w-3.5 shrink-0 text-gray-400 hover:text-gray-700"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditSavedFilter(saved);
                        }}
                      />
                    )}
                  </DropdownMenuItem>
                );
              })
            ) : (
              <DropdownMenuItem disabled className="text-gray-400">
                No saved filters yet
              </DropdownMenuItem>
            )}

            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={onAddNewSavedFilter}
              className="flex items-center gap-2 font-semibold text-blue-600"
            >
              <Plus className="h-4 w-4" />
              Add New
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="flex-1" />
      </div>
    </div>
  );
};

export default QuickTabsRow;
