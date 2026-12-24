'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import type { Column, IsoDate } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import {
  buildUtcMonthGrid,
  formatInitialEditValue,
  parseEditedCellInput,
  parseIsoYearMonth,
  shiftUtcMonth,
} from '../cell-edit-helpers';
import { formatIsoDateForDisplay, getLocalTodayIsoDate } from '../grid-helpers';
import type { CellCommitMove, GridCellRenderProps } from './cell-types';

type DateColumn = Extract<Column, { type: 'DATE' }>;

const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function DateEditor({
  column,
  value,
  initialInput,
  onCommit,
  onCancel,
}: Pick<
  GridCellRenderProps<DateColumn>,
  'column' | 'value' | 'initialInput' | 'onCommit' | 'onCancel'
>) {
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverContentRef = useRef<HTMLDivElement>(null);
  const settledRef = useRef(false);

  const today = useMemo(() => getLocalTodayIsoDate(), []);
  const [draft, setDraft] = useState<string>(() =>
    initialInput !== undefined ? initialInput : formatInitialEditValue(value, column),
  );
  const [error, setError] = useState<string | null>(null);

  const initialYm =
    parseIsoYearMonth(draft) ??
    (typeof value === 'string' ? parseIsoYearMonth(value) : null) ??
    parseIsoYearMonth(today) ?? { year: 2027, month: 1 };

  const [viewYear, setViewYear] = useState(initialYm.year);
  const [viewMonth, setViewMonth] = useState(initialYm.month);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) {
      return;
    }
    el.focus();
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, []);

  const days = useMemo(() => buildUtcMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const attemptCommit = (
    nextValue: IsoDate | undefined,
    moveAfter: CellCommitMove,
    trigger: 'keyboard' | 'action',
  ): void => {
    if (!onCommit) {
      settledRef.current = true;
      onCancel?.({ restoreFocus: true });
      return;
    }
    const res = onCommit(nextValue, { moveAfter, trigger });
    if (!res.ok) {
      setError(res.message);
      inputRef.current?.focus();
      return;
    }
    settledRef.current = true;
    setError(null);
  };

  const handleKeyboardCommit = (moveAfter: CellCommitMove): void => {
    const parsed = parseEditedCellInput(draft, column);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    attemptCommit(typeof parsed.value === 'string' ? parsed.value : undefined, moveAfter, 'keyboard');
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
    event.stopPropagation();

    if (event.key === 'Enter') {
      event.preventDefault();
      handleKeyboardCommit('down');
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      handleKeyboardCommit(event.shiftKey ? 'prev' : 'next');
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      settledRef.current = true;
      setError(null);
      onCancel?.({ restoreFocus: true });
    }
  };

  const handleBlur = (event: React.FocusEvent<HTMLInputElement>): void => {
    if (settledRef.current) {
      return;
    }
    const nextFocused = event.relatedTarget;
    if (
      nextFocused instanceof Node &&
      popoverContentRef.current?.contains(nextFocused)
    ) {
      return;
    }

    settledRef.current = true;
    const parsed = parseEditedCellInput(draft, column);
    if (!parsed.ok) {
      toast.error(parsed.message);
      onCancel?.({ restoreFocus: false });
      return;
    }
    if (!onCommit) {
      onCancel?.({ restoreFocus: false });
      return;
    }
    const res = onCommit(parsed.value, { moveAfter: null, trigger: 'blur' });
    if (!res.ok) {
      onCancel?.({ restoreFocus: false });
    }
  };

  const preventInputBlur = (event: React.MouseEvent<HTMLButtonElement>): void => {
    event.preventDefault();
  };

  const shiftMonth = (delta: number): void => {
    const next = shiftUtcMonth(viewYear, viewMonth, delta);
    setViewYear(next.year);
    setViewMonth(next.month);
  };

  const selectedIso = parseIsoYearMonth(draft) !== null ? draft.trim() : typeof value === 'string' ? value : null;

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open && !settledRef.current) {
          settledRef.current = true;
          const parsed = parseEditedCellInput(draft, column);
          if (!parsed.ok) {
            toast.error(parsed.message);
            onCancel?.({ restoreFocus: false });
            return;
          }
          if (onCommit) {
            const res = onCommit(parsed.value, { moveAfter: null, trigger: 'blur' });
            if (!res.ok) {
              onCancel?.({ restoreFocus: false });
            }
          } else {
            onCancel?.({ restoreFocus: false });
          }
        }
      }}
    >
      <PopoverAnchor asChild>
        <div className="w-full min-w-0">
          <input
            ref={inputRef}
            type="text"
            value={draft}
            placeholder="YYYY-MM-DD"
            aria-label={column.name}
            aria-invalid={error !== null}
            onChange={(event) => {
              const next = event.target.value;
              setDraft(next);
              if (error !== null) {
                setError(null);
              }
              const ym = parseIsoYearMonth(next.trim());
              if (ym) {
                setViewYear(ym.year);
                setViewMonth(ym.month);
              }
            }}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            className={cn(
              'bg-background text-foreground focus:ring-ring h-6 w-full min-w-0 rounded-sm border px-1.5 text-sm tabular-nums outline-none focus:ring-2',
              error !== null ? 'border-destructive focus:ring-destructive/50' : 'border-input',
            )}
          />
        </div>
      </PopoverAnchor>

      <PopoverContent
        ref={popoverContentRef}
        align="start"
        sideOffset={4}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onKeyDown={handleKeyDown}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        className="w-64 gap-2 p-2.5"
      >
        {error !== null ? (
          <div
            role="alert"
            className="bg-destructive text-destructive-foreground rounded-sm px-2 py-1 text-xs font-medium"
          >
            {error}
          </div>
        ) : null}

        <div className="flex items-center justify-between">
          <button
            type="button"
            aria-label="Previous month"
            onMouseDown={preventInputBlur}
            onClick={() => shiftMonth(-1)}
            className="hover:bg-accent focus-visible:ring-ring inline-flex size-7 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <span className="text-xs font-semibold tabular-nums">
            {MONTH_NAMES[viewMonth - 1]} {viewYear}
          </span>
          <button
            type="button"
            aria-label="Next month"
            onMouseDown={preventInputBlur}
            onClick={() => shiftMonth(1)}
            className="hover:bg-accent focus-visible:ring-ring inline-flex size-7 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-0.5 text-center">
          {WEEKDAY_LABELS.map((label) => (
            <div key={label} className="text-muted-foreground py-1 text-[11px] font-medium">
              {label}
            </div>
          ))}
          {days.map((day) => {
            const isSelected = selectedIso === day.isoDate;
            const isToday = today === day.isoDate;
            return (
              <button
                key={day.isoDate}
                type="button"
                aria-label={day.isoDate}
                aria-pressed={isSelected}
                onMouseDown={preventInputBlur}
                onClick={() => {
                  setDraft(day.isoDate);
                  setError(null);
                  attemptCommit(day.isoDate, null, 'action');
                }}
                className={cn(
                  'hover:bg-accent focus-visible:ring-ring inline-flex h-7 items-center justify-center rounded-md text-xs tabular-nums transition-colors focus-visible:ring-2 focus-visible:outline-none',
                  !day.inCurrentMonth && 'text-muted-foreground/50',
                  isToday && !isSelected && 'border-primary/40 border font-semibold',
                  isSelected && 'bg-primary text-primary-foreground hover:bg-primary font-semibold',
                )}
              >
                {day.day}
              </button>
            );
          })}
        </div>

        <div className="border-border flex items-center justify-between border-t pt-1.5 text-xs">
          <button
            type="button"
            onMouseDown={preventInputBlur}
            onClick={() => {
              setDraft('');
              setError(null);
              attemptCommit(undefined, null, 'action');
            }}
            className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring rounded px-2 py-1 focus-visible:ring-2 focus-visible:outline-none"
          >
            Clear
          </button>
          <button
            type="button"
            onMouseDown={preventInputBlur}
            onClick={() => {
              setDraft(today);
              setError(null);
              attemptCommit(today, null, 'action');
            }}
            className="text-primary hover:bg-accent focus-visible:ring-ring rounded px-2 py-1 font-medium focus-visible:ring-2 focus-visible:outline-none"
          >
            Today
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function DateCell(props: GridCellRenderProps<DateColumn>) {
  if (props.isEditing) {
    return (
      <DateEditor
        column={props.column}
        value={props.value}
        initialInput={props.initialInput}
        onCommit={props.onCommit}
        onCancel={props.onCancel}
      />
    );
  }

  if (typeof props.value !== 'string' || props.value === '') {
    return null;
  }
  const formatted = formatIsoDateForDisplay(props.value);
  if (formatted === '') {
    return null;
  }

  return (
    <time
      dateTime={props.value}
      suppressHydrationWarning
      title={props.value}
      className="block min-w-0 truncate tabular-nums"
    >
      {formatted}
    </time>
  );
}
