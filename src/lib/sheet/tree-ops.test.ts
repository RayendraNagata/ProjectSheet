import { describe, expect, it } from 'vitest';
import { applyOpsAndRecalculate } from './apply-ops';
import { diffDocuments } from './diff';
import {
  buildBulkSingleSelectOps,
  buildCollapseAllOps,
  buildDeleteRowsOps,
  buildDocumentTree,
  buildDuplicateRowOps,
  buildExpandAllOps,
  buildIndentRowsOps,
  buildInsertRowOps,
  buildOutdentRowsOps,
  buildToggleCollapseOps,
  canIndentRows,
  canOutdentRows,
  collectSubtreeRowIds,
  computeVisibleRowRangeSelection,
  countDescendants,
  getTopMostSelectedRowIds,
  resolveRowDropTarget,
} from './tree-ops';
import type { Column, Dependency, Row, SheetDocument } from './types';
import { getVisibleRows } from './visible-rows';

const SHEET_ID = 'sheet-1';
const COL_NAME = 'col-name';
const COL_STATUS = 'col-status';
const COL_TAGS = 'col-tags';
const OPT_TODO = 'opt-todo';
const OPT_IN_PROG = 'opt-in-prog';
const OPT_DONE = 'opt-done';
const TAG_A = 'tag-a';
const TAG_B = 'tag-b';

