'use client';

import { AlertCircle, Lock } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { compareByPosition } from '@/lib/fractional-index';
import { COLUMN_TYPE_LABELS } from '@/lib/sheet/column-ops';
import {
  getEligibleColumnsForSlot,
  updateDraftKanbanColumn,
  updateDraftStatusColumn,
  updateDraftStatusDoneOption,
  type SettingsValidationError,
  type SheetSettingsDraft,
} from '@/lib/sheet/sheet-settings-ops';
import type { ColorToken, Column, Id, SheetDocument } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { getColorTokenClasses } from './color-tokens';

const UNMAPPED_VALUE = '__unmapped__';

function findFieldError(
  errors: readonly SettingsValidationError[],
  field: string,
): string | null {
  const match = errors.find((err) => err.tab === 'mapping' && err.field === field);
  return match?.message ?? null;
}

function SlotError({ message }: { message: string | null }) {
  if (!message) {
    return null;
  }
  return (
    <p role="alert" className="text-destructive flex items-center gap-1 text-xs">
      <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

function ReadOnlySlotRow({
  label,
  description,
  column,
  emptyText,
}: {
  label: string;
  description: string;
  column: Column | undefined;
  emptyText: string;
}) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[170px_1fr] sm:items-start sm:gap-3">
      <div className="sm:pt-1.5">
        <div className="text-xs font-medium">{label}</div>
        <p className="text-muted-foreground text-[11px] leading-snug">{description}</p>
      </div>
      <div className="border-input bg-muted/40 flex h-8 items-center justify-between gap-2 rounded-lg border px-2.5 text-xs">
        {column ? (
          <>
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
              <Lock className="text-muted-foreground size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{column.name}</span>
            </span>
            <span className="bg-background text-muted-foreground shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium">
              {COLUMN_TYPE_LABELS[column.type]}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground truncate">{emptyText}</span>
        )}
      </div>
    </div>
  );
}

function NullableColumnSelectRow({
  id,
  label,
  description,
  value,
  options,
  disabledOption,
  emptyHint,
  error,
  onChange,
}: {
  id: string;
  label: string;
  description: string;
  value: Id | null;
  options: readonly Column[];
  disabledOption?: { column: Column; reason: string } | null;
  emptyHint?: string;
  error: string | null;
  onChange: (nextId: Id | null) => void;
}) {
  const selectValue = value ?? UNMAPPED_VALUE;
  const hasAnySelectable = options.length > 0;

  return (
    <div className="grid gap-1.5 sm:grid-cols-[170px_1fr] sm:items-start sm:gap-3">
      <label htmlFor={id} className="sm:pt-1.5">
        <div className="text-xs font-medium">{label}</div>
        <p className="text-muted-foreground text-[11px] leading-snug">{description}</p>
      </label>
      <div className="min-w-0 space-y-1">
        <Select
          value={selectValue}
          onValueChange={(next) => onChange(next === UNMAPPED_VALUE ? null : next)}
        >
          <SelectTrigger id={id} className="w-full" aria-invalid={error !== null || undefined}>
            <SelectValue placeholder="Not mapped" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={UNMAPPED_VALUE}>
              <span className="text-muted-foreground">Not mapped</span>
            </SelectItem>
            {options.map((col) => (
              <SelectItem key={col.id} value={col.id}>
                <span>{col.name}</span>
                <span className="text-muted-foreground ml-1.5 text-[11px]">
                  {COLUMN_TYPE_LABELS[col.type]}
                </span>
              </SelectItem>
            ))}
            {disabledOption ? (
              <SelectItem value={disabledOption.column.id} disabled>
                <span>
                  {disabledOption.column.name} ({disabledOption.reason})
                </span>
              </SelectItem>
            ) : null}
          </SelectContent>
        </Select>
        {!hasAnySelectable && emptyHint ? (
          <p className="text-muted-foreground text-[11px]">{emptyHint}</p>
        ) : null}
        <SlotError message={error} />
      </div>
    </div>
  );
}

