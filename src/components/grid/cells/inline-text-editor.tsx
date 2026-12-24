'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { CellValue, Column } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { formatInitialEditValue, parseEditedCellInput } from '../cell-edit-helpers';
import { CellErrorPopover } from './cell-error-popover';
import type { CellCommitMove, CellCommitOptions, CellCommitResult } from './cell-types';

interface InlineTextEditorProps {
  column: Column;
  value: CellValue | undefined;
  initialInput?: string;
  inputType?: 'text' | 'url';
  inputMode?: 'text' | 'decimal' | 'numeric';
  align?: 'left' | 'right';
  placeholder?: string;
  inputClassName?: string;
  onCommit?: (nextValue: CellValue | undefined, options?: CellCommitOptions) => CellCommitResult;
  onCancel?: (options?: { restoreFocus?: boolean }) => void;
}

export function InlineTextEditor({
  column,
  value,
  initialInput,
  inputType = 'text',
  inputMode = 'text',
  align = 'left',
  placeholder,
  inputClassName,
  onCommit,
  onCancel,
}: InlineTextEditorProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const settledRef = useRef(false);

  const [draft, setDraft] = useState<string>(() =>
    initialInput !== undefined ? initialInput : formatInitialEditValue(value, column),
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) {
      return;
    }
    el.focus();
    const len = el.value.length;
    try {
      el.setSelectionRange(len, len);
    } catch {
      // Some input types (e.g. url in certain engines) may ignore selection range.
    }
  }, []);

  const attemptKeyboardCommit = (moveAfter: CellCommitMove): void => {
    const parsed = parseEditedCellInput(draft, column);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }

    if (!onCommit) {
      settledRef.current = true;
      onCancel?.({ restoreFocus: true });
      return;
    }

    const res = onCommit(parsed.value, { moveAfter, trigger: 'keyboard' });
    if (!res.ok) {
      setError(res.message);
      return;
    }

    settledRef.current = true;
    setError(null);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    event.stopPropagation();

    if (event.key === 'Enter') {
      event.preventDefault();
      attemptKeyboardCommit('down');
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      attemptKeyboardCommit(event.shiftKey ? 'prev' : 'next');
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      settledRef.current = true;
      setError(null);
      onCancel?.({ restoreFocus: true });
    }
  };

  const handleBlur = (): void => {
    if (settledRef.current) {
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

  return (
    <CellErrorPopover error={error}>
      <input
        ref={inputRef}
        type={inputType}
        inputMode={inputMode}
        value={draft}
        placeholder={placeholder}
        aria-label={column.name}
        aria-invalid={error !== null}
        onChange={(event) => {
          setDraft(event.target.value);
          if (error !== null) {
            setError(null);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        className={cn(
          'bg-background text-foreground focus:ring-ring h-6 w-full min-w-0 rounded-sm border px-1.5 text-sm outline-none focus:ring-2',
          error !== null ? 'border-destructive focus:ring-destructive/50' : 'border-input',
          align === 'right' && 'text-right tabular-nums',
          inputClassName,
        )}
      />
    </CellErrorPopover>
  );
}
