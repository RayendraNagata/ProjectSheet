import { describe, expect, it } from 'vitest';
import { applyOpsAndRecalculate } from './apply-ops';
import { defaultColumnConfig } from './cell-values';
import { buildInverse } from './inverse-ops';
import type { SheetOp } from './ops';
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
  position = id,
): Extract<Column, { type: T }> {
  return {
    id,
    sheetId: 'sheet-1',
    name: id,
    type,
    config: config ?? defaultColumnConfig(type),
    position,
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
}): SheetDocument {
  const columns = params?.columns ?? [
    makeCol('primary', 'TEXT', {}, 'a0'),
    makeCol('start', 'DATE', {}, 'a1'),
    makeCol('end', 'DATE', {}, 'a2'),
    makeCol('dur', 'DURATION', {}, 'a3'),
    makeCol('pct', 'PROGRESS', {}, 'a4'),
    makeCol('pred', 'PREDECESSOR', {}, 'a5'),
    makeCol('status', 'SINGLE_SELECT', { options: STATUS_OPTS }, 'a6'),
    makeCol('extra', 'TEXT', {}, 'a7'),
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
      name: 'Undo Test',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: params?.autoScheduleEnabled ?? true,
      percentRollupMode: 'DURATION_WEIGHTED',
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
    rows: params?.rows ?? [
      makeRow('p1', 'a0', { primary: 'Phase 1' }),
      makeRow(
        't1',
        'a0',
        { primary: 'Task 1', start: '2027-01-04', end: '2027-01-06', dur: 3, pct: 20, status: 'st-prog' },
        'p1',
      ),
      makeRow(
        't2',
        'a1',
        { primary: 'Task 2', start: '2027-01-07', end: '2027-01-08', dur: 2, pct: 0, status: 'st-todo' },
        'p1',
      ),
    ],
    dependencies: params?.dependencies ?? [makeDep('d1', 't1', 't2', 0)],
  };
}

function normalizeForCompare(doc: SheetDocument) {
  const sheet = { ...doc.sheet, updatedAt: 0 };
  const viewConfig = { ...doc.viewConfig, updatedAt: 0 };
  const columns = [...doc.columns]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((col) => ({ ...col, createdAt: 0, updatedAt: 0 }));
  const rows = [...doc.rows]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((row) => ({ ...row, createdAt: 0, updatedAt: 0 }));
  const dependencies = [...doc.dependencies]
    .sort((a, b) =>
      `${a.predecessorRowId}:${a.successorRowId}`.localeCompare(
        `${b.predecessorRowId}:${b.successorRowId}`,
      ),
    )
    .map((dep) => ({ ...dep, id: '', createdAt: 0 }));
  return { sheet, viewConfig, columns, rows, dependencies };
}

function assertUndoRoundTrip(doc: SheetDocument, ops: SheetOp[]) {
  const baseline = applyOpsAndRecalculate(doc, [], { now: NOW });
  expect(baseline.ok).toBe(true);
  if (!baseline.ok) return;
  const before = baseline.value.doc;

  const forward = applyOpsAndRecalculate(before, ops, { now: NOW + 10 });
  expect(forward.ok).toBe(true);
  if (!forward.ok) return;

  const inverse = buildInverse(before, forward.value.doc, ops);
  const undone = applyOpsAndRecalculate(forward.value.doc, inverse, { now: NOW + 20 });
  expect(undone.ok).toBe(true);
  if (!undone.ok) return;

  expect(normalizeForCompare(undone.value.doc)).toEqual(normalizeForCompare(before));
  return { before, after: forward.value.doc, inverse, undone: undone.value.doc };
}

