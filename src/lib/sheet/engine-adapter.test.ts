import { describe, expect, it } from 'vitest';
import { defaultColumnConfig } from './cell-values';
import {
  computeDocumentCriticalPath,
  getRowPredecessorText,
  parseRowPredecessorText,
  recalculateDocument,
  toEngineInput,
} from './engine-adapter';
import type {
  Column,
  ColumnMapping,
  Dependency,
  Row,
  SelectOption,
  SheetDocument,
} from './types';

const NOW = 1_700_000_000_000;

const STATUS_OPTS: SelectOption[] = [
  { id: 'st-todo', label: 'Not Started', color: 'gray' },
  { id: 'st-prog', label: 'In Progress', color: 'blue' },
  { id: 'st-done', label: 'Done', color: 'green' },
];

function makeCol<T extends Column['type']>(
  id: string,
  type: T,
  config?: Extract<Column, { type: T }>['config'],
): Extract<Column, { type: T }> {
  return {
    id,
    sheetId: 'sheet-1',
    name: id,
    type,
    config: config ?? defaultColumnConfig(type),
    position: id,
    width: 160,
    hidden: false,
    createdAt: NOW,
    updatedAt: NOW,
  } as Extract<Column, { type: T }>;
}

function makeRow(
  id: string,
  position: string,
  cells: Row['cells'],
  parentId: string | null = null,
): Row {
  return {
    id,
    sheetId: 'sheet-1',
    parentId,
    position,
    cells,
    notes: '',
    links: [],
    collapsed: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeDep(id: string, pred: string, succ: string, lagDays = 0): Dependency {
  return {
    id,
    sheetId: 'sheet-1',
    predecessorRowId: pred,
    successorRowId: succ,
    type: 'FS',
    lagDays,
    createdAt: NOW,
  };
}

function makeDoc(params?: {
  columns?: Column[];
  mapping?: Partial<ColumnMapping>;
  rows?: Row[];
  dependencies?: Dependency[];
  autoScheduleEnabled?: boolean;
  autoStatusRollupEnabled?: boolean;
  percentRollupMode?: 'SIMPLE' | 'DURATION_WEIGHTED';
}): SheetDocument {
  const columns = params?.columns ?? [
    makeCol('primary', 'TEXT'),
    makeCol('start', 'DATE'),
    makeCol('end', 'DATE'),
    makeCol('dur', 'DURATION'),
    makeCol('pct', 'PROGRESS'),
    makeCol('pred', 'PREDECESSOR'),
    makeCol('status', 'SINGLE_SELECT', { options: STATUS_OPTS }),
  ];
  const mapping: ColumnMapping = {
    primaryColId: 'primary',
    startDateColId: 'start',
    endDateColId: 'end',
    durationColId: 'dur',
    percentCompleteColId: 'pct',
    predecessorColId: 'pred',
    statusColId: 'status',
    kanbanGroupByColId: 'status',
    doneOptionIds: ['st-done'],
    statusNotStartedOptionId: 'st-todo',
    statusInProgressOptionId: 'st-prog',
    statusDoneOptionId: 'st-done',
    ...params?.mapping,
  };
  return {
    sheet: {
      id: 'sheet-1',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Plan',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: params?.autoScheduleEnabled ?? true,
      percentRollupMode: params?.percentRollupMode ?? 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: params?.autoStatusRollupEnabled ?? true,
      dueSoonDays: 2,
      createdAt: NOW,
      updatedAt: NOW,
    },
    viewConfig: {
      sheetId: 'sheet-1',
      ...mapping,
      activeView: 'GANTT',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 640,
      activeSavedFilterId: null,
      updatedAt: NOW,
    },
    columns,
    rows: params?.rows ?? [],
    dependencies: params?.dependencies ?? [],
  };
}

describe('toEngineInput', () => {
  it('extracts mapped cells, clamps percentComplete, disables autoSchedule when gantt unavailable', () => {
    const doc = makeDoc({
      mapping: { endDateColId: null },
      autoScheduleEnabled: true,
      autoStatusRollupEnabled: false,
      rows: [
        makeRow('r1', 'a0', {
          primary: 'Task',
          start: '2027-01-04',
          end: '2027-01-08', // unmapped, must be ignored
          dur: 5,
          pct: 120,
          status: 'st-prog',
        }),
      ],
      dependencies: [makeDep('d1', 'r1', 'r2', 2)],
    });

    const input = toEngineInput(doc);
    expect(input.rows).toEqual([
      {
        id: 'r1',
        parentId: null,
        position: 'a0',
        start: '2027-01-04',
        end: null,
        duration: 5,
        percentComplete: 100,
        statusOptionId: 'st-prog',
      },
    ]);
    expect(input.dependencies).toEqual([
      { id: 'd1', predecessorId: 'r1', successorId: 'r2', lagDays: 2 },
    ]);
    expect(input.options.autoSchedule).toBe(false);
    expect(input.options.statusRollup).toBeNull();
  });
});

describe('recalculateDocument', () => {
  it('writes parent rollups to mapped columns and deletes stale null rollup keys', () => {
    const doc = makeDoc({
      rows: [
        makeRow('p1', 'a0', {
          primary: 'Phase 1',
          start: '2026-01-01', // stale, should be rolled up
          pct: 99,
          status: 'st-done',
        }),
        makeRow(
          't1',
          'a0',
          {
            primary: 'Task 1',
            start: '2027-01-04', // Mon
            end: '2027-01-04', // Mon
            dur: 1,
            pct: 0,
            status: 'st-todo',
          },
          'p1',
        ),
        makeRow(
          't2',
          'a1',
          {
            primary: 'Task 2',
            start: '2027-01-05', // Tue
            end: '2027-01-07', // Thu
            dur: 3,
            pct: 100,
            status: 'st-done',
          },
          'p1',
        ),
        makeRow('p2', 'a1', {
          primary: 'Empty Parent',
          start: '2026-05-05', // stale, child has no dates -> should be deleted
        }),
        makeRow('t3', 'a0', { primary: 'Undated Task' }, 'p2'),
      ],
    });

    const outcome = recalculateDocument(doc);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const byId = new Map(outcome.value.doc.rows.map((r) => [r.id, r]));
    expect(byId.get('p1')?.cells).toEqual({
      primary: 'Phase 1',
      start: '2027-01-04',
      end: '2027-01-07',
      dur: 4,
      pct: 75,
      status: 'st-prog',
    });
    expect(byId.get('p2')?.cells).toEqual({ primary: 'Empty Parent', status: 'st-todo' });
    expect('start' in byId.get('p2')!.cells).toBe(false);
    // Undated leaf kept identical reference
    expect(byId.get('t3')).toBe(doc.rows[4]);
  });

  it('writes back parent rollups independently even when gantt is false (e.g. only startDateColId mapped)', () => {
    const doc = makeDoc({
      mapping: { endDateColId: null, durationColId: null },
      rows: [
        makeRow('p1', 'a0', { primary: 'Section' }),
        makeRow('t1', 'a0', { primary: 'A', start: '2027-01-06' }, 'p1'),
        makeRow('t2', 'a1', { primary: 'B', start: '2027-01-04' }, 'p1'),
      ],
    });

    const outcome = recalculateDocument(doc);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const parent = outcome.value.doc.rows[0]!;
    expect(parent.cells.start).toBe('2027-01-04');
    expect('end' in parent.cells).toBe(false);
    expect('dur' in parent.cells).toBe(false);
  });

  it('never writes duration to cells when durationColId is unmapped and preserves row identity', () => {
    const doc = makeDoc({
      mapping: { durationColId: null },
      rows: [
        makeRow('t1', 'a0', {
          primary: 'Task 1',
          start: '2027-01-04',
          end: '2027-01-08',
          pct: 50,
          status: 'st-prog',
        }),
      ],
    });

    const outcome = recalculateDocument(doc);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.value.doc.rows[0]).toBe(doc.rows[0]);
    expect(outcome.value.doc).toBe(doc);
    expect('dur' in outcome.value.doc.rows[0]!.cells).toBe(false);
  });

  it('does not overwrite leaf NUMBER (PERCENT) or status values during auto-schedule', () => {
    const cols = [
      makeCol('primary', 'TEXT'),
      makeCol('start', 'DATE'),
      makeCol('end', 'DATE'),
      makeCol('dur', 'DURATION'),
      makeCol('pct', 'NUMBER', { format: 'PERCENT', decimals: 1, currencyCode: 'USD' }),
      makeCol('pred', 'PREDECESSOR'),
      makeCol('status', 'SINGLE_SELECT', { options: STATUS_OPTS }),
    ];
    const doc = makeDoc({
      columns: cols,
      rows: [
        makeRow('t1', 'a0', {
          primary: 'A',
          start: '2027-01-04', // Mon
          end: '2027-01-06', // Wed
          dur: 3,
          pct: 100,
          status: 'st-done',
        }),
        makeRow('t2', 'a1', {
          primary: 'B',
          start: '2027-01-04', // pushed to Thu 2027-01-07
          end: '2027-01-05',
          dur: 2,
          pct: 33.5,
          status: 'st-prog',
        }),
      ],
      dependencies: [makeDep('d1', 't1', 't2', 0)],
    });

    const outcome = recalculateDocument(doc);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.value.doc.rows[0]).toBe(doc.rows[0]);
    expect(outcome.value.doc.rows[1]?.cells).toEqual({
      primary: 'B',
      start: '2027-01-07',
      end: '2027-01-08',
      dur: 2,
      pct: 33.5,
      status: 'st-prog',
    });

    // Second recalculate is a strict no-op returning the exact same doc reference.
    const second = recalculateDocument(outcome.value.doc);
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.value.doc).toBe(outcome.value.doc);
    }
  });

  it('never mutates frozen input doc/rows/cells and propagates engine errors', () => {
    const doc = makeDoc({
      rows: [
        makeRow('t1', 'a0', { primary: 'A', start: '2027-01-04', dur: 2 }),
        makeRow('t2', 'a1', { primary: 'B', start: '2027-01-04', dur: 2 }),
      ],
      dependencies: [makeDep('d1', 't1', 't2')],
    });
    Object.freeze(doc.rows[0]!.cells);
    Object.freeze(doc.rows[1]!.cells);
    Object.freeze(doc.rows);
    Object.freeze(doc.dependencies);
    Object.freeze(doc);

    expect(recalculateDocument(doc).ok).toBe(true);

    const cycleDoc = makeDoc({
      rows: [
        makeRow('t1', 'a0', { primary: 'A' }),
        makeRow('t2', 'a1', { primary: 'B' }),
      ],
      dependencies: [makeDep('d1', 't1', 't2'), makeDep('d2', 't2', 't1')],
    });
    expect(recalculateDocument(cycleDoc)).toMatchObject({
      ok: false,
      error: { code: 'CYCLE_DEPENDENCY' },
    });

    const badDateDoc = makeDoc({
      rows: [makeRow('t1', 'a0', { primary: 'A', start: '2027-01-10', end: '2027-01-05' })],
    });
    expect(recalculateDocument(badDateDoc)).toMatchObject({
      ok: false,
      error: { code: 'END_BEFORE_START' },
    });
  });
});

