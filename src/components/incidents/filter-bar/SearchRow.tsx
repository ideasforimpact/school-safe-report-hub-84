import React, { useState } from 'react';
import { Search, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import type { ServerFilters } from '@/types/incidentFilters';
import type { DateSpan } from './dateRangePresets';
import DateRangeControl from './DateRangeControl';

interface SearchRowProps {
  filters: ServerFilters;
  onFiltersChange: (next: ServerFilters) => void;
  dataSpan?: DateSpan;
  /** Bumped by the parent whenever filters are bulk-cleared with an empty
   * date range, forcing the date control to remount and drop its own
   * internal "landed on Custom" state — see IncidentsFilterBar. */
  dateResetKey?: number;
}

const SearchRow: React.FC<SearchRowProps> = ({ filters, onFiltersChange, dataSpan, dateResetKey }) => {
  const [searchDraft, setSearchDraft] = useState(filters.search || '');

  // Keep the input in sync when search is cleared elsewhere (e.g. Clear filters)
  React.useEffect(() => {
    setSearchDraft(filters.search || '');
  }, [filters.search]);

  const commitSearch = (value: string = searchDraft) => {
    if (value === (filters.search || '')) return;
    onFiltersChange({ ...filters, search: value });
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setSearchDraft(next);
    // Clearing the box to empty (e.g. holding backspace) reloads immediately —
    // only a non-empty search waits for Enter/the Search button, so we're not
    // firing a request on every keystroke.
    if (next === '') commitSearch('');
  };

  return (
    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-white border border-gray-200 rounded-lg p-3">
      <div className="relative flex-1">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 h-4 w-4" />
        <Input
          value={searchDraft}
          onChange={handleChange}
          onKeyDown={(e) => { if (e.key === 'Enter') commitSearch(); }}
          placeholder="Search by Ticket ID, Category, Subcategory, Priority, Created By, or Assigned To"
          className="pl-10 pr-9"
        />
        {searchDraft && (
          <button
            type="button"
            onClick={() => {
              setSearchDraft('');
              commitSearch('');
            }}
            aria-label="Clear search"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <DateRangeControl
        key={dateResetKey}
        variant="button"
        dateFrom={filters.dateFrom}
        dateTo={filters.dateTo}
        datePreset={filters.datePreset}
        onChange={({ dateFrom, dateTo, datePreset }) => onFiltersChange({ ...filters, dateFrom, dateTo, datePreset })}
        dataSpan={dataSpan}
      />
    </div>
  );
};

export default SearchRow;
