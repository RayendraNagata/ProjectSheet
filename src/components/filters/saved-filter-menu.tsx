'use client';

import {
  Bookmark,
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { FilterDefinition } from '@/lib/sheet/conditions';
import { MAX_FILTER_NAME_LENGTH, validateFilterDefinition } from '@/lib/sheet/filter-ops';
import type { Column, Id, SavedFilter } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';

export interface SavedFilterMenuProps {
  savedFilters: readonly SavedFilter[];
  activeSavedFilter: SavedFilter | null;
  effectiveFilter: FilterDefinition;
  columns: readonly Column[];
  isDirty: boolean;
  hasInvalidCondition: boolean;
  disabled?: boolean;
  onSelectSavedFilter: (filterId: Id | null) => void;
  onRevertSavedFilter: () => void;
  onCreateSavedFilter: (name: string) => Promise<boolean>;
  onUpdateSavedFilter: (filterId: Id) => Promise<boolean>;
  onRenameSavedFilter: (filterId: Id, name: string) => Promise<boolean>;
  onDeleteSavedFilter: (filterId: Id) => Promise<boolean>;
}

export function SavedFilterMenu({
  savedFilters,
  activeSavedFilter,
  effectiveFilter,
  columns,
  isDirty,
  hasInvalidCondition,
  disabled = false,
  onSelectSavedFilter,
  onRevertSavedFilter,
  onCreateSavedFilter,
  onUpdateSavedFilter,
  onRenameSavedFilter,
  onDeleteSavedFilter,
}: SavedFilterMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<SavedFilter | null>(null);
  const [renameName, setRenameName] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<SavedFilter | null>(null);

  const validationOutcome = validateFilterDefinition(effectiveFilter, columns);
  const definitionError = hasInvalidCondition
    ? 'Fix incomplete condition values before saving this filter.'
    : !validationOutcome.ok
      ? (validationOutcome.errors[0]?.message ?? 'Invalid filter definition.')
      : null;

  const openSaveDialog = () => {
    setMenuOpen(false);
    setSaveName('');
    setSaveError(definitionError);
    setSaveDialogOpen(true);
  };

  const handleConfirmSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (definitionError !== null) {
      setSaveError(definitionError);
      return;
    }
    const trimmed = saveName.trim();
    if (trimmed.length === 0) {
      setSaveError('Enter a name for the saved filter.');
      return;
    }
    if (trimmed.length > MAX_FILTER_NAME_LENGTH) {
      setSaveError(`Name must be at most ${MAX_FILTER_NAME_LENGTH} characters.`);
      return;
    }
    setSaveError(null);
    setIsBusy(true);
    try {
      const ok = await onCreateSavedFilter(trimmed);
      if (ok) {
        setSaveDialogOpen(false);
        setSaveName('');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleUpdateActive = async () => {
    if (!activeSavedFilter || definitionError !== null) {
      return;
    }
    setIsBusy(true);
    try {
      const ok = await onUpdateSavedFilter(activeSavedFilter.id);
      if (ok) {
        setMenuOpen(false);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const openRenameDialog = (filter: SavedFilter) => {
    setMenuOpen(false);
    setRenameTarget(filter);
    setRenameName(filter.name);
    setRenameError(null);
  };

  const handleConfirmRename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameName.trim();
    if (trimmed.length === 0) {
      setRenameError('Enter a name for the saved filter.');
      return;
    }
    if (trimmed.length > MAX_FILTER_NAME_LENGTH) {
      setRenameError(`Name must be at most ${MAX_FILTER_NAME_LENGTH} characters.`);
      return;
    }
    if (trimmed === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    setRenameError(null);
    setIsBusy(true);
    try {
      const ok = await onRenameSavedFilter(renameTarget.id, trimmed);
      if (ok) {
        setRenameTarget(null);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const openDeleteDialog = (filter: SavedFilter) => {
    setMenuOpen(false);
    setDeleteTarget(filter);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setIsBusy(true);
    try {
      const ok = await onDeleteSavedFilter(deleteTarget.id);
      if (ok) {
        setDeleteTarget(null);
      }
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant={activeSavedFilter !== null ? 'secondary' : 'outline'}
            size="xs"
            disabled={disabled}
            aria-label={
              activeSavedFilter
                ? `Saved filters — active: ${activeSavedFilter.name}${isDirty ? ' (modified)' : ''}`
                : 'Saved filters'
            }
            className="max-w-[120px] xl:max-w-[144px]"
          >
            <Bookmark className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden truncate sm:inline">
              {activeSavedFilter ? activeSavedFilter.name : 'Saved filters'}
            </span>
            {activeSavedFilter !== null && isDirty ? (
              <span
                aria-label="Modified"
                title="Unsaved changes to this saved filter"
                className="size-1.5 shrink-0 rounded-full bg-amber-500"
              />
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-1.5">
          <div className="mb-1 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Saved filters
          </div>

          <button
            type="button"
            onClick={() => {
              onSelectSavedFilter(null);
              setMenuOpen(false);
            }}
            className="hover:bg-muted focus-visible:ring-ring flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs focus-visible:ring-2 focus-visible:outline-none"
          >
            <Check
              className={cn(
                'size-3.5 shrink-0',
                activeSavedFilter === null ? 'text-primary opacity-100' : 'opacity-0',
              )}
              aria-hidden="true"
            />
            <span className="truncate">All rows (no saved filter)</span>
          </button>

          {savedFilters.length > 0 ? (
            <ul className="mt-0.5 max-h-56 space-y-0.5 overflow-y-auto">
              {savedFilters.map((filter) => {
                const isActive = activeSavedFilter?.id === filter.id;
                return (
                  <li
                    key={filter.id}
                    className="group hover:bg-muted flex items-center gap-0.5 rounded pr-1"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSavedFilter(filter.id);
                        setMenuOpen(false);
                      }}
                      className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left text-xs focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <Check
                        className={cn(
                          'size-3.5 shrink-0',
                          isActive ? 'text-primary opacity-100' : 'opacity-0',
                        )}
                        aria-hidden="true"
                      />
                      <span className={cn('truncate', isActive && 'font-medium')}>
                        {filter.name}
                      </span>
                      {isActive && isDirty ? (
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-full bg-amber-500"
                        />
                      ) : null}
                    </button>
                    <button
                      type="button"
                      aria-label={`Rename saved filter ${filter.name}`}
                      title="Rename"
                      onClick={() => openRenameDialog(filter)}
                      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-6 shrink-0 items-center justify-center rounded opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                    >
                      <Pencil className="size-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete saved filter ${filter.name}`}
                      title="Delete"
                      onClick={() => openDeleteDialog(filter)}
                      className="text-muted-foreground hover:text-destructive focus-visible:ring-ring inline-flex size-6 shrink-0 items-center justify-center rounded opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                    >
                      <Trash2 className="size-3" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground px-2 py-2 text-xs">No saved filters yet.</p>
          )}

          <div className="bg-border my-1.5 h-px" aria-hidden="true" />

          {activeSavedFilter !== null && isDirty ? (
            <div className="mb-1 space-y-0.5">
              <button
                type="button"
                disabled={isBusy || definitionError !== null}
                title={definitionError ?? undefined}
                onClick={handleUpdateActive}
                className="hover:bg-muted focus-visible:ring-ring flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 focus-visible:ring-2 focus-visible:outline-none"
              >
                <Save className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">Update &ldquo;{activeSavedFilter.name}&rdquo;</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  onRevertSavedFilter();
                  setMenuOpen(false);
                }}
                className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs focus-visible:ring-2 focus-visible:outline-none"
              >
                <RotateCcw className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Revert changes</span>
              </button>
              {definitionError !== null ? (
                <p className="text-destructive px-2 py-0.5 text-[11px]">{definitionError}</p>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            disabled={isBusy}
            onClick={openSaveDialog}
            className="hover:bg-muted focus-visible:ring-ring flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs focus-visible:ring-2 focus-visible:outline-none"
          >
            <Plus className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Save as new filter…</span>
          </button>
        </PopoverContent>
      </Popover>

      <Dialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen}>
        <DialogContent className="sm:max-w-sm">
          <form onSubmit={handleConfirmSave}>
            <DialogHeader>
              <DialogTitle>Save as new filter</DialogTitle>
              <DialogDescription>
                Saves the current search, filter conditions, and sort keys for quick reuse.
              </DialogDescription>
            </DialogHeader>
            <div className="my-4 space-y-2">
              <label htmlFor="saved-filter-name" className="text-xs font-medium">
                Filter name
              </label>
              <Input
                id="saved-filter-name"
                value={saveName}
                maxLength={MAX_FILTER_NAME_LENGTH}
                placeholder="e.g. Overdue tasks"
                autoFocus
                onChange={(event) => {
                  setSaveName(event.target.value);
                  if (saveError !== null && definitionError === null) {
                    setSaveError(null);
                  }
                }}
              />
              {saveError ? (
                <p role="alert" className="text-destructive text-xs">
                  {saveError}
                </p>
              ) : null}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSaveDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isBusy || definitionError !== null}
              >
                Save filter
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <form onSubmit={handleConfirmRename}>
            <DialogHeader>
              <DialogTitle>Rename saved filter</DialogTitle>
              <DialogDescription>
                Update the display name for this saved filter.
              </DialogDescription>
            </DialogHeader>
            <div className="my-4 space-y-2">
              <label htmlFor="rename-filter-name" className="text-xs font-medium">
                Filter name
              </label>
              <Input
                id="rename-filter-name"
                value={renameName}
                maxLength={MAX_FILTER_NAME_LENGTH}
                autoFocus
                onChange={(event) => {
                  setRenameName(event.target.value);
                  if (renameError !== null) {
                    setRenameError(null);
                  }
                }}
              />
              {renameError ? (
                <p role="alert" className="text-destructive text-xs">
                  {renameError}
                </p>
              ) : null}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRenameTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={isBusy}>
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete saved filter</DialogTitle>
            <DialogDescription>
              Delete &ldquo;{deleteTarget?.name}&rdquo;? Your sheet rows and columns will not be affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={isBusy}
              onClick={handleConfirmDelete}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
