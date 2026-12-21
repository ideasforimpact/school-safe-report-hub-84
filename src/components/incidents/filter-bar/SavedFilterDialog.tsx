import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConfirmationDialog } from '@/components/ui/confirmation-dialog';
import type { ServerFilters, SavedIncidentFilter } from '@/types/incidentFilters';
import type { DateSpan } from './dateRangePresets';
import IncidentFilterFormFields from './IncidentFilterFormFields';
import { countActiveFilters } from './filterChipUtils';

interface SavedFilterDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present = Edit mode (title/subtitle/Delete follow the saved filter); absent = Add mode. */
  savedFilter?: SavedIncidentFilter | null;
  /** Seed for the draft — current applied filters (Add) or the saved filter's own filters (Edit/Save as new). */
  initialFilters: ServerFilters;
  initialName?: string;
  onSave: (name: string, filters: ServerFilters) => Promise<void>;
  onDelete?: () => Promise<void>;
  statusOptions: string[];
  priorityOptions: string[];
  locationOptions: string[];
  facilityOptions: string[];
  facilitiesByLocation: Record<string, string[]>;
  categoryOptions: string[];
  subcategoryOptions: string[];
  subcategoriesByCategory: Record<string, string[]>;
  dataSpan?: DateSpan;
}

const SavedFilterDialog: React.FC<SavedFilterDialogProps> = ({
  open,
  onOpenChange,
  savedFilter,
  initialFilters,
  initialName,
  onSave,
  onDelete,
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
  const isEdit = !!savedFilter;
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<ServerFilters>(initialFilters);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // True while the user has landed on "Custom" in the date range but hasn't
  // actually picked dates yet — blocks Save so it doesn't silently save as
  // "All time" instead of the custom range they thought they were setting.
  const [customDatePending, setCustomDatePending] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(initialName ?? savedFilter?.name ?? '');
    setDraft(initialFilters);
    setError(null);
    setCustomDatePending(false);
  }, [open, initialFilters, initialName, savedFilter]);

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Filter name is required');
      return;
    }
    if (customDatePending) {
      setError('Select the custom date range before saving');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(trimmed, draft);
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save filter');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!onDelete) return;
    setDeleting(true);
    try {
      await onDelete();
      setConfirmDeleteOpen(false);
      onOpenChange(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col p-0">
          <DialogHeader className="px-6 pt-6 pb-2 text-left">
            <DialogTitle>{isEdit ? 'Edit saved filter' : 'Add New'}</DialogTitle>
            <span className="text-sm text-gray-500">
              {isEdit
                ? savedFilter?.name
                : countActiveFilters(initialFilters) > 0
                  ? 'Pre-filled with what you have applied'
                  : 'Choose the filters to save'}
            </span>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto px-6 py-4 flex flex-col gap-6">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wide text-gray-600 mb-2">
                Saved filter name <span className="text-red-500">*</span>
              </label>
              <Input
                value={name}
                onChange={(e) => {
                  const next = e.target.value;
                  setName(next);
                  if (error === 'Filter name is required' && next.trim()) setError(null);
                }}
                placeholder="e.g. My open facility incidents"
                maxLength={100}
              />
              {error && <p className="mt-1.5 text-sm text-red-600">{error}</p>}
            </div>

            <IncidentFilterFormFields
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
                if (!pending) setError(null);
              }}
            />
          </div>

          <DialogFooter className="px-6 py-4 border-t border-gray-100 flex items-center sm:justify-between">
            {isEdit && onDelete ? (
              <Button
                variant="outline"
                className="text-red-600 border-red-200 hover:bg-red-50 hover:text-red-700 mr-auto"
                onClick={() => setConfirmDeleteOpen(true)}
                disabled={saving}
              >
                Delete
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={handleSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && onDelete && (
        <ConfirmationDialog
          open={confirmDeleteOpen}
          onOpenChange={setConfirmDeleteOpen}
          title="Delete saved filter"
          description={`This will permanently delete "${savedFilter?.name}". This can't be undone.`}
          itemName={savedFilter?.name ?? ''}
          action="delete"
          onConfirm={handleConfirmDelete}
          isLoading={deleting}
        />
      )}
    </>
  );
};

export default SavedFilterDialog;
