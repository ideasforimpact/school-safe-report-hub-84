import React from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import SelectStyleMultiSelect from './SelectStyleMultiSelect';
import type { ServerFilters } from '@/types/incidentFilters';
import type { DateSpan } from './dateRangePresets';
import DateRangeControl from './DateRangeControl';

interface IncidentFilterFormFieldsProps {
  value: ServerFilters;
  onChange: (next: ServerFilters) => void;
  statusOptions: string[];
  priorityOptions: string[];
  locationOptions: string[];
  facilityOptions: string[];
  /** location name -> its facility names, built from the server's config —
   * narrows the Facility list to the chosen Location, same pattern as
   * Category -> Subcategory below. */
  facilitiesByLocation: Record<string, string[]>;
  categoryOptions: string[];
  subcategoryOptions: string[];
  /** category name -> its subcategory names, built from the server's config */
  subcategoriesByCategory: Record<string, string[]>;
  dataSpan?: DateSpan;
  onPendingCustomDateChange?: (pending: boolean) => void;
}

const FIELD_LABEL = 'block text-xs font-bold uppercase tracking-wide text-gray-600 mb-2';

const IncidentFilterFormFields: React.FC<IncidentFilterFormFieldsProps> = ({
  value,
  onChange,
  statusOptions,
  priorityOptions,
  locationOptions,
  facilityOptions,
  facilitiesByLocation,
  categoryOptions,
  subcategoryOptions,
  subcategoriesByCategory,
  dataSpan,
  onPendingCustomDateChange,
}) => {
  const toggleMulti = (field: 'status' | 'priority', option: string) => {
    const current = value[field] ?? [];
    const next = current.includes(option)
      ? current.filter((o) => o !== option)
      : [...current, option];
    onChange({ ...value, [field]: next });
  };

  // Narrowed to the chosen Category's own subcategories — falls back to
  // every subcategory when no Category is picked yet, same pattern as
  // Location -> Facility below.
  const availableSubcategories = value.category ? (subcategoriesByCategory[value.category] ?? []) : subcategoryOptions;
  // Narrowed to the chosen Location's own facilities — falls back to every
  // facility when no Location is picked yet, same as the unfiltered dropdown
  // used to show.
  const availableFacilities = value.location ? (facilitiesByLocation[value.location] ?? []) : facilityOptions;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <span className={FIELD_LABEL}>Status</span>
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          {statusOptions.map((status) => (
            <label key={status} className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
              <Checkbox
                checked={(value.status ?? []).includes(status)}
                onCheckedChange={() => toggleMulti('status', status)}
              />
              {status}
            </label>
          ))}
        </div>
      </div>

      <div>
        <span className={FIELD_LABEL}>Priority</span>
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          {priorityOptions.map((priority) => (
            <label key={priority} className="flex items-center gap-2 text-sm text-gray-900 cursor-pointer">
              <Checkbox
                checked={(value.priority ?? []).includes(priority)}
                onCheckedChange={() => toggleMulti('priority', priority)}
              />
              {priority}
            </label>
          ))}
        </div>
      </div>

      <div>
        <span className={FIELD_LABEL}>Location</span>
        <Select
          value={value.location || 'all'}
          onValueChange={(v) => {
            const location = v === 'all' ? '' : v;
            // Changing Location clears Facility — a facility picked under the
            // old Location may not even exist under the new one.
            onChange({ ...value, location, facility: [] });
          }}
        >
          <SelectTrigger className="bg-white">
            <SelectValue placeholder="All Locations" />
          </SelectTrigger>
          <SelectContent className="bg-white border shadow-lg z-50">
            <SelectItem value="all">All Locations</SelectItem>
            {locationOptions.map((loc) => (
              <SelectItem key={loc} value={loc}>{loc}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div>
        <span className={FIELD_LABEL}>Facility</span>
        <SelectStyleMultiSelect
          options={availableFacilities}
          selected={value.facility ?? []}
          onChange={(facility) => onChange({ ...value, facility })}
          placeholder="All Facilities"
          className="bg-white"
        />
        {value.location && (
          <span className="block mt-1.5 text-xs text-gray-400">Showing facilities in {value.location}</span>
        )}
      </div>

      <div>
        <span className={FIELD_LABEL}>Category</span>
        <Select
          value={value.category || 'all'}
          onValueChange={(v) => {
            // Changing Category clears Subcategory — a subcategory picked
            // under the old Category may not even exist under the new one.
            onChange({ ...value, category: v === 'all' ? '' : v, subcategory: [] });
          }}
        >
          <SelectTrigger className="bg-white">
            <SelectValue placeholder="All Categories" />
          </SelectTrigger>
          <SelectContent className="bg-white border shadow-lg z-50">
            <SelectItem value="all">All Categories</SelectItem>
            {categoryOptions.map((cat) => (
              <SelectItem key={cat} value={cat}>{cat}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div>
        <span className={FIELD_LABEL}>Subcategory</span>
        <SelectStyleMultiSelect
          options={availableSubcategories}
          selected={value.subcategory ?? []}
          onChange={(subcategory) => onChange({ ...value, subcategory })}
          placeholder="All Subcategories"
          className="bg-white"
        />
        {value.category && (
          <span className="block mt-1.5 text-xs text-gray-400">Showing subcategories under {value.category}</span>
        )}
      </div>

      <div>
        <span className={FIELD_LABEL}>Date range</span>
        <DateRangeControl
          variant="inline"
          dateFrom={value.dateFrom}
          dateTo={value.dateTo}
          datePreset={value.datePreset}
          onChange={({ dateFrom, dateTo, datePreset }) => onChange({ ...value, dateFrom, dateTo, datePreset })}
          helperText="Same value as the chip in the top bar"
          dataSpan={dataSpan}
          onPendingCustomChange={onPendingCustomDateChange}
        />
      </div>
    </div>
  );
};

export default IncidentFilterFormFields;
