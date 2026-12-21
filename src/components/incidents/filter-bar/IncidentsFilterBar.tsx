import React, { useState } from 'react';
import { toast } from 'sonner';
import { emptyFilters, type ServerFilters, type TabCounts, type SavedIncidentFilter } from '@/types/incidentFilters';
import type { DateSpan } from './dateRangePresets';
import SearchRow from './SearchRow';
import QuickTabsRow from './QuickTabsRow';
import ResultsHeader from './ResultsHeader';
import FiltersPanel from './FiltersPanel';
import SavedFilterDialog from './SavedFilterDialog';

interface IncidentsFilterBarProps {
  filters: ServerFilters;
  onFiltersChange: (next: ServerFilters, savedFilterId?: string | null) => void;
  resultCount: number;
  tabCounts: TabCounts | null;
  countsLoading: boolean;
  statusOptions: string[];
  priorityOptions: string[];
  locationOptions: string[];
  facilityOptions: string[];
  facilitiesByLocation: Record<string, string[]>;
  categoryOptions: string[];
  subcategoryOptions: string[];
  subcategoriesByCategory: Record<string, string[]>;
  dataSpan?: DateSpan;
  savedFilters: SavedIncidentFilter[];
  activeSavedFilterId: string | null;
  currentEmployeeId?: string;
  onCreateSavedFilter: (name: string, filters: ServerFilters) => Promise<SavedIncidentFilter>;
  onUpdateSavedFilter: (id: string, patch: { name?: string; filters?: ServerFilters }) => Promise<SavedIncidentFilter>;
  onDeleteSavedFilter: (id: string) => Promise<void>;
  children?: React.ReactNode;
}

const IncidentsFilterBar: React.FC<IncidentsFilterBarProps> = ({
  filters,
  onFiltersChange,
  resultCount,
  tabCounts,
  countsLoading,
  statusOptions,
  priorityOptions,
  locationOptions,
  facilityOptions,
  facilitiesByLocation,
  categoryOptions,
  subcategoryOptions,
  subcategoriesByCategory,
  dataSpan,
  savedFilters,
  activeSavedFilterId,
  currentEmployeeId,
  onCreateSavedFilter,
  onUpdateSavedFilter,
  onDeleteSavedFilter,
  children,
}) => {
  const [panelOpen, setPanelOpen] = useState(false);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  // What "+ Add New" seeds the dialog with — recomputed at the moment it's
  // opened (see handleOpenAddNew) rather than derived inline.
  const [addDialogSeed, setAddDialogSeed] = useState<ServerFilters>(emptyFilters());
  const [editingFilter, setEditingFilter] = useState<SavedIncidentFilter | null>(null);
  const [dateResetKey, setDateResetKey] = useState(0);

  const handleFiltersChange = (next: ServerFilters, savedFilterId?: string | null) => {
    if (!next.dateFrom && !next.dateTo) setDateResetKey((k) => k + 1);
    onFiltersChange(next, savedFilterId);
  };

  // "+ Add New" / "Save filters" always starts from a blank slate — it never
  // pre-fills from whatever's currently applied on the page.
  const handleOpenAddNew = () => {
    setAddDialogSeed(emptyFilters());
    setAddDialogOpen(true);
  };

  const handleApplySavedFilter = (saved: SavedIncidentFilter) => {
    handleFiltersChange({ ...filters, ...saved.filters }, saved.id);
  };

  const handleCreate = async (name: string, draftFilters: ServerFilters) => {
    const created = await onCreateSavedFilter(name, draftFilters);
    handleFiltersChange({ ...filters, ...created.filters }, created.id);
    toast.success(`Saved filter "${created.name}" created`);
  };

  const handleEditSave = async (name: string, draftFilters: ServerFilters) => {
    if (!editingFilter) return;
    const updated = await onUpdateSavedFilter(editingFilter.id, { name, filters: draftFilters });
    // If the filter being edited is the one currently applied, refresh the
    // applied filters to match so the table reflects the edit immediately.
    if (activeSavedFilterId === updated.id) {
      handleFiltersChange({ ...filters, ...updated.filters }, updated.id);
    }
    toast.success(`Saved filter "${updated.name}" updated`);
  };

  const handleDelete = async () => {
    if (!editingFilter) return;
    await onDeleteSavedFilter(editingFilter.id);
    if (activeSavedFilterId === editingFilter.id) {
      handleFiltersChange(filters, null);
    }
    toast.success(`Saved filter "${editingFilter.name}" deleted`);
  };

  return (
    <div className="flex flex-col gap-3">
      <SearchRow
        filters={filters}
        onFiltersChange={handleFiltersChange}
        dataSpan={dataSpan}
        dateResetKey={dateResetKey}
      />
      <QuickTabsRow
        filters={filters}
        onFiltersChange={handleFiltersChange}
        counts={tabCounts}
        countsLoading={countsLoading}
        savedFilters={savedFilters}
        activeSavedFilterId={activeSavedFilterId}
        currentEmployeeId={currentEmployeeId}
        statusOptions={statusOptions}
        onApplySavedFilter={handleApplySavedFilter}
        onAddNewSavedFilter={handleOpenAddNew}
        onEditSavedFilter={(f) => setEditingFilter(f)}
      />

      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-gray-100">
          <ResultsHeader
            filters={filters}
            onFiltersChange={handleFiltersChange}
            resultCount={resultCount}
            onOpenFilters={() => setPanelOpen(true)}
            statusOptions={statusOptions}
          />
        </div>
        {children}
      </div>

      <FiltersPanel
        open={panelOpen}
        onOpenChange={setPanelOpen}
        appliedFilters={filters}
        onApply={handleFiltersChange}
        statusOptions={statusOptions}
        priorityOptions={priorityOptions}
        locationOptions={locationOptions}
        facilityOptions={facilityOptions}
        facilitiesByLocation={facilitiesByLocation}
        categoryOptions={categoryOptions}
        subcategoryOptions={subcategoryOptions}
        subcategoriesByCategory={subcategoriesByCategory}
        dataSpan={dataSpan}
      />

      {addDialogOpen && (
        <SavedFilterDialog
          open={addDialogOpen}
          onOpenChange={setAddDialogOpen}
          initialFilters={addDialogSeed}
          onSave={handleCreate}
          statusOptions={statusOptions}
          priorityOptions={priorityOptions}
          locationOptions={locationOptions}
          facilityOptions={facilityOptions}
          facilitiesByLocation={facilitiesByLocation}
          categoryOptions={categoryOptions}
          subcategoryOptions={subcategoryOptions}
          subcategoriesByCategory={subcategoriesByCategory}
          dataSpan={dataSpan}
        />
      )}

      {editingFilter && (
        <SavedFilterDialog
          open={!!editingFilter}
          onOpenChange={(open) => { if (!open) setEditingFilter(null); }}
          savedFilter={editingFilter}
          initialFilters={editingFilter.filters}
          onSave={handleEditSave}
          onDelete={handleDelete}
          statusOptions={statusOptions}
          priorityOptions={priorityOptions}
          locationOptions={locationOptions}
          facilityOptions={facilityOptions}
          facilitiesByLocation={facilitiesByLocation}
          categoryOptions={categoryOptions}
          subcategoryOptions={subcategoryOptions}
          subcategoriesByCategory={subcategoriesByCategory}
          dataSpan={dataSpan}
        />
      )}
    </div>
  );
};

export default IncidentsFilterBar;