function StatusOptionSelect({
  id,
  label,
  value,
  options,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: Id | null;
  options: readonly { id: Id; label: string; color: ColorToken }[];
  error: string | null;
  onChange: (nextOptionId: Id | null) => void;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <Select
        value={value ?? UNMAPPED_VALUE}
        onValueChange={(next) => onChange(next === UNMAPPED_VALUE ? null : next)}
      >
        <SelectTrigger id={id} className="w-full" aria-invalid={error !== null || undefined}>
          <SelectValue placeholder="Select option" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={UNMAPPED_VALUE}>
            <span className="text-muted-foreground">Not set</span>
          </SelectItem>
          {options.map((opt) => {
            const tokenClasses = getColorTokenClasses(opt.color);
            return (
              <SelectItem key={opt.id} value={opt.id}>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={cn('size-2.5 shrink-0 rounded-full', tokenClasses.dot)}
                    aria-hidden="true"
                  />
                  <span>{opt.label}</span>
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      <SlotError message={error} />
    </div>
  );
}

export function ColumnMappingForm({
  doc,
  draft,
  errors,
  onChange,
}: {
  doc: SheetDocument;
  draft: SheetSettingsDraft;
  errors: readonly SettingsValidationError[];
  onChange: (next: SheetSettingsDraft) => void;
}) {
  const byId = new Map(doc.columns.map((col) => [col.id, col]));
  const primaryCol = byId.get(doc.viewConfig.primaryColId);
  const predCol =
    getEligibleColumnsForSlot(doc.columns, 'predecessorColId')[0] ??
    (doc.viewConfig.predecessorColId !== null ? byId.get(doc.viewConfig.predecessorColId) : undefined);

  const startOptions = getEligibleColumnsForSlot(doc.columns, 'startDateColId', {
    startDateColId: draft.startDateColId,
    endDateColId: draft.endDateColId,
  });
  const endOptions = getEligibleColumnsForSlot(doc.columns, 'endDateColId', {
    startDateColId: draft.startDateColId,
    endDateColId: draft.endDateColId,
  });
  const durationOptions = getEligibleColumnsForSlot(doc.columns, 'durationColId');
  const percentOptions = getEligibleColumnsForSlot(doc.columns, 'percentCompleteColId');
  const singleSelectOptions = getEligibleColumnsForSlot(doc.columns, 'statusColId');

  const usedAsEndCol =
    draft.endDateColId !== null ? byId.get(draft.endDateColId) : undefined;
  const usedAsStartCol =
    draft.startDateColId !== null ? byId.get(draft.startDateColId) : undefined;

  const statusCol =
    draft.statusColId !== null ? byId.get(draft.statusColId) : undefined;
  const statusSelectOptions =
    statusCol?.type === 'SINGLE_SELECT' ? statusCol.config.options : [];

  const totalDateColumns = [...doc.columns]
    .sort(compareByPosition)
    .filter((col) => col.type === 'DATE').length;

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <ReadOnlySlotRow
          label="Primary column"
          description="Hosts hierarchy controls and sticky labels."
          column={primaryCol}
          emptyText="No primary column found"
        />

        <NullableColumnSelectRow
          id="map-start-date"
          label="Start Date"
          description="Task start date for Gantt & rollups."
          value={draft.startDateColId}
          options={startOptions}
          disabledOption={
            usedAsEndCol?.type === 'DATE'
              ? { column: usedAsEndCol, reason: 'used as End Date' }
              : null
          }
          emptyHint={
            totalDateColumns === 0
              ? 'Add a Date column to the sheet to map Start Date.'
              : 'All Date columns are currently assigned to End Date.'
          }
          error={findFieldError(errors, 'startDateColId')}
          onChange={(nextId) => onChange({ ...draft, startDateColId: nextId })}
        />

        <NullableColumnSelectRow
          id="map-end-date"
          label="End Date"
          description="Task finish date for Gantt, alerts & rollups."
          value={draft.endDateColId}
          options={endOptions}
          disabledOption={
            usedAsStartCol?.type === 'DATE'
              ? { column: usedAsStartCol, reason: 'used as Start Date' }
              : null
          }
          emptyHint={
            totalDateColumns === 0
              ? 'Add a Date column to the sheet to map End Date.'
              : 'All Date columns are currently assigned to Start Date.'
          }
          error={findFieldError(errors, 'endDateColId')}
          onChange={(nextId) => onChange({ ...draft, endDateColId: nextId })}
        />

        <NullableColumnSelectRow
          id="map-duration"
          label="Duration"
          description="Task length in days (0 = milestone)."
          value={draft.durationColId}
          options={durationOptions}
          emptyHint="No Duration columns yet. Durations are computed in memory when unmapped."
          error={findFieldError(errors, 'durationColId')}
          onChange={(nextId) => onChange({ ...draft, durationColId: nextId })}
        />

        <NullableColumnSelectRow
          id="map-percent"
          label="% Complete"
          description="Progress or Percent-formatted Number."
          value={draft.percentCompleteColId}
          options={percentOptions}
          emptyHint="Add a Progress column or a Number column formatted as Percent."
          error={findFieldError(errors, 'percentCompleteColId')}
          onChange={(nextId) => onChange({ ...draft, percentCompleteColId: nextId })}
        />

        <ReadOnlySlotRow
          label="Predecessors"
          description="Automatically bound to the single Predecessor column."
          column={predCol}
          emptyText="Unmapped — add a Predecessor column in the grid"
        />

        <NullableColumnSelectRow
          id="map-status"
          label="Status"
          description="Single Select used for status & completion."
          value={draft.statusColId}
          options={singleSelectOptions}
          emptyHint="Add a Single Select column to map Status."
          error={findFieldError(errors, 'statusColId')}
          onChange={(nextId) => onChange(updateDraftStatusColumn(draft, nextId, doc.columns))}
        />

        {draft.statusColId !== null && statusCol?.type === 'SINGLE_SELECT' ? (
          <div className="border-border bg-muted/30 space-y-2.5 rounded-lg border p-3 sm:ml-[182px]">
            <div>
              <div className="text-xs font-semibold">Status Rollup Options</div>
              <p className="text-muted-foreground text-[11px]">
                Used when Auto-Status Rollup is turned on. Selecting Done automatically marks it
                as a Kanban Done option.
              </p>
            </div>
            {statusSelectOptions.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                &ldquo;{statusCol.name}&rdquo; has no options yet. Edit its options from the column
                menu first.
              </p>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-3">
                <StatusOptionSelect
                  id="map-status-not-started"
                  label="Not Started"
                  value={draft.statusNotStartedOptionId}
                  options={statusSelectOptions}
                  error={findFieldError(errors, 'statusNotStartedOptionId')}
                  onChange={(nextId) =>
                    onChange({ ...draft, statusNotStartedOptionId: nextId })
                  }
                />
                <StatusOptionSelect
                  id="map-status-in-progress"
                  label="In Progress"
                  value={draft.statusInProgressOptionId}
                  options={statusSelectOptions}
                  error={findFieldError(errors, 'statusInProgressOptionId')}
                  onChange={(nextId) =>
                    onChange({ ...draft, statusInProgressOptionId: nextId })
                  }
                />
                <StatusOptionSelect
                  id="map-status-done"
                  label="Done"
                  value={draft.statusDoneOptionId}
                  options={statusSelectOptions}
                  error={findFieldError(errors, 'statusDoneOptionId')}
                  onChange={(nextId) =>
                    onChange(updateDraftStatusDoneOption(draft, nextId))
                  }
                />
              </div>
            )}
          </div>
        ) : null}

        <NullableColumnSelectRow
          id="map-kanban"
          label="Kanban Group By"
          description="Single Select column defining board lanes."
          value={draft.kanbanGroupByColId}
          options={singleSelectOptions}
          emptyHint="Add a Single Select column to enable the Kanban view."
          error={findFieldError(errors, 'kanbanGroupByColId')}
          onChange={(nextId) => onChange(updateDraftKanbanColumn(draft, nextId, doc.columns))}
        />
      </div>
    </div>
  );
}