function makeRow(
  id: string,
  parentId: string | null,
  position: string,
  overrides?: Partial<Row>,
): Row {
  return {
    id,
    sheetId: SHEET_ID,
    parentId,
    position,
    cells: { [COL_NAME]: id },
    notes: '',
    links: [],
    collapsed: false,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function makeDoc(options?: {
  rows?: Row[];
  dependencies?: Dependency[];
  autoStatusRollupEnabled?: boolean;
}): SheetDocument {
  const columns: Column[] = [
    {
      id: COL_NAME,
      sheetId: SHEET_ID,
      name: 'Task Name',
      type: 'TEXT',
      config: {},
      position: 'a0',
      width: 240,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: COL_STATUS,
      sheetId: SHEET_ID,
      name: 'Status',
      type: 'SINGLE_SELECT',
      config: {
        options: [
          { id: OPT_TODO, label: 'To Do', color: 'gray' },
          { id: OPT_IN_PROG, label: 'In Progress', color: 'blue' },
          { id: OPT_DONE, label: 'Done', color: 'green' },
        ],
      },
      position: 'a1',
      width: 140,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: COL_TAGS,
      sheetId: SHEET_ID,
      name: 'Tags',
      type: 'MULTI_SELECT',
      config: {
        options: [
          { id: TAG_A, label: 'Alpha', color: 'teal' },
          { id: TAG_B, label: 'Beta', color: 'amber' },
        ],
      },
      position: 'a2',
      width: 140,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
  ];

  const rows: Row[] = options?.rows ?? [
    makeRow('sec-1', null, 'a0', {
      cells: { [COL_NAME]: 'Section 1', [COL_STATUS]: OPT_TODO },
    }),
    makeRow('task-1', 'sec-1', 'a0', {
      cells: { [COL_NAME]: 'Task 1', [COL_STATUS]: OPT_TODO, [COL_TAGS]: [TAG_A, TAG_B] },
      notes: 'Some notes',
      links: [{ id: 'link-1', url: 'https://example.com', label: 'Spec' }],
    }),
    makeRow('sub-1', 'task-1', 'a0', {
      cells: { [COL_NAME]: 'Subtask 1', [COL_STATUS]: OPT_TODO },
    }),
    makeRow('task-2', 'sec-1', 'a1', {
      cells: { [COL_NAME]: 'Task 2', [COL_STATUS]: OPT_IN_PROG },
    }),
    makeRow('sec-2', null, 'a1', {
      cells: { [COL_NAME]: 'Section 2', [COL_STATUS]: OPT_TODO },
    }),
  ];

  const rollup = options?.autoStatusRollupEnabled ?? false;

  return {
    sheet: {
      id: SHEET_ID,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Test Sheet',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: rollup,
      dueSoonDays: 2,
      createdAt: 0,
      updatedAt: 0,
    },
    viewConfig: {
      sheetId: SHEET_ID,
      primaryColId: COL_NAME,
      startDateColId: null,
      endDateColId: null,
      durationColId: null,
      percentCompleteColId: null,
      predecessorColId: null,
      statusColId: COL_STATUS,
      kanbanGroupByColId: COL_STATUS,
      doneOptionIds: [OPT_DONE],
      statusNotStartedOptionId: OPT_TODO,
      statusInProgressOptionId: OPT_IN_PROG,
      statusDoneOptionId: OPT_DONE,
      activeView: 'GRID',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 520,
      activeSavedFilterId: null,
      updatedAt: 0,
    },
    columns,
    rows,
    dependencies: options?.dependencies ?? [],
  };
}

describe('tree-ops', () => {
  describe('selection & subtree helpers', () => {
    it('reduces overlapping selections to top-most rows in tree.order and ignores unknown IDs', () => {
      const doc = makeDoc();
      const tree = buildDocumentTree(doc.rows);

      expect(getTopMostSelectedRowIds(tree, ['sub-1', 'sec-2', 'sec-1', 'missing'])).toEqual([
        'sec-1',
        'sec-2',
      ]);
      expect(getTopMostSelectedRowIds(tree, ['task-1', 'sub-1', 'task-2'])).toEqual([
        'task-1',
        'task-2',
      ]);
      expect(getTopMostSelectedRowIds(tree, [])).toEqual([]);
    });

    it('counts descendants accurately without double-counting overlapping parent+child selections', () => {
      const doc = makeDoc();
      const tree = buildDocumentTree(doc.rows);

      expect(countDescendants(tree, ['sec-2'])).toBe(0);
      expect(countDescendants(tree, ['task-1'])).toBe(1);
      expect(countDescendants(tree, ['sec-1'])).toBe(3);
      expect(countDescendants(tree, ['sec-1', 'task-1', 'sub-1'])).toBe(3);
      expect([...collectSubtreeRowIds(tree, ['task-1'])].sort()).toEqual(['sub-1', 'task-1']);
      expect(countDescendants(tree, [])).toBe(0);
    });
  });

  describe('buildInsertRowOps', () => {
    it('inserts above, below (visually after entire subtree), and at end (incl. empty sheet)', () => {
      const doc = makeDoc();

      const belowParent = buildInsertRowOps(doc, { referenceRowId: 'sec-1', placement: 'below' });
      expect(belowParent).not.toBeNull();
      const afterBelow = applyOpsAndRecalculate(doc, belowParent!.ops);
      expect(afterBelow.ok).toBe(true);
      if (!afterBelow.ok) return;
      expect(afterBelow.value.result.order).toEqual([
        'sec-1',
        'task-1',
        'sub-1',
        'task-2',
        belowParent!.newRowId,
        'sec-2',
      ]);

      const aboveChild = buildInsertRowOps(doc, { referenceRowId: 'task-2', placement: 'above' });
      expect(aboveChild).not.toBeNull();
      const afterAbove = applyOpsAndRecalculate(doc, aboveChild!.ops);
      expect(afterAbove.ok).toBe(true);
      if (!afterAbove.ok) return;
      expect(afterAbove.value.result.order).toEqual([
        'sec-1',
        'task-1',
        'sub-1',
        aboveChild!.newRowId,
        'task-2',
        'sec-2',
      ]);

      const emptyDoc = makeDoc({ rows: [] });
      const endEmpty = buildInsertRowOps(emptyDoc, { referenceRowId: null, placement: 'end' });
      expect(endEmpty).not.toBeNull();
      const afterEnd = applyOpsAndRecalculate(emptyDoc, endEmpty!.ops);
      expect(afterEnd.ok).toBe(true);
      if (!afterEnd.ok) return;
      expect(afterEnd.value.result.order).toEqual([endEmpty!.newRowId]);

      expect(buildInsertRowOps(doc, { referenceRowId: 'does-not-exist', placement: 'below' })).toBeNull();
    });

    it('rebalances degenerate duplicate sibling position keys before inserting', () => {
      const dupDoc = makeDoc({
        rows: [
          makeRow('r1', null, 'a0'),
          makeRow('r2', null, 'a0'),
        ],
      });
      const plan = buildInsertRowOps(dupDoc, { referenceRowId: 'r1', placement: 'below' });
      expect(plan).not.toBeNull();
      expect(plan!.ops[0]?.type).toBe('rows.move');
      expect(plan!.ops[1]?.type).toBe('rows.insert');

      const applied = applyOpsAndRecalculate(dupDoc, plan!.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['r1', plan!.newRowId, 'r2']);
    });
  });

  describe('buildDuplicateRowOps', () => {
    it('duplicates a multi-level subtree parents-first with fresh UUIDs, cloned arrays, and no dependencies', () => {
      const doc = makeDoc({
        dependencies: [
          {
            id: 'dep-1',
            sheetId: SHEET_ID,
            predecessorRowId: 'sub-1',
            successorRowId: 'task-2',
            type: 'FS',
            lagDays: 1,
            createdAt: 0,
          },
        ],
      });

      const plan = buildDuplicateRowOps(doc, 'sec-1');
      expect(plan).not.toBeNull();
      const insertOp = plan!.ops.find((op) => op.type === 'rows.insert');
      expect(insertOp).toBeDefined();
      if (!insertOp || insertOp.type !== 'rows.insert') return;

      expect(insertOp.dependencies).toEqual([]);
      expect(insertOp.rows).toHaveLength(4);

      const originalIds = new Set(doc.rows.map((r) => r.id));
      const newIds = new Set(insertOp.rows.map((r) => r.id));
      expect(newIds.size).toBe(4);
      for (const id of newIds) {
        expect(originalIds.has(id)).toBe(false);
      }

      // Root precedes children, task-1 precedes sub-1.
      const dupRoot = insertOp.rows[0]!;
      expect(dupRoot.id).toBe(plan!.newRootRowId);
      expect(dupRoot.parentId).toBeNull();

      const dupTask1 = insertOp.rows.find((r) => r.cells[COL_NAME] === 'Task 1')!;
      const dupSub1 = insertOp.rows.find((r) => r.cells[COL_NAME] === 'Subtask 1')!;
      expect(dupTask1.parentId).toBe(dupRoot.id);
      expect(dupSub1.parentId).toBe(dupTask1.id);
      expect(dupTask1.links[0]?.id).not.toBe('link-1');
      expect(dupTask1.links[0]?.url).toBe('https://example.com');
      expect(dupTask1.cells[COL_TAGS]).toEqual([TAG_A, TAG_B]);
      expect(dupTask1.cells[COL_TAGS]).not.toBe(
        doc.rows.find((r) => r.id === 'task-1')!.cells[COL_TAGS],
      );

      const applied = applyOpsAndRecalculate(doc, plan!.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.doc.dependencies).toHaveLength(1);
      expect(applied.value.result.order.indexOf(plan!.newRootRowId)).toBe(4);
      expect(applied.value.result.order.indexOf('sec-2')).toBe(8);

      expect(buildDuplicateRowOps(doc, 'missing')).toBeNull();
    });
  });

  describe('buildDeleteRowsOps', () => {
    it('emits a single rows.delete with deduplicated top-most IDs', () => {
      const doc = makeDoc();
      expect(buildDeleteRowsOps(doc, ['sec-1', 'task-1', 'sub-1', 'sec-2'])).toEqual([
        { type: 'rows.delete', rowIds: ['sec-1', 'sec-2'] },
      ]);
      expect(buildDeleteRowsOps(doc, [])).toEqual([]);
    });
  });

  describe('buildBulkSingleSelectOps', () => {
    it('skips read-only parent rows under auto-status rollup, skips unchanged rows, and validates ids', () => {
      const doc = makeDoc({ autoStatusRollupEnabled: true });
      const rec = applyOpsAndRecalculate(doc, []);
      expect(rec.ok).toBe(true);
      if (!rec.ok) return;

      // sec-1 and task-1 are parents (read-only Status); sub-1 is TODO; task-2 is IN_PROG; sec-2 is leaf TODO.
      const ops = buildBulkSingleSelectOps(
        rec.value.doc,
        rec.value.result,
        ['sec-1', 'task-1', 'sub-1', 'task-2', 'sec-2', 'sec-2'],
        COL_STATUS,
        OPT_IN_PROG,
      );
      expect(ops).toEqual([
        { type: 'cell.set', rowId: 'sub-1', columnId: COL_STATUS, value: OPT_IN_PROG },
        { type: 'cell.set', rowId: 'sec-2', columnId: COL_STATUS, value: OPT_IN_PROG },
      ]);

      // Fallback when EngineResult is null must also skip locked parent rows.
      const fallbackOps = buildBulkSingleSelectOps(
        rec.value.doc,
        null,
        ['sec-1', 'sub-1'],
        COL_STATUS,
        OPT_DONE,
      );
      expect(fallbackOps).toEqual([
        { type: 'cell.set', rowId: 'sub-1', columnId: COL_STATUS, value: OPT_DONE },
      ]);

      // Clearing status works with optionId = null.
      expect(
        buildBulkSingleSelectOps(rec.value.doc, rec.value.result, ['sec-2'], COL_STATUS, null),
      ).toEqual([{ type: 'cell.set', rowId: 'sec-2', columnId: COL_STATUS, value: null }]);

      // Invalid column type or unknown option ID yields [].
      expect(
        buildBulkSingleSelectOps(rec.value.doc, rec.value.result, ['sec-2'], COL_NAME, OPT_DONE),
      ).toEqual([]);
      expect(
        buildBulkSingleSelectOps(rec.value.doc, rec.value.result, ['sec-2'], COL_STATUS, 'bad-opt'),
      ).toEqual([]);
    });
  });

  describe('computeVisibleRowRangeSelection', () => {
    it('selects inclusive forward and backward ranges and falls back cleanly without anchor', () => {
      const visible = [{ rowId: 'a' }, { rowId: 'b' }, { rowId: 'c' }, { rowId: 'd' }];
      expect([
        ...computeVisibleRowRangeSelection(visible, 'b', 'd', new Set(['b'])),
      ]).toEqual(['b', 'c', 'd']);
      expect([
        ...computeVisibleRowRangeSelection(visible, 'd', 'b', new Set(['a'])),
      ]).toEqual(['a', 'b', 'c', 'd']);
      expect([
        ...computeVisibleRowRangeSelection(visible, null, 'c', new Set()),
      ]).toEqual(['c']);
      expect([
        ...computeVisibleRowRangeSelection(visible, 'missing', 'c', new Set(['c'])),
      ]).toEqual([]);
    });
  });

  describe('canIndentRows & buildIndentRowsOps', () => {
    it('returns false and empty ops for first sibling, root-first row, empty, or unknown IDs', () => {
      const doc = makeDoc();

      expect(canIndentRows(doc, [])).toBe(false);
      expect(buildIndentRowsOps(doc, [])).toEqual([]);
      expect(canIndentRows(doc, ['missing'])).toBe(false);
      expect(buildIndentRowsOps(doc, ['missing'])).toEqual([]);
      expect(canIndentRows(doc, ['sec-1'])).toBe(false);
      expect(buildIndentRowsOps(doc, ['sec-1'])).toEqual([]);
      expect(canIndentRows(doc, ['task-1'])).toBe(false);
      expect(buildIndentRowsOps(doc, ['task-1'])).toEqual([]);
      expect(canIndentRows(doc, ['sub-1'])).toBe(false);
      expect(buildIndentRowsOps(doc, ['sub-1'])).toEqual([]);

      // Overlapping parent+child where parent is first sibling reduces to parent -> no-op.
      expect(canIndentRows(doc, ['sec-1', 'task-2'])).toBe(false);
      expect(buildIndentRowsOps(doc, ['sec-1', 'task-2'])).toEqual([]);
    });

    it('indents a non-first sibling as the last child of its previous sibling (subtree follows)', () => {
      const doc = makeDoc({
        rows: [
          makeRow('a', null, 'a0'),
          makeRow('a1', 'a', 'a0'),
          makeRow('b', null, 'a1'),
          makeRow('b1', 'b', 'a0'),
        ],
      });

      expect(canIndentRows(doc, ['b', 'b1'])).toBe(true);
      const ops = buildIndentRowsOps(doc, ['b', 'b1']);
      expect(ops).toHaveLength(1);
      expect(ops[0]?.type).toBe('rows.move');

      const applied = applyOpsAndRecalculate(doc, ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['a', 'a1', 'b', 'b1']);
      expect(applied.value.doc.rows.find((r) => r.id === 'b')?.parentId).toBe('a');
      expect(applied.value.doc.rows.find((r) => r.id === 'b1')?.parentId).toBe('b');
    });

    it('supports 5+ levels deep nesting (AC-HIER-01) preserving visual order', () => {
      let current = makeDoc({
        rows: [
          makeRow('r0', null, 'a0'),
          makeRow('r1', null, 'a1'),
          makeRow('r2', null, 'a2'),
          makeRow('r3', null, 'a3'),
          makeRow('r4', null, 'a4'),
          makeRow('r5', null, 'a5'),
        ],
      });

      // Progressively indent r1..r5 under the preceding row to reach depth 5 (6 levels total).
      for (let level = 1; level <= 5; level++) {
        const targets = ['r1', 'r2', 'r3', 'r4', 'r5'].slice(level - 1);
        const ops = buildIndentRowsOps(current, targets);
        expect(ops.length).toBeGreaterThan(0);
        const applied = applyOpsAndRecalculate(current, ops);
        expect(applied.ok).toBe(true);
        if (!applied.ok) return;
        current = applied.value.doc;
      }

      const tree = buildDocumentTree(current.rows);
      expect(tree.order).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5']);
      expect(tree.depth.get('r0')).toBe(0);
      expect(tree.depth.get('r1')).toBe(1);
      expect(tree.depth.get('r2')).toBe(2);
      expect(tree.depth.get('r3')).toBe(3);
      expect(tree.depth.get('r4')).toBe(4);
      expect(tree.depth.get('r5')).toBe(5);
    });

    it('expands a collapsed new parent once even when multiple siblings indent under it', () => {
      const doc = makeDoc({
        rows: [
          makeRow('r1', null, 'a0', { collapsed: true }),
          makeRow('r1a', 'r1', 'a0'),
          makeRow('r2', null, 'a1'),
          makeRow('r3', null, 'a2'),
        ],
      });

      const ops = buildIndentRowsOps(doc, ['r2', 'r3']);
      expect(ops).toHaveLength(2);
      expect(ops[0]?.type).toBe('rows.move');
      expect(ops[1]).toEqual({ type: 'row.update', rowId: 'r1', patch: { collapsed: false } });

      const applied = applyOpsAndRecalculate(doc, ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['r1', 'r1a', 'r2', 'r3']);
      expect(applied.value.doc.rows.find((r) => r.id === 'r1')?.collapsed).toBe(false);
    });

    it('handles multi-select including first sibling and across separate parents with unique rowIds', () => {
      const doc = makeDoc({
        rows: [
          makeRow('r1', null, 'a0'),
          makeRow('r2', null, 'a1'),
          makeRow('r3', null, 'a2'),
          makeRow('p1', null, 'a3'),
          makeRow('p1a', 'p1', 'a0'),
          makeRow('p1b', 'p1', 'a1'),
        ],
      });

      const ops = buildIndentRowsOps(doc, ['r1', 'r2', 'r3', 'p1b']);
      const moveOp = ops.find((op) => op.type === 'rows.move');
      expect(moveOp).toBeDefined();
      if (!moveOp || moveOp.type !== 'rows.move') return;

      const ids = moveOp.moves.map((m) => m.rowId);
      expect(ids).toEqual(['r2', 'r3', 'p1b']);
      expect(new Set(ids).size).toBe(ids.length);

      const applied = applyOpsAndRecalculate(doc, ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['r1', 'r2', 'r3', 'p1', 'p1a', 'p1b']);
      expect(applied.value.doc.rows.find((r) => r.id === 'r2')?.parentId).toBe('r1');
      expect(applied.value.doc.rows.find((r) => r.id === 'r3')?.parentId).toBe('r1');
      expect(applied.value.doc.rows.find((r) => r.id === 'p1b')?.parentId).toBe('p1a');
    });
  });

  describe('canOutdentRows & buildOutdentRowsOps', () => {
    it('returns false and empty ops for root-only selections and skips roots in mixed selections', () => {
      const doc = makeDoc();

      expect(canOutdentRows(doc, [])).toBe(false);
      expect(buildOutdentRowsOps(doc, [])).toEqual([]);
      expect(canOutdentRows(doc, ['sec-1', 'sec-2'])).toBe(false);
      expect(buildOutdentRowsOps(doc, ['sec-1', 'sec-2'])).toEqual([]);

      // Overlapping parent+child reduces to root parent -> no-op.
      expect(canOutdentRows(doc, ['sec-1', 'task-2'])).toBe(false);
      expect(buildOutdentRowsOps(doc, ['sec-1', 'task-2'])).toEqual([]);

      // Unrelated root + nested skips root and outdents the nested row.
      expect(canOutdentRows(doc, ['sec-2', 'task-2'])).toBe(true);
      const ops = buildOutdentRowsOps(doc, ['sec-2', 'task-2']);
      const applied = applyOpsAndRecalculate(doc, ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['sec-1', 'task-1', 'sub-1', 'task-2', 'sec-2']);
      expect(applied.value.doc.rows.find((r) => r.id === 'task-2')?.parentId).toBeNull();
    });

    it('outdents a last child without adopting siblings and leaves collapsed state untouched', () => {
      const doc = makeDoc({
        rows: [
          makeRow('p1', null, 'a0'),
          makeRow('a', 'p1', 'a0'),
          makeRow('b', 'p1', 'a1', { collapsed: true }),
          makeRow('b1', 'b', 'a0'),
          makeRow('p2', null, 'a1'),
        ],
      });

      const ops = buildOutdentRowsOps(doc, ['b']);
      expect(ops).toHaveLength(1);
      expect(ops[0]?.type).toBe('rows.move');

      const applied = applyOpsAndRecalculate(doc, ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['p1', 'a', 'b', 'b1', 'p2']);
      expect(applied.value.doc.rows.find((r) => r.id === 'b')?.parentId).toBeNull();
      expect(applied.value.doc.rows.find((r) => r.id === 'b')?.collapsed).toBe(true);
      expect(applied.value.doc.rows.find((r) => r.id === 'b1')?.parentId).toBe('b');
    });

    it('adopts following siblings after existing children (preserving visual order) and expands if collapsed', () => {
      const doc = makeDoc({
        rows: [
          makeRow('p1', null, 'a0'),
          makeRow('a', 'p1', 'a0'),
          makeRow('b', 'p1', 'a1', { collapsed: true }),
          makeRow('b1', 'b', 'a0'),
          makeRow('c', 'p1', 'a2'),
          makeRow('d', 'p1', 'a3'),
          makeRow('p2', null, 'a1'),
        ],
      });

      const ops = buildOutdentRowsOps(doc, ['b']);
      expect(ops).toHaveLength(2);
      expect(ops[0]?.type).toBe('rows.move');
      expect(ops[1]).toEqual({ type: 'row.update', rowId: 'b', patch: { collapsed: false } });

      const applied = applyOpsAndRecalculate(doc, ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['p1', 'a', 'b', 'b1', 'c', 'd', 'p2']);
      expect(applied.value.doc.rows.find((r) => r.id === 'b')?.parentId).toBeNull();
      expect(applied.value.doc.rows.find((r) => r.id === 'b1')?.parentId).toBe('b');
      expect(applied.value.doc.rows.find((r) => r.id === 'c')?.parentId).toBe('b');
      expect(applied.value.doc.rows.find((r) => r.id === 'd')?.parentId).toBe('b');
      expect(applied.value.doc.rows.find((r) => r.id === 'b')?.collapsed).toBe(false);
    });

    it('processes multi-select outdent bottom-up for consecutive, non-consecutive, and mixed depths', () => {
      const consecutiveDoc = makeDoc({
        rows: [
          makeRow('p1', null, 'a0'),
          makeRow('a', 'p1', 'a0'),
          makeRow('b', 'p1', 'a1'),
          makeRow('c', 'p1', 'a2'),
          makeRow('d', 'p1', 'a3'),
        ],
      });
      const consOps = buildOutdentRowsOps(consecutiveDoc, ['b', 'c']);
      const consApplied = applyOpsAndRecalculate(consecutiveDoc, consOps);
      expect(consApplied.ok).toBe(true);
      if (!consApplied.ok) return;
      expect(consApplied.value.result.order).toEqual(['p1', 'a', 'b', 'c', 'd']);
      expect(consApplied.value.doc.rows.find((r) => r.id === 'b')?.parentId).toBeNull();
      expect(consApplied.value.doc.rows.find((r) => r.id === 'c')?.parentId).toBeNull();
      expect(consApplied.value.doc.rows.find((r) => r.id === 'd')?.parentId).toBe('c');

      const nonConsecDoc = makeDoc({
        rows: [
          makeRow('p1', null, 'a0'),
          makeRow('a', 'p1', 'a0'),
          makeRow('b', 'p1', 'a1'),
          makeRow('c', 'p1', 'a2'),
          makeRow('d', 'p1', 'a3'),
        ],
      });
      const nonConsOps = buildOutdentRowsOps(nonConsecDoc, ['a', 'c']);
      const nonConsApplied = applyOpsAndRecalculate(nonConsecDoc, nonConsOps);
      expect(nonConsApplied.ok).toBe(true);
      if (!nonConsApplied.ok) return;
      expect(nonConsApplied.value.result.order).toEqual(['p1', 'a', 'b', 'c', 'd']);
      expect(nonConsApplied.value.doc.rows.find((r) => r.id === 'a')?.parentId).toBeNull();
      expect(nonConsApplied.value.doc.rows.find((r) => r.id === 'b')?.parentId).toBe('a');
      expect(nonConsApplied.value.doc.rows.find((r) => r.id === 'c')?.parentId).toBeNull();
      expect(nonConsApplied.value.doc.rows.find((r) => r.id === 'd')?.parentId).toBe('c');

      const mixedDepthDoc = makeDoc({
        rows: [
          makeRow('p1', null, 'a0'),
          makeRow('a', 'p1', 'a0'),
          makeRow('a1', 'a', 'a0'),
          makeRow('b', 'p1', 'a1'),
        ],
      });
      const mixedOps = buildOutdentRowsOps(mixedDepthDoc, ['a1', 'b']);
      const mixedApplied = applyOpsAndRecalculate(mixedDepthDoc, mixedOps);
      expect(mixedApplied.ok).toBe(true);
      if (!mixedApplied.ok) return;
      expect(mixedApplied.value.result.order).toEqual(['p1', 'a', 'a1', 'b']);
      expect(mixedApplied.value.doc.rows.find((r) => r.id === 'a1')?.parentId).toBe('p1');
      expect(mixedApplied.value.doc.rows.find((r) => r.id === 'b')?.parentId).toBeNull();
    });

    it('rebalances degenerate duplicate grandparent positions with zero duplicate rowIds in rows.move', () => {
      const dupDoc = makeDoc({
        rows: [
          makeRow('p1', null, 'a0'),
          makeRow('a', 'p1', 'a0'),
          makeRow('b', 'p1', 'a1'),
          makeRow('c', 'p1', 'a2'),
          makeRow('d', 'p1', 'a3'),
          makeRow('p2', null, 'a0'),
        ],
      });

      const ops = buildOutdentRowsOps(dupDoc, ['b', 'c']);
      const moveOp = ops.find((op) => op.type === 'rows.move');
      expect(moveOp).toBeDefined();
      if (!moveOp || moveOp.type !== 'rows.move') return;

      const moveIds = moveOp.moves.map((m) => m.rowId);
      expect(new Set(moveIds).size).toBe(moveIds.length);

      const applied = applyOpsAndRecalculate(dupDoc, ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['p1', 'a', 'b', 'c', 'd', 'p2']);
      expect(applied.value.doc.rows.find((r) => r.id === 'b')?.parentId).toBeNull();
      expect(applied.value.doc.rows.find((r) => r.id === 'c')?.parentId).toBeNull();
      expect(applied.value.doc.rows.find((r) => r.id === 'd')?.parentId).toBe('c');
    });
  });

  describe('buildToggleCollapseOps, buildExpandAllOps & buildCollapseAllOps', () => {
    it('toggles a parent row and no-ops for leaves or missing rows', () => {
      const doc = makeDoc();

      expect(buildToggleCollapseOps(doc, 'missing')).toEqual([]);
      expect(buildToggleCollapseOps(doc, 'sub-1')).toEqual([]);
      expect(buildToggleCollapseOps(doc, 'sec-2')).toEqual([]);
      expect(buildToggleCollapseOps(doc, 'sec-1')).toEqual([
        { type: 'row.update', rowId: 'sec-1', patch: { collapsed: true } },
      ]);

      const collapsedDoc = makeDoc({
        rows: doc.rows.map((r) => (r.id === 'sec-1' ? { ...r, collapsed: true } : r)),
      });
      expect(buildToggleCollapseOps(collapsedDoc, 'sec-1')).toEqual([
        { type: 'row.update', rowId: 'sec-1', patch: { collapsed: false } },
      ]);
    });

    it('emits minimal expand-all / collapse-all ops only for parents whose state changes', () => {
      const mixedDoc = makeDoc({
        rows: [
          makeRow('sec-1', null, 'a0', { collapsed: false }),
          makeRow('task-1', 'sec-1', 'a0', { collapsed: true }),
          makeRow('sub-1', 'task-1', 'a0', { collapsed: false }),
          makeRow('sec-2', null, 'a1', { collapsed: false }),
        ],
      });

      expect(buildExpandAllOps(mixedDoc)).toEqual([
        { type: 'row.update', rowId: 'task-1', patch: { collapsed: false } },
      ]);
      expect(buildCollapseAllOps(mixedDoc)).toEqual([
        { type: 'row.update', rowId: 'sec-1', patch: { collapsed: true } },
      ]);

      const allExpandedDoc = makeDoc();
      expect(buildExpandAllOps(allExpandedDoc)).toEqual([]);

      const allCollapsedDoc = makeDoc({
        rows: allExpandedDoc.rows.map((r) =>
          r.id === 'sec-1' || r.id === 'task-1' ? { ...r, collapsed: true } : r,
        ),
      });
      expect(buildCollapseAllOps(allCollapsedDoc)).toEqual([]);

      const leafOnlyDoc = makeDoc({ rows: [makeRow('only', null, 'a0')] });
      expect(buildExpandAllOps(leafOnlyDoc)).toEqual([]);
      expect(buildCollapseAllOps(leafOnlyDoc)).toEqual([]);
    });
  });

  describe('resolveRowDropTarget', () => {
    const TODAY = '2026-12-08';

    it('drops at top, middle, and bottom while updating exactly one row (AC-GRID-03)', () => {
      const doc = makeDoc({
        rows: [
          makeRow('r1', null, 'a0'),
          makeRow('r2', null, 'a1'),
          makeRow('r3', null, 'a2'),
        ],
      });
      const visible = getVisibleRows(doc, { today: TODAY });

      // Move r3 to top (gapIndex 0).
      const toTop = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'r3',
        gapIndex: 0,
        desiredDepth: 0,
      });
      expect(toTop.status).toBe('valid');
      if (toTop.status !== 'valid') return;
      expect(toTop.ops).toHaveLength(1);
      expect(toTop.ops[0]?.type).toBe('rows.move');
      if (toTop.ops[0]?.type !== 'rows.move') return;
      expect(toTop.ops[0].moves).toHaveLength(1);
      const afterTop = applyOpsAndRecalculate(doc, toTop.ops);
      expect(afterTop.ok).toBe(true);
      if (!afterTop.ok) return;
      expect(afterTop.value.result.order).toEqual(['r3', 'r1', 'r2']);
      const topPatch = diffDocuments(doc, afterTop.value.doc);
      expect(topPatch.rows?.upserted.map((r) => r.id)).toEqual(['r3']);

      // Move r1 to middle (between r2 and r3 -> gapIndex 2).
      const toMiddle = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'r1',
        gapIndex: 2,
        desiredDepth: 0,
      });
      expect(toMiddle.status).toBe('valid');
      if (toMiddle.status !== 'valid') return;
      const afterMiddle = applyOpsAndRecalculate(doc, toMiddle.ops);
      expect(afterMiddle.ok).toBe(true);
      if (!afterMiddle.ok) return;
      expect(afterMiddle.value.result.order).toEqual(['r2', 'r1', 'r3']);
      expect(diffDocuments(doc, afterMiddle.value.doc).rows?.upserted.map((r) => r.id)).toEqual(['r1']);

      // Move r1 to bottom (gapIndex 3).
      const toBottom = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'r1',
        gapIndex: visible.length,
        desiredDepth: 0,
      });
      expect(toBottom.status).toBe('valid');
      if (toBottom.status !== 'valid') return;
      const afterBottom = applyOpsAndRecalculate(doc, toBottom.ops);
      expect(afterBottom.ok).toBe(true);
      if (!afterBottom.ok) return;
      expect(afterBottom.value.result.order).toEqual(['r2', 'r3', 'r1']);
    });

    it('clamps target depth to [depth(B), depth(A) + 1] and 0 at the top of the sheet', () => {
      const doc = makeDoc();
      // sec-1 (0), task-1 (1), sub-1 (2), task-2 (1), sec-2 (0)
      const visible = getVisibleRows(doc, { today: TODAY });

      // Top of sheet clamps desiredDepth > 0 down to 0.
      const topClamped = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'sec-2',
        gapIndex: 0,
        desiredDepth: 4,
      });
      expect(topClamped.targetDepth).toBe(0);
      expect(topClamped.targetParentId).toBeNull();

      // Gap between sub-1 (depth 2) and task-2 (depth 1): min=1, max=3.
      const minClamped = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'sec-2',
        gapIndex: 3,
        desiredDepth: 0,
      });
      expect(minClamped.targetDepth).toBe(1);
      expect(minClamped.targetParentId).toBe('sec-1');

      const maxClamped = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'sec-2',
        gapIndex: 3,
        desiredDepth: 9,
      });
      expect(maxClamped.targetDepth).toBe(3);
      expect(maxClamped.targetParentId).toBe('sub-1');
    });

    it('moves a parent row and its entire subtree with exactly one row write', () => {
      const doc = makeDoc({
        rows: [
          makeRow('p1', null, 'a0'),
          makeRow('c1', 'p1', 'a0'),
          makeRow('g1', 'c1', 'a0'),
          makeRow('p2', null, 'a1'),
          makeRow('p3', null, 'a2'),
        ],
      });
      const visible = getVisibleRows(doc, { today: TODAY });

      // Drop p1 after p3 (gapIndex 5) at depth 0.
      const res = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'p1',
        gapIndex: 5,
        desiredDepth: 0,
      });
      expect(res.status).toBe('valid');
      if (res.status !== 'valid') return;
      expect(res.ops).toHaveLength(1);
      expect(res.ops[0]?.type).toBe('rows.move');
      if (res.ops[0]?.type !== 'rows.move') return;
      expect(res.ops[0].moves).toHaveLength(1);

      const applied = applyOpsAndRecalculate(doc, res.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['p2', 'p3', 'p1', 'c1', 'g1']);
      expect(applied.value.doc.rows.find((r) => r.id === 'c1')?.parentId).toBe('p1');
      expect(applied.value.doc.rows.find((r) => r.id === 'g1')?.parentId).toBe('c1');
      expect(diffDocuments(doc, applied.value.doc).rows?.upserted.map((r) => r.id)).toEqual(['p1']);
    });

    it('inserts as first child of expanded parent and appends + expands collapsed parent', () => {
      const expandedDoc = makeDoc({
        rows: [
          makeRow('p1', null, 'a0', { collapsed: false }),
          makeRow('c1', 'p1', 'a0'),
          makeRow('p2', null, 'a1'),
        ],
      });
      const expandedVisible = getVisibleRows(expandedDoc, { today: TODAY });
      const intoExpanded = resolveRowDropTarget({
        doc: expandedDoc,
        visibleRows: expandedVisible,
        draggedRowId: 'p2',
        gapIndex: 1,
        desiredDepth: 1,
      });
      expect(intoExpanded.status).toBe('valid');
      if (intoExpanded.status !== 'valid') return;
      expect(intoExpanded.ops).toHaveLength(1);
      const afterExpanded = applyOpsAndRecalculate(expandedDoc, intoExpanded.ops);
      expect(afterExpanded.ok).toBe(true);
      if (!afterExpanded.ok) return;
      expect(afterExpanded.value.result.order).toEqual(['p1', 'p2', 'c1']);

      const collapsedDoc = makeDoc({
        rows: [
          makeRow('p1', null, 'a0', { collapsed: true }),
          makeRow('c1', 'p1', 'a0'),
          makeRow('p2', null, 'a1'),
        ],
      });
      const collapsedVisible = getVisibleRows(collapsedDoc, { today: TODAY });
      const intoCollapsed = resolveRowDropTarget({
        doc: collapsedDoc,
        visibleRows: collapsedVisible,
        draggedRowId: 'p2',
        gapIndex: 1,
        desiredDepth: 1,
      });
      expect(intoCollapsed.status).toBe('valid');
      if (intoCollapsed.status !== 'valid') return;
      expect(intoCollapsed.ops).toHaveLength(2);
      expect(intoCollapsed.ops[1]).toEqual({
        type: 'row.update',
        rowId: 'p1',
        patch: { collapsed: false },
      });
      const afterCollapsed = applyOpsAndRecalculate(collapsedDoc, intoCollapsed.ops);
      expect(afterCollapsed.ok).toBe(true);
      if (!afterCollapsed.ok) return;
      expect(afterCollapsed.value.result.order).toEqual(['p1', 'c1', 'p2']);
      expect(afterCollapsed.value.doc.rows.find((r) => r.id === 'p1')?.collapsed).toBe(false);
      expect(getVisibleRows(afterCollapsed.value.doc, { today: TODAY }).map((r) => r.rowId)).toEqual([
        'p1',
        'c1',
        'p2',
      ]);
    });

    it('expands a former-parent leaf that retains collapsed: true when dropping a child under it', () => {
      const doc = makeDoc({
        rows: [
          makeRow('former-parent', null, 'a0', { collapsed: true }),
          makeRow('other', null, 'a1'),
        ],
      });
      const visible = getVisibleRows(doc, { today: TODAY });
      const res = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'other',
        gapIndex: 1,
        desiredDepth: 1,
      });
      expect(res.status).toBe('valid');
      if (res.status !== 'valid') return;
      expect(res.ops).toHaveLength(2);
      expect(res.ops[1]).toEqual({
        type: 'row.update',
        rowId: 'former-parent',
        patch: { collapsed: false },
      });

      const applied = applyOpsAndRecalculate(doc, res.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.doc.rows.find((r) => r.id === 'former-parent')?.collapsed).toBe(false);
      expect(getVisibleRows(applied.value.doc, { today: TODAY }).map((r) => r.rowId)).toEqual([
        'former-parent',
        'other',
      ]);
    });

    it('detects true no-op drops before self, after self, and right after own visible subtree', () => {
      const doc = makeDoc();
      // sec-1 (0), task-1 (1), sub-1 (2), task-2 (1), sec-2 (0)
      const visible = getVisibleRows(doc, { today: TODAY });

      // Dropping sec-1 before itself (gap 0, depth 0).
      expect(
        resolveRowDropTarget({
          doc,
          visibleRows: visible,
          draggedRowId: 'sec-1',
          gapIndex: 0,
          desiredDepth: 0,
        }),
      ).toMatchObject({ status: 'noop', ops: [] });

      // Dropping sec-1 right after its own subtree at depth 0 (gap 4 -> between task-2 and sec-2).
      expect(
        resolveRowDropTarget({
          doc,
          visibleRows: visible,
          draggedRowId: 'sec-1',
          gapIndex: 4,
          desiredDepth: 0,
        }),
      ).toMatchObject({ status: 'noop', ops: [] });

      // Dropping task-2 right before or after itself (gap 3 or 4, depth 1).
      expect(
        resolveRowDropTarget({
          doc,
          visibleRows: visible,
          draggedRowId: 'task-2',
          gapIndex: 3,
          desiredDepth: 1,
        }),
      ).toMatchObject({ status: 'noop', ops: [] });
      expect(
        resolveRowDropTarget({
          doc,
          visibleRows: visible,
          draggedRowId: 'task-2',
          gapIndex: 4,
          desiredDepth: 1,
        }),
      ).toMatchObject({ status: 'noop', ops: [] });
    });

    it('rejects dropping a parent into itself or any descendant with CYCLE_HIERARCHY (AC-HIER-03)', () => {
      const doc = makeDoc();
      // sec-1 (0), task-1 (1), sub-1 (2), task-2 (1), sec-2 (0)
      const visible = getVisibleRows(doc, { today: TODAY });

      // Drop sec-1 as child of itself (gap 1, depth 1).
      const intoSelf = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'sec-1',
        gapIndex: 1,
        desiredDepth: 1,
      });
      expect(intoSelf.status).toBe('invalid');
      if (intoSelf.status === 'invalid') {
        expect(intoSelf.code).toBe('CYCLE_HIERARCHY');
      }

      // Drop sec-1 as child of task-1 (gap 2, depth 2).
      const intoChild = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'sec-1',
        gapIndex: 2,
        desiredDepth: 2,
      });
      expect(intoChild.status).toBe('invalid');
      if (intoChild.status === 'invalid') {
        expect(intoChild.code).toBe('CYCLE_HIERARCHY');
      }

      // Drop sec-1 as child of sub-1 (gap 3, depth 3).
      const intoGrandchild = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'sec-1',
        gapIndex: 3,
        desiredDepth: 3,
      });
      expect(intoGrandchild.status).toBe('invalid');
      if (intoGrandchild.status === 'invalid') {
        expect(intoGrandchild.code).toBe('CYCLE_HIERARCHY');
      }

      // Unknown dragged row returns UNKNOWN_ROW.
      const unknown = resolveRowDropTarget({
        doc,
        visibleRows: visible,
        draggedRowId: 'missing',
        gapIndex: 0,
        desiredDepth: 0,
      });
      expect(unknown.status).toBe('invalid');
      if (unknown.status === 'invalid') {
        expect(unknown.code).toBe('UNKNOWN_ROW');
      }
    });

    it('rebalances degenerate duplicate sibling keys with unique rowIds', () => {
      const dupDoc = makeDoc({
        rows: [
          makeRow('r1', null, 'a0'),
          makeRow('r2', null, 'a0'),
          makeRow('r3', null, 'a1'),
        ],
      });
      const visible = getVisibleRows(dupDoc, { today: TODAY });

      const res = resolveRowDropTarget({
        doc: dupDoc,
        visibleRows: visible,
        draggedRowId: 'r3',
        gapIndex: 1,
        desiredDepth: 0,
      });
      expect(res.status).toBe('valid');
      if (res.status !== 'valid') return;
      const moveOp = res.ops.find((op) => op.type === 'rows.move');
      expect(moveOp).toBeDefined();
      if (!moveOp || moveOp.type !== 'rows.move') return;
      const ids = moveOp.moves.map((m) => m.rowId);
      expect(new Set(ids).size).toBe(ids.length);

      const applied = applyOpsAndRecalculate(dupDoc, res.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.result.order).toEqual(['r1', 'r3', 'r2']);
    });

    it('matches canIndentRows/canOutdentRows results when given a pre-built TreeIndex', () => {
      const doc = makeDoc();
      const tree = buildDocumentTree(doc.rows);
      for (const rowId of ['sec-1', 'task-1', 'sub-1', 'task-2', 'sec-2']) {
        expect(canIndentRows(doc, [rowId], tree)).toBe(canIndentRows(doc, [rowId]));
        expect(canOutdentRows(doc, [rowId], tree)).toBe(canOutdentRows(doc, [rowId]));
      }
    });

    it('pre-populates cloned initialCells on buildInsertRowOps and keeps empty cells when omitted', () => {
      const doc = makeDoc();
      const tags = [TAG_A];
      const withCells = buildInsertRowOps(doc, {
        referenceRowId: null,
        placement: 'end',
        initialCells: { [COL_STATUS]: OPT_IN_PROG, [COL_TAGS]: tags },
      });
      expect(withCells).not.toBeNull();
      expect(withCells!.ops).toHaveLength(1);
      const insertOp = withCells!.ops[0]!;
      expect(insertOp.type).toBe('rows.insert');
      if (insertOp.type === 'rows.insert') {
        expect(insertOp.rows[0]!.cells).toEqual({
          [COL_STATUS]: OPT_IN_PROG,
          [COL_TAGS]: [TAG_A],
        });
        // Cloned array does not alias caller's input.
        tags.push(TAG_B);
        expect(insertOp.rows[0]!.cells[COL_TAGS]).toEqual([TAG_A]);
      }

      const empty = buildInsertRowOps(doc, { referenceRowId: null, placement: 'end' });
      expect(empty).not.toBeNull();
      if (empty!.ops[0]?.type === 'rows.insert') {
        expect(empty!.ops[0].rows[0]!.cells).toEqual({});
      }
    });
  });
});