describe('buildInverse — round-trip for all 13 SheetOp types', () => {
  it('undoes cell.set (non-schedule and schedule with lag-adjustment ordering)', () => {
    assertUndoRoundTrip(makeDoc(), [
      { type: 'cell.set', rowId: 't1', columnId: 'extra', value: 'hello' },
    ]);

    const res = assertUndoRoundTrip(makeDoc(), [
      { type: 'cell.set', rowId: 't2', columnId: 'start', value: '2027-01-11' },
    ]);
    // Verify row.setSchedule appears before dependencies.set in inverse batch
    if (res) {
      const schedIdx = res.inverse.findIndex((op) => op.type === 'row.setSchedule');
      const depIdx = res.inverse.findIndex((op) => op.type === 'dependencies.set');
      expect(schedIdx).toBeGreaterThanOrEqual(0);
      expect(depIdx).toBeGreaterThan(schedIdx);
    }
  });

  it('undoes row.setSchedule including near lag-clamp boundary (3650)', () => {
    const doc = makeDoc({
      rows: [
        makeRow('t1', 'a0', { primary: 'A', start: '2027-01-04', end: '2027-01-04', dur: 1 }),
        makeRow('t2', 'a1', { primary: 'B', start: '2041-01-01', end: '2041-01-01', dur: 1 }),
      ],
      dependencies: [makeDep('d1', 't1', 't2', 3649)],
    });
    const res = assertUndoRoundTrip(doc, [
      { type: 'row.setSchedule', rowId: 't2', start: '2041-01-15', end: '2041-01-15', duration: 1 },
    ]);
    if (res) {
      const schedIdx = res.inverse.findIndex((op) => op.type === 'row.setSchedule');
      const depIdx = res.inverse.findIndex((op) => op.type === 'dependencies.set');
      expect(schedIdx).toBeGreaterThanOrEqual(0);
      expect(depIdx).toBeGreaterThan(schedIdx);
    }
  });

  it('undoes rows.insert (incl. rebalance restoration and deps pushing an existing leaf)', () => {
    const doc = makeDoc({
      rows: [
        makeRow('t1', 'a0', { primary: 'A', start: '2027-01-04', end: '2027-01-08', dur: 5, pct: 40, status: 'st-prog' }),
        makeRow('t2', 'a1', { primary: 'B', start: '2027-01-04', end: '2027-01-05', dur: 2, pct: 0, status: 'st-todo' }),
      ],
      dependencies: [],
    });

    // Insert pushing t2 via dependency AND triggering sibling rebalance
    assertUndoRoundTrip(doc, [
      {
        type: 'rows.insert',
        rows: [
          {
            id: 't3',
            parentId: null,
            position: `z${'0'.repeat(70)}`,
            cells: { primary: 'C' },
            notes: '',
            links: [],
            collapsed: false,
          },
        ],
        dependencies: [{ id: 'd-push', predecessorRowId: 't1', successorRowId: 't2', lagDays: 0 }],
      },
    ]);

    // Insert making leaf t1 into a parent (overwriting t1's manual dates/%/status) -> undo restores leaf!
    assertUndoRoundTrip(doc, [
      {
        type: 'rows.insert',
        rows: [
          {
            id: 'child',
            parentId: 't1',
            position: 'a0',
            cells: { primary: 'Child', start: '2027-02-01', end: '2027-02-02', dur: 2, pct: 100, status: 'st-done' },
            notes: '',
            links: [],
            collapsed: false,
          },
        ],
        dependencies: [],
      },
    ]);
  });

  it('undoes rows.delete (restoring full subtree and all touching dependencies)', () => {
    assertUndoRoundTrip(makeDoc(), [{ type: 'rows.delete', rowIds: ['p1'] }]);
  });

  it('undoes rows.move (incl. leaf->parent overwrite restoration and sibling rebalance)', () => {
    const doc = makeDoc({
      rows: [
        makeRow('t1', 'a0', { primary: 'A', start: '2027-01-04', end: '2027-01-06', dur: 3, pct: 50, status: 'st-prog' }),
        makeRow('t2', 'a1', { primary: 'B', start: '2027-02-01', end: '2027-02-05', dur: 5, pct: 100, status: 'st-done' }),
      ],
      dependencies: [],
    });

    // Moving t2 under t1 turns t1 into a parent (overwriting t1's manual cells) and rebalances
    assertUndoRoundTrip(doc, [
      {
        type: 'rows.move',
        moves: [{ rowId: 't2', parentId: 't1', position: `a${'0'.repeat(70)}` }],
      },
    ]);
  });

  it('undoes row.update', () => {
    assertUndoRoundTrip(makeDoc(), [
      {
        type: 'row.update',
        rowId: 't1',
        patch: {
          notes: 'Updated notes',
          links: [{ id: 'l1', url: 'https://example.com', label: 'Doc' }],
          collapsed: true,
        },
      },
    ]);
  });

  it('undoes column.insert (incl. column position rebalance)', () => {
    assertUndoRoundTrip(makeDoc(), [
      {
        type: 'column.insert',
        column: {
          id: 'newCol',
          name: 'New Col',
          type: 'TEXT',
          config: {},
          position: `z${'0'.repeat(70)}`,
          width: 180,
          hidden: false,
        },
        values: { t1: 'val' },
      },
    ]);
  });

  it('undoes column.update (incl. pruned select option cells and status rollup restore)', () => {
    assertUndoRoundTrip(makeDoc(), [
      {
        type: 'column.update',
        columnId: 'status',
        patch: {
          name: 'State',
          config: {
            options: [
              { id: 'st-todo', label: 'Not Started', color: 'gray' },
              { id: 'st-done', label: 'Done', color: 'green' },
            ],
          },
        },
      },
    ]);
  });

  it('undoes column.changeType (TEXT -> NUMBER and PREDECESSOR -> TEXT)', () => {
    const doc = makeDoc({
      rows: [
        makeRow('t1', 'a0', { primary: 'A', extra: '5', start: '2027-01-04', end: '2027-01-05', dur: 2 }),
        makeRow('t2', 'a1', { primary: 'B', extra: 'abc', start: '2027-01-06', end: '2027-01-07', dur: 2 }),
        makeRow('t3', 'a2', { primary: 'C', extra: '12%' }),
      ],
      dependencies: [makeDep('d1', 't1', 't2', 0)],
    });

    assertUndoRoundTrip(doc, [
      {
        type: 'column.changeType',
        columnId: 'extra',
        toType: 'NUMBER',
        config: defaultColumnConfig('NUMBER'),
      },
    ]);

    assertUndoRoundTrip(doc, [
      {
        type: 'column.changeType',
        columnId: 'pred',
        toType: 'TEXT',
        config: {},
      },
    ]);
  });

  it('undoes column.delete (restoring column, values, mapping, and autoStatusRollupEnabled)', () => {
    assertUndoRoundTrip(makeDoc(), [{ type: 'column.delete', columnId: 'status' }]);
  });

  it('undoes dependencies.set when adding a predecessor pushes an unconstrained leaf', () => {
    const doc = makeDoc({
      rows: [
        makeRow('t1', 'a0', { primary: 'A', start: '2027-01-04', end: '2027-01-08', dur: 5 }),
        makeRow('t2', 'a1', { primary: 'B', start: '2027-01-04', end: '2027-01-05', dur: 2 }),
      ],
      dependencies: [],
    });

    assertUndoRoundTrip(doc, [
      {
        type: 'dependencies.set',
        successorRowId: 't2',
        predecessors: [{ predecessorRowId: 't1', lagDays: 0 }],
      },
    ]);
  });

  it('undoes sheet.updateSettings (toggling autoScheduleEnabled ON -> OFF restores shifted leaves)', () => {
    const doc = makeDoc({
      autoScheduleEnabled: false,
      rows: [
        makeRow('t1', 'a0', { primary: 'A', start: '2027-01-04', end: '2027-01-08', dur: 5 }),
        makeRow('t2', 'a1', { primary: 'B', start: '2027-01-04', end: '2027-01-05', dur: 2 }),
      ],
      dependencies: [makeDep('d1', 't1', 't2', 0)],
    });

    assertUndoRoundTrip(doc, [
      { type: 'sheet.updateSettings', patch: { autoScheduleEnabled: true } },
    ]);
  });

  it('undoes viewConfig.update', () => {
    assertUndoRoundTrip(makeDoc(), [
      { type: 'viewConfig.update', patch: { activeView: 'KANBAN', durationColId: null } },
    ]);
  });

  it('undoes a multi-op batch in reverse order', () => {
    assertUndoRoundTrip(makeDoc(), [
      { type: 'cell.set', rowId: 't1', columnId: 'extra', value: 'draft' },
      { type: 'row.update', rowId: 't1', patch: { notes: 'hello' } },
      { type: 'sheet.updateSettings', patch: { dueSoonDays: 7 } },
    ]);
  });
});
