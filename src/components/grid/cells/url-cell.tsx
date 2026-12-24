'use client';

import { isValidCellUrl } from '@/lib/sheet/cell-values';
import type { Column } from '@/lib/sheet/types';
import type { GridCellRenderProps } from './cell-types';
import { InlineTextEditor } from './inline-text-editor';

type UrlColumn = Extract<Column, { type: 'URL' }>;

export function UrlCell({
  column,
  value,
  isEditing,
  initialInput,
  onCommit,
  onCancel,
}: GridCellRenderProps<UrlColumn>) {
  if (isEditing) {
    return (
      <InlineTextEditor
        column={column}
        value={value}
        initialInput={initialInput}
        inputType="url"
        placeholder="https://example.com"
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }

  if (typeof value !== 'string' || value === '') {
    return null;
  }

  if (!isValidCellUrl(value)) {
    return (
      <span title={value} className="text-muted-foreground block min-w-0 truncate">
        {value}
      </span>
    );
  }

  return (
    <a
      href={value}
      target="_blank"
      rel="noopener noreferrer"
      title={value}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className="focus-visible:ring-ring block min-w-0 truncate text-blue-700 underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:outline-none"
    >
      {value}
    </a>
  );
}
