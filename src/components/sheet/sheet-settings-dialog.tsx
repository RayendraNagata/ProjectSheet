'use client';

import { AlertCircle, ArrowRight } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getFeatureAvailability } from '@/lib/sheet/column-mapping';
import {
  createSheetSettingsDraft,
  DUE_SOON_MAX,
  DUE_SOON_MIN,
  getDoneOptionGroups,
  isSheetSettingsDraftDirty,
  toggleDraftDoneOption,
  toggleDraftWorkingWeekday,
  validateSheetSettingsDraft,
  WEEKDAY_OPTIONS,
  type SettingsValidationError,
  type SheetSettingsDraft,
  type SheetSettingsTab,
} from '@/lib/sheet/sheet-settings-ops';
import type { PercentRollupMode, SheetDocument } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { getColorTokenClasses } from './color-tokens';
import { ColumnMappingForm } from './column-mapping-form';

const TAB_LABELS: Record<SheetSettingsTab, string> = {
  scheduling: 'Scheduling',
  mapping: 'Column Mapping',
  kanban: 'Kanban',
};

const TAB_ORDER: readonly SheetSettingsTab[] = ['scheduling', 'mapping', 'kanban'];

function TabErrorDot({ tabName }: { tabName: string }) {
  return (
    <>
      <span className="bg-destructive size-1.5 shrink-0 rounded-full" aria-hidden="true" />
      <span className="sr-only">{tabName} has validation errors</span>
    </>
  );
}

function findError(
  errors: readonly SettingsValidationError[],
  tab: SheetSettingsTab,
  field: string,
): string | null {
  return errors.find((err) => err.tab === tab && err.field === field)?.message ?? null;
}

