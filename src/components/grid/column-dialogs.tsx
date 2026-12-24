'use client';

import { AlertTriangle } from 'lucide-react';
import { useState, type FormEvent } from 'react';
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
  validateColumnNameInput,
} from '@/lib/sheet/column-ops';
import { countRulesReferencingColumn } from '@/lib/sheet/formatting';
import {
  COLUMN_TYPES,
  type Column,
  type ColumnType,
  type ConditionalRule,
  type Id,
  type SheetDocument,
} from '@/lib/sheet/types';

export interface AddColumnTarget {
  referenceColId: Id | null;
  placement: 'left' | 'right' | 'end';
  referenceColName?: string;
}

interface AddColumnDialogProps {
  doc: SheetDocument;
  target: AddColumnTarget | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (name: string, type: ColumnType, target: AddColumnTarget) => boolean;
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
  onConfirm: (name: string, type: ColumnType, target: AddColumnTarget) => boolean;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<ColumnType>('TEXT');
  const [touched, setTouched] = useState(false);

  const predExists = hasPredecessorColumn(doc.columns);
  const nameCheck = validateColumnNameInput(name, doc.columns);
  const showError = (touched || name.trim().length > 0) && !nameCheck.ok;
  const placementDescription =
    target.placement === 'left' && target.referenceColName
      ? `Insert a new column to the left of "${target.referenceColName}".`
      : target.placement === 'right' && target.referenceColName
        ? `Insert a new column to the right of "${target.referenceColName}".`
        : 'Append a new column to the end of this sheet.';

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (!nameCheck.ok) {
      return;
    }
    if (type === 'PREDECESSOR' && predExists) {
      return;
    }
    const ok = onConfirm(nameCheck.value, type, target);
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
