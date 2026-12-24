import { describe, expect, it } from 'vitest';
import { applyOps, applyOpsAndRecalculate } from './apply-ops';
import { defaultColumnConfig } from './cell-values';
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
    makeCol('notesCol', 'TEXT', {}, 'a7'),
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
        {
          primary: 'Task 1',
          start: '2027-01-04',
          end: '2027-01-06',
          dur: 3,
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
          start: '2027-01-07',
          end: '2027-01-08',
          dur: 2,
          pct: 0,
          status: 'st-todo',
        },
        'p1',
      ),
    ],
    dependencies: params?.dependencies ?? [makeDep('d1', 't1', 't2', 0)],
  };
}

const OPTS = {
  now: NOW + 100,
  createOptionId: (() => {
    let i = 0;
    return () => `opt-gen-${++i}`;
  })(),
  createDependencyId: (() => {
    let i = 0;
    return () => `dep-gen-${++i}`;
  })(),
};

describe('applyOps & applyOpsAndRecalculate', () => {
  describe('cell.set', () => {
    it('updates non-schedule cells, clears with null, and rejects PREDECESSOR or invalid values', () => {
      const doc = makeDoc();
      const ok = applyOpsAndRecalculate(
        doc,
        [{ type: 'cell.set', rowId: 't1', columnId: 'notesCol', value: 'hello\n' }],
        OPTS,
      );
      expect(ok.ok).toBe(true);
      if (ok.ok) {
        expect(ok.value.doc.rows.find((r) => r.id === 't1')?.cells.notesCol).toBe('hello');
      }

      const cleared = applyOps(
        ok.ok ? ok.value.doc : doc,
        [{ type: 'cell.set', rowId: 't1', columnId: 'notesCol', value: null }],
        OPTS,
      );
      expect(cleared.ok).toBe(true);
      if (cleared.ok) {
        expect('notesCol' in cleared.value.doc.rows.find((r) => r.id === 't1')!.cells).toBe(false);
      }

      expect(
        applyOps(doc, [{ type: 'cell.set', rowId: 't1', columnId: 'pred', value: '1FS' }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'INVALID_CELL_VALUE' } });

      expect(
        applyOps(doc, [{ type: 'cell.set', rowId: 't1', columnId: 'dur', value: -5 }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'INVALID_CELL_VALUE' } });

      expect(
        applyOps(doc, [{ type: 'cell.set', rowId: 'missing', columnId: 'notesCol', value: 'x' }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });

    it('rejects READ_ONLY_CELL on parent mapped columns, allows parent status when rollup OFF', () => {
      const doc = makeDoc({ autoStatusRollupEnabled: true });
      for (const colId of ['start', 'end', 'dur', 'pct', 'pred', 'status']) {
        const res = applyOps(
          doc,
          [{ type: 'cell.set', rowId: 'p1', columnId: colId, value: colId === 'status' ? 'st-done' : null }],
          OPTS,
        );
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(['READ_ONLY_CELL', 'INVALID_CELL_VALUE']).toContain(res.error.code);
        }
      }
      expect(
        applyOps(doc, [{ type: 'cell.set', rowId: 'p1', columnId: 'status', value: 'st-done' }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'READ_ONLY_CELL' } });

      const rollupOff = makeDoc({ autoStatusRollupEnabled: false });
      const allowed = applyOps(
        rollupOff,
        [{ type: 'cell.set', rowId: 'p1', columnId: 'status', value: 'st-done' }],
        OPTS,
      );
      expect(allowed.ok).toBe(true);
    });

    it('syncs schedule fields and applies lag adjustment on auto-scheduled leaf start change', () => {
      const doc = makeDoc();
      const res = applyOpsAndRecalculate(
        doc,
        [{ type: 'cell.set', rowId: 't2', columnId: 'start', value: '2027-01-11' }], // Mon (+2 working days from Thu Jan 7)
        OPTS,
      );
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      const t2 = res.value.doc.rows.find((r) => r.id === 't2')!;
      expect(t2.cells.start).toBe('2027-01-11');
      expect(t2.cells.end).toBe('2027-01-12');
      expect(t2.cells.dur).toBe(2);
      expect(res.value.doc.dependencies[0]?.lagDays).toBe(2);

      // End before start rejected
      expect(
        applyOps(doc, [{ type: 'cell.set', rowId: 't1', columnId: 'end', value: '2027-01-01' }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'END_BEFORE_START' } });
    });
  });

  describe('row.setSchedule', () => {
    it('sets consistent schedule with lag adjustment, rejects parent and inconsistent triples', () => {
      const doc = makeDoc();
      const res = applyOpsAndRecalculate(
        doc,
        [
          {
            type: 'row.setSchedule',
            rowId: 't2',
            start: '2027-01-11',
            end: '2027-01-13',
            duration: 3,
          },
        ],
        OPTS,
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.doc.dependencies[0]?.lagDays).toBe(2);
      }

      expect(
        applyOps(
          doc,
          [{ type: 'row.setSchedule', rowId: 'p1', start: null, end: null, duration: null }],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'READ_ONLY_CELL' } });

      expect(
        applyOps(
          doc,
          [
            {
              type: 'row.setSchedule',
              rowId: 't1',
              start: '2027-01-10',
              end: '2027-01-05',
              duration: 2,
            },
          ],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'END_BEFORE_START' } });

      expect(
        applyOps(
          doc,
          [
            {
              type: 'row.setSchedule',
              rowId: 't1',
              start: '2027-01-04',
              end: '2027-01-08',
              duration: 2, // wrong (should be 5)
            },
          ],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });
  });

  describe('rows.insert, rows.delete, rows.move, row.update', () => {
    it('inserts parent+child+deps, rejects child before parent, and rebalances >64 char keys', () => {
      const doc = makeDoc();
      const longKey = `a${'0'.repeat(70)}`;
      const res = applyOpsAndRecalculate(
        doc,
        [
          {
            type: 'rows.insert',
            rows: [
              {
                id: 'p2',
                parentId: null,
                position: longKey,
                cells: { primary: 'Phase 2' },
                notes: '',
                links: [],
                collapsed: false,
              },
              {
                id: 't3',
                parentId: 'p2',
                position: 'a0',
                cells: { primary: 'Task 3' },
                notes: '',
                links: [],
                collapsed: false,
              },
            ],
            dependencies: [
              { id: 'd2', predecessorRowId: 't2', successorRowId: 't3', lagDays: 1 },
            ],
          },
        ],
        OPTS,
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        const p2 = res.value.doc.rows.find((r) => r.id === 'p2')!;
        expect(p2.position.length).toBeLessThanOrEqual(64);
        expect(res.value.doc.dependencies).toHaveLength(2);
      }

      // Child before parent fails
      expect(
        applyOps(
          doc,
          [
            {
              type: 'rows.insert',
              rows: [
                {
                  id: 'c1',
                  parentId: 'p-later',
                  position: 'a0',
                  cells: {},
                  notes: '',
                  links: [],
                  collapsed: false,
                },
                {
                  id: 'p-later',
                  parentId: null,
                  position: 'a2',
                  cells: {},
                  notes: '',
                  links: [],
                  collapsed: false,
                },
              ],
              dependencies: [],
            },
          ],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'UNKNOWN_ROW' } });

      // Duplicate row ID fails
      expect(
        applyOps(
          doc,
          [
            {
              type: 'rows.insert',
              rows: [
                {
                  id: 't1',
                  parentId: null,
                  position: 'a5',
                  cells: {},
                  notes: '',
                  links: [],
                  collapsed: false,
                },
              ],
              dependencies: [],
            },
          ],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });

    it('deletes subtree and touching dependencies', () => {
      const doc = makeDoc();
      const res = applyOps(doc, [{ type: 'rows.delete', rowIds: ['p1'] }], OPTS);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.doc.rows).toEqual([]);
        expect(res.value.doc.dependencies).toEqual([]);
      }
      expect(applyOps(doc, [{ type: 'rows.delete', rowIds: ['nope'] }], OPTS)).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
    });

    it('moves rows, rejects CYCLE_HIERARCHY, and rebalances >64 char keys', () => {
      const doc = makeDoc();
      const longKey = `z${'0'.repeat(70)}`;
      const moved = applyOps(
        doc,
        [{ type: 'rows.move', moves: [{ rowId: 't2', parentId: null, position: longKey }] }],
        OPTS,
      );
      expect(moved.ok).toBe(true);
      if (moved.ok) {
        expect(moved.value.doc.rows.find((r) => r.id === 't2')?.parentId).toBeNull();
        expect(moved.value.doc.rows.find((r) => r.id === 't2')?.position.length).toBeLessThanOrEqual(
          64,
        );
      }

      expect(
        applyOps(doc, [{ type: 'rows.move', moves: [{ rowId: 'p1', parentId: 't1', position: 'a0' }] }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'CYCLE_HIERARCHY' } });

      // Sequential multi-move cycle within one batch: t2 under t1, then t1 under t2.
      expect(
        applyOps(
          doc,
          [
            {
              type: 'rows.move',
              moves: [
                { rowId: 't2', parentId: 't1', position: 'a0' },
                { rowId: 't1', parentId: 't2', position: 'a0' },
              ],
            },
          ],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'CYCLE_HIERARCHY' } });

      expect(
        applyOps(doc, [{ type: 'rows.move', moves: [{ rowId: 'missing', parentId: null, position: 'a0' }] }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'UNKNOWN_ROW' } });
    });

    it('updates notes/links/collapsed and rejects invalid links or oversize notes', () => {
      const doc = makeDoc();
      const res = applyOps(
        doc,
        [
          {
            type: 'row.update',
            rowId: 't1',
            patch: {
              notes: '## Spec',
              links: [{ id: 'l1', url: 'https://example.com', label: 'Spec' }],
              collapsed: true,
            },
          },
        ],
        OPTS,
      );
      expect(res.ok).toBe(true);

      expect(
        applyOps(
          doc,
          [
            {
              type: 'row.update',
              rowId: 't1',
              patch: { links: [{ id: 'l1', url: 'javascript:alert(1)', label: 'Bad' }] },
            },
          ],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

      expect(
        applyOps(
          doc,
          [{ type: 'row.update', rowId: 't1', patch: { notes: 'x'.repeat(100_001) } }],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });
  });

  describe('column.insert, column.update, column.changeType, column.delete', () => {
    it('enforces duplicate name, single PREDECESSOR, and primary column protections', () => {
      const doc = makeDoc();
      expect(
        applyOps(
          doc,
          [
            {
              type: 'column.insert',
              column: {
                id: 'c-dup',
                name: '  PRIMARY  ',
                type: 'TEXT',
                config: {},
                position: 'a9',
                width: 160,
                hidden: false,
              },
            },
          ],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COLUMN_NAME' } });

      expect(
        applyOps(
          doc,
          [
            {
              type: 'column.insert',
              column: {
                id: 'c-pred2',
                name: 'Pred 2',
                type: 'PREDECESSOR',
                config: {},
                position: 'a9',
                width: 160,
                hidden: false,
              },
            },
          ],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'PREDECESSOR_COLUMN_EXISTS' } });

      expect(
        applyOps(doc, [{ type: 'column.update', columnId: 'primary', patch: { hidden: true } }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'PRIMARY_COLUMN_REQUIRED' } });

      expect(
        applyOps(doc, [{ type: 'column.delete', columnId: 'primary' }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'PRIMARY_COLUMN_REQUIRED' } });
    });

    it('inserts column with values and rebalances long position keys; auto-maps PREDECESSOR', () => {
      const doc = makeDoc({
        columns: [makeCol('primary', 'TEXT', {}, 'a0')],
        mapping: {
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
        },
        autoStatusRollupEnabled: false,
        rows: [makeRow('r1', 'a0', { primary: 'A' })],
        dependencies: [],
      });

      const res = applyOps(
        doc,
        [
          {
            type: 'column.insert',
            column: {
              id: 'predCol',
              name: 'Predecessors',
              type: 'PREDECESSOR',
              config: {},
              position: `z${'0'.repeat(70)}`,
              width: 160,
              hidden: false,
            },
          },
          {
            type: 'column.insert',
            column: {
              id: 'score',
              name: 'Score',
              type: 'NUMBER',
              config: defaultColumnConfig('NUMBER'),
              position: 'a2',
              width: 120,
              hidden: false,
            },
            values: { r1: 42 },
          },
        ],
        OPTS,
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.doc.viewConfig.predecessorColId).toBe('predCol');
        expect(res.value.doc.columns.find((c) => c.id === 'predCol')!.position.length).toBeLessThanOrEqual(
          64,
        );
        expect(res.value.doc.rows[0]?.cells.score).toBe(42);
      }
    });

    it('column.update prunes deleted select options and emits STATUS_ROLLUP_DISABLED', () => {
      const doc = makeDoc();
      const res = applyOps(
        doc,
        [
          {
            type: 'column.update',
            columnId: 'status',
            patch: {
              config: {
                options: [
                  { id: 'st-todo', label: 'Not Started', color: 'gray' },
                  { id: 'st-done', label: 'Done', color: 'green' },
                ],
              },
            },
          },
        ],
        OPTS,
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.doc.sheet.autoStatusRollupEnabled).toBe(false);
        expect(res.value.warnings.some((w) => w.code === 'STATUS_ROLLUP_DISABLED')).toBe(true);
      }
    });

    it('column.changeType converts values with VALUES_DROPPED warning and reconciles mappings', () => {
      const doc = makeDoc({
        rows: [
          makeRow('r1', 'a0', { primary: 'A', notesCol: '5' }),
          makeRow('r2', 'a1', { primary: 'B', notesCol: 'abc' }),
          makeRow('r3', 'a2', { primary: 'C', notesCol: '12%' }),
        ],
        dependencies: [],
      });
      const res = applyOps(
        doc,
        [
          {
            type: 'column.changeType',
            columnId: 'notesCol',
            toType: 'NUMBER',
            config: defaultColumnConfig('NUMBER'),
          },
        ],
        OPTS,
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.doc.rows.map((r) => r.cells.notesCol)).toEqual([5, undefined, 12]);
        expect(res.value.warnings).toMatchObject([{ code: 'VALUES_DROPPED', count: 1 }]);
      }

      // Deleting PREDECESSOR column keeps dependencies and emits MAPPING_CLEARED
      const delPred = applyOps(doc, [{ type: 'column.delete', columnId: 'pred' }], OPTS);
      expect(delPred.ok).toBe(true);
      if (delPred.ok) {
        expect(delPred.value.doc.viewConfig.predecessorColId).toBeNull();
        expect(delPred.value.warnings.some((w) => w.code === 'MAPPING_CLEARED')).toBe(true);
      }
    });
  });

  describe('dependencies.set, sheet.updateSettings, viewConfig.update', () => {
    it('validates dependencies.set and preserves existing dependency ID for unchanged pairs', () => {
      const doc = makeDoc();
      const updated = applyOps(
        doc,
        [{ type: 'dependencies.set', successorRowId: 't2', predecessors: [{ predecessorRowId: 't1', lagDays: 3 }] }],
        OPTS,
      );
      expect(updated.ok).toBe(true);
      if (updated.ok) {
        expect(updated.value.doc.dependencies[0]?.id).toBe('d1');
        expect(updated.value.doc.dependencies[0]?.lagDays).toBe(3);
      }

      expect(
        applyOps(
          doc,
          [{ type: 'dependencies.set', successorRowId: 't1', predecessors: [{ predecessorRowId: 't2', lagDays: 0 }] }],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'CYCLE_DEPENDENCY' } });

      expect(
        applyOps(
          doc,
          [{ type: 'dependencies.set', successorRowId: 't1', predecessors: [{ predecessorRowId: 't1', lagDays: 0 }] }],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'SELF_DEPENDENCY' } });

      expect(
        applyOps(
          doc,
          [{ type: 'dependencies.set', successorRowId: 'p1', predecessors: [{ predecessorRowId: 't1', lagDays: 0 }] }],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'PARENT_CANNOT_BE_SUCCESSOR' } });
    });

    it('validates sheet.updateSettings and viewConfig.update', () => {
      const doc = makeDoc();
      expect(
        applyOps(
          doc,
          [{ type: 'sheet.updateSettings', patch: { workingDaysEnabled: true, workingWeekdays: [] } }],
          OPTS,
        ),
      ).toMatchObject({ ok: false, error: { code: 'INVALID_CALENDAR' } });

      expect(
        applyOps(doc, [{ type: 'sheet.updateSettings', patch: { dueSoonDays: 400 } }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

      expect(
        applyOps(doc, [{ type: 'viewConfig.update', patch: { endDateColId: 'start' } }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'INVALID_COLUMN_MAPPING' } });

      expect(
        applyOps(doc, [{ type: 'viewConfig.update', patch: { gridPaneWidth: 0 } }], OPTS),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });
  });

  describe('atomicity & non-mutation', () => {
    it('aborts whole batch on error without mutating frozen input doc', () => {
      const doc = makeDoc();
      Object.freeze(doc.sheet);
      Object.freeze(doc.viewConfig);
      Object.freeze(doc.columns);
      for (const r of doc.rows) {
        Object.freeze(r.cells);
        Object.freeze(r);
      }
      Object.freeze(doc.rows);
      Object.freeze(doc.dependencies);
      Object.freeze(doc);

      const ops: SheetOp[] = [
        { type: 'cell.set', rowId: 't1', columnId: 'notesCol', value: 'good' },
        { type: 'cell.set', rowId: 'p1', columnId: 'start', value: '2027-01-01' }, // fails READ_ONLY_CELL
      ];
      expect(applyOpsAndRecalculate(doc, ops, OPTS)).toMatchObject({
        ok: false,
        error: { code: 'READ_ONLY_CELL' },
      });
      expect(doc.rows[1]?.cells.notesCol).toBeUndefined();
    });
  });
});
