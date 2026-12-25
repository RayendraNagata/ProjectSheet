'use client';

import { AlertTriangle, Plus, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { getColorTokenClasses } from '@/components/sheet/color-tokens';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { getColumnMappedSlots, MAPPING_SLOT_LABELS } from '@/lib/sheet/column-mapping';
import {
  COLUMN_NAME_MAX,
  COLUMN_TYPE_LABELS,
  hasPredecessorColumn,
  instantiateSelectOptionPreset,
  parseQuickSelectOptions,
  SELECT_OPTION_PRESETS,
  validateColumnNameInput,
  type SelectOptionPresetKey,
} from '@/lib/sheet/column-ops';
import { countRulesReferencingColumn } from '@/lib/sheet/formatting';
import {
  COLUMN_TYPES,
  type Column,
  type ColumnConfig,
  type ColumnType,
  type ConditionalRule,
  type Id,
  type SelectOption,
  type SheetDocument,
} from '@/lib/sheet/types';
import { cn } from '@/lib/utils';

export interface AddColumnTarget {
  referenceColId: Id | null;
  placement: 'left' | 'right' | 'end';
  referenceColName?: string;
}

interface AddColumnDialogProps {
  doc: SheetDocument;
  target: AddColumnTarget | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (
    name: string,
    type: ColumnType,
    target: AddColumnTarget,
    config?: ColumnConfig,
  ) => boolean;
}

function AddColumnForm({
  doc,
  target,
  onCancel,
  onConfirm,
}: {
  doc: SheetDocument;
  target: AddColumnTarget;
  onCancel: () => void;
  onConfirm: (
    name: string,
    type: ColumnType,
    target: AddColumnTarget,
    config?: ColumnConfig,
  ) => boolean;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<ColumnType>('TEXT');
  const [touched, setTouched] = useState(false);
  const [selectOptions, setSelectOptions] = useState<SelectOption[]>([]);
  const [quickOptionsInput, setQuickOptionsInput] = useState('');

  const isSelectType = type === 'SINGLE_SELECT' || type === 'MULTI_SELECT';
  const predExists = hasPredecessorColumn(doc.columns);
  const nameCheck = validateColumnNameInput(name, doc.columns);
  const showError = (touched || name.trim().length > 0) && !nameCheck.ok;
  const placementDescription =
    target.placement === 'left' && target.referenceColName
      ? `Insert a new column to the left of "${target.referenceColName}".`
      : target.placement === 'right' && target.referenceColName
        ? `Insert a new column to the right of "${target.referenceColName}".`
        : 'Append a new column to the end of this sheet.';

  const handleAddQuickOptions = () => {
    const parsed = parseQuickSelectOptions(quickOptionsInput, selectOptions);
    if (parsed.length > 0) {
      setSelectOptions((prev) => [...prev, ...parsed]);
    }
    setQuickOptionsInput('');
  };

  const handleApplyPreset = (presetKey: SelectOptionPresetKey) => {
    setSelectOptions(instantiateSelectOptionPreset(presetKey));
    setQuickOptionsInput('');
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (!nameCheck.ok) {
      return;
    }
    if (type === 'PREDECESSOR' && predExists) {
      return;
    }
    let config: ColumnConfig | undefined;
    if (isSelectType) {
      // Auto-commit any pending comma-separated quick options on submit so nothing typed is lost.
      const pending = parseQuickSelectOptions(quickOptionsInput, selectOptions);
      const finalOptions = [...selectOptions, ...pending];
      if (finalOptions.length > 0) {
        config = { options: finalOptions };
      }
    }
    const ok = onConfirm(nameCheck.value, type, target, config);
    if (ok) {
      onCancel();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Add column</DialogTitle>
        <DialogDescription>{placementDescription}</DialogDescription>
      </DialogHeader>

      <div className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="add-col-name" className="text-xs font-medium">
            Column name
          </label>
          <Input
            id="add-col-name"
            autoFocus
            value={name}
            maxLength={COLUMN_NAME_MAX}
            placeholder="e.g. Owner, Estimate, Phase"
            aria-invalid={showError || undefined}
            onChange={(event) => {
              setName(event.target.value);
              if (!touched) setTouched(true);
            }}
          />
          {showError ? (
            <p role="alert" className="text-destructive text-xs">
              {nameCheck.error.message}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="add-col-type" className="text-xs font-medium">
            Column type
          </label>
          <Select value={type} onValueChange={(value) => setType(value as ColumnType)}>
            <SelectTrigger id="add-col-type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COLUMN_TYPES.map((colType) => {
                const disabled = colType === 'PREDECESSOR' && predExists;
                return (
                  <SelectItem key={colType} value={colType} disabled={disabled}>
                    <span>{COLUMN_TYPE_LABELS[colType]}</span>
                    {disabled ? (
                      <span className="text-muted-foreground ml-1 text-xs">
                        (Already exists)
                      </span>
                    ) : null}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
          {predExists ? (
            <p className="text-muted-foreground text-xs">
              Only one Predecessors column is allowed per sheet.
            </p>
          ) : null}
        </div>

        {isSelectType ? (
          <div className="border-border bg-muted/25 space-y-2.5 rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="add-col-quick-options" className="text-xs font-medium">
                Options <span className="text-muted-foreground font-normal">(optional)</span>
              </label>
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground text-[11px]">Presets:</span>
                {(['status', 'priority'] as const).map((presetKey) => (
                  <Button
                    key={presetKey}
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => handleApplyPreset(presetKey)}
                  >
                    {SELECT_OPTION_PRESETS[presetKey].label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <Input
                id="add-col-quick-options"
                value={quickOptionsInput}
                placeholder="e.g. To Do, In Progress, Done"
                onChange={(event) => setQuickOptionsInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && quickOptionsInput.trim().length > 0) {
                    event.preventDefault();
                    handleAddQuickOptions();
                  }
                }}
                className="h-8 flex-1 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={quickOptionsInput.trim().length === 0}
                onClick={handleAddQuickOptions}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Add</span>
              </Button>
            </div>

            {selectOptions.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {selectOptions.map((opt) => (
                  <span
                    key={opt.id}
                    className={cn(
                      'inline-flex max-w-full items-center gap-1 rounded-full border py-0.5 pr-1 pl-2 text-xs font-medium',
                      getColorTokenClasses(opt.color).badge,
                    )}
                  >
                    <span className="truncate">{opt.label}</span>
                    <button
                      type="button"
                      aria-label={`Remove option ${opt.label}`}
                      onClick={() =>
                        setSelectOptions((prev) => prev.filter((item) => item.id !== opt.id))
                      }
                      className="hover:bg-foreground/10 focus-visible:ring-ring inline-flex size-4 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  onClick={() => setSelectOptions([])}
                  className="text-muted-foreground hover:text-foreground focus-visible:ring-ring rounded px-1 text-[11px] underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:outline-none"
                >
                  Clear
                </button>
              </div>
            ) : (
              <p className="text-muted-foreground text-[11px]">
                Separate multiple choices with commas, or pick a preset above. You can also edit
                options later.
              </p>
            )}
          </div>
        ) : null}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!nameCheck.ok || (type === 'PREDECESSOR' && predExists)}>
          Add column
        </Button>
      </DialogFooter>
    </form>
  );
}

export function AddColumnDialog({ doc, target, onOpenChange, onConfirm }: AddColumnDialogProps) {
  const formKey = target ? `${target.placement}:${target.referenceColId ?? 'end'}` : 'closed';

  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {target ? (
          <AddColumnForm
            key={formKey}
            doc={doc}
            target={target}
            onCancel={() => onOpenChange(false)}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface RenameColumnDialogProps {
  doc: SheetDocument;
  column: Column | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (columnId: Id, nextName: string) => boolean;
}

function RenameColumnForm({
  doc,
  column,
  onCancel,
  onConfirm,
}: {
  doc: SheetDocument;
  column: Column;
  onCancel: () => void;
  onConfirm: (columnId: Id, nextName: string) => boolean;
}) {
  const [name, setName] = useState(column.name);
  const nameCheck = validateColumnNameInput(name, doc.columns, column.id);
  const showError = !nameCheck.ok;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!nameCheck.ok) {
      return;
    }
    if (nameCheck.value === column.name) {
      onCancel();
      return;
    }
    const ok = onConfirm(column.id, nameCheck.value);
    if (ok) {
      onCancel();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Rename column</DialogTitle>
        <DialogDescription>
          Enter a unique name for &ldquo;{column.name}&rdquo;.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-1.5">
        <label htmlFor="rename-col-name" className="text-xs font-medium">
          Column name
        </label>
        <Input
          id="rename-col-name"
          autoFocus
          value={name}
          maxLength={COLUMN_NAME_MAX}
          aria-invalid={showError || undefined}
          onChange={(event) => setName(event.target.value)}
        />
        {showError ? (
          <p role="alert" className="text-destructive text-xs">
            {nameCheck.error.message}
          </p>
        ) : null}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!nameCheck.ok}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RenameColumnDialog({
  doc,
  column,
  onOpenChange,
  onConfirm,
}: RenameColumnDialogProps) {
  return (
    <Dialog open={column !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {column ? (
          <RenameColumnForm
            key={column.id}
            doc={doc}
            column={column}
            onCancel={() => onOpenChange(false)}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface DeleteColumnDialogProps {
  doc: SheetDocument;
  column: Column | null;
  conditionalRules?: readonly ConditionalRule[];
  onOpenChange: (open: boolean) => void;
  onConfirm: (columnId: Id) => void;
}

export function DeleteColumnDialog({
  doc,
  column,
  conditionalRules,
  onOpenChange,
  onConfirm,
}: DeleteColumnDialogProps) {
  const mappedSlots = column ? getColumnMappedSlots(doc.viewConfig, column.id) : [];
  const disablesStatusRollup =
    column !== null &&
    column.id === doc.viewConfig.statusColId &&
    doc.sheet.autoStatusRollupEnabled;
  const isPredecessorCol = column?.type === 'PREDECESSOR';
  const removedRuleCount =
    column !== null && conditionalRules !== undefined
      ? countRulesReferencingColumn(conditionalRules, column.id)
      : 0;

  return (
    <Dialog open={column !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete column?</DialogTitle>
          <DialogDescription>
            {column ? (
              <>
                Deleting &ldquo;{column.name}&rdquo; removes this column and all its cell values
                from the sheet. You can undo this with Ctrl+Z.
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {column && (mappedSlots.length > 0 || isPredecessorCol || removedRuleCount > 0) ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div className="space-y-1">
                {mappedSlots.length > 0 ? (
                  <p>
                    This column is currently mapped to{' '}
                    <strong>
                      {mappedSlots.map((slot) => MAPPING_SLOT_LABELS[slot]).join(', ')}
                    </strong>
                    . Deleting it will clear {mappedSlots.length === 1 ? 'that mapping' : 'those mappings'}.
                  </p>
                ) : null}
                {disablesStatusRollup ? (
                  <p>Auto-Status Rollup will also be disabled.</p>
                ) : null}
                {isPredecessorCol ? (
                  <p>
                    Existing task dependencies will be kept and remain editable from the Gantt
                    chart and Row Detail Drawer.
                  </p>
                ) : null}
                {removedRuleCount > 0 ? (
                  <p>
                    <strong>
                      {removedRuleCount} conditional formatting{' '}
                      {removedRuleCount === 1 ? 'rule' : 'rules'}
                    </strong>{' '}
                    referencing this column will also be removed (not restored by undo).
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              if (!column) return;
              onConfirm(column.id);
              onOpenChange(false);
            }}
          >
            Delete column
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
