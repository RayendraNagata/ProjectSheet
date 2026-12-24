'use client';

import type { Column } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import type { GridCellRenderProps } from './cell-types';
import { InlineTextEditor } from './inline-text-editor';

type TextColumn = Extract<Column, { type: 'TEXT' }>;

export function TextCell({
  column,
  value,
  isParent,
  isEditing,
  initialInput,
  onCommit,
  onCancel,
}: GridCellRenderProps<TextColumn>) {
  if (isEditing) {
    return (
      <InlineTextEditor
        column={column}
        value={value}
        initialInput={initialInput}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }

  const text = typeof value === 'string' ? value : '';
  if (text === '') {
    return null;
  }

  return (
    <span
      title={text}
      className={cn('block min-w-0 truncate', isParent && 'font-semibold')}
    >
      {text}
    </span>
  );
}
