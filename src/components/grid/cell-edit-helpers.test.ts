import { describe, expect, it, vi } from 'vitest';
import { COLUMN_TYPES, type Column, type ColumnType, type SheetDocument } from '@/lib/sheet/types';
import {
  buildUtcMonthGrid,
  canEditCell,
  commitCellEdit,
  commitPredecessorEdit,
  formatInitialEditValue,
  isCellValueEqual,
  isEditableColumnType,
  parseEditedCellInput,
  parseIsoYearMonth,
  shiftUtcMonth,
} from './cell-edit-helpers';

const SHEET_ID = 'sheet-1';

function makeCol<T extends ColumnType>(
  type: T,
  config: Extract<Column, { type: T }>['config'],
): Extract<Column, { type: T }> {
  return {
    id: `col-${type.toLowerCase()}`,
    sheetId: SHEET_ID,
    name: type,
    type,
    config,
    position: 'a0',
    width: 140,
    hidden: false,
    createdAt: 0,
    updatedAt: 0,
  } as Extract<Column, { type: T }>;
}

describe('cell-edit-helpers', () => {
  describe('isEditableColumnType and canEditCell', () => {
    it('allows editing all column types including PREDECESSOR when not read-only', () => {
      for (const type of COLUMN_TYPES) {
        expect(isEditableColumnType(type)).toBe(true);
      }
      expect(canEditCell(makeCol('TEXT', {}), false)).toBe(true);
      expect(canEditCell(makeCol('TEXT', {}), true)).toBe(false);
      expect(canEditCell(makeCol('PREDECESSOR', {}), false)).toBe(true);
      expect(canEditCell(makeCol('PREDECESSOR', {}), true)).toBe(false);
    });
  });

  describe('isCellValueEqual', () => {
    it('compares primitives, undefined, and string arrays accurately', () => {
      expect(isCellValueEqual(undefined, undefined)).toBe(true);
      expect(isCellValueEqual('a', 'a')).toBe(true);
      expect(isCellValueEqual('a', 'b')).toBe(false);
      expect(isCellValueEqual(0, -0)).toBe(true);
      expect(isCellValueEqual(['x', 'y'], ['x', 'y'])).toBe(true);
      expect(isCellValueEqual(['x', 'y'], ['y', 'x'])).toBe(false);
      expect(isCellValueEqual(['x'], ['x', 'y'])).toBe(false);
      expect(isCellValueEqual(true, undefined)).toBe(false);
    });
  });

  describe('formatInitialEditValue', () => {
    it('returns raw stored numbers for PLAIN, PERCENT, and CURRENCY columns', () => {
      expect(
        formatInitialEditValue(1250.5, makeCol('NUMBER', { format: 'CURRENCY', decimals: 2, currencyCode: 'USD' })),
      ).toBe('1250.5');
      expect(
        formatInitialEditValue(50, makeCol('NUMBER', { format: 'PERCENT', decimals: 0, currencyCode: 'USD' })),
      ).toBe('50');
      expect(formatInitialEditValue(7, makeCol('DURATION', {}))).toBe('7');
      expect(formatInitialEditValue(40, makeCol('PROGRESS', {}))).toBe('40');
      expect(formatInitialEditValue('2027-01-11', makeCol('DATE', {}))).toBe('2027-01-11');
      expect(formatInitialEditValue('https://example.com', makeCol('URL', {}))).toBe(
        'https://example.com',
      );
      expect(formatInitialEditValue('3FS+2d', makeCol('PREDECESSOR', {}))).toBe('3FS+2d');
      expect(formatInitialEditValue(undefined, makeCol('TEXT', {}))).toBe('');
    });
  });

  describe('parseEditedCellInput', () => {
    it('parses TEXT and clears empty input', () => {
      const col = makeCol('TEXT', {});
      expect(parseEditedCellInput('Hello', col)).toEqual({ ok: true, value: 'Hello' });
      expect(parseEditedCellInput('', col)).toEqual({ ok: true, value: undefined });
      expect(parseEditedCellInput('Line\n', col)).toEqual({ ok: true, value: 'Line' });
    });

    it('parses NUMBER with commas and optional % for PERCENT format', () => {
      const plain = makeCol('NUMBER', { format: 'PLAIN', decimals: 2, currencyCode: 'USD' });
      const pct = makeCol('NUMBER', { format: 'PERCENT', decimals: 0, currencyCode: 'USD' });

      expect(parseEditedCellInput('1,250.5', plain)).toEqual({ ok: true, value: 1250.5 });
      expect(parseEditedCellInput('   ', plain)).toEqual({ ok: true, value: undefined });
      expect(parseEditedCellInput('50%', plain).ok).toBe(false);
      expect(parseEditedCellInput('50%', pct)).toEqual({ ok: true, value: 50 });
      expect(parseEditedCellInput('abc', plain).ok).toBe(false);
    });

    it('validates URL strictly without auto-prepending https://', () => {
      const col = makeCol('URL', {});
      expect(parseEditedCellInput('https://example.com/a', col)).toEqual({
        ok: true,
        value: 'https://example.com/a',
      });
      expect(parseEditedCellInput('mailto:user@example.com', col)).toEqual({
        ok: true,
        value: 'mailto:user@example.com',
      });
      expect(parseEditedCellInput('', col)).toEqual({ ok: true, value: undefined });
      expect(parseEditedCellInput('example.com', col).ok).toBe(false);
      expect(parseEditedCellInput('javascript:alert(1)', col).ok).toBe(false);
    });

    it('validates DATE strictly as YYYY-MM-DD', () => {
      const col = makeCol('DATE', {});
      expect(parseEditedCellInput('2027-01-11', col)).toEqual({ ok: true, value: '2027-01-11' });
      expect(parseEditedCellInput('', col)).toEqual({ ok: true, value: undefined });
      expect(parseEditedCellInput('2027-02-30', col).ok).toBe(false);
      expect(parseEditedCellInput('03/04/2027', col).ok).toBe(false);
    });

    it('validates DURATION as integer in 0..9999 with optional d suffix', () => {
      const col = makeCol('DURATION', {});
      expect(parseEditedCellInput('0', col)).toEqual({ ok: true, value: 0 });
      expect(parseEditedCellInput('5d', col)).toEqual({ ok: true, value: 5 });
      expect(parseEditedCellInput('9999', col)).toEqual({ ok: true, value: 9999 });
      expect(parseEditedCellInput('', col)).toEqual({ ok: true, value: undefined });
      expect(parseEditedCellInput('-1', col).ok).toBe(false);
      expect(parseEditedCellInput('1.5', col).ok).toBe(false);
      expect(parseEditedCellInput('10000', col).ok).toBe(false);
    });

    it('validates PROGRESS strictly as integer in 0..100 without clamping or rounding', () => {
      const col = makeCol('PROGRESS', {});
      expect(parseEditedCellInput('0', col)).toEqual({ ok: true, value: 0 });
      expect(parseEditedCellInput('75%', col)).toEqual({ ok: true, value: 75 });
      expect(parseEditedCellInput('100', col)).toEqual({ ok: true, value: 100 });
      expect(parseEditedCellInput('', col)).toEqual({ ok: true, value: undefined });
      expect(parseEditedCellInput('-1', col).ok).toBe(false);
      expect(parseEditedCellInput('101', col).ok).toBe(false);
      expect(parseEditedCellInput('12.5', col).ok).toBe(false);
    });

    it('passes PREDECESSOR raw text through for commitPredecessorEdit validation', () => {
      const col = makeCol('PREDECESSOR', {});
      expect(parseEditedCellInput('3FS+2d', col)).toEqual({ ok: true, value: '3FS+2d' });
      expect(parseEditedCellInput('5SS', col)).toEqual({ ok: true, value: '5SS' });
      expect(parseEditedCellInput('', col)).toEqual({ ok: true, value: '' });
    });
  });

  describe('commitCellEdit guard and commitPredecessorEdit', () => {
    function makePredecessorDoc(): SheetDocument {
      const now = 1_700_000_000_000;
      const primaryCol = makeCol('TEXT', {});
      const predCol = makeCol('PREDECESSOR', {});
      return {
        sheet: {
          id: SHEET_ID,
          workspaceId: 'ws-1',
          folderId: null,
          name: 'Plan',
          position: 'a0',
          version: 1,
          workingDaysEnabled: true,
          workingWeekdays: [1, 2, 3, 4, 5],
          autoScheduleEnabled: true,
          percentRollupMode: 'DURATION_WEIGHTED',
          autoStatusRollupEnabled: false,
          dueSoonDays: 2,
          createdAt: now,
          updatedAt: now,
        },
        viewConfig: {
          sheetId: SHEET_ID,
          primaryColId: primaryCol.id,
          startDateColId: null,
          endDateColId: null,
          durationColId: null,
          percentCompleteColId: null,
          predecessorColId: predCol.id,
          statusColId: null,
          kanbanGroupByColId: null,
          doneOptionIds: [],
          statusNotStartedOptionId: null,
          statusInProgressOptionId: null,
          statusDoneOptionId: null,
          activeView: 'GRID',
          ganttZoom: 'WEEK',
          showCriticalPath: false,
          showAlerts: true,
          kanbanAutoCompleteOnDone: true,
          kanbanHideParentRows: true,
          gridPaneWidth: 520,
          activeSavedFilterId: null,
          updatedAt: now,
        },
        columns: [primaryCol, predCol],
        rows: [
          {
            id: 'r1',
            sheetId: SHEET_ID,
            parentId: null,
            position: 'a0',
            cells: {},
            notes: '',
            links: [],
            collapsed: false,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'r2',
            sheetId: SHEET_ID,
            parentId: null,
            position: 'a1',
            cells: {},
            notes: '',
            links: [],
            collapsed: false,
            createdAt: now,
            updatedAt: now,
          },
        ],
        dependencies: [],
      };
    }

    it('never dispatches cell.set for a PREDECESSOR column', () => {
      const doc = makePredecessorDoc();
      const dispatch = vi.fn(() => ({ ok: true as const, commandId: 'cmd-1' }));
      const outcome = commitCellEdit({
        doc,
        rowId: 'r2',
        columnId: 'col-predecessor',
        nextValue: '1FS',
        isReadOnly: false,
        dispatch,
      });

      expect(outcome).toEqual({
        ok: false,
        code: 'INVALID_CELL_VALUE',
        message: 'PREDECESSOR cells must be committed via commitPredecessorEdit.',
      });
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('dispatches dependencies.set with notifyError: false and formats engine errors by row number', () => {
      const doc = makePredecessorDoc();
      const okDispatch = vi.fn(() => ({ ok: true as const, commandId: 'cmd-1' }));

      expect(
        commitPredecessorEdit({
          doc,
          result: null,
          rowId: 'r2',
          columnId: 'col-predecessor',
          rawText: '1FS+2d',
          isReadOnly: false,
          dispatch: okDispatch,
        }),
      ).toEqual({ ok: true, skipped: false });
      expect(okDispatch).toHaveBeenCalledWith({
        ops: [
          {
            type: 'dependencies.set',
            successorRowId: 'r2',
            predecessors: [{ predecessorRowId: 'r1', lagDays: 2 }],
          },
        ],
        label: 'Edit PREDECESSOR',
        notifyError: false,
      });

      // No-op clear skips dispatch.
      okDispatch.mockClear();
      expect(
        commitPredecessorEdit({
          doc,
          result: null,
          rowId: 'r2',
          columnId: 'col-predecessor',
          rawText: '',
          isReadOnly: false,
          dispatch: okDispatch,
        }),
      ).toEqual({ ok: true, skipped: true });
      expect(okDispatch).not.toHaveBeenCalled();

      // Syntax error returns exact message without calling dispatch.
      expect(
        commitPredecessorEdit({
          doc,
          result: null,
          rowId: 'r2',
          columnId: 'col-predecessor',
          rawText: '1SS',
          isReadOnly: false,
          dispatch: okDispatch,
        }),
      ).toEqual({
        ok: false,
        code: 'UNSUPPORTED_DEPENDENCY_TYPE',
        message: 'Only Finish-to-Start (FS) dependencies are supported',
      });
      expect(okDispatch).not.toHaveBeenCalled();

      // Engine error formats rowIds/details to display numbers without leaking UUIDs.
      const failingDispatch = vi.fn(() => ({
        ok: false as const,
        error: {
          code: 'CYCLE_DEPENDENCY' as const,
          message: 'Cycle detected: r1 -> r2 -> r1',
          details: ['r1', 'r2', 'r1'],
        },
      }));
      expect(
        commitPredecessorEdit({
          doc,
          result: null,
          rowId: 'r2',
          columnId: 'col-predecessor',
          rawText: '1FS',
          isReadOnly: false,
          dispatch: failingDispatch,
        }),
      ).toEqual({
        ok: false,
        code: 'CYCLE_DEPENDENCY',
        message: 'Circular dependency: 1 → 2 → 1',
      });
      expect(failingDispatch).toHaveBeenCalledWith(
        expect.objectContaining({ notifyError: false }),
      );
    });
  });

  describe('UTC calendar helpers', () => {
    it('builds a 42-day grid and handles leap years and year rollovers', () => {
      const grid = buildUtcMonthGrid(2028, 2);
      expect(grid).toHaveLength(42);
      expect(grid.some((d) => d.isoDate === '2028-02-29' && d.inCurrentMonth)).toBe(true);
      expect(shiftUtcMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
      expect(shiftUtcMonth(2027, 1, -1)).toEqual({ year: 2026, month: 12 });
      expect(parseIsoYearMonth('2027-03-15')).toEqual({ year: 2027, month: 3 });
      expect(parseIsoYearMonth('invalid')).toBeNull();
    });
  });
});
