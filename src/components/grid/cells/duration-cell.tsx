'use client';

import { formatCellValue } from '@/lib/sheet/cell-values';
import type { Column } from '@/lib/sheet/types';
import type { GridCellRenderProps } from './cell-types';
import { InlineTextEditor } from './inline-text-editor';

type DurationColumn = Extract<Column, { type: 'DURATION' }>;

export function DurationCell({
  column,
  value,
  isEditing,
  initialInput,
  onCommit,
  onCancel,
}: GridCellRenderProps<DurationColumn>) {
  if (isEditing) {
    return (
      <InlineTextEditor
        column={column}
        value={value}
        initialInput={initialInput}
        inputMode="numeric"
        align="right"
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }

  if (typeof value !== 'number') {
    return null;
  }
  const formatted = formatCellValue(value, column);
  if (formatted === '') {
    return null;
  }

  return (
    <span
      title={value === 0 ? 'Milestone (0d)' : formatted}
      className="block w-full truncate text-right tabular-nums"
    >
      {formatted}
    </span>
  );
}
