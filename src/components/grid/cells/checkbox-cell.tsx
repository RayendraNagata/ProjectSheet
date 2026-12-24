'use client';

import { Checkbox } from '@/components/ui/checkbox';
import type { Column } from '@/lib/sheet/types';
import type { GridCellRenderProps } from './cell-types';

type CheckboxColumn = Extract<Column, { type: 'CHECKBOX' }>;

export function CheckboxCell({
  column,
  value,
  displayNumber,
  isReadOnly,
  onCommit,
}: GridCellRenderProps<CheckboxColumn>) {
  return (
    <div className="flex w-full items-center justify-center">
      <Checkbox
        checked={value === true}
        disabled={isReadOnly}
        aria-label={`${column.name} for row ${displayNumber}`}
        onClick={(event) => {
          // Stop bubbling so GridRow's cell click handler doesn't toggle twice.
          event.stopPropagation();
        }}
        onCheckedChange={(checked) => {
          if (isReadOnly) {
            return;
          }
          onCommit?.(checked === true ? true : undefined, {
            moveAfter: null,
            trigger: 'action',
          });
        }}
        className="disabled:opacity-70"
      />
    </div>
  );
}
