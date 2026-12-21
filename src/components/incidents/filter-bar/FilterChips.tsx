import React from 'react';
import { X } from 'lucide-react';
import type { ServerFilters } from '@/types/incidentFilters';
import { buildFilterChips, clearFilterField } from './filterChipUtils';

interface FilterChipsProps {
  filters: ServerFilters;
  onChange: (next: ServerFilters) => void;
  statusOptions?: string[];
}

const FilterChips: React.FC<FilterChipsProps> = ({ filters, onChange, statusOptions }) => {
  const chips = buildFilterChips(filters, statusOptions);

  if (chips.length === 0) return null;

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {chips.map((chip) => (
        <div
          key={chip.field}
          className="flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-full bg-blue-50 border border-blue-100 text-sm text-blue-900"
        >
          <span>
            <span className="text-blue-400">{chip.label}:</span> {chip.displayValue}
          </span>
          <button
            type="button"
            aria-label={`Remove filter ${chip.label}: ${chip.displayValue}`}
            onClick={() => onChange(clearFilterField(filters, chip.field))}
            className="flex items-center justify-center h-[18px] w-[18px] rounded-full text-blue-400 hover:bg-blue-100 hover:text-blue-700"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </div>
      ))}
    </div>
  );
};

export default FilterChips;
