import { Virtualizer } from '@tanstack/react-virtual';
import { describe, expect, it } from 'vitest';
import { OVERSCAN, ROW_HEIGHT } from '@/components/sheet/layout-constants';
import { nKeysBetween } from '@/lib/fractional-index';
import { recalculateDocument } from '@/lib/sheet/engine-adapter';
import type { Column, Row, SheetDocument } from '@/lib/sheet/types';
import { getVisibleRows } from '@/lib/sheet/visible-rows';

const SHEET_ID = 'sheet-500';
const PRIMARY_COL_ID = 'col-name';
const START_COL_ID = 'col-start';
const END_COL_ID = 'col-end';
const DURATION_COL_ID = 'col-dur';
const VIEWPORT_HEIGHT = 600;

function build500RowFixture(): SheetDocument {
  const columns: Column[] = [
    {
      id: PRIMARY_COL_ID,
      sheetId: SHEET_ID,
      name: 'Task Name',
      type: 'TEXT',
      config: {},
      position: 'a0',
      width: 260,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: START_COL_ID,
      sheetId: SHEET_ID,
      name: 'Start',
      type: 'DATE',
      config: {},
      position: 'a1',
      width: 120,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: END_COL_ID,
      sheetId: SHEET_ID,
      name: 'End',
      type: 'DATE',
      config: {},
      position: 'a2',
      width: 120,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: DURATION_COL_ID,
      sheetId: SHEET_ID,
      name: 'Duration',
      type: 'DURATION',
      config: {},
      position: 'a3',
      width: 90,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
  ];

  // 20 parent sections × (1 parent + 24 children) = 500 rows.
  const sectionCount = 20;
  const childrenPerSection = 24;
  const sectionKeys = nKeysBetween(null, null, sectionCount);
  const childKeys = nKeysBetween(null, null, childrenPerSection);
  const rows: Row[] = [];

  for (let s = 0; s < sectionCount; s++) {
    const parentId = `section-${s + 1}`;
    rows.push({
      id: parentId,
      sheetId: SHEET_ID,
      parentId: null,
      position: sectionKeys[s]!,
      cells: { [PRIMARY_COL_ID]: `Section ${s + 1}` },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: 0,
      updatedAt: 0,
    });

    for (let c = 0; c < childrenPerSection; c++) {
      rows.push({
        id: `task-${s + 1}-${c + 1}`,
        sheetId: SHEET_ID,
        parentId,
        position: childKeys[c]!,
        cells: {
          [PRIMARY_COL_ID]: `Task ${s + 1}.${c + 1}`,
          [START_COL_ID]: '2027-01-04',
          [DURATION_COL_ID]: 2,
          [END_COL_ID]: '2027-01-05',
        },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: 0,
        updatedAt: 0,
      });
    }
  }

  return {
    sheet: {
      id: SHEET_ID,
      workspaceId: 'ws-1',
      folderId: null,
      name: '500 Row Performance Fixture',
      position: 'a0',
      version: 0,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: 2,
      createdAt: 0,
      updatedAt: 0,
    },
    viewConfig: {
      sheetId: SHEET_ID,
      primaryColId: PRIMARY_COL_ID,
      startDateColId: START_COL_ID,
      endDateColId: END_COL_ID,
      durationColId: DURATION_COL_ID,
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
      activeSavedFilterId: null,
      updatedAt: 0,
    },
    columns,
    rows,
    dependencies: [],
  };
}

function createHeadlessVirtualizer(count: number, initialOffset: number) {
  let offset = initialOffset;
  const scrollEl = {} as Element;

  const virtualizer = new Virtualizer<Element, Element>({
    count,
    getScrollElement: () => scrollEl,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
    scrollToFn: (nextOffset) => {
      offset = nextOffset;
    },
    observeElementRect: (_instance, cb) => {
      cb({ width: 1024, height: VIEWPORT_HEIGHT });
      return undefined;
    },
    observeElementOffset: (_instance, cb) => {
      cb(offset, false);
      return undefined;
    },
  });

  const cleanup = virtualizer._didMount();
  virtualizer._willUpdate();

  return {
    virtualizer,
    cleanup,
    scrollTo(nextOffset: number) {
      offset = nextOffset;
      virtualizer.scrollOffset = nextOffset;
      virtualizer._willUpdate();
    },
  };
}

describe('grid virtualization (500 rows)', () => {
  it('keeps virtual item offsets aligned to index * ROW_HEIGHT across scroll positions', () => {
    const fixture = build500RowFixture();
    const rec = recalculateDocument(fixture);
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;

    const visibleRows = getVisibleRows(rec.value.doc, { today: '2027-01-04' });
    expect(visibleRows).toHaveLength(500);
    expect(visibleRows[0]?.displayNumber).toBe(1);
    expect(visibleRows[499]?.displayNumber).toBe(500);

    const { virtualizer, cleanup, scrollTo } = createHeadlessVirtualizer(visibleRows.length, 0);
    try {
      expect(virtualizer.getTotalSize()).toBe(500 * ROW_HEIGHT);

      const offsets = [0, 1800, 9000, 17400];
      const maxExpectedWindow = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + OVERSCAN * 2 + 2;

      for (const offset of offsets) {
        scrollTo(offset);
        const items = virtualizer.getVirtualItems();
        expect(items.length).toBeGreaterThan(0);
        expect(items.length).toBeLessThanOrEqual(maxExpectedWindow);

        for (let i = 0; i < items.length; i++) {
          const item = items[i]!;
          expect(item.start).toBe(item.index * ROW_HEIGHT);
          expect(item.size).toBe(ROW_HEIGHT);
          expect(item.end).toBe((item.index + 1) * ROW_HEIGHT);
          expect(visibleRows[item.index]).toBeDefined();
          if (i > 0) {
            expect(item.start).toBe(items[i - 1]!.end);
          }
        }
      }
    } finally {
      cleanup?.();
    }
  });

  it('keeps virtual offsets aligned and preserves full-tree display numbers when a parent is collapsed', () => {
    const fixture = build500RowFixture();
    const collapsedDoc: SheetDocument = {
      ...fixture,
      rows: fixture.rows.map((row) =>
        row.id === 'section-1' ? { ...row, collapsed: true } : row,
      ),
    };

    const visibleRows = getVisibleRows(collapsedDoc, { today: '2027-01-04' });
    expect(visibleRows).toHaveLength(476);
    expect(visibleRows[0]?.rowId).toBe('section-1');
    expect(visibleRows[0]?.displayNumber).toBe(1);
    expect(visibleRows[1]?.rowId).toBe('section-2');
    expect(visibleRows[1]?.displayNumber).toBe(26);

    const { virtualizer, cleanup } = createHeadlessVirtualizer(visibleRows.length, 0);
    try {
      expect(virtualizer.getTotalSize()).toBe(476 * ROW_HEIGHT);
      const items = virtualizer.getVirtualItems();
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.start).toBe(item.index * ROW_HEIGHT);
        expect(item.size).toBe(ROW_HEIGHT);
      }
    } finally {
      cleanup?.();
    }
  });
});
