'use client';

import { Pencil } from 'lucide-react';
import { isValidCellUrl } from '@/lib/sheet/cell-values';
import type { Column } from '@/lib/sheet/types';
import type { GridCellRenderProps } from './cell-types';
import { InlineTextEditor } from './inline-text-editor';

type UrlColumn = Extract<Column, { type: 'URL' }>;

export function UrlCell({
  column,
  value,
  rowId,
  displayNumber,
  isReadOnly,
  isEditing,
  initialInput,
  onCommit,
  onCancel,
  onStartEdit,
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
    <div className="flex w-full min-w-0 items-center gap-1">
      <a
        href={value}
        target="_blank"
        rel="noopener noreferrer"
        title={value}
        onClick={(event) => event.stopPropagation()}
        className="focus-visible:ring-ring min-w-0 truncate text-blue-700 underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:outline-none"
      >
        {value}
      </a>
      {!isReadOnly && onStartEdit ? (
        <button
          type="button"
          aria-label={`Edit ${column.name} for row ${displayNumber}`}
          title="Edit URL"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onStartEdit(rowId, column.id);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring ml-auto inline-flex size-5 shrink-0 items-center justify-center rounded opacity-70 transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none md:opacity-0 md:group-hover/row:opacity-100 md:group-focus-within/row:opacity-100"
        >
          <Pencil className="size-3" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
