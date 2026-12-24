import { describe, expect, it } from 'vitest';
import type { FilterDefinition } from '@/lib/sheet/conditions';
import type { Column, Dependency, Row, SheetBundle } from '@/lib/sheet/types';
import {
  buildChildCountMap,
  buildPredecessorTextMap,
  computeDragDropGeometry,
  formatIsoDateForDisplay,
  getGridContentWidth,
  getLocalTodayIsoDate,
  getOrderedVisibleColumns,
  getUtcTodayIsoDate,
  resolveEffectiveFilter,
} from './grid-helpers';

const SHEET_ID = 'sheet-1';

function makeColumn(
  id: string,
  name: string,
  position: string,
  overrides?: Partial<Extract<Column, { type: 'TEXT' }>>,
): Column {
  return {
    id,
    sheetId: SHEET_ID,
    name,
    type: 'TEXT',
    config: {},
    position,
    width: 160,
    hidden: false,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function makeRow(id: string, parentId: string | null, position: string): Row {
  return {
    id,
    sheetId: SHEET_ID,
    parentId,
    position,
    cells: {},
    notes: '',
    links: [],
    collapsed: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

function makeEmptyFilter(): FilterDefinition {
  return { search: '', match: 'ALL', conditions: [], sort: [] };
}

describe('grid-helpers', () => {
  describe('today date helpers', () => {
    it('formats UTC and local dates as zero-padded YYYY-MM-DD', () => {
      const date = new Date(Date.UTC(2027, 0, 5, 23, 30, 0));
      expect(getUtcTodayIsoDate(date)).toBe('2027-01-05');
      expect(getLocalTodayIsoDate(date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

  describe('getOrderedVisibleColumns', () => {
    it('places the primary column first regardless of position and excludes hidden non-primary columns', () => {
      const cols: Column[] = [
        makeColumn('col-b', 'Second', 'a1'),
        makeColumn('col-hidden', 'Hidden', 'a0', { hidden: true }),
        makeColumn('col-primary', 'Primary', 'z9'),
        makeColumn('col-a', 'First', 'a0'),
      ];

      const ordered = getOrderedVisibleColumns(cols, 'col-primary');
      expect(ordered.map((c) => c.id)).toEqual(['col-primary', 'col-a', 'col-b']);
    });

    it('uses id as tie-breaker when positions match and keeps primary even if defensively marked hidden', () => {
      const cols: Column[] = [
        makeColumn('col-2', 'Two', 'a0'),
        makeColumn('col-1', 'One', 'a0'),
        makeColumn('col-primary', 'Primary', 'z0', { hidden: true }),
      ];

      const ordered = getOrderedVisibleColumns(cols, 'col-primary');
      expect(ordered.map((c) => c.id)).toEqual(['col-primary', 'col-1', 'col-2']);
    });
  });

  describe('getGridContentWidth', () => {
    it('sums gutter width and clamped column widths', () => {
      const cols: Column[] = [
        makeColumn('c1', 'Min', 'a0', { width: 10 }),
        makeColumn('c2', 'Normal', 'a1', { width: 240 }),
        makeColumn('c3', 'Max', 'a2', { width: 2000 }),
      ];
      expect(getGridContentWidth(cols, 112)).toBe(112 + 48 + 240 + 1200);
    });
  });

  describe('formatIsoDateForDisplay', () => {
    it('formats dates in UTC without off-by-one shifts across year boundaries', () => {
      expect(formatIsoDateForDisplay('2027-01-01', 'en-US')).toBe('Jan 1, 2027');
      expect(formatIsoDateForDisplay('2026-12-31', 'en-GB')).toBe('31 Dec 2026');
    });

    it('returns empty string for invalid ISO dates', () => {
      expect(formatIsoDateForDisplay('2027-02-30', 'en-US')).toBe('');
      expect(formatIsoDateForDisplay('not-a-date', 'en-US')).toBe('');
    });
  });

  describe('buildChildCountMap', () => {
    it('counts direct children per parent across multiple levels', () => {
      const rows: Row[] = [
        makeRow('root-1', null, 'a0'),
        makeRow('child-1', 'root-1', 'a0'),
        makeRow('child-2', 'root-1', 'a1'),
        makeRow('grandchild-1', 'child-1', 'a0'),
        makeRow('root-2', null, 'a1'),
      ];

      const counts = buildChildCountMap(rows);
      expect(counts.get('root-1')).toBe(2);
      expect(counts.get('child-1')).toBe(1);
      expect(counts.get('root-2')).toBeUndefined();
    });
  });

  describe('buildPredecessorTextMap', () => {
    it('formats multiple dependencies including lag and lead via display numbers', () => {
      const deps: Dependency[] = [
        {
          id: 'd1',
          sheetId: SHEET_ID,
          predecessorRowId: 'r2',
          successorRowId: 'r4',
          type: 'FS',
          lagDays: 2,
          createdAt: 0,
        },
        {
          id: 'd2',
          sheetId: SHEET_ID,
          predecessorRowId: 'r3',
          successorRowId: 'r4',
          type: 'FS',
          lagDays: -1,
          createdAt: 0,
        },
        {
          id: 'd3',
          sheetId: SHEET_ID,
          predecessorRowId: 'r1',
          successorRowId: 'r2',
          type: 'FS',
          lagDays: 0,
          createdAt: 0,
        },
      ];
      const displayNumbers = new Map<string, number>([
        ['r1', 1],
        ['r2', 2],
        ['r3', 3],
        ['r4', 4],
      ]);

      const textMap = buildPredecessorTextMap(deps, displayNumbers);
      expect(textMap.get('r2')).toBe('1FS');
      expect(textMap.get('r4')).toBe('2FS+2d, 3FS-1d');
      expect(textMap.get('r1')).toBeUndefined();
    });
  });

  describe('resolveEffectiveFilter', () => {
    const savedFilterDef: FilterDefinition = {
      search: '',
      match: 'ALL',
      conditions: [{ columnId: 'col-1', operator: 'CONTAINS', value: 'alpha' }],
      sort: [],
    };
    const bundle: Pick<SheetBundle, 'viewConfig' | 'savedFilters'> = {
      viewConfig: {
        sheetId: SHEET_ID,
        primaryColId: 'col-1',
        startDateColId: null,
        endDateColId: null,
        durationColId: null,
        percentCompleteColId: null,
        predecessorColId: null,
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
        gridPaneWidth: 640,
        activeSavedFilterId: 'sf-1',
        updatedAt: 0,
      },
      savedFilters: [
        {
          id: 'sf-1',
          sheetId: SHEET_ID,
          name: 'Alpha only',
          position: 'a0',
          definition: savedFilterDef,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    };

    it('uses active saved filter when ad-hoc filter and sort are empty', () => {
      expect(resolveEffectiveFilter(bundle, makeEmptyFilter())).toBe(savedFilterDef);
    });

    it('prefers active ad-hoc filter or sort over saved filter', () => {
      const adHocSearch: FilterDefinition = { ...makeEmptyFilter(), search: 'beta' };
      expect(resolveEffectiveFilter(bundle, adHocSearch)).toBe(adHocSearch);

      const adHocSort: FilterDefinition = {
        ...makeEmptyFilter(),
        sort: [{ columnId: 'col-1', direction: 'ASC' }],
      };
      expect(resolveEffectiveFilter(bundle, adHocSort)).toBe(adHocSort);
    });

    it('honors explicit hasAdHocOverride flag even when ad-hoc filter is empty', () => {
      const empty = makeEmptyFilter();
      expect(resolveEffectiveFilter(bundle, empty, false)).toBe(savedFilterDef);
      expect(resolveEffectiveFilter(bundle, empty, true)).toBe(empty);
    });
  });

  describe('computeDragDropGeometry', () => {
    it('rounds pointer Y to the nearest row gap and clamps to [0, visibleRowCount]', () => {
      expect(
        computeDragDropGeometry({
          visibleRowCount: 5,
          rowHeight: 36,
          indentPx: 20,
          dragStartDepth: 0,
          deltaX: 0,
          pointerClientY: 110, // 10px into row 0 -> gap 0
          listTop: 100,
          activeIndex: 0,
          overIndex: 0,
        }).gapIndex,
      ).toBe(0);

      expect(
        computeDragDropGeometry({
          visibleRowCount: 5,
          rowHeight: 36,
          indentPx: 20,
          dragStartDepth: 0,
          deltaX: 0,
          pointerClientY: 125, // 25px into row 0 -> gap 1
          listTop: 100,
          activeIndex: 0,
          overIndex: 0,
        }).gapIndex,
      ).toBe(1);

      expect(
        computeDragDropGeometry({
          visibleRowCount: 5,
          rowHeight: 36,
          indentPx: 20,
          dragStartDepth: 0,
          deltaX: 0,
          pointerClientY: 50, // above list top
          listTop: 100,
          activeIndex: 0,
          overIndex: 0,
        }).gapIndex,
      ).toBe(0);

      expect(
        computeDragDropGeometry({
          visibleRowCount: 5,
          rowHeight: 36,
          indentPx: 20,
          dragStartDepth: 0,
          deltaX: 0,
          pointerClientY: 500, // below list bottom
          listTop: 100,
          activeIndex: 0,
          overIndex: 4,
        }).gapIndex,
      ).toBe(5);
    });

    it('steps desiredDepth by INDENT_PX and clamps at 0', () => {
      expect(
        computeDragDropGeometry({
          visibleRowCount: 5,
          rowHeight: 36,
          indentPx: 20,
          dragStartDepth: 1,
          deltaX: 44, // +2 levels
          pointerClientY: 136,
          listTop: 100,
          activeIndex: 1,
          overIndex: 1,
        }).desiredDepth,
      ).toBe(3);

      expect(
        computeDragDropGeometry({
          visibleRowCount: 5,
          rowHeight: 36,
          indentPx: 20,
          dragStartDepth: 1,
          deltaX: -80, // clamped at 0
          pointerClientY: 136,
          listTop: 100,
          activeIndex: 1,
          overIndex: 1,
        }).desiredDepth,
      ).toBe(0);
    });

    it('falls back to overIndex/activeIndex when pointerClientY is null (keyboard drag)', () => {
      expect(
        computeDragDropGeometry({
          visibleRowCount: 5,
          rowHeight: 36,
          indentPx: 20,
          dragStartDepth: 1,
          deltaX: 0,
          pointerClientY: null,
          listTop: null,
          activeIndex: 1,
          overIndex: 3, // dragging downward
        }),
      ).toEqual({ gapIndex: 4, desiredDepth: 1 });

      expect(
        computeDragDropGeometry({
          visibleRowCount: 5,
          rowHeight: 36,
          indentPx: 20,
          dragStartDepth: 1,
          deltaX: 0,
          pointerClientY: null,
          listTop: null,
          activeIndex: 3,
          overIndex: 1, // dragging upward
        }),
      ).toEqual({ gapIndex: 1, desiredDepth: 1 });

      expect(
        computeDragDropGeometry({
          visibleRowCount: 5,
          rowHeight: 36,
          indentPx: 20,
          dragStartDepth: 0,
          deltaX: 0,
          pointerClientY: null,
          listTop: null,
          activeIndex: 2,
          overIndex: -1,
        }),
      ).toEqual({ gapIndex: 2, desiredDepth: 0 });
    });
  });
});
