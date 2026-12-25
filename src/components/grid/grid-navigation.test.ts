import { describe, expect, it } from 'vitest';
import type { Column } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import {
  computeHorizontalScrollTarget,
  getReadOnlyCellFeedback,
  isPrintableKeyEvent,
  moveCell,
  resolveTabMove,
} from './grid-navigation';

const ROWS: VisibleRow[] = [
  { rowId: 'r1', depth: 0, isParent: false, isContext: false, displayNumber: 1 },
  { rowId: 'r2', depth: 0, isParent: false, isContext: false, displayNumber: 2 },
  { rowId: 'r3', depth: 0, isParent: false, isContext: false, displayNumber: 3 },
];

function makeCol(id: string): Column {
  return {
    id,
    sheetId: 's1',
    name: id,
    type: 'TEXT',
    config: {},
    position: id,
    width: 120,
    hidden: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

const COLS: Column[] = [makeCol('c1'), makeCol('c2'), makeCol('c3')];

describe('grid-navigation', () => {
  describe('moveCell', () => {
    it('returns null when rows or columns are empty', () => {
      expect(moveCell(null, 'down', [], COLS)).toBeNull();
      expect(moveCell(null, 'down', ROWS, [])).toBeNull();
    });

    it('recovers to the first visible cell when current is null or stale', () => {
      expect(moveCell(null, 'right', ROWS, COLS)).toEqual({ rowId: 'r1', columnId: 'c1' });
      expect(moveCell({ rowId: 'missing', columnId: 'c2' }, 'down', ROWS, COLS)).toEqual({
        rowId: 'r1',
        columnId: 'c1',
      });
    });

    it('clamps Arrow key navigation at grid edges', () => {
      expect(moveCell({ rowId: 'r1', columnId: 'c1' }, 'up', ROWS, COLS)).toEqual({
        rowId: 'r1',
        columnId: 'c1',
      });
      expect(moveCell({ rowId: 'r1', columnId: 'c1' }, 'left', ROWS, COLS)).toEqual({
        rowId: 'r1',
        columnId: 'c1',
      });
      expect(moveCell({ rowId: 'r3', columnId: 'c3' }, 'down', ROWS, COLS)).toEqual({
        rowId: 'r3',
        columnId: 'c3',
      });
      expect(moveCell({ rowId: 'r3', columnId: 'c3' }, 'right', ROWS, COLS)).toEqual({
        rowId: 'r3',
        columnId: 'c3',
      });
    });

    it('wraps Tab (next) and Shift+Tab (prev) across rows and stops at grid corners', () => {
      expect(moveCell({ rowId: 'r1', columnId: 'c3' }, 'next', ROWS, COLS)).toEqual({
        rowId: 'r2',
        columnId: 'c1',
      });
      expect(moveCell({ rowId: 'r2', columnId: 'c1' }, 'prev', ROWS, COLS)).toEqual({
        rowId: 'r1',
        columnId: 'c3',
      });
      expect(moveCell({ rowId: 'r3', columnId: 'c3' }, 'next', ROWS, COLS)).toEqual({
        rowId: 'r3',
        columnId: 'c3',
      });
      expect(moveCell({ rowId: 'r1', columnId: 'c1' }, 'prev', ROWS, COLS)).toEqual({
        rowId: 'r1',
        columnId: 'c1',
      });
    });
  });

  describe('resolveTabMove', () => {
    it('advances across columns and wraps across rows', () => {
      expect(resolveTabMove({ rowId: 'r1', columnId: 'c1' }, false, ROWS, COLS)).toEqual({
        rowId: 'r1',
        columnId: 'c2',
      });
      expect(resolveTabMove({ rowId: 'r1', columnId: 'c3' }, false, ROWS, COLS)).toEqual({
        rowId: 'r2',
        columnId: 'c1',
      });
      expect(resolveTabMove({ rowId: 'r2', columnId: 'c1' }, true, ROWS, COLS)).toEqual({
        rowId: 'r1',
        columnId: 'c3',
      });
    });

    it('returns null at grid boundaries so focus can exit role="grid" (WCAG 2.1.2)', () => {
      expect(resolveTabMove({ rowId: 'r1', columnId: 'c1' }, true, ROWS, COLS)).toBeNull();
      expect(resolveTabMove({ rowId: 'r3', columnId: 'c3' }, false, ROWS, COLS)).toBeNull();
    });

    it('returns null in both directions on a 1x1 blank sheet grid', () => {
      const oneRow = [ROWS[0]!];
      const oneCol = [COLS[0]!];
      expect(resolveTabMove({ rowId: 'r1', columnId: 'c1' }, false, oneRow, oneCol)).toBeNull();
      expect(resolveTabMove({ rowId: 'r1', columnId: 'c1' }, true, oneRow, oneCol)).toBeNull();
    });

    it('returns null when current is null, stale, or grid is empty', () => {
      expect(resolveTabMove(null, false, ROWS, COLS)).toBeNull();
      expect(resolveTabMove({ rowId: 'missing', columnId: 'c1' }, false, ROWS, COLS)).toBeNull();
      expect(resolveTabMove({ rowId: 'r1', columnId: 'c1' }, false, [], COLS)).toBeNull();
      expect(resolveTabMove({ rowId: 'r1', columnId: 'c1' }, false, ROWS, [])).toBeNull();
    });
  });

  describe('getReadOnlyCellFeedback', () => {
    it('returns specific message for predecessor and rollup message for other types', () => {
      expect(getReadOnlyCellFeedback('PREDECESSOR')).toBe('Parent rows cannot have predecessors');
      expect(getReadOnlyCellFeedback('DATE')).toBe('Auto-calculated from child rows');
      expect(getReadOnlyCellFeedback('DURATION')).toBe('Auto-calculated from child rows');
      expect(getReadOnlyCellFeedback('PROGRESS')).toBe('Auto-calculated from child rows');
      expect(getReadOnlyCellFeedback('SINGLE_SELECT')).toBe('Auto-calculated from child rows');
    });
  });

  describe('isPrintableKeyEvent', () => {
    it('accepts single printable keys without modifiers and rejects Space/control keys', () => {
      expect(isPrintableKeyEvent({ key: 'a', ctrlKey: false, metaKey: false, altKey: false })).toBe(true);
      expect(isPrintableKeyEvent({ key: '5', ctrlKey: false, metaKey: false, altKey: false })).toBe(true);
      expect(isPrintableKeyEvent({ key: ' ', ctrlKey: false, metaKey: false, altKey: false })).toBe(false);
      expect(isPrintableKeyEvent({ key: 'Enter', ctrlKey: false, metaKey: false, altKey: false })).toBe(false);
      expect(isPrintableKeyEvent({ key: 'c', ctrlKey: true, metaKey: false, altKey: false })).toBe(false);
      expect(isPrintableKeyEvent({ key: 'z', ctrlKey: false, metaKey: true, altKey: false })).toBe(false);
      expect(isPrintableKeyEvent({ key: 'a', ctrlKey: false, metaKey: false, altKey: true })).toBe(false);
    });
  });

  describe('computeHorizontalScrollTarget', () => {
    it('keeps primary columns unchanged and scrolls obscured non-primary columns into view', () => {
      expect(
        computeHorizontalScrollTarget({
          colLeft: 112,
          colWidth: 240,
          isPrimary: true,
          viewportWidth: 600,
          currentScrollLeft: 200,
          stickyLeftWidth: 352,
        }),
      ).toBe(200);

      // Clipped behind sticky left area
      expect(
        computeHorizontalScrollTarget({
          colLeft: 400,
          colWidth: 120,
          isPrimary: false,
          viewportWidth: 600,
          currentScrollLeft: 200,
          stickyLeftWidth: 352,
        }),
      ).toBe(48);

      // Clipped past right viewport edge
      expect(
        computeHorizontalScrollTarget({
          colLeft: 700,
          colWidth: 160,
          isPrimary: false,
          viewportWidth: 600,
          currentScrollLeft: 100,
          stickyLeftWidth: 352,
        }),
      ).toBe(260);

      // Already visible
      expect(
        computeHorizontalScrollTarget({
          colLeft: 400,
          colWidth: 100,
          isPrimary: false,
          viewportWidth: 800,
          currentScrollLeft: 0,
          stickyLeftWidth: 352,
        }),
      ).toBe(0);
    });
  });
});