describe('critical path & predecessor text bridges', () => {
  it('computes critical path when gantt is available and returns empty sets otherwise', () => {
    const doc = makeDoc({
      rows: [
        makeRow('t1', 'a0', {
          primary: 'Long 1',
          start: '2027-01-04',
          end: '2027-01-06',
          dur: 3,
        }),
        makeRow('t2', 'a1', {
          primary: 'Long 2',
          start: '2027-01-07',
          end: '2027-01-08',
          dur: 2,
        }),
        makeRow('t3', 'a2', {
          primary: 'Slack',
          start: '2027-01-04',
          end: '2027-01-05',
          dur: 2,
        }),
      ],
      dependencies: [makeDep('d1', 't1', 't2')],
    });
    const rec = recalculateDocument(doc);
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;

    const cp = computeDocumentCriticalPath(rec.value.doc, rec.value.result);
    expect(cp.criticalRowIds).toEqual(new Set(['t1', 't2']));
    expect(cp.criticalDependencyIds).toEqual(new Set(['d1']));
    expect(cp.totalFloat.get('t3')).toBeGreaterThan(0);

    const noGantt = makeDoc({
      mapping: { endDateColId: null },
      rows: doc.rows,
      dependencies: doc.dependencies,
    });
    const recNoGantt = recalculateDocument(noGantt);
    expect(recNoGantt.ok).toBe(true);
    if (!recNoGantt.ok) return;

    const emptyCp = computeDocumentCriticalPath(recNoGantt.value.doc, recNoGantt.value.result);
    expect(emptyCp.criticalRowIds.size).toBe(0);
    expect(emptyCp.criticalDependencyIds.size).toBe(0);
    expect(emptyCp.totalFloat.size).toBe(0);
  });

  it('formats and parses predecessor text using display numbers from EngineResult', () => {
    const doc = makeDoc({
      rows: [
        makeRow('r1', 'a0', { primary: 'A' }),
        makeRow('r2', 'a1', { primary: 'B' }),
        makeRow('r3', 'a2', { primary: 'C' }),
      ],
      dependencies: [makeDep('d1', 'r2', 'r3', 0), makeDep('d2', 'r1', 'r3', 2)],
    });
    const rec = recalculateDocument(doc);
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;

    expect(getRowPredecessorText('r1', rec.value.doc, rec.value.result)).toBe('');
    expect(getRowPredecessorText('r3', rec.value.doc, rec.value.result)).toBe('1FS+2d, 2FS');

    expect(parseRowPredecessorText('1FS+2d, 2FS', rec.value.result)).toEqual({
      ok: true,
      value: [
        { predecessorId: 'r1', lagDays: 2 },
        { predecessorId: 'r2', lagDays: 0 },
      ],
    });
    expect(parseRowPredecessorText('1SS', rec.value.result)).toMatchObject({
      ok: false,
      error: { code: 'UNSUPPORTED_DEPENDENCY_TYPE' },
    });
    expect(parseRowPredecessorText('99FS', rec.value.result)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PREDECESSOR_REF' },
    });
  });
});
