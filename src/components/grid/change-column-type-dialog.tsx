'use client';

import { AlertTriangle, ArrowRight } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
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
import { MAPPING_SLOT_LABELS } from '@/lib/sheet/column-mapping';
import {
  COLUMN_TYPE_LABELS,
  hasPredecessorColumn,
  ISO_CURRENCY_CODE_REGEX,
  NUMBER_DECIMALS_MAX,
  NUMBER_DECIMALS_MIN,
  previewColumnTypeChangeDetails,
} from '@/lib/sheet/column-ops';
import {
  COLUMN_TYPES,
  type Column,
  type ColumnConfig,
  type ColumnType,
  type Id,
  type NumberFormat,
  type SheetDocument,
} from '@/lib/sheet/types';

const DECIMAL_OPTIONS = Array.from(
  { length: NUMBER_DECIMALS_MAX - NUMBER_DECIMALS_MIN + 1 },
  (_, idx) => NUMBER_DECIMALS_MIN + idx,
);

interface ChangeColumnTypeDialogProps {
  doc: SheetDocument;
  column: Column | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (columnId: Id, toType: ColumnType, toConfig?: ColumnConfig) => boolean;
}

function ChangeColumnTypeForm({
  doc,
  column,
  onCancel,
  onConfirm,
}: {
  doc: SheetDocument;
  column: Column;
  onCancel: () => void;
  onConfirm: (columnId: Id, toType: ColumnType, toConfig?: ColumnConfig) => boolean;
}) {
  const [toType, setToType] = useState<ColumnType>(column.type === 'TEXT' ? 'NUMBER' : 'TEXT');
  const [numberFormat, setNumberFormat] = useState<NumberFormat>('PLAIN');
  const [numberDecimals, setNumberDecimals] = useState<number>(0);
  const [currencyCode, setCurrencyCode] = useState<string>('USD');

  const otherPredExists = useMemo(
    () =>
      doc.columns.some((col) => col.type === 'PREDECESSOR' && col.id !== column.id) ||
      (column.type !== 'PREDECESSOR' && hasPredecessorColumn(doc.columns)),
    [doc.columns, column.id, column.type],
  );

  const trimmedCurrency = currencyCode.trim().toUpperCase();
  const normalizedCurrency = trimmedCurrency === '' ? 'USD' : trimmedCurrency;
  const currencyValid =
    toType !== 'NUMBER' ||
    numberFormat !== 'CURRENCY' ||
    ISO_CURRENCY_CODE_REGEX.test(normalizedCurrency);

  const targetConfig = useMemo<ColumnConfig | undefined>(() => {
    if (toType !== 'NUMBER' || !currencyValid) {
      return undefined;
    }
    return {
      format: numberFormat,
      decimals: numberDecimals,
      currencyCode: normalizedCurrency,
    };
  }, [toType, numberFormat, numberDecimals, normalizedCurrency, currencyValid]);

  const detailsOutcome = useMemo(
    () =>
      toType === 'NUMBER' && !currencyValid
        ? null
        : previewColumnTypeChangeDetails(doc, column.id, toType, targetConfig),
    [doc, column.id, toType, targetConfig, currencyValid],
  );

  const details = detailsOutcome?.ok ? detailsOutcome.value : null;
  const canSubmit = currencyValid && detailsOutcome?.ok === true;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    const ok = onConfirm(column.id, toType, targetConfig);
    if (ok) {
      onCancel();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Change column type</DialogTitle>
        <DialogDescription>
          Convert &ldquo;{column.name}&rdquo; from {COLUMN_TYPE_LABELS[column.type]} to another
          type. You can undo this with Ctrl+Z.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="change-col-type" className="text-xs font-medium">
            New type
          </label>
          <Select value={toType} onValueChange={(value) => setToType(value as ColumnType)}>
            <SelectTrigger id="change-col-type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COLUMN_TYPES.map((colType) => {
                const isCurrent = colType === column.type;
                const isPredBlocked =
                  colType === 'PREDECESSOR' &&
                  !isCurrent &&
                  (column.type !== 'TEXT' || otherPredExists);
                const hint = isCurrent
                  ? '(Current)'
                  : colType === 'PREDECESSOR' && column.type !== 'TEXT'
                    ? '(Text columns only)'
                    : colType === 'PREDECESSOR' && otherPredExists
                      ? '(Already exists)'
                      : null;

                return (
                  <SelectItem
                    key={colType}
                    value={colType}
                    disabled={isCurrent || isPredBlocked}
                  >
                    <span>{COLUMN_TYPE_LABELS[colType]}</span>
                    {hint ? (
                      <span className="text-muted-foreground ml-1 text-xs">{hint}</span>
                    ) : null}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>

        {toType === 'NUMBER' ? (
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label htmlFor="change-num-format" className="text-xs font-medium">
                Format
              </label>
              <Select
                value={numberFormat}
                onValueChange={(value) => setNumberFormat(value as NumberFormat)}
              >
                <SelectTrigger id="change-num-format" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="PLAIN">Plain</SelectItem>
                  <SelectItem value="PERCENT">Percent</SelectItem>
                  <SelectItem value="CURRENCY">Currency</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label htmlFor="change-num-decimals" className="text-xs font-medium">
                Decimals
              </label>
              <Select
                value={String(numberDecimals)}
                onValueChange={(value) => setNumberDecimals(Number(value))}
              >
                <SelectTrigger id="change-num-decimals" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DECIMAL_OPTIONS.map((d) => (
                    <SelectItem key={d} value={String(d)}>
                      {d}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {numberFormat === 'CURRENCY' ? (
              <div className="space-y-1">
                <label htmlFor="change-num-currency" className="text-xs font-medium">
                  Currency
                </label>
                <Input
                  id="change-num-currency"
                  value={currencyCode}
                  maxLength={3}
                  placeholder="USD"
                  aria-invalid={!currencyValid || undefined}
                  onChange={(event) => setCurrencyCode(event.target.value.toUpperCase())}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        {toType === 'NUMBER' && numberFormat === 'CURRENCY' && !currencyValid ? (
          <p role="alert" className="text-destructive text-xs">
            Enter a 3-letter uppercase ISO 4217 code (e.g. USD, EUR, GBP).
          </p>
        ) : null}

        {detailsOutcome && !detailsOutcome.ok ? (
          <p role="alert" className="text-destructive text-xs">
            {detailsOutcome.error.message}
          </p>
        ) : null}

        {details ? (
          <div className="border-border bg-muted/35 space-y-2.5 rounded-md border p-3 text-xs">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold">Conversion preview</span>
              <span className="text-foreground tabular-nums">
                {details.convertedCount === 0 && details.droppedCount === 0
                  ? 'No non-empty cells to convert'
                  : `${details.convertedCount} convert, ${details.droppedCount} become empty`}
              </span>
            </div>

            {details.sampleRows.length > 0 ? (
              <ul className="border-border bg-background divide-border/70 divide-y rounded border">
                {details.sampleRows.map((sample) => (
                  <li
                    key={sample.rowId}
                    className="flex items-center justify-between gap-2 px-2 py-1"
                  >
                    <span className="text-muted-foreground max-w-[44%] truncate">
                      {sample.beforeText}
                    </span>
                    <ArrowRight
                      className="text-muted-foreground size-3 shrink-0"
                      aria-hidden="true"
                    />
                    {sample.status === 'converted' && sample.afterText !== null ? (
                      <span className="max-w-[44%] truncate font-medium">{sample.afterText}</span>
                    ) : (
                      <span className="text-destructive font-medium">Empty</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}

            {details.preservesSelectOptions ? (
              <p className="text-muted-foreground">
                Existing select options ({(column.config as { options: unknown[] }).options.length})
                will be preserved.
              </p>
            ) : details.newOptionCount > 0 ? (
              <p className="text-muted-foreground">
                Creates {details.newOptionCount} new select{' '}
                {details.newOptionCount === 1 ? 'option' : 'options'} from existing values.
              </p>
            ) : null}

            {column.type === 'TEXT' && toType === 'PREDECESSOR' ? (
              <div className="text-muted-foreground space-y-0.5">
                <p>
                  Creates {details.createdDependencyCount} dependency{' '}
                  {details.createdDependencyCount === 1 ? 'link' : 'links'}.
                  {details.removedDependencyCount > 0
                    ? ` Replaces ${details.removedDependencyCount} existing ${
                        details.removedDependencyCount === 1 ? 'link' : 'links'
                      }.`
                    : ''}
                </p>
                {details.droppedRefCount > 0 ? (
                  <p className="text-amber-800">
                    {details.droppedRefCount} invalid or rejected predecessor{' '}
                    {details.droppedRefCount === 1 ? 'reference' : 'references'} will be skipped.
                  </p>
                ) : null}
                {details.skippedParentRowCount > 0 ? (
                  <p className="text-amber-800">
                    {details.skippedParentRowCount} parent{' '}
                    {details.skippedParentRowCount === 1 ? 'row' : 'rows'} skipped (parents cannot
                    have predecessors).
                  </p>
                ) : null}
              </div>
            ) : null}

            {column.type === 'PREDECESSOR' ? (
              <p className="text-muted-foreground">
                {details.removedDependencyCount > 0
                  ? `Removes ${details.removedDependencyCount} existing dependency ${
                      details.removedDependencyCount === 1 ? 'link' : 'links'
                    }.`
                  : 'No existing dependencies to remove.'}{' '}
                {toType === 'TEXT'
                  ? 'Canonical predecessor text (e.g. 3FS+2d) will be written to cells.'
                  : 'Cells will be cleared.'}
              </p>
            ) : null}
          </div>
        ) : null}

        {details && (details.clearedMappingSlots.length > 0 || details.disablesAutoStatusRollup) ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div className="space-y-1">
                {details.clearedMappingSlots.length > 0 ? (
                  <p>
                    Incompatible with{' '}
                    <strong>
                      {details.clearedMappingSlots
                        .map((slot) => MAPPING_SLOT_LABELS[slot])
                        .join(', ')}
                    </strong>
                    . Changing type will clear{' '}
                    {details.clearedMappingSlots.length === 1 ? 'that mapping' : 'those mappings'}.
                  </p>
                ) : null}
                {details.disablesAutoStatusRollup ? (
                  <p>Auto-Status Rollup will also be disabled.</p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          Change type
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ChangeColumnTypeDialog({
  doc,
  column,
  onOpenChange,
  onConfirm,
}: ChangeColumnTypeDialogProps) {
  return (
    <Dialog open={column !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {column ? (
          <ChangeColumnTypeForm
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
