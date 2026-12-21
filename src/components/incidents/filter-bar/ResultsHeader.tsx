import React from 'react';
import { Check, ChevronDown, SlidersHorizontal } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { ServerFilters } from '@/types/incidentFilters';
import FilterChips from './FilterChips';
import { countActiveFilters, clearAllFilters } from './filterChipUtils';

interface ResultsHeaderProps {
  filters: ServerFilters;
  onFiltersChange: (next: ServerFilters, savedFilterId?: string | null) => void;
  resultCount: number;
  onOpenFilters: () => void;
  statusOptions?: string[];
}

const ResultsHeader: React.FC<ResultsHeaderProps> = ({ filters, onFiltersChange, resultCount, onOpenFilters, statusOptions }) => {
  const activeCount = countActiveFilters(filters);
  // Only the date sort is exposed for now — newest/oldest by the incident's
  // own date, not by when the record was created.
  const sortDirection = filters.sortDirection === 'asc' ? 'asc' : 'desc';
  const sortLabel = sortDirection === 'asc' ? 'Date (Oldest)' : 'Date (Newest)';

  const handleSortChange = (direction: 'asc' | 'desc') => {
    onFiltersChange({ ...filters, sortField: 'date', sortDirection: direction });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="text-lg font-semibold text-gray-900">
          {resultCount} incident{resultCount === 1 ? '' : 's'}
        </span>

        <div className="flex items-center gap-4 ml-auto">
          {activeCount > 0 && (
            <button
              type="button"
              onClick={() => onFiltersChange(clearAllFilters(filters), null)}
              className="text-sm font-medium text-gray-500 underline hover:text-gray-700"
            >
              Clear filters
            </button>
          )}

          <button
            type="button"
            onClick={onOpenFilters}
            className="flex items-center gap-2 px-3.5 py-2 rounded-lg border border-gray-200 bg-white text-sm font-semibold text-gray-900 hover:bg-gray-50"
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filters
            {activeCount > 0 && (
              <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-blue-600 text-white text-xs font-bold">
                {activeCount}
              </span>
            )}
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg border border-gray-200 bg-white text-sm font-semibold text-gray-900 hover:bg-gray-50 whitespace-nowrap"
              >
                {sortLabel}
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="bg-white">
              <DropdownMenuItem onClick={() => handleSortChange('desc')} className="flex items-center justify-between gap-2">
                Newest
                {sortDirection === 'desc' && <Check className="h-3.5 w-3.5" />}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleSortChange('asc')} className="flex items-center justify-between gap-2">
                Oldest
                {sortDirection === 'asc' && <Check className="h-3.5 w-3.5" />}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <FilterChips filters={filters} onChange={onFiltersChange} statusOptions={statusOptions} />
    </div>
  );
};

export default ResultsHeader;
