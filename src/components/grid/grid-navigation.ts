import type { Column } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import type { CellCoords } from '@/store/ui-store';

export type MoveDirection = 'up' | 'down' | 'left' | 'right' | 'next' | 'prev';

export interface PrintableKeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export interface HorizontalScrollParams {
  colLeft: number;
  colWidth: number;
  isPrimary: boolean;
  viewportWidth: number;
  currentScrollLeft: number;
  stickyLeftWidth: number;
}

export function resolveCellPosition(
  coords: CellCoords | null,
  visibleRows: readonly VisibleRow[],
  orderedColumns: readonly Column[],
): { rowIndex: number; colIndex: number } | null {
  if (!coords) {
    return null;
  }
  const rowIndex = visibleRows.findIndex((row) => row.rowId === coords.rowId);
  const colIndex = orderedColumns.findIndex((col) => col.id === coords.columnId);
  if (rowIndex === -1 || colIndex === -1) {
    return null;
  }
  return { rowIndex, colIndex };
}

export function moveCell(
  current: CellCoords | null,
  direction: MoveDirection,
  visibleRows: readonly VisibleRow[],
  orderedColumns: readonly Column[],
): CellCoords | null {
  if (visibleRows.length === 0 || orderedColumns.length === 0) {
    return null;
  }

  const pos = resolveCellPosition(current, visibleRows, orderedColumns);
  if (!pos) {
    const firstRow = visibleRows[0]!;
    const firstCol = orderedColumns[0]!;
    return { rowId: firstRow.rowId, columnId: firstCol.id };
  }

  let { rowIndex, colIndex } = pos;
  const maxRow = visibleRows.length - 1;
  const maxCol = orderedColumns.length - 1;

  switch (direction) {
    case 'up':
      rowIndex = Math.max(0, rowIndex - 1);
      break;
    case 'down':
      rowIndex = Math.min(maxRow, rowIndex + 1);
      break;
    case 'left':
      colIndex = Math.max(0, colIndex - 1);
      break;
    case 'right':
      colIndex = Math.min(maxCol, colIndex + 1);
      break;
    case 'next':
      if (colIndex < maxCol) {
        colIndex += 1;
      } else if (rowIndex < maxRow) {
        rowIndex += 1;
        colIndex = 0;
      }
      break;
    case 'prev':
      if (colIndex > 0) {
        colIndex -= 1;
      } else if (rowIndex > 0) {
        rowIndex -= 1;
        colIndex = maxCol;
      }
      break;
    default: {
      const _exhaustive: never = direction;
      return _exhaustive;
    }
  }

  return {
    rowId: visibleRows[rowIndex]!.rowId,
    columnId: orderedColumns[colIndex]!.id,
  };
}

export function isPrintableKeyEvent(event: PrintableKeyLike): boolean {
  return (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.key.length === 1 &&
    event.key !== ' '
  );
}

/**
 * Advances Tab / Shift+Tab within the grid, returning null at the first/last cell
 * (or when current is missing/stale) so native focus can exit role="grid" (WCAG 2.1.2).
 */
export function resolveTabMove(
  current: CellCoords | null,
  shiftKey: boolean,
  visibleRows: readonly VisibleRow[],
  orderedColumns: readonly Column[],
): CellCoords | null {
  if (!current || visibleRows.length === 0 || orderedColumns.length === 0) {
    return null;
  }
  if (resolveCellPosition(current, visibleRows, orderedColumns) === null) {
    return null;
  }
  const next = moveCell(current, shiftKey ? 'prev' : 'next', visibleRows, orderedColumns);
  if (!next || (next.rowId === current.rowId && next.columnId === current.columnId)) {
    return null;
  }
  return next;
}

export const READ_ONLY_CELL_TOAST_ID = 'read-only-cell-notice';

export function getReadOnlyCellFeedback(columnType: Column['type']): string {
  return columnType === 'PREDECESSOR'
    ? 'Parent rows cannot have predecessors'
    : 'Auto-calculated from child rows';
}

export function computeHorizontalScrollTarget({
  colLeft,
  colWidth,
  isPrimary,
  viewportWidth,
  currentScrollLeft,
  stickyLeftWidth,
}: HorizontalScrollParams): number {
  if (isPrimary || viewportWidth <= 0) {
    return currentScrollLeft;
  }

  const visibleStart = currentScrollLeft + stickyLeftWidth;
  const visibleEnd = currentScrollLeft + viewportWidth;
  const colRight = colLeft + colWidth;

  if (colLeft < visibleStart) {
    return Math.max(0, colLeft - stickyLeftWidth);
  }
  if (colRight > visibleEnd) {
    return Math.max(0, colRight - viewportWidth);
  }
  return currentScrollLeft;
}
