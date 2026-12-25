'use client';

import { useCallback, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import type { CellValue, Column, Id, Row } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import type { CellCoords, EditingCellState } from '@/store/ui-store';
import { canEditCell } from './cell-edit-helpers';
import type { CellCommitOptions, CellCommitResult } from './cells/cell-types';
import {
  getReadOnlyCellFeedback,
  isPrintableKeyEvent,
  moveCell,
  READ_ONLY_CELL_TOAST_ID,
  resolveTabMove,
  type MoveDirection,
} from './grid-navigation';

export interface UseGridKeyboardOptions {
  activeCell: CellCoords | null;
  editingCell: EditingCellState | null;
  visibleRows: readonly VisibleRow[];
  orderedColumns: readonly Column[];
  rowsById: ReadonlyMap<Id, Row>;
  parentReadOnlyColIds: ReadonlySet<Id>;
  setActiveCell: (cell: CellCoords | null) => void;
  startEditing: (rowId: Id, columnId: Id, initialInput?: string) => void;
  scrollCellIntoView: (coords: CellCoords) => void;
  isDragging: boolean;
  isHierarchyLocked: boolean;
  onIndentRows: () => void;
  onOutdentRows: () => void;
  onInsertRowBelow: () => void;
  onOpenRowDetails: (rowId: Id) => void;
  onCommitCell: (
    rowId: Id,
    columnId: Id,
    nextValue: CellValue | undefined,
    options?: CellCommitOptions,
  ) => CellCommitResult;
}

const ARROW_TO_DIRECTION: Record<string, MoveDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

export function useGridKeyboard({
  activeCell,
  editingCell,
  visibleRows,
  orderedColumns,
  rowsById,
  parentReadOnlyColIds,
  setActiveCell,
  startEditing,
  scrollCellIntoView,
  isDragging,
  isHierarchyLocked,
  onIndentRows,
  onOutdentRows,
  onInsertRowBelow,
  onOpenRowDetails,
  onCommitCell,
}: UseGridKeyboardOptions) {
  return useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      // Editors, active drags, and interactive gutter controls own their keyboard events.
      if (editingCell !== null || isDragging) {
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest(
          'button, a[href], [role="checkbox"], [role="separator"], input, textarea, [contenteditable]',
        ) !== null
      ) {
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key === 'Enter'
      ) {
        event.preventDefault();
        onInsertRowBelow();
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === ']' || event.key === '[')
      ) {
        event.preventDefault();
        if (isHierarchyLocked) {
          return;
        }
        if (event.key === ']') {
          onIndentRows();
        } else {
          onOutdentRows();
        }
        return;
      }

      const arrowDir = ARROW_TO_DIRECTION[event.key];
      if (arrowDir !== undefined) {
        event.preventDefault();
        const next = moveCell(activeCell, arrowDir, visibleRows, orderedColumns);
        if (next) {
          setActiveCell(next);
          scrollCellIntoView(next);
        }
        return;
      }

      if (event.key === 'Tab') {
        const next = resolveTabMove(activeCell, event.shiftKey, visibleRows, orderedColumns);
        // Only trap Tab inside the grid when navigation advances to a different cell (WCAG 2.1.2).
        if (next) {
          event.preventDefault();
          setActiveCell(next);
          scrollCellIntoView(next);
        }
        return;
      }

      if (!activeCell) {
        return;
      }

      const activeVisible = visibleRows.find((vr) => vr.rowId === activeCell.rowId);
      const col = orderedColumns.find((c) => c.id === activeCell.columnId);
      const row = rowsById.get(activeCell.rowId);
      if (!activeVisible || !col || !row) {
        return;
      }
      const isReadOnly = activeVisible.isParent && parentReadOnlyColIds.has(col.id);
      const editable = canEditCell(col, isReadOnly);

      if (event.key === 'Enter' || event.key === 'F2') {
        event.preventDefault();
        if (editable && col.type !== 'CHECKBOX') {
          startEditing(activeCell.rowId, activeCell.columnId);
        } else if (isReadOnly && col.type !== 'CHECKBOX') {
          toast.info(getReadOnlyCellFeedback(col.type), { id: READ_ONLY_CELL_TOAST_ID });
        }
        return;
      }

      if (event.key === ' ') {
        if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          onOpenRowDetails(activeCell.rowId);
          return;
        }
        if (
          !event.shiftKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          col.type === 'CHECKBOX'
        ) {
          event.preventDefault();
          if (!isReadOnly) {
            const current = row.cells[col.id] === true;
            onCommitCell(activeCell.rowId, activeCell.columnId, current ? undefined : true, {
              moveAfter: null,
              trigger: 'action',
            });
          } else {
            toast.info(getReadOnlyCellFeedback(col.type), { id: READ_ONLY_CELL_TOAST_ID });
          }
        }
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        if (editable) {
          onCommitCell(activeCell.rowId, activeCell.columnId, undefined, {
            moveAfter: null,
            trigger: 'action',
          });
        } else if (isReadOnly) {
          toast.info(getReadOnlyCellFeedback(col.type), { id: READ_ONLY_CELL_TOAST_ID });
        }
        return;
      }

      if (isPrintableKeyEvent(event) && event.key !== '?') {
        if (col.type !== 'CHECKBOX') {
          if (editable) {
            event.preventDefault();
            startEditing(activeCell.rowId, activeCell.columnId, event.key);
          } else if (isReadOnly) {
            event.preventDefault();
            toast.info(getReadOnlyCellFeedback(col.type), { id: READ_ONLY_CELL_TOAST_ID });
          }
        }
      }
    },
    [
      activeCell,
      editingCell,
      visibleRows,
      orderedColumns,
      rowsById,
      parentReadOnlyColIds,
      setActiveCell,
      startEditing,
      scrollCellIntoView,
      isDragging,
      isHierarchyLocked,
      onIndentRows,
      onOutdentRows,
      onInsertRowBelow,
      onOpenRowDetails,
      onCommitCell,
    ],
  );
}
