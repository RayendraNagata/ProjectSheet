import { describe, expect, it } from 'vitest';
import { recalculateDocument } from './engine-adapter';
import {
  PREDECESSOR_LAG_MAX,
  PREDECESSOR_LAG_MIN,
  arePredecessorSetsEqual,
  buildDisplayNumberMaps,
  formatPredecessorError,
  planPredecessorEdit,
} from './predecessor-edit';
import type { Column, Dependency, Row, SheetDocument } from './types';

const NOW = 1_700_000_000_000;
const SHEET_ID = 'sheet-1';

function makeRow(
  id: string,
  position: string,
  parentId: string | null = null,
  collapsed = false,
): Row {
  return {
    id,
    sheetId: SHEET_ID,
    parentId,
    position,
    cells: { primary: id },
    notes: '',
    links: [],
    collapsed,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeDep(id: string, predecessorRowId: string, successorRowId: string, lagDays = 0): Dependency {
  return {
    id,
    sheetId: SHEET_ID,
    predecessorRowId,
    successorRowId,
    type: 'FS',
    lagDays,
    createdAt: NOW,
  };
}

function makeDoc(params?: { rows?: Row[]; dependencies?: Dependency[] }): SheetDocument {
  const columns: Column[] = [
    {
      id: 'primary',
      sheetId: SHEET_ID,
      name: 'Task Name',
      type: 'TEXT',
      config: {},
      position: 'a0',
      width: 240,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'pred',
      sheetId: SHEET_ID,
      name: 'Predecessors',
      type: 'PREDECESSOR',
      config: {},
      position: 'a1',
      width: 140,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];

  // Full-tree pre-order:
  // 1: p1 (collapsed parent)
  // 2: c1 (child of p1)
  // 3: c2 (child of p1)
  // 4: r4 (top-level leaf)
  // 5: r5 (top-level leaf)
  const rows = params?.rows ?? [
    makeRow('p1', 'a0', null, true),
    makeRow('c1', 'a0', 'p1'),
    makeRow('c2', 'a1', 'p1'),
    makeRow('r4', 'a1', null),
    makeRow('r5', 'a2', null),
  ];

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
      createdAt: NOW,
      updatedAt: NOW,
    },
    viewConfig: {
      sheetId: SHEET_ID,
      primaryColId: 'primary',
      startDateColId: null,
      endDateColId: null,
      durationColId: null,
      percentCompleteColId: null,
      predecessorColId: 'pred',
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
      updatedAt: NOW,
    },
    columns,
    rows,
    dependencies: params?.dependencies ?? [],
  };
}

describe('predecessor-edit', () => {
  describe('buildDisplayNumberMaps', () => {
    it('builds bidirectional maps from full-tree order even when ancestors are collapsed', () => {
      const doc = makeDoc();
      const rec = recalculateDocument(doc);
      expect(rec.ok).toBe(true);
      if (!rec.ok) return;

      const fromResult = buildDisplayNumberMaps(doc, rec.value.result);
      expect(fromResult.displayNumberByRowId.get('p1')).toBe(1);
      expect(fromResult.displayNumberByRowId.get('c1')).toBe(2);
      expect(fromResult.displayNumberByRowId.get('c2')).toBe(3);
      expect(fromResult.displayNumberByRowId.get('r4')).toBe(4);
      expect(fromResult.displayNumberByRowId.get('r5')).toBe(5);
      expect(fromResult.rowIdByDisplayNumber.get(3)).toBe('c2');
      expect(fromResult.rowIdByDisplayNumber.get(5)).toBe('r5');

      const fromFallback = buildDisplayNumberMaps(doc, null);
      expect([...fromFallback.displayNumberByRowId.entries()]).toEqual([
        ...fromResult.displayNumberByRowId.entries(),
      ]);
      expect([...fromFallback.rowIdByDisplayNumber.entries()]).toEqual([
        ...fromResult.rowIdByDisplayNumber.entries(),
      ]);
    });
  });

  describe('arePredecessorSetsEqual', () => {
    it('compares predecessor (predecessorRowId, lagDays) sets independent of order', () => {
      const deps = [makeDep('d1', 'c1', 'r5', 2), makeDep('d2', 'r4', 'r5', -1)];

      expect(
        arePredecessorSetsEqual(deps, 'r5', [
          { predecessorRowId: 'r4', lagDays: -1 },
          { predecessorRowId: 'c1', lagDays: 2 },
        ]),
      ).toBe(true);
      expect(
        arePredecessorSetsEqual(deps, 'r5', [
          { predecessorRowId: 'c1', lagDays: 0 },
          { predecessorRowId: 'r4', lagDays: -1 },
        ]),
      ).toBe(false);
      expect(arePredecessorSetsEqual(deps, 'r5', [{ predecessorRowId: 'c1', lagDays: 2 }])).toBe(
        false,
      );
      expect(
        arePredecessorSetsEqual(deps, 'r5', [
          { predecessorRowId: 'c1', lagDays: 2 },
          { predecessorRowId: 'c1', lagDays: 2 },
        ]),
      ).toBe(false);
      expect(arePredecessorSetsEqual(deps, 'r4', [])).toBe(true);
    });
  });

  describe('formatPredecessorError', () => {
    const map = new Map<string, number>([
      ['p1', 1],
      ['c1', 2],
      ['r4', 4],
      ['r7', 7],
      ['r9', 9],
    ]);

    it('formats UNSUPPORTED_DEPENDENCY_TYPE with exact AC-GRID-05 message', () => {
      expect(
        formatPredecessorError(
          { code: 'UNSUPPORTED_DEPENDENCY_TYPE', message: 'Dependency type "SS" is not supported.' },
          map,
        ),
      ).toBe('Only Finish-to-Start (FS) dependencies are supported');
    });

    it('formats CYCLE_DEPENDENCY using rowIds or details array with display numbers', () => {
      expect(
        formatPredecessorError(
          { code: 'CYCLE_DEPENDENCY', message: 'raw uuid msg', rowIds: ['r4', 'r7', 'r9', 'r4'] },
          map,
        ),
      ).toBe('Circular dependency: 4 → 7 → 9 → 4');

      expect(
        formatPredecessorError(
          { code: 'CYCLE_DEPENDENCY', message: 'raw uuid msg', details: ['r4', 'r7', 'r9', 'r4'] },
          map,
        ),
      ).toBe('Circular dependency: 4 → 7 → 9 → 4');

      expect(
        formatPredecessorError(
          { code: 'CYCLE_DEPENDENCY', message: 'raw uuid msg', rowIds: ['missing'] },
          map,
        ),
      ).toBe('Circular dependency detected');

      expect(
        formatPredecessorError({ code: 'CYCLE_DEPENDENCY', message: 'raw uuid msg' }, map),
      ).toBe('Circular dependency detected');
    });

    it('formats SELF_DEPENDENCY, DUPLICATE_DEPENDENCY, PARENT_CANNOT_BE_SUCCESSOR, and DEPENDENCY_ANCESTOR_DESCENDANT with exact tuple order', () => {
      expect(
        formatPredecessorError({ code: 'SELF_DEPENDENCY', message: '', rowIds: ['r4'] }, map),
      ).toBe('Row 4 cannot depend on itself');
      expect(formatPredecessorError({ code: 'SELF_DEPENDENCY', message: '' }, map)).toBe(
        'A row cannot depend on itself',
      );

      expect(
        formatPredecessorError({ code: 'DUPLICATE_DEPENDENCY', message: '', rowIds: ['c1'] }, map),
      ).toBe('Duplicate predecessor: row 2');
      expect(
        formatPredecessorError(
          { code: 'DUPLICATE_DEPENDENCY', message: '', rowIds: ['c1', 'r4'] },
          map,
        ),
      ).toBe('Duplicate predecessor: row 2');
      expect(formatPredecessorError({ code: 'DUPLICATE_DEPENDENCY', message: '' }, map)).toBe(
        'Duplicate predecessor row',
      );

      expect(
        formatPredecessorError(
          { code: 'PARENT_CANNOT_BE_SUCCESSOR', message: '', rowIds: ['p1'] },
          map,
        ),
      ).toBe('Parent row 1 cannot have predecessors');
      expect(
        formatPredecessorError({ code: 'PARENT_CANNOT_BE_SUCCESSOR', message: '' }, map),
      ).toBe('Parent rows cannot have predecessors');

      // graph.ts emits [predecessorId, successorId]
      expect(
        formatPredecessorError(
          { code: 'DEPENDENCY_ANCESTOR_DESCENDANT', message: '', rowIds: ['p1', 'c1'] },
          map,
        ),
      ).toBe('Row 2 cannot depend on row 1 (parent/child relationship)');
      expect(
        formatPredecessorError({ code: 'DEPENDENCY_ANCESTOR_DESCENDANT', message: '' }, map),
      ).toBe('A row cannot depend on its own ancestor or descendant');
    });

    it('formats INVALID_PREDECESSOR_REF, UNKNOWN_ROW, READ_ONLY_CELL, and fallback codes', () => {
      expect(
        formatPredecessorError(
          { code: 'INVALID_PREDECESSOR_REF', message: 'Row #99 does not exist.' },
          map,
        ),
      ).toBe('Row #99 does not exist.');
      expect(
        formatPredecessorError({ code: 'UNKNOWN_ROW', message: 'Unknown row id-1' }, map),
      ).toBe('One or more referenced rows no longer exist');
      expect(
        formatPredecessorError({ code: 'READ_ONLY_CELL', message: 'Read-only' }, map),
      ).toBe('Parent rows cannot have predecessors');
      expect(
        formatPredecessorError(
          {
            code: 'VALIDATION_ERROR',
            message: 'Lag must be an integer between -3650 and 3650 days.',
          },
          map,
        ),
      ).toBe('Lag must be between -3650 and 3650 days');
      expect(
        formatPredecessorError({ code: 'VALIDATION_ERROR', message: 'Bad input' }, map),
      ).toBe('Bad input');
    });
  });

  describe('planPredecessorEdit', () => {
    it('parses single and multiple FS refs with lag/lead against full-tree display numbers', () => {
      const doc = makeDoc();
      const res = planPredecessorEdit({
        doc,
        result: null,
        rowId: 'r5',
        rawText: '3fs + 2d; 2, 4FS-1d',
      });

      expect(res).toEqual({
        ok: true,
        skipped: false,
        op: {
          type: 'dependencies.set',
          successorRowId: 'r5',
          predecessors: [
            { predecessorRowId: 'c2', lagDays: 2 },
            { predecessorRowId: 'c1', lagDays: 0 },
            { predecessorRowId: 'r4', lagDays: -1 },
          ],
        },
        label: 'Edit Predecessors',
      });
    });

    it('enforces lagDays bounds [-3650, 3650]', () => {
      const doc = makeDoc();

      expect(
        planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: `2FS+${PREDECESSOR_LAG_MAX}d` }),
      ).toMatchObject({
        ok: true,
        skipped: false,
        op: {
          type: 'dependencies.set',
          successorRowId: 'r5',
          predecessors: [{ predecessorRowId: 'c1', lagDays: PREDECESSOR_LAG_MAX }],
        },
      });

      expect(
        planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: `2FS${PREDECESSOR_LAG_MIN}d` }),
      ).toMatchObject({
        ok: true,
        skipped: false,
        op: {
          type: 'dependencies.set',
          successorRowId: 'r5',
          predecessors: [{ predecessorRowId: 'c1', lagDays: PREDECESSOR_LAG_MIN }],
        },
      });

      expect(
        planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: `2FS+${PREDECESSOR_LAG_MAX + 1}d` }),
      ).toEqual({
        ok: false,
        code: 'INVALID_PREDECESSOR_REF',
        message: 'Lag must be between -3650 and 3650 days',
      });

      expect(
        planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: `2FS${PREDECESSOR_LAG_MIN - 1}d` }),
      ).toEqual({
        ok: false,
        code: 'INVALID_PREDECESSOR_REF',
        message: 'Lag must be between -3650 and 3650 days',
      });
    });

    it('skips dispatch for unchanged normalized sets and empty-to-empty clears', () => {
      const doc = makeDoc({
        dependencies: [makeDep('d1', 'c1', 'r5', 0), makeDep('d2', 'c2', 'r5', 2)],
      });

      expect(planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: '3FS+2d, 2' })).toEqual({
        ok: true,
        skipped: true,
      });

      expect(planPredecessorEdit({ doc, result: null, rowId: 'r4', rawText: '   ' })).toEqual({
        ok: true,
        skipped: true,
      });
    });

    it('clears non-empty predecessors with empty string or whitespace', () => {
      const doc = makeDoc({
        dependencies: [makeDep('d1', 'c1', 'r5', 0)],
      });

      expect(planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: '' })).toEqual({
        ok: true,
        skipped: false,
        op: {
          type: 'dependencies.set',
          successorRowId: 'r5',
          predecessors: [],
        },
        label: 'Clear Predecessors',
      });
    });

    it('returns exact formatted errors for 5SS, 3FF, 2SF, duplicate refs, and invalid refs', () => {
      const doc = makeDoc();

      for (const bad of ['5SS', '3FF', '2SF']) {
        expect(planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: bad })).toEqual({
          ok: false,
          code: 'UNSUPPORTED_DEPENDENCY_TYPE',
          message: 'Only Finish-to-Start (FS) dependencies are supported',
        });
      }

      expect(planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: '2, 2FS+1d' })).toEqual({
        ok: false,
        code: 'DUPLICATE_DEPENDENCY',
        message: 'Duplicate predecessor: row 2',
      });

      expect(planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: '99' })).toMatchObject({
        ok: false,
        code: 'INVALID_PREDECESSOR_REF',
        message: 'Row #99 does not exist.',
      });

      expect(planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: 'abc' })).toMatchObject({
        ok: false,
        code: 'INVALID_PREDECESSOR_REF',
      });

      expect(planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: '3FS+' })).toMatchObject(
        {
          ok: false,
          code: 'INVALID_PREDECESSOR_REF',
        },
      );
    });

    it('rejects editing or clearing parent rows and read-only rows, and missing rows', () => {
      const doc = makeDoc({
        dependencies: [makeDep('d1', 'r4', 'p1', 0)],
      });

      expect(planPredecessorEdit({ doc, result: null, rowId: 'p1', rawText: '4FS' })).toEqual({
        ok: false,
        code: 'PARENT_CANNOT_BE_SUCCESSOR',
        message: 'Parent row 1 cannot have predecessors',
      });

      expect(planPredecessorEdit({ doc, result: null, rowId: 'p1', rawText: '' })).toEqual({
        ok: false,
        code: 'PARENT_CANNOT_BE_SUCCESSOR',
        message: 'Parent row 1 cannot have predecessors',
      });

      expect(
        planPredecessorEdit({ doc, result: null, rowId: 'r5', rawText: '4FS', isReadOnly: true }),
      ).toEqual({
        ok: false,
        code: 'PARENT_CANNOT_BE_SUCCESSOR',
        message: 'Parent row 5 cannot have predecessors',
      });

      expect(
        planPredecessorEdit({ doc, result: null, rowId: 'no-such-row', rawText: '4FS' }),
      ).toEqual({
        ok: false,
        code: 'NOT_FOUND',
        message: 'Row not found.',
      });
    });
  });
});
