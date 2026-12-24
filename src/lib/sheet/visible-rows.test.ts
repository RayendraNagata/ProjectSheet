import { describe, expect, it } from 'vitest';
import type { FilterDefinition } from './conditions';
import type { Column, Dependency, Row, RowCells } from './types';
import {
  getVisibleRows,
  isFilterActive,
  isHierarchyMutationLocked,
  isSortActive,
} from './visible-rows';

const NOW = 1_700_000_000_000;
const SHEET_ID = 'sheet-1';
const TODAY = '2026-12-24';

const COL_TITLE: Column = {
  id: 'c-title',
  sheetId: SHEET_ID,
  name: 'Task',
  type: 'TEXT',
  config: {},
  position: 'a0',
  width: 240,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_SECRET: Column = {
  id: 'c-secret',
  sheetId: SHEET_ID,
  name: 'Hidden Notes',
  type: 'TEXT',
  config: {},
  position: 'a1',
  width: 160,
  hidden: true,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_URL: Column = {
  id: 'c-url',
  sheetId: SHEET_ID,
  name: 'Spec',
  type: 'URL',
  config: {},
  position: 'a2',
  width: 160,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_PRIORITY: Column = {
  id: 'c-prio',
  sheetId: SHEET_ID,
  name: 'Priority',
  type: 'SINGLE_SELECT',
  config: {
    // Intentionally NOT alphabetical: Low < Medium < High < Critical
    options: [
      { id: 'p-low', label: 'Low', color: 'green' },
      { id: 'p-med', label: 'Medium', color: 'amber' },
      { id: 'p-high', label: 'High', color: 'orange' },
      { id: 'p-crit', label: 'Critical', color: 'red' },
    ],
  },
  position: 'a3',
  width: 120,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_TAGS: Column = {
  id: 'c-tags',
  sheetId: SHEET_ID,
  name: 'Tags',
  type: 'MULTI_SELECT',
  config: {
    options: [
      { id: 't-design', label: 'Design', color: 'pink' },
      { id: 't-api', label: 'API', color: 'blue' },
      { id: 't-ops', label: 'DevOps', color: 'teal' },
    ],
  },
  position: 'a4',
  width: 160,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_NUM: Column = {
  id: 'c-num',
  sheetId: SHEET_ID,
  name: 'Estimate',
  type: 'NUMBER',
  config: { format: 'PLAIN', decimals: 0, currencyCode: 'USD' },
  position: 'a5',
  width: 100,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_DATE: Column = {
  id: 'c-date',
  sheetId: SHEET_ID,
  name: 'Due',
  type: 'DATE',
  config: {},
  position: 'a6',
  width: 120,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_CHK: Column = {
  id: 'c-chk',
  sheetId: SHEET_ID,
  name: 'Flag',
  type: 'CHECKBOX',
  config: {},
  position: 'a7',
  width: 80,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_PRED: Column = {
  id: 'c-pred',
  sheetId: SHEET_ID,
  name: 'Predecessors',
  type: 'PREDECESSOR',
  config: {},
  position: 'a8',
  width: 120,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const COLUMNS: Column[] = [
  COL_TITLE,
  COL_SECRET,
  COL_URL,
  COL_PRIORITY,
  COL_TAGS,
  COL_NUM,
  COL_DATE,
  COL_CHK,
  COL_PRED,
];

function makeRow(
  id: string,
  parentId: string | null,
  position: string,
  cells: RowCells = {},
  collapsed = false,
): Row {
  return {
    id,
    sheetId: SHEET_ID,
    parentId,
    position,
    cells,
    notes: '',
    links: [],
    collapsed,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeFilter(partial: Partial<FilterDefinition>): FilterDefinition {
  return {
    search: '',
    match: 'ALL',
    conditions: [],
    sort: [],
    ...partial,
  };
}

function makeTreeDoc() {
  const rows: Row[] = [
    makeRow('p1', null, 'a0', { [COL_TITLE.id]: 'Phase 1', [COL_PRIORITY.id]: 'p-med' }),
    makeRow('p1-sub', 'p1', 'a0', { [COL_TITLE.id]: 'Discovery', [COL_SECRET.id]: 'hidden-needle' }),
    makeRow('p1-leaf', 'p1-sub', 'a0', {
      [COL_TITLE.id]: 'Interviews',
      [COL_URL.id]: 'https://figma.com/wireframes',
      [COL_PRIORITY.id]: 'p-high',
      [COL_TAGS.id]: ['t-design'],
      [COL_NUM.id]: 10,
      [COL_DATE.id]: '2026-12-20',
      [COL_CHK.id]: true,
    }),
    makeRow('p1-leaf2', 'p1', 'a1', {
      [COL_TITLE.id]: 'Specs',
      [COL_PRIORITY.id]: 'p-low',
      [COL_TAGS.id]: ['t-api', 't-ops'],
      [COL_NUM.id]: 5,
      [COL_DATE.id]: '2026-12-30',
    }),
    makeRow('p2', null, 'a1', { [COL_TITLE.id]: 'Phase 2', [COL_PRIORITY.id]: 'p-crit' }),
    makeRow('p2-leaf', 'p2', 'a0', {
      [COL_TITLE.id]: 'Build',
      [COL_PRIORITY.id]: 'p-high',
      [COL_NUM.id]: 20,
    }),
  ];
  return { columns: COLUMNS, rows, dependencies: [] as Dependency[] };
}

describe('visible-rows', () => {
  it('detects active filter, sort, and hierarchy lock states (FR-FILT-4)', () => {
    expect(isFilterActive(null)).toBe(false);
    expect(isFilterActive(makeFilter({ search: '   ' }))).toBe(false);
    expect(isSortActive(makeFilter({}))).toBe(false);
    expect(isHierarchyMutationLocked(makeFilter({}))).toBe(false);

    expect(isFilterActive(makeFilter({ search: 'abc' }))).toBe(true);
    expect(isHierarchyMutationLocked(makeFilter({ search: 'abc' }))).toBe(true);

    const condOnly = makeFilter({
      conditions: [{ columnId: COL_NUM.id, operator: 'GT', value: 1 }],
    });
    expect(isFilterActive(condOnly)).toBe(true);
    expect(isSortActive(condOnly)).toBe(false);
    expect(isHierarchyMutationLocked(condOnly)).toBe(true);

    const sortOnly = makeFilter({ sort: [{ columnId: COL_TITLE.id, direction: 'ASC' }] });
    expect(isFilterActive(sortOnly)).toBe(false);
    expect(isSortActive(sortOnly)).toBe(true);
    expect(isHierarchyMutationLocked(sortOnly)).toBe(true);
  });

  it('produces pre-order rows with full-tree displayNumber, handles collapse and ignoreCollapse', () => {
    const doc = makeTreeDoc();
    const all = getVisibleRows(doc, { today: TODAY });
    expect(all).toEqual([
      { rowId: 'p1', depth: 0, isParent: true, isContext: false, displayNumber: 1 },
      { rowId: 'p1-sub', depth: 1, isParent: true, isContext: false, displayNumber: 2 },
      { rowId: 'p1-leaf', depth: 2, isParent: false, isContext: false, displayNumber: 3 },
      { rowId: 'p1-leaf2', depth: 1, isParent: false, isContext: false, displayNumber: 4 },
      { rowId: 'p2', depth: 0, isParent: true, isContext: false, displayNumber: 5 },
      { rowId: 'p2-leaf', depth: 1, isParent: false, isContext: false, displayNumber: 6 },
    ]);

    // Collapsing p1 hides p1-sub, p1-leaf, p1-leaf2, while p2 keeps displayNumber 5.
    const collapsedDoc = {
      ...doc,
      rows: doc.rows.map((r) => (r.id === 'p1' ? { ...r, collapsed: true } : r)),
    };
    const collapsed = getVisibleRows(collapsedDoc, { today: TODAY });
    expect(collapsed.map((r) => ({ id: r.rowId, num: r.displayNumber }))).toEqual([
      { id: 'p1', num: 1 },
      { id: 'p2', num: 5 },
      { id: 'p2-leaf', num: 6 },
    ]);

    // ignoreCollapse reveals descendants (for Kanban in P3.07).
    const ignored = getVisibleRows(collapsedDoc, { today: TODAY, ignoreCollapse: true });
    expect(ignored.map((r) => r.rowId)).toEqual(['p1', 'p1-sub', 'p1-leaf', 'p1-leaf2', 'p2', 'p2-leaf']);
  });

  it('filters with ALL/ANY, keeps muted context ancestors, and ignores collapse while filtering', () => {
    const doc = makeTreeDoc();
    const collapsedDoc = {
      ...doc,
      rows: doc.rows.map((r) => (r.id === 'p1' || r.id === 'p1-sub' ? { ...r, collapsed: true } : r)),
    };

    const filtered = getVisibleRows(collapsedDoc, {
      today: TODAY,
      filter: makeFilter({
        match: 'ALL',
        conditions: [{ columnId: COL_PRIORITY.id, operator: 'IS_ANY_OF', value: ['p-high'] }],
      }),
    });

    expect(filtered).toEqual([
      { rowId: 'p1', depth: 0, isParent: true, isContext: true, displayNumber: 1 },
      { rowId: 'p1-sub', depth: 1, isParent: true, isContext: true, displayNumber: 2 },
      { rowId: 'p1-leaf', depth: 2, isParent: false, isContext: false, displayNumber: 3 },
      { rowId: 'p2', depth: 0, isParent: true, isContext: true, displayNumber: 5 },
      { rowId: 'p2-leaf', depth: 1, isParent: false, isContext: false, displayNumber: 6 },
    ]);

    // Matching ancestor stays isContext: false.
    const matchParent = getVisibleRows(doc, {
      today: TODAY,
      filter: makeFilter({
        match: 'ANY',
        conditions: [
          { columnId: COL_PRIORITY.id, operator: 'IS_ANY_OF', value: ['p-crit'] },
          { columnId: COL_NUM.id, operator: 'GTE', value: 20 },
        ],
      }),
    });
    expect(matchParent).toEqual([
      { rowId: 'p2', depth: 0, isParent: true, isContext: false, displayNumber: 5 },
      { rowId: 'p2-leaf', depth: 1, isParent: false, isContext: false, displayNumber: 6 },
    ]);
  });

  it('searches case-insensitively over visible TEXT/URL/select labels and ignores hidden/numeric columns', () => {
    const doc = makeTreeDoc();

    // Hidden column text MUST NOT match.
    expect(
      getVisibleRows(doc, {
        today: TODAY,
        filter: makeFilter({ search: 'hidden-needle' }),
      }),
    ).toEqual([]);

    // Numeric column text MUST NOT match.
    expect(
      getVisibleRows(doc, {
        today: TODAY,
        filter: makeFilter({ search: '20' }),
      }),
    ).toEqual([]);

    // URL match keeps ancestors.
    expect(
      getVisibleRows(doc, {
        today: TODAY,
        filter: makeFilter({ search: 'FIGMA' }),
      }).map((r) => [r.rowId, r.isContext]),
    ).toEqual([
      ['p1', true],
      ['p1-sub', true],
      ['p1-leaf', false],
    ]);

    // SINGLE_SELECT label match.
    expect(
      getVisibleRows(doc, {
        today: TODAY,
        filter: makeFilter({ search: 'critical' }),
      }).map((r) => [r.rowId, r.isContext]),
    ).toEqual([['p2', false]]);

    // MULTI_SELECT label match.
    expect(
      getVisibleRows(doc, {
        today: TODAY,
        filter: makeFilter({ search: 'devops' }),
      }).map((r) => [r.rowId, r.isContext]),
    ).toEqual([
      ['p1', true],
      ['p1-leaf2', false],
    ]);

    // Search + condition combined requires BOTH.
    expect(
      getVisibleRows(doc, {
        today: TODAY,
        filter: makeFilter({
          search: 'a',
          conditions: [{ columnId: COL_NUM.id, operator: 'EQUALS', value: 20 }],
        }),
      }).map((r) => [r.rowId, r.isContext]),
    ).toEqual([]);
  });

  it('stably sorts siblings within each parent (up to 3 keys), preserving hierarchy, displayNumber, and empty-last', () => {
    const rows: Row[] = [
      makeRow('r1', null, 'a0', { [COL_TITLE.id]: 'B', [COL_NUM.id]: 2, [COL_PRIORITY.id]: 'p-high', [COL_CHK.id]: true, [COL_DATE.id]: '2026-12-28', [COL_TAGS.id]: ['t-ops'] }),
      makeRow('r2', null, 'a1', { [COL_TITLE.id]: 'A', [COL_NUM.id]: 2, [COL_PRIORITY.id]: 'p-low', [COL_DATE.id]: '2026-12-20', [COL_TAGS.id]: ['t-design', 't-api'] }),
      makeRow('r3', null, 'a2', { [COL_TITLE.id]: 'C', [COL_PRIORITY.id]: 'p-crit' }), // empty num & date
      makeRow('r4', null, 'a3', { [COL_TITLE.id]: 'D', [COL_NUM.id]: 1, [COL_PRIORITY.id]: 'p-med', [COL_DATE.id]: '2026-12-25', [COL_TAGS.id]: ['t-api'] }),
      makeRow('r5', null, 'a4', { [COL_TITLE.id]: 'E', [COL_NUM.id]: 2, [COL_PRIORITY.id]: 'p-low' }), // tie on num & prio with r2
    ];
    const originalPositions = rows.map((r) => r.position);
    const doc = { columns: COLUMNS, rows, dependencies: [] as Dependency[] };

    // SINGLE_SELECT sorts by option order (Low < Medium < High < Critical), NOT alphabetical.
    const byPrio = getVisibleRows(doc, {
      today: TODAY,
      filter: makeFilter({ sort: [{ columnId: COL_PRIORITY.id, direction: 'ASC' }] }),
    });
    expect(byPrio.map((r) => r.rowId)).toEqual(['r2', 'r5', 'r4', 'r1', 'r3']);

    // Numeric DESC puts empty LAST (r3 stays last).
    const byNumDesc = getVisibleRows(doc, {
      today: TODAY,
      filter: makeFilter({ sort: [{ columnId: COL_NUM.id, direction: 'DESC' }] }),
    });
    expect(byNumDesc.map((r) => r.rowId)).toEqual(['r1', 'r2', 'r5', 'r4', 'r3']);

    // CHECKBOX sorts unchecked (0) before checked (1) in ASC, checked before unchecked in DESC.
    const byChkAsc = getVisibleRows(doc, {
      today: TODAY,
      filter: makeFilter({ sort: [{ columnId: COL_CHK.id, direction: 'ASC' }] }),
    });
    expect(byChkAsc[4]?.rowId).toBe('r1');

    // DATE ASC puts empty last.
    const byDateAsc = getVisibleRows(doc, {
      today: TODAY,
      filter: makeFilter({ sort: [{ columnId: COL_DATE.id, direction: 'ASC' }] }),
    });
    expect(byDateAsc.map((r) => r.rowId)).toEqual(['r2', 'r4', 'r1', 'r3', 'r5']);

    // MULTI_SELECT sorts by joined labels, empty last.
    const byTagsAsc = getVisibleRows(doc, {
      today: TODAY,
      filter: makeFilter({ sort: [{ columnId: COL_TAGS.id, direction: 'ASC' }] }),
    });
    expect(byTagsAsc.map((r) => r.rowId)).toEqual(['r4', 'r2', 'r1', 'r3', 'r5']);

    // Max 3 sort keys (4th key ignored): num ASC -> priority ASC -> tags ASC -> (4th title DESC ignored so r2 stays before r5? wait r2 has tags, r5 empty -> r2 before r5 anyway; test direct tie!)
    const tieRows = [
      makeRow('t1', null, 'a0', { [COL_NUM.id]: 1, [COL_PRIORITY.id]: 'p-low', [COL_DATE.id]: '2026-12-20', [COL_TITLE.id]: 'Alpha' }),
      makeRow('t2', null, 'a1', { [COL_NUM.id]: 1, [COL_PRIORITY.id]: 'p-low', [COL_DATE.id]: '2026-12-20', [COL_TITLE.id]: 'Zeta' }),
    ];
    const fourKeys = getVisibleRows(
      { columns: COLUMNS, rows: tieRows, dependencies: [] },
      {
        today: TODAY,
        filter: makeFilter({
          sort: [
            { columnId: COL_NUM.id, direction: 'ASC' },
            { columnId: COL_PRIORITY.id, direction: 'ASC' },
            { columnId: COL_DATE.id, direction: 'ASC' },
            { columnId: COL_TITLE.id, direction: 'DESC' },
          ],
        }),
      },
    );
    expect(fourKeys.map((r) => r.rowId)).toEqual(['t1', 't2']);

    // Hierarchy preserved & stored positions untouched.
    expect(rows.map((r) => r.position)).toEqual(originalPositions);
    expect(byPrio.find((r) => r.rowId === 'r2')?.displayNumber).toBe(2);

    // Sort preserves hierarchy and still respects collapse when no filter/search is active.
    const nestedRows: Row[] = [
      makeRow('p-b', null, 'a0', { [COL_TITLE.id]: 'Parent B' }, true),
      makeRow('p-b-1', 'p-b', 'a0', { [COL_TITLE.id]: 'Child Z' }),
      makeRow('p-b-2', 'p-b', 'a1', { [COL_TITLE.id]: 'Child A' }),
      makeRow('p-a', null, 'a1', { [COL_TITLE.id]: 'Parent A' }, false),
      makeRow('p-a-1', 'p-a', 'a0', { [COL_TITLE.id]: 'Child M' }),
      makeRow('p-a-2', 'p-a', 'a1', { [COL_TITLE.id]: 'Child B' }),
    ];
    const nestedSorted = getVisibleRows(
      { columns: COLUMNS, rows: nestedRows, dependencies: [] },
      { today: TODAY, filter: makeFilter({ sort: [{ columnId: COL_TITLE.id, direction: 'ASC' }] }) },
    );
    expect(nestedSorted.map((r) => [r.rowId, r.displayNumber])).toEqual([
      ['p-a', 4],
      ['p-a-2', 6],
      ['p-a-1', 5],
      ['p-b', 1],
    ]);

    const nestedSortedExpanded = getVisibleRows(
      { columns: COLUMNS, rows: nestedRows, dependencies: [] },
      {
        today: TODAY,
        ignoreCollapse: true,
        filter: makeFilter({ sort: [{ columnId: COL_TITLE.id, direction: 'ASC' }] }),
      },
    );
    expect(nestedSortedExpanded.map((r) => r.rowId)).toEqual([
      'p-a',
      'p-a-2',
      'p-a-1',
      'p-b',
      'p-b-2',
      'p-b-1',
    ]);
  });

  it('sorts PREDECESSOR column naturally (2FS before 10FS, lag tie-breaker, empty last)', () => {
    // Build 13 rows so display numbers 2 and 10 exist.
    const rows: Row[] = Array.from({ length: 13 }, (_, i) =>
      makeRow(`r${i + 1}`, null, `a${String(i).padStart(2, '0')}`, { [COL_TITLE.id]: `Row ${i + 1}` }),
    );
    // r11 -> 10FS, r12 -> 2FS+2d, r13 -> 2FS-1d, r1..r10 -> empty
    const deps: Dependency[] = [
      { id: 'd1', sheetId: SHEET_ID, predecessorRowId: 'r10', successorRowId: 'r11', type: 'FS', lagDays: 0, createdAt: NOW },
      { id: 'd2', sheetId: SHEET_ID, predecessorRowId: 'r2', successorRowId: 'r12', type: 'FS', lagDays: 2, createdAt: NOW },
      { id: 'd3', sheetId: SHEET_ID, predecessorRowId: 'r2', successorRowId: 'r13', type: 'FS', lagDays: -1, createdAt: NOW },
    ];
    const sorted = getVisibleRows(
      { columns: COLUMNS, rows, dependencies: deps },
      {
        today: TODAY,
        filter: makeFilter({ sort: [{ columnId: COL_PRED.id, direction: 'ASC' }] }),
      },
    );
    expect(sorted.slice(0, 4).map((r) => r.rowId)).toEqual(['r13', 'r12', 'r11', 'r1']);

    const sortedDesc = getVisibleRows(
      { columns: COLUMNS, rows, dependencies: deps },
      {
        today: TODAY,
        filter: makeFilter({ sort: [{ columnId: COL_PRED.id, direction: 'DESC' }] }),
      },
    );
    expect(sortedDesc.slice(0, 4).map((r) => r.rowId)).toEqual(['r11', 'r12', 'r13', 'r1']);
  });

  it('returns [] safely for a cyclic hierarchy', () => {
    const cyclicRows = [
      makeRow('a', 'b', 'a0'),
      makeRow('b', 'a', 'a0'),
    ];
    expect(getVisibleRows({ columns: COLUMNS, rows: cyclicRows, dependencies: [] }, { today: TODAY })).toEqual([]);
  });
});