function SheetSettingsForm({
  doc,
  initialTab,
  onCancel,
  onSave,
}: {
  doc: SheetDocument;
  initialTab: SheetSettingsTab;
  onCancel: () => void;
  onSave: (draft: SheetSettingsDraft) => boolean;
}) {
  const [activeTab, setActiveTab] = useState<SheetSettingsTab>(initialTab);
  const [draft, setDraft] = useState<SheetSettingsDraft>(() => createSheetSettingsDraft(doc));
  const [attemptedSave, setAttemptedSave] = useState(false);

  const isDirty = useMemo(() => isSheetSettingsDraftDirty(doc, draft), [doc, draft]);
  const validation = useMemo(() => validateSheetSettingsDraft(doc, draft), [doc, draft]);
  const showValidation = attemptedSave || isDirty;
  const visibleErrors = useMemo(
    () => (showValidation && !validation.ok ? validation.errors : []),
    [showValidation, validation],
  );

  const tabsWithErrors = useMemo(() => {
    const set = new Set<SheetSettingsTab>();
    for (const err of visibleErrors) {
      set.add(err.tab);
    }
    return set;
  }, [visibleErrors]);

  const orderedErrorTabs = TAB_ORDER.filter((tab) => tabsWithErrors.has(tab));
  const doneOptionGroups = useMemo(
    () => getDoneOptionGroups(doc.columns, draft.statusColId, draft.kanbanGroupByColId),
    [doc.columns, draft.statusColId, draft.kanbanGroupByColId],
  );
  const ganttMapped = useMemo(() => {
    const byId = new Map(doc.columns.map((col) => [col.id, col]));
    const startCol = draft.startDateColId !== null ? byId.get(draft.startDateColId) : undefined;
    const endCol = draft.endDateColId !== null ? byId.get(draft.endDateColId) : undefined;
    return startCol?.type === 'DATE' && endCol?.type === 'DATE' && startCol.id !== endCol.id;
  }, [doc.columns, draft.startDateColId, draft.endDateColId]);

  const workingWeekdaysError = findError(visibleErrors, 'scheduling', 'workingWeekdays');
  const autoStatusError = findError(visibleErrors, 'scheduling', 'autoStatusRollupEnabled');
  const dueSoonError = findError(visibleErrors, 'scheduling', 'dueSoonDays');
  const doneOptionsError = findError(visibleErrors, 'kanban', 'doneOptionIds');

  const availability = getFeatureAvailability(doc);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!validation.ok) {
      setAttemptedSave(true);
      const firstErrorTab = validation.errors[0]?.tab;
      if (firstErrorTab) {
        setActiveTab(firstErrorTab);
      }
      return;
    }
    if (!isDirty) {
      onCancel();
      return;
    }
    const ok = onSave(draft);
    if (ok) {
      onCancel();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Sheet settings</DialogTitle>
        <DialogDescription>
          Configure scheduling rules, semantic column mapping, and Kanban preferences for &ldquo;
          {doc.sheet.name}&rdquo;.
        </DialogDescription>
      </DialogHeader>

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as SheetSettingsTab)}
        className="flex min-h-0 flex-1 flex-col gap-3"
      >
        <TabsList className="w-full justify-start">
          <TabsTrigger value="scheduling">
            <span>Scheduling</span>
            {tabsWithErrors.has('scheduling') ? <TabErrorDot tabName="Scheduling" /> : null}
          </TabsTrigger>
          <TabsTrigger value="mapping">
            <span>Column Mapping</span>
            {tabsWithErrors.has('mapping') ? <TabErrorDot tabName="Column Mapping" /> : null}
          </TabsTrigger>
          <TabsTrigger value="kanban">
            <span>Kanban</span>
            {tabsWithErrors.has('kanban') ? <TabErrorDot tabName="Kanban" /> : null}
          </TabsTrigger>
        </TabsList>

        <div className="max-h-[60vh] overflow-y-auto pr-1">
          <TabsContent value="scheduling" className="space-y-4">
            <div className="border-border space-y-3 rounded-lg border p-3">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <label htmlFor="setting-working-days" className="text-xs font-semibold">
                    Working Days
                  </label>
                  <p className="text-muted-foreground text-xs">
                    Count only selected weekdays for durations, lags, and schedule rollups.
                  </p>
                </div>
                <Switch
                  id="setting-working-days"
                  checked={draft.workingDaysEnabled}
                  onCheckedChange={(checked) =>
                    setDraft((prev) => ({ ...prev, workingDaysEnabled: checked }))
                  }
                />
              </div>

              <div className="space-y-1.5">
                <div
                  role="group"
                  aria-label="Working weekdays"
                  className="grid grid-cols-7 gap-1.5"
                >
                  {WEEKDAY_OPTIONS.map(({ day, shortLabel, fullLabel }) => {
                    const active = draft.workingWeekdays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        disabled={!draft.workingDaysEnabled}
                        aria-pressed={active}
                        aria-label={fullLabel}
                        onClick={() =>
                          setDraft((prev) => toggleDraftWorkingWeekday(prev, day))
                        }
                        className={cn(
                          'focus-visible:ring-ring inline-flex h-8 items-center justify-center rounded-md border text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
                          active
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-input bg-background text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        {shortLabel}
                      </button>
                    );
                  })}
                </div>
                {!draft.workingDaysEnabled ? (
                  <p className="text-muted-foreground text-[11px]">
                    All 7 days count as working days while Working Days is off. Your weekday
                    selection is saved for when you turn it back on.
                  </p>
                ) : null}
                {workingWeekdaysError ? (
                  <p role="alert" className="text-destructive flex items-center gap-1 text-xs">
                    <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{workingWeekdaysError}</span>
                  </p>
                ) : null}
              </div>
            </div>

            <div className="border-border flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="space-y-0.5">
                <label htmlFor="setting-auto-schedule" className="text-xs font-semibold">
                  Auto-Schedule
                </label>
                <p className="text-muted-foreground text-xs">
                  Automatically push or pull successor tasks from Finish-to-Start dependencies.
                </p>
                {!ganttMapped ? (
                  <p className="text-muted-foreground text-[11px]">
                    Requires Start Date and End Date columns mapped in Column Mapping to take
                    effect.
                  </p>
                ) : null}
              </div>
              <Switch
                id="setting-auto-schedule"
                checked={draft.autoScheduleEnabled}
                onCheckedChange={(checked) =>
                  setDraft((prev) => ({ ...prev, autoScheduleEnabled: checked }))
                }
              />
            </div>

            <div className="border-border space-y-2 rounded-lg border p-3">
              <div className="grid gap-1.5 sm:grid-cols-[190px_1fr] sm:items-center sm:gap-3">
                <label htmlFor="setting-percent-rollup" className="text-xs font-semibold">
                  % Complete rollup mode
                </label>
                <Select
                  value={draft.percentRollupMode}
                  onValueChange={(value) =>
                    setDraft((prev) => ({
                      ...prev,
                      percentRollupMode: value as PercentRollupMode,
                    }))
                  }
                >
                  <SelectTrigger id="setting-percent-rollup" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DURATION_WEIGHTED">Duration-weighted average</SelectItem>
                    <SelectItem value="SIMPLE">Simple average</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <p className="text-muted-foreground text-xs">
                {draft.percentRollupMode === 'DURATION_WEIGHTED'
                  ? 'Longer child tasks carry proportionally more weight (falls back to simple average when all durations are 0).'
                  : 'All direct child tasks contribute equally regardless of duration.'}
              </p>
            </div>

            <div className="border-border space-y-2.5 rounded-lg border p-3">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <label htmlFor="setting-auto-status-rollup" className="text-xs font-semibold">
                    Auto-Status Rollup
                  </label>
                  <p className="text-muted-foreground text-xs">
                    Automatically compute parent Status from child tasks (Done, In Progress, or Not
                    Started). Parent Status cells become read-only.
                  </p>
                </div>
                <Switch
                  id="setting-auto-status-rollup"
                  checked={draft.autoStatusRollupEnabled}
                  aria-invalid={autoStatusError !== null || undefined}
                  onCheckedChange={(checked) =>
                    setDraft((prev) => ({ ...prev, autoStatusRollupEnabled: checked }))
                  }
                />
              </div>

              {autoStatusError ? (
                <div
                  role="alert"
                  className="border-destructive/30 bg-destructive/5 text-destructive flex flex-col gap-2 rounded-md border p-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-1.5">
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span>{autoStatusError}</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="shrink-0"
                    onClick={() => setActiveTab('mapping')}
                  >
                    <span>Go to Column Mapping</span>
                    <ArrowRight className="size-3" aria-hidden="true" />
                  </Button>
                </div>
              ) : !draft.autoStatusRollupEnabled && !availability.statusRollup ? (
                <p className="text-muted-foreground text-[11px]">
                  Before enabling, map a Status column and select Not Started, In Progress, and
                  Done options in Column Mapping.
                </p>
              ) : null}
            </div>

            <div className="border-border space-y-1.5 rounded-lg border p-3">
              <div className="grid gap-1.5 sm:grid-cols-[190px_120px] sm:items-center sm:gap-3">
                <label htmlFor="setting-due-soon-days" className="text-xs font-semibold">
                  Due soon threshold (days)
                </label>
                <Input
                  id="setting-due-soon-days"
                  type="text"
                  inputMode="numeric"
                  value={draft.dueSoonDaysInput}
                  aria-invalid={dueSoonError !== null || undefined}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, dueSoonDaysInput: event.target.value }))
                  }
                  className="h-8 tabular-nums"
                />
              </div>
              <p className="text-muted-foreground text-xs">
                Tasks ending within {DUE_SOON_MIN}–{DUE_SOON_MAX} days from today are flagged as
                Due Soon.
              </p>
              {dueSoonError ? (
                <p role="alert" className="text-destructive flex items-center gap-1 text-xs">
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{dueSoonError}</span>
                </p>
              ) : null}
            </div>
          </TabsContent>

          <TabsContent value="mapping">
            <ColumnMappingForm
              doc={doc}
              draft={draft}
              errors={visibleErrors}
              onChange={setDraft}
            />
          </TabsContent>

          <TabsContent value="kanban" className="space-y-4">
            <div className="border-border space-y-3 rounded-lg border p-3">
              <div>
                <div className="text-xs font-semibold">Done options</div>
                <p className="text-muted-foreground text-xs">
                  Selected options count as complete for alerts, Status Rollup, and Kanban
                  auto-complete.
                </p>
              </div>

              {doneOptionGroups.length === 0 ? (
                <div className="bg-muted/40 flex flex-col items-center gap-2 rounded-md p-4 text-center">
                  <p className="text-muted-foreground text-xs">
                    Map a Status or Kanban Group By Single Select column to choose Done options.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setActiveTab('mapping')}
                  >
                    <span>Go to Column Mapping</span>
                    <ArrowRight className="size-3" aria-hidden="true" />
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  {doneOptionGroups.map((group) => (
                    <div key={group.columnId} className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium">
                        <span>{group.columnName}</span>
                        <span className="text-muted-foreground">({group.roleLabel})</span>
                      </div>
                      {group.options.length === 0 ? (
                        <p className="text-muted-foreground text-xs">
                          This column has no options yet.
                        </p>
                      ) : (
                        <div className="space-y-1">
                          {group.options.map((opt) => {
                            const checked = draft.doneOptionIds.includes(opt.id);
                            const isRollupDone = draft.statusDoneOptionId === opt.id;
                            const tokenClasses = getColorTokenClasses(opt.color);
                            const checkboxId = `done-opt-${opt.id}`;
                            return (
                              <label
                                key={opt.id}
                                htmlFor={checkboxId}
                                className="hover:bg-muted/60 flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5"
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <Checkbox
                                    id={checkboxId}
                                    checked={checked}
                                    onCheckedChange={() =>
                                      setDraft((prev) => toggleDraftDoneOption(prev, opt.id))
                                    }
                                  />
                                  <span
                                    className={cn(
                                      'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                                      tokenClasses.badge,
                                    )}
                                  >
                                    <span
                                      className={cn('size-1.5 rounded-full', tokenClasses.dot)}
                                      aria-hidden="true"
                                    />
                                    <span className="truncate">{opt.label}</span>
                                  </span>
                                </span>
                                {isRollupDone ? (
                                  <span className="bg-muted text-muted-foreground shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium">
                                    Status Rollup Done
                                  </span>
                                ) : null}
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {doneOptionsError ? (
                <p role="alert" className="text-destructive flex items-center gap-1 text-xs">
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{doneOptionsError}</span>
                </p>
              ) : null}
            </div>

            <div className="border-border flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="space-y-0.5">
                <label htmlFor="setting-kanban-autocomplete" className="text-xs font-semibold">
                  Auto-complete % Complete on Done
                </label>
                <p className="text-muted-foreground text-xs">
                  Set % Complete to 100% when moving a leaf card into a Done lane.
                </p>
              </div>
              <Switch
                id="setting-kanban-autocomplete"
                checked={draft.kanbanAutoCompleteOnDone}
                onCheckedChange={(checked) =>
                  setDraft((prev) => ({ ...prev, kanbanAutoCompleteOnDone: checked }))
                }
              />
            </div>

            <div className="border-border flex items-start justify-between gap-4 rounded-lg border p-3">
              <div className="space-y-0.5">
                <label htmlFor="setting-kanban-hide-parents" className="text-xs font-semibold">
                  Hide parent / summary rows
                </label>
                <p className="text-muted-foreground text-xs">
                  Show only actionable leaf tasks on the Kanban board.
                </p>
              </div>
              <Switch
                id="setting-kanban-hide-parents"
                checked={draft.kanbanHideParentRows}
                onCheckedChange={(checked) =>
                  setDraft((prev) => ({ ...prev, kanbanHideParentRows: checked }))
                }
              />
            </div>

            <p className="text-muted-foreground text-[11px]">
              Kanban display preferences are saved as view state and are not added to undo history.
            </p>
          </TabsContent>
        </div>
      </Tabs>

      <DialogFooter className="sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 text-left">
          {orderedErrorTabs.length > 0 ? (
            <p role="alert" className="text-destructive text-xs font-medium">
              Fix issues in: {orderedErrorTabs.map((tab) => TAB_LABELS[tab]).join(', ')}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!isDirty}>
            Save changes
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export function SheetSettingsDialog({
  doc,
  open,
  openKey,
  initialTab,
  onOpenChange,
  onSave,
}: {
  doc: SheetDocument;
  open: boolean;
  openKey: number;
  initialTab: SheetSettingsTab;
  onOpenChange: (open: boolean) => void;
  onSave: (draft: SheetSettingsDraft) => boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-2xl">
        {open ? (
          <SheetSettingsForm
            key={`${doc.sheet.id}:${openKey}`}
            doc={doc}
            initialTab={initialTab}
            onCancel={() => onOpenChange(false)}
            onSave={onSave}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
