'use client';

import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Lock,
} from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import {
  buildUtcMonthGrid,
  commitCellEdit,
  formatInitialEditValue,
  isCellValueEqual,
  parseEditedCellInput,
  parseIsoYearMonth,
  shiftUtcMonth,
} from '@/components/grid/cell-edit-helpers';
import { getLocalTodayIsoDate } from '@/components/grid/grid-helpers';
import { getColorTokenClasses } from '@/components/sheet/color-tokens';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { formatCellValue, isValidCellUrl } from '@/lib/sheet/cell-values';
import type { CellValue, Column, Row, SheetDocument } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import type { SheetStoreState } from '@/store/sheet-store';

const CLEAR_SELECT_VALUE = '__clear__';
const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const MONTH_FORMATTER = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

function formatMonthHeading(year: number, month: number): string {
  return MONTH_FORMATTER.format(new Date(Date.UTC(year, month - 1, 1)));
}

interface RowFieldControlProps {
  doc: SheetDocument;
  row: Row;
  column: Column;
  isReadOnly: boolean;
  dispatch: SheetStoreState['dispatch'];
}

function TextInputControl({
  doc,
  row,
  column,
  dispatch,
  inputId,
}: Omit<RowFieldControlProps, 'isReadOnly'> & { inputId?: string }) {
  const value = row.cells[column.id];
  const formatted = formatInitialEditValue(value, column);
  const [prevFormatted, setPrevFormatted] = useState(formatted);
  const [draft, setDraft] = useState(formatted);
  const [error, setError] = useState<string | null>(null);

  if (formatted !== prevFormatted) {
    setPrevFormatted(formatted);
    setDraft(formatted);
    setError(null);
  }

  const commit = (rawText: string): void => {
    const parsed = parseEditedCellInput(rawText, column);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    const res = commitCellEdit({
      doc,
      rowId: row.id,
      columnId: column.id,
      nextValue: parsed.value,
      isReadOnly: false,
      dispatch,
      notifyError: false,
    });
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setError(null);
  };

  const validUrl = column.type === 'URL' && typeof value === 'string' && isValidCellUrl(value);
  const placeholder =
    column.type === 'DATE'
      ? 'YYYY-MM-DD'
      : column.type === 'URL'
        ? 'https://...'
        : column.type === 'DURATION'
          ? 'Days (e.g. 5)'
          : column.type === 'PROGRESS'
            ? '0–100'
            : '';

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <Input
          id={inputId}
          type={column.type === 'URL' ? 'url' : 'text'}
          inputMode={
            column.type === 'NUMBER'
              ? 'decimal'
              : column.type === 'DURATION' || column.type === 'PROGRESS'
                ? 'numeric'
                : 'text'
          }
          value={draft}
          placeholder={placeholder}
          aria-label={column.name}
          aria-invalid={error !== null}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error !== null) setError(null);
          }}
          onBlur={() => commit(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit(draft);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              setDraft(formatted);
              setError(null);
            }
          }}
          className={cn(
            'h-8 text-sm',
            (column.type === 'NUMBER' || column.type === 'DURATION' || column.type === 'PROGRESS') &&
              'tabular-nums',
            error !== null && 'border-destructive focus-visible:ring-destructive/40',
          )}
        />
        {column.type === 'URL' && validUrl ? (
          <a
            href={value}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${column.name} link`}
            title="Open link in new tab"
            className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-md border"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function DateFieldControl({
  doc,
  row,
  column,
  dispatch,
  inputId,
}: Omit<RowFieldControlProps, 'isReadOnly'> & { inputId?: string }) {
  const value = row.cells[column.id];
  const initialDate = typeof value === 'string' ? value : '';
  const [open, setOpen] = useState(false);
  const initialYm = parseIsoYearMonth(initialDate) ?? parseIsoYearMonth(getLocalTodayIsoDate())!;
  const [viewYm, setViewYm] = useState(initialYm);

  const days = useMemo(() => buildUtcMonthGrid(viewYm.year, viewYm.month), [viewYm.year, viewYm.month]);

  const commitDate = (next: CellValue | undefined): void => {
    commitCellEdit({
      doc,
      rowId: row.id,
      columnId: column.id,
      nextValue: next,
      isReadOnly: false,
      dispatch,
      notifyError: false,
    });
    setOpen(false);
  };

  return (
    <div className="flex items-start gap-1.5">
      <div className="min-w-0 flex-1">
        <TextInputControl doc={doc} row={row} column={column} dispatch={dispatch} inputId={inputId} />
      </div>
      <Popover
        modal={false}
        open={open}
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            const ym = parseIsoYearMonth(initialDate) ?? parseIsoYearMonth(getLocalTodayIsoDate())!;
            setViewYm(ym);
          }
          setOpen(nextOpen);
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="size-8 shrink-0"
            aria-label={`Pick ${column.name}`}
          >
            <Calendar className="size-3.5" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-64 p-2"
          onWheel={(e) => e.stopPropagation()}
        >
          <div className="mb-1.5 flex items-center justify-between">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Previous month"
              onClick={() => setViewYm((prev) => shiftUtcMonth(prev.year, prev.month, -1))}
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
            </Button>
            <span className="text-xs font-medium">{formatMonthHeading(viewYm.year, viewYm.month)}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Next month"
              onClick={() => setViewYm((prev) => shiftUtcMonth(prev.year, prev.month, 1))}
            >
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
          <div className="text-muted-foreground mb-1 grid grid-cols-7 text-center text-[10px] font-medium">
            {WEEKDAY_LABELS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {days.map((d) => (
              <button
                key={d.isoDate}
                type="button"
                onClick={() => commitDate(d.isoDate)}
                className={cn(
                  'hover:bg-accent focus-visible:ring-ring flex h-7 items-center justify-center rounded text-xs tabular-nums outline-none focus-visible:ring-2',
                  !d.inCurrentMonth && 'text-muted-foreground/45',
                  d.isoDate === initialDate && 'bg-primary text-primary-foreground hover:bg-primary/90',
                )}
              >
                {d.day}
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between border-t pt-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground h-6 px-2 text-xs"
              onClick={() => commitDate(undefined)}
            >
              Clear
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-primary h-6 px-2 text-xs font-medium"
              onClick={() => commitDate(getLocalTodayIsoDate())}
            >
              Today
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function MultiSelectFieldControl({
  doc,
  row,
  column,
  dispatch,
  inputId,
}: {
  doc: SheetDocument;
  row: Row;
  column: Extract<Column, { type: 'MULTI_SELECT' }>;
  dispatch: SheetStoreState['dispatch'];
  inputId?: string;
}) {
  const value = row.cells[column.id];
  const selectedIds = Array.isArray(value) ? value : [];
  const selectedSet = new Set(selectedIds);

  const toggle = (optionId: string): void => {
    const next = new Set(selectedSet);
    if (next.has(optionId)) {
      next.delete(optionId);
    } else {
      next.add(optionId);
    }
    const ordered = column.config.options
      .filter((opt) => next.has(opt.id))
      .map((opt) => opt.id);
    const nextValue = ordered.length > 0 ? ordered : undefined;
    if (isCellValueEqual(value, nextValue)) return;
    commitCellEdit({
      doc,
      rowId: row.id,
      columnId: column.id,
      nextValue,
      isReadOnly: false,
      dispatch,
      notifyError: false,
    });
  };

  return (
    <Popover modal={false}>
      <PopoverTrigger asChild>
        <button
          id={inputId}
          type="button"
          className="border-input bg-background hover:bg-accent/40 focus-visible:ring-ring flex min-h-8 w-full flex-wrap items-center gap-1 rounded-md border px-2 py-1 text-left text-xs outline-none focus-visible:ring-2"
        >
          {selectedIds.length === 0 ? (
            <span className="text-muted-foreground">Select options…</span>
          ) : (
            column.config.options
              .filter((opt) => selectedSet.has(opt.id))
              .map((opt) => {
                const token = getColorTokenClasses(opt.color);
                return (
                  <span
                    key={opt.id}
                    className={cn('inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium', token.badge)}
                  >
                    {opt.label}
                  </span>
                );
              })
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1">
        <div
          className="max-h-56 space-y-0.5 overflow-y-auto p-1"
          onWheel={(e) => e.stopPropagation()}
        >
          {column.config.options.length === 0 ? (
            <p className="text-muted-foreground px-2 py-1.5 text-xs">No options configured.</p>
          ) : (
            column.config.options.map((opt) => {
              const token = getColorTokenClasses(opt.color);
              return (
                <label
                  key={opt.id}
                  className="hover:bg-accent flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs"
                >
                  <Checkbox checked={selectedSet.has(opt.id)} onCheckedChange={() => toggle(opt.id)} />
                  <span className={cn('size-2 shrink-0 rounded-full', token.dot)} aria-hidden="true" />
                  <span className="truncate">{opt.label}</span>
                </label>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function RowFieldControl({ doc, row, column, isReadOnly, dispatch }: RowFieldControlProps) {
  const fieldId = useId();
  const value = row.cells[column.id];

  const renderControl = () => {
    if (isReadOnly) {
      const display = formatCellValue(value, column);
      return (
        <div
          title="Calculated automatically from child rows"
          className="border-border/70 bg-muted/50 text-muted-foreground flex min-h-8 items-center justify-between gap-2 rounded-md border px-2.5 py-1 text-sm"
        >
          <span className="truncate tabular-nums">{display || '—'}</span>
          <Lock className="size-3 shrink-0 opacity-70" aria-label="Read-only rolled-up value" />
        </div>
      );
    }

    switch (column.type) {
      case 'CHECKBOX':
        return (
          <div className="flex min-h-8 items-center gap-2 text-sm">
            <Checkbox
              id={fieldId}
              checked={value === true}
              onCheckedChange={(checked) => {
                commitCellEdit({
                  doc,
                  rowId: row.id,
                  columnId: column.id,
                  nextValue: checked === true ? true : undefined,
                  isReadOnly: false,
                  dispatch,
                  notifyError: false,
                });
              }}
            />
            <span className="text-muted-foreground text-xs">
              {value === true ? 'Checked' : 'Unchecked'}
            </span>
          </div>
        );

      case 'DATE':
        return (
          <DateFieldControl
            doc={doc}
            row={row}
            column={column}
            dispatch={dispatch}
            inputId={fieldId}
          />
        );

      case 'SINGLE_SELECT': {
        const currentId = typeof value === 'string' ? value : CLEAR_SELECT_VALUE;
        return (
          <Select
            value={currentId}
            onValueChange={(next) => {
              commitCellEdit({
                doc,
                rowId: row.id,
                columnId: column.id,
                nextValue: next === CLEAR_SELECT_VALUE ? undefined : next,
                isReadOnly: false,
                dispatch,
                notifyError: false,
              });
            }}
          >
            <SelectTrigger id={fieldId} className="h-8 w-full text-sm">
              <SelectValue placeholder="None" />
            </SelectTrigger>
            <SelectContent onWheel={(e) => e.stopPropagation()}>
              <SelectItem value={CLEAR_SELECT_VALUE}>
                <span className="text-muted-foreground">None</span>
              </SelectItem>
              {column.config.options.map((opt) => {
                const token = getColorTokenClasses(opt.color);
                return (
                  <SelectItem key={opt.id} value={opt.id}>
                    <span className="inline-flex items-center gap-2">
                      <span className={cn('size-2 shrink-0 rounded-full', token.dot)} aria-hidden="true" />
                      <span>{opt.label}</span>
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        );
      }

      case 'MULTI_SELECT':
        return (
          <MultiSelectFieldControl
            doc={doc}
            row={row}
            column={column}
            dispatch={dispatch}
            inputId={fieldId}
          />
        );

      case 'TEXT':
      case 'NUMBER':
      case 'URL':
      case 'DURATION':
      case 'PROGRESS':
        return (
          <TextInputControl
            doc={doc}
            row={row}
            column={column}
            dispatch={dispatch}
            inputId={fieldId}
          />
        );

      case 'PREDECESSOR':
        return null;

      default: {
        const _exhaustive: never = column;
        return _exhaustive;
      }
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        {!isReadOnly && column.type !== 'PREDECESSOR' ? (
          <label htmlFor={fieldId} className="text-muted-foreground text-xs font-medium">
            {column.name}
          </label>
        ) : (
          <span className="text-muted-foreground text-xs font-medium">{column.name}</span>
        )}
        {column.hidden ? (
          <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[10px] leading-none font-medium">
            Hidden
          </span>
        ) : null}
      </div>
      {renderControl()}
    </div>
  );
}
