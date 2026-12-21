import React, { useEffect, useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import type { ServerFilters } from '@/types/incidentFilters';
import type { DateSpan } from './dateRangePresets';
import IncidentFilterFormFields from './IncidentFilterFormFields';
import { countActiveFilters } from './filterChipUtils';

interface FiltersPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appliedFilters: ServerFilters;
  onApply: (next: ServerFilters) => void;
  statusOptions: string[];
  priorityOptions: string[];
  locationOptions: string[];
  facilityOptions: string[];
  /** location name -> its facility names, built from the server's config */
  facilitiesByLocation: Record<string, string[]>;
  categoryOptions: string[];
  subcategoryOptions: string[];
  subcategoriesByCategory: Record<string, string[]>;
  dataSpan?: DateSpan;
}

const FiltersPanel: React.FC<FiltersPanelProps> = ({
  open,
  onOpenChange,
  appliedFilters,
  onApply,
  statusOptions,
  priorityOptions,
  locationOptions,
  facilityOptions,
  facilitiesByLocation,
  categoryOptions,
  subcategoryOptions,
  subcategoriesByCategory,
  dataSpan,
}) => {
  const [draft, setDraft] = useState<ServerFilters>(appliedFilters);
  // True while the user has landed on "Custom" in the date range but hasn't
  // actually picked dates yet — blocks Apply so it doesn't silently apply as
  // "All time" instead of the custom range they thought they were setting.
  const [customDatePending, setCustomDatePending] = useState(false);
  const [dateError, setDateError] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);

  // Re-seed the draft from whatever is currently applied every time the
  // panel opens, so a Cancel from a previous session never leaks in.
  useEffect(() => {
    if (open) {
      setDraft(appliedFilters);
      setCustomDatePending(false);
      setDateError(null);
    }
  }, [open, appliedFilters]);

  const handleApply = () => {
    if (customDatePending) {
      setDateError('Select the custom date range before applying');
      return;
    }
    setDateError(null);
    onApply(draft);
    onOpenChange(false);
  };

  const handleCancel = () => {
    onOpenChange(false);
  };

  const handleReset = () => {
    setDraft((prev) => ({
      ...prev,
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
    }));
    setCustomDatePending(false);
    setDateError(null);
    setResetKey((k) => k + 1);
  };

  const activeCount = countActiveFilters(draft);

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) handleCancel(); else onOpenChange(true); }}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-md flex flex-col p-0"
        onEscapeKeyDown={(e) => { e.preventDefault(); handleCancel(); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'TEXTAREA') {
            handleApply();
          }
        }}
      >
        <SheetHeader className="px-6 pt-6 pb-4 border-b border-gray-100 text-left">
          <SheetTitle>Filters</SheetTitle>
          <span className="text-sm text-gray-500">{activeCount} active</span>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <IncidentFilterFormFields
            key={resetKey}
            value={draft}
            onChange={setDraft}
            statusOptions={statusOptions}
            priorityOptions={priorityOptions}
            locationOptions={locationOptions}
            facilityOptions={facilityOptions}
            facilitiesByLocation={facilitiesByLocation}
            categoryOptions={categoryOptions}
            subcategoryOptions={subcategoryOptions}
            subcategoriesByCategory={subcategoriesByCategory}
            dataSpan={dataSpan}
            onPendingCustomDateChange={(pending) => {
              setCustomDatePending(pending);
              if (!pending) setDateError(null);
            }}
          />
        </div>

        <div className="flex flex-col gap-2 px-6 py-4 border-t border-gray-100">
          {dateError && <p className="text-sm text-red-600">{dateError}</p>}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={handleReset}
              className="text-sm font-semibold text-gray-500 underline hover:text-gray-700"
            >
              Reset
            </button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={handleCancel}>Cancel</Button>
              <Button onClick={handleApply}>Apply</Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default FiltersPanel;
