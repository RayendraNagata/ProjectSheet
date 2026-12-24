'use client';

import type { Column } from '@/lib/sheet/types';
import type { GridCellRenderProps } from './cell-types';
import { InlineTextEditor } from './inline-text-editor';

type PredecessorColumn = Extract<Column, { type: 'PREDECESSOR' }>;

export function PredecessorCell({
  column,
  predecessorText,
  isEditing,
  initialInput,
  onCommit,
  onCancel,
}: GridCellRenderProps<PredecessorColumn>) {
  if (isEditing) {
    return (
      <InlineTextEditor
        column={column}
        value={predecessorText ?? ''}
        initialInput={initialInput}
        placeholder="e.g. 3FS+2d"
        inputClassName="font-mono text-xs tabular-nums"
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }

  const text = predecessorText ?? '';
  if (text === '') {
    return null;
  }

  return (
    <span title={text} className="block min-w-0 truncate font-mono text-xs tabular-nums">
      {text}
    </span>
  );
}
