'use client';

import type { Column } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import type { GridCellRenderProps } from './cell-types';
import { InlineTextEditor } from './inline-text-editor';

type ProgressColumn = Extract<Column, { type: 'PROGRESS' }>;

export function ProgressCell({
  column,
  value,
  isEditing,
  initialInput,
  onCommit,
  onCancel,
}: GridCellRenderProps<ProgressColumn>) {
  if (isEditing) {
    return (
      <InlineTextEditor
        column={column}
        value={value}
        initialInput={initialInput}
        inputMode="numeric"
        align="right"
        placeholder="0–100"
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const clamped = Math.round(Math.min(100, Math.max(0, value)));

  return (
    <div className="flex w-full min-w-0 items-center gap-2" title={`${clamped}%`}>
      <div
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${column.name}: ${clamped}%`}
        className="bg-muted h-1.5 max-w-16 min-w-6 flex-1 overflow-hidden rounded-full"
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width]',
            clamped >= 100 ? 'bg-green-600' : 'bg-primary',
          )}
          style={{ width: `${clamped}%` }}
        />
      </div>
      <span className="w-[4ch] shrink-0 text-right text-xs tabular-nums">{clamped}%</span>
    </div>
  );
}
