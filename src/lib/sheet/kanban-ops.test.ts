import { describe, expect, it } from 'vitest';
import { applyOpsAndRecalculate } from './apply-ops';
import type { FilterDefinition } from './conditions';
import { recalculateDocument } from './engine-adapter';
import { buildInverse } from './inverse-ops';
import {
  buildKanbanBoardModel,
  buildSetKanbanHideParentRowsOps,
  formatKanbanBreadcrumb,
  getKanbanCardDraggableId,
  getKanbanLaneDroppableId,
  getKanbanMoveTargets,
  planKanbanCardMove,
  resolveKanbanDropLaneOptionId,
} from './kanban-ops';
import type { Column, Id, Row, SheetDocument } from './types';
import { getVisibleRows } from './visible-rows';

const NOW = 1_700_000_000_000;
const SHEET_ID = 'sheet-kanban-1';
const COL_PRIMARY = 'col-title';
const COL_STATUS = 'col-status';
const COL_PRIORITY = 'col-priority';
const COL_END = 'col-end';
const COL_PCT = 'col-pct';
const COL_DUR = 'col-dur';
const COL_TAGS = 'col-tags';
const COL_HIDDEN_TAGS = 'col-hidden-tags';

const OPT_TODO = 'opt-todo';
const OPT_IN_PROG = 'opt-in-prog';
const OPT_DONE = 'opt-done';
const OPT_HIGH = 'opt-high';
const OPT_LOW = 'opt-low';
const TAG_FE = 'tag-fe';
const TAG_BE = 'tag-be';
const TAG_QA = 'tag-qa';
const TAG_UX = 'tag-ux';
const TAG_DOCS = 'tag-docs';
const TAG_HIDDEN = 'tag-hidden';

const TODAY = '2027-01-11';

function emptyFilter(overrides?: Partial<FilterDefinition>): FilterDefinition {
  return {
    search: '',
    match: 'ALL',
    conditions: [],
    sort: [],
    ...overrides,
  };
}

function makeDoc(options?: {
  rows?: Row[];
  autoStatusRollupEnabled?: boolean;
  kanbanGroupByColId?: Id | null;
  kanbanHideParentRows?: boolean;
  kanbanAutoCompleteOnDone?: boolean;
  percentCompleteColId?: Id | null;
  percentColumnType?: 'PROGRESS' | 'NUMBER_PERCENT';
  doneOptionIds?: Id[];
  endDateColId?: Id | null;
  statusColId?: Id | null;
}): SheetDocument {
  const pctCol: Column =
    options?.percentColumnType === 'NUMBER_PERCENT'
      ? {
          id: COL_PCT,
          sheetId: SHEET_ID,
          name: 'Completion %',
          type: 'NUMBER',
          config: { format: 'PERCENT', decimals: 0, currencyCode: 'USD' },
          position: 'a4',
          width: 120,
          hidden: false,
          createdAt: NOW,
          updatedAt: NOW,
        }
      : {
          id: COL_PCT,
          sheetId: SHEET_ID,
          name: '% Complete',
          type: 'PROGRESS',
          config: {},
          position: 'a4',
          width: 120,
          hidden: false,
          createdAt: NOW,
          updatedAt: NOW,
        };

  const columns: Column[] = [
    {
      id: COL_PRIMARY,
      sheetId: SHEET_ID,
      name: 'Task',
      type: 'TEXT',
      config: {},
      position: 'a0',
      width: 240,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: COL_STATUS,
      sheetId: SHEET_ID,
      name: 'Status',
      type: 'SINGLE_SELECT',
      config: {
        options: [
          { id: OPT_TODO, label: 'Not Started', color: 'gray' },
          { id: OPT_IN_PROG, label: 'In Progress', color: 'blue' },
          { id: OPT_DONE, label: 'Done', color: 'green' },
        ],
      },
      position: 'a1',
      width: 140,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: COL_PRIORITY,
      sheetId: SHEET_ID,
      name: 'Priority',
      type: 'SINGLE_SELECT',
      config: {
        options: [
          { id: OPT_HIGH, label: 'High', color: 'red' },
          { id: OPT_LOW, label: 'Low', color: 'gray' },
        ],
      },
      position: 'a2',
      width: 120,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: COL_END,
      sheetId: SHEET_ID,
      name: 'Due Date',
      type: 'DATE',
      config: {},
      position: 'a3',
      width: 120,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    pctCol,
    {
      id: COL_DUR,
      sheetId: SHEET_ID,
      name: 'Duration',
      type: 'DURATION',
      config: {},
      position: 'a5',
      width: 90,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: COL_TAGS,
      sheetId: SHEET_ID,
      name: 'Tags',
      type: 'MULTI_SELECT',
      config: {
        options: [
          { id: TAG_FE, label: 'Frontend', color: 'blue' },
          { id: TAG_BE, label: 'Backend', color: 'indigo' },
          { id: TAG_QA, label: 'QA', color: 'amber' },
          { id: TAG_UX, label: 'UX', color: 'pink' },
          { id: TAG_DOCS, label: 'Docs', color: 'teal' },
        ],
      },
      position: 'a6',
      width: 180,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: COL_HIDDEN_TAGS,
      sheetId: SHEET_ID,
      name: 'Internal Tags',
      type: 'MULTI_SELECT',
      config: {
        options: [{ id: TAG_HIDDEN, label: 'Secret', color: 'gray' }],
      },
      position: 'a7',
      width: 140,
      hidden: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];

  const rows: Row[] = options?.rows ?? [
    {
      id: 'r-parent',
      sheetId: SHEET_ID,
      parentId: null,
      position: 'a0',
      cells: {
        [COL_PRIMARY]: 'Phase 1',
        [COL_STATUS]: OPT_IN_PROG,
        [COL_PRIORITY]: OPT_HIGH,
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'r-leaf-1',
      sheetId: SHEET_ID,
      parentId: 'r-parent',
      position: 'a0',
      cells: {
        [COL_PRIMARY]: 'Wireframes',
        [COL_STATUS]: OPT_IN_PROG,
        [COL_PRIORITY]: OPT_HIGH,
        [COL_END]: '2027-01-15',
        [COL_PCT]: 50,
        [COL_DUR]: 2,
        [COL_TAGS]: [TAG_UX, TAG_FE, TAG_BE, TAG_QA, TAG_DOCS],
        [COL_HIDDEN_TAGS]: [TAG_HIDDEN],
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'r-leaf-2',
      sheetId: SHEET_ID,
      parentId: 'r-parent',
      position: 'a1',
      cells: {
        [COL_PRIMARY]: 'Spec review',
        [COL_STATUS]: OPT_DONE,
        [COL_PRIORITY]: OPT_LOW,
        [COL_PCT]: 100,
        [COL_DUR]: 2,
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'r-orphan',
      sheetId: SHEET_ID,
      parentId: null,
      position: 'a1',
      cells: {
        [COL_PRIMARY]: 'Unassigned card',
        [COL_STATUS]: 'opt-deleted-orphan',
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];

  const statusColId = options?.statusColId !== undefined ? options.statusColId : COL_STATUS;
  const autoStatus = options?.autoStatusRollupEnabled ?? true;

  return {
    sheet: {
      id: SHEET_ID,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Board',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: autoStatus,
      dueSoonDays: 2,
      createdAt: NOW,
      updatedAt: NOW,
    },
    viewConfig: {
      sheetId: SHEET_ID,
      primaryColId: COL_PRIMARY,
      startDateColId: null,
      endDateColId: options?.endDateColId !== undefined ? options.endDateColId : COL_END,
      durationColId: COL_DUR,
      percentCompleteColId:
        options?.percentCompleteColId !== undefined ? options.percentCompleteColId : COL_PCT,
      predecessorColId: null,
      statusColId,
      kanbanGroupByColId:
        options?.kanbanGroupByColId !== undefined ? options.kanbanGroupByColId : COL_STATUS,
      doneOptionIds: options?.doneOptionIds ?? [OPT_DONE],
      statusNotStartedOptionId: OPT_TODO,
      statusInProgressOptionId: OPT_IN_PROG,
      statusDoneOptionId: OPT_DONE,
      activeView: 'KANBAN',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: options?.kanbanAutoCompleteOnDone ?? true,
      kanbanHideParentRows: options?.kanbanHideParentRows ?? true,
      gridPaneWidth: 640,
      activeSavedFilterId: null,
      updatedAt: NOW,
    },
    columns,
    rows,
    dependencies: [],
  };
}

function recalc(doc: SheetDocument) {
  const outcome = recalculateDocument(doc);
  if (!outcome.ok) {
    throw new Error(`recalculate failed: ${outcome.error.message}`);
  }
  return outcome.value;
}

describe('kanban-ops', () => {
  it('builds lanes in option order plus trailing "No value" lane and routes orphaned IDs there', () => {
    const raw = makeDoc();
    const { doc, result } = recalc(raw);
    const visible = getVisibleRows(doc, { today: TODAY, ignoreCollapse: true });
    const model = buildKanbanBoardModel(doc, result, visible);

    expect(model.lanes.map((l) => l.title)).toEqual([
      'Not Started',
      'In Progress',
      'Done',
      'No value',
    ]);
    expect(model.lanes.map((l) => l.isDone)).toEqual([false, false, true, false]);
    expect(model.lanes.map((l) => l.droppableId)).toEqual([
      getKanbanLaneDroppableId(OPT_TODO),
      getKanbanLaneDroppableId(OPT_IN_PROG),
      getKanbanLaneDroppableId(OPT_DONE),
      getKanbanLaneDroppableId(null),
    ]);
    expect(model.hiddenParentCount).toBe(1);
    expect(model.totalCards).toBe(3);

    expect(model.lanes[1]!.cards.map((c) => c.rowId)).toEqual(['r-leaf-1']);
    expect(model.lanes[2]!.cards.map((c) => c.rowId)).toEqual(['r-leaf-2']);
    expect(model.lanes[3]!.cards.map((c) => c.rowId)).toEqual(['r-orphan']);
    expect(model.cardLaneByRowId.get('r-orphan')).toBeNull();

    // Visible MULTI_SELECT tags are resolved in option order; hidden columns are omitted.
    const leaf1 = model.cardByRowId.get('r-leaf-1')!;
    expect(leaf1.tags.map((t) => t.id)).toEqual([TAG_FE, TAG_BE, TAG_QA, TAG_UX, TAG_DOCS]);
    expect(leaf1.endDate).toBe('2027-01-15');
    expect(leaf1.percentComplete).toBe(50);
    expect(leaf1.breadcrumb).toBe('Phase 1');
  });

  it('handles unmapped kanbanGroupByColId gracefully with an empty model', () => {
    const { doc, result } = recalc(makeDoc({ kanbanGroupByColId: null }));
    const visible = getVisibleRows(doc, { today: TODAY, ignoreCollapse: true });
    const model = buildKanbanBoardModel(doc, result, visible);

    expect(model.groupByColumn).toBeNull();
    expect(model.lanes).toEqual([]);
    expect(model.totalCards).toBe(0);
    expect(model.hiddenParentCount).toBe(0);
  });

  it('AC-KAN-02: respects kanbanHideParentRows and computes parent lock across rollup/group combinations', () => {
    // 1) Hidden by default
    const hiddenSetup = recalc(makeDoc({ kanbanHideParentRows: true, autoStatusRollupEnabled: true }));
    const hiddenModel = buildKanbanBoardModel(
      hiddenSetup.doc,
      hiddenSetup.result,
      getVisibleRows(hiddenSetup.doc, { today: TODAY, ignoreCollapse: true }),
    );
    expect(hiddenModel.cardByRowId.has('r-parent')).toBe(false);
    expect(hiddenModel.hiddenParentCount).toBe(1);

    // 2) Auto-Status Rollup ON + grouped by statusColId => locked (both with result and result === null)
    const lockedSetup = recalc(
      makeDoc({
        kanbanHideParentRows: false,
        autoStatusRollupEnabled: true,
        kanbanGroupByColId: COL_STATUS,
      }),
    );
    const lockedVisible = getVisibleRows(lockedSetup.doc, { today: TODAY, ignoreCollapse: true });
    const lockedWithResult = buildKanbanBoardModel(lockedSetup.doc, lockedSetup.result, lockedVisible);
    const lockedWithoutResult = buildKanbanBoardModel(lockedSetup.doc, null, lockedVisible);

    expect(lockedWithResult.cardByRowId.get('r-parent')?.isParent).toBe(true);
    expect(lockedWithResult.cardByRowId.get('r-parent')?.isLocked).toBe(true);
    expect(lockedWithResult.cardByRowId.get('r-parent')?.percentComplete).toBe(75);
    expect(lockedWithoutResult.cardByRowId.get('r-parent')?.isLocked).toBe(true);

    // 3) Auto-Status Rollup OFF + grouped by statusColId => unlocked
    const rollupOffSetup = recalc(
      makeDoc({
        kanbanHideParentRows: false,
        autoStatusRollupEnabled: false,
        kanbanGroupByColId: COL_STATUS,
      }),
    );
    const rollupOffModel = buildKanbanBoardModel(
      rollupOffSetup.doc,
      rollupOffSetup.result,
      getVisibleRows(rollupOffSetup.doc, { today: TODAY, ignoreCollapse: true }),
    );
    expect(rollupOffModel.cardByRowId.get('r-parent')?.isParent).toBe(true);
    expect(rollupOffModel.cardByRowId.get('r-parent')?.isLocked).toBe(false);

    // 4) Auto-Status Rollup ON + grouped by a different SINGLE_SELECT column => unlocked
    const otherColSetup = recalc(
      makeDoc({
        kanbanHideParentRows: false,
        autoStatusRollupEnabled: true,
        kanbanGroupByColId: COL_PRIORITY,
      }),
    );
    const otherColModel = buildKanbanBoardModel(
      otherColSetup.doc,
      otherColSetup.result,
      getVisibleRows(otherColSetup.doc, { today: TODAY, ignoreCollapse: true }),
    );
    expect(otherColModel.cardByRowId.get('r-parent')?.isParent).toBe(true);
    expect(otherColModel.cardByRowId.get('r-parent')?.isLocked).toBe(false);
  });

  it('formats ancestor breadcrumbs up to the last 2 levels with full path preserved', () => {
    expect(formatKanbanBreadcrumb([])).toBeNull();
    expect(formatKanbanBreadcrumb(['Phase 1'])).toBe('Phase 1');
    expect(formatKanbanBreadcrumb(['Phase 1', 'Subphase'])).toBe('Phase 1 › Subphase');
    expect(formatKanbanBreadcrumb(['Phase 1', 'Subphase', 'Group'])).toBe('… › Subphase › Group');

    const deepRows: Row[] = [
      {
        id: 'd0',
        sheetId: SHEET_ID,
        parentId: null,
        position: 'a0',
        cells: { [COL_PRIMARY]: 'Root' },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'd1',
        sheetId: SHEET_ID,
        parentId: 'd0',
        position: 'a0',
        cells: { [COL_PRIMARY]: 'Phase 1' },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'd2',
        sheetId: SHEET_ID,
        parentId: 'd1',
        position: 'a0',
        cells: { [COL_PRIMARY]: 'Group A' },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'd3',
        sheetId: SHEET_ID,
        parentId: 'd2',
        position: 'a0',
        cells: { [COL_PRIMARY]: 'Leaf task', [COL_STATUS]: OPT_TODO },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];
    const { doc, result } = recalc(makeDoc({ rows: deepRows, kanbanHideParentRows: false }));
    const model = buildKanbanBoardModel(
      doc,
      result,
      getVisibleRows(doc, { today: TODAY, ignoreCollapse: true }),
    );
    expect(model.cardByRowId.get('d0')?.breadcrumb).toBeNull();
    expect(model.cardByRowId.get('d1')?.breadcrumb).toBe('Root');
    expect(model.cardByRowId.get('d2')?.breadcrumb).toBe('Root › Phase 1');
    expect(model.cardByRowId.get('d3')?.breadcrumb).toBe('… › Phase 1 › Group A');
    expect(model.cardByRowId.get('d3')?.breadcrumbFull).toBe('Root › Phase 1 › Group A');
  });

  it('ignores collapsed parents and excludes non-matching isContext ancestors under search/filter', () => {
    const rows: Row[] = [
      {
        id: 'p-collapsed',
        sheetId: SHEET_ID,
        parentId: null,
        position: 'a0',
        cells: { [COL_PRIMARY]: 'Collapsed Section', [COL_STATUS]: OPT_TODO },
        notes: '',
        links: [],
        collapsed: true,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'c-match',
        sheetId: SHEET_ID,
        parentId: 'p-collapsed',
        position: 'a0',
        cells: { [COL_PRIMARY]: 'Alpha Task', [COL_STATUS]: OPT_IN_PROG },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'c-other',
        sheetId: SHEET_ID,
        parentId: 'p-collapsed',
        position: 'a1',
        cells: { [COL_PRIMARY]: 'Beta Task', [COL_STATUS]: OPT_TODO },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ];

    const { doc, result } = recalc(makeDoc({ rows, kanbanHideParentRows: false }));

    // Without filter: ignoreCollapse surfaces children even though parent is collapsed.
    const unfilteredVisible = getVisibleRows(doc, { today: TODAY, ignoreCollapse: true });
    const unfilteredModel = buildKanbanBoardModel(doc, result, unfilteredVisible);
    expect(unfilteredModel.cardByRowId.has('c-match')).toBe(true);
    expect(unfilteredModel.cardByRowId.has('c-other')).toBe(true);

    // With search: parent is included by getVisibleRows as isContext, so Kanban omits it while keeping breadcrumb.
    const filteredVisible = getVisibleRows(doc, {
      filter: emptyFilter({ search: 'alpha' }),
      today: TODAY,
      ignoreCollapse: true,
    });
    expect(filteredVisible.find((v) => v.rowId === 'p-collapsed')?.isContext).toBe(true);
    const filteredModel = buildKanbanBoardModel(doc, result, filteredVisible);
    expect(filteredModel.totalCards).toBe(1);
    expect(filteredModel.cardByRowId.has('p-collapsed')).toBe(false);
    expect(filteredModel.cardByRowId.get('c-match')?.breadcrumb).toBe('Collapsed Section');
  });

  it('resolves lane and card droppable target IDs accurately', () => {
    const cardLane = new Map<Id, Id | null>([
      ['r-1', OPT_IN_PROG],
      ['r-2', null],
    ]);
    expect(resolveKanbanDropLaneOptionId(getKanbanLaneDroppableId(OPT_DONE), cardLane)).toEqual({
      matched: true,
      optionId: OPT_DONE,
    });
    expect(resolveKanbanDropLaneOptionId(getKanbanLaneDroppableId(null), cardLane)).toEqual({
      matched: true,
      optionId: null,
    });
    expect(resolveKanbanDropLaneOptionId(getKanbanCardDraggableId('r-1'), cardLane)).toEqual({
      matched: true,
      optionId: OPT_IN_PROG,
    });
    expect(resolveKanbanDropLaneOptionId(getKanbanCardDraggableId('r-2'), cardLane)).toEqual({
      matched: true,
      optionId: null,
    });
    expect(resolveKanbanDropLaneOptionId('card:missing', cardLane)).toEqual({ matched: false });
    expect(resolveKanbanDropLaneOptionId('lane:opt:', cardLane)).toEqual({ matched: false });
    expect(resolveKanbanDropLaneOptionId('unknown', cardLane)).toEqual({ matched: false });
  });

  it('AC-KAN-01: moves leaf into Done with auto-complete, rolls up parent, and undoes in one step', () => {
    const { doc: before, result } = recalc(makeDoc());
    const plan = planKanbanCardMove({
      doc: before,
      result,
      rowId: 'r-leaf-1',
      targetOptionId: OPT_DONE,
    });

    expect(plan.status).toBe('valid');
    if (plan.status !== 'valid') return;
    expect(plan.autoCompleted).toBe(true);
    expect(plan.label).toBe('Move "Wireframes" to Done');
    expect(plan.ops).toEqual([
      { type: 'cell.set', rowId: 'r-leaf-1', columnId: COL_STATUS, value: OPT_DONE },
      { type: 'cell.set', rowId: 'r-leaf-1', columnId: COL_PCT, value: 100 },
    ]);

    const applied = applyOpsAndRecalculate(before, plan.ops);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const after = applied.value.doc;

    const afterLeaf = after.rows.find((r) => r.id === 'r-leaf-1')!;
    const afterParent = after.rows.find((r) => r.id === 'r-parent')!;
    expect(afterLeaf.cells[COL_STATUS]).toBe(OPT_DONE);
    expect(afterLeaf.cells[COL_PCT]).toBe(100);
    expect(afterParent.cells[COL_PCT]).toBe(100);
    expect(afterParent.cells[COL_STATUS]).toBe(OPT_DONE);

    const inverse = buildInverse(before, after, plan.ops);
    const undone = applyOpsAndRecalculate(after, inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;

    const restoredLeaf = undone.value.doc.rows.find((r) => r.id === 'r-leaf-1')!;
    const restoredParent = undone.value.doc.rows.find((r) => r.id === 'r-parent')!;
    expect(restoredLeaf.cells[COL_STATUS]).toBe(OPT_IN_PROG);
    expect(restoredLeaf.cells[COL_PCT]).toBe(50);
    expect(restoredParent.cells[COL_PCT]).toBe(75);
    expect(restoredParent.cells[COL_STATUS]).toBe(OPT_IN_PROG);
  });

  it('auto-completes leaf to 100 when percentCompleteColId is mapped to a NUMBER (PERCENT) column', () => {
    const { doc, result } = recalc(makeDoc({ percentColumnType: 'NUMBER_PERCENT' }));
    const visible = getVisibleRows(doc, { today: TODAY, ignoreCollapse: true });
    const model = buildKanbanBoardModel(doc, result, visible);
    expect(model.cardByRowId.get('r-leaf-1')?.percentComplete).toBe(50);

    const plan = planKanbanCardMove({
      doc,
      result,
      rowId: 'r-leaf-1',
      targetOptionId: OPT_DONE,
    });
    expect(plan.status).toBe('valid');
    if (plan.status !== 'valid') return;
    expect(plan.autoCompleted).toBe(true);
    expect(plan.ops).toEqual([
      { type: 'cell.set', rowId: 'r-leaf-1', columnId: COL_STATUS, value: OPT_DONE },
      { type: 'cell.set', rowId: 'r-leaf-1', columnId: COL_PCT, value: 100 },
    ]);

    const applied = applyOpsAndRecalculate(doc, plan.ops);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.value.doc.rows.find((r) => r.id === 'r-leaf-1')?.cells[COL_PCT]).toBe(100);
    expect(applied.value.doc.rows.find((r) => r.id === 'r-parent')?.cells[COL_PCT]).toBe(100);
  });

  it('does not alter % Complete when moving out of Done, with auto-complete OFF, unmapped %, or already 100', () => {
    const { doc, result } = recalc(makeDoc());

    const outOfDone = planKanbanCardMove({
      doc,
      result,
      rowId: 'r-leaf-2',
      targetOptionId: OPT_IN_PROG,
    });
    expect(outOfDone.status).toBe('valid');
    if (outOfDone.status === 'valid') {
      expect(outOfDone.autoCompleted).toBe(false);
      expect(outOfDone.ops).toEqual([
        { type: 'cell.set', rowId: 'r-leaf-2', columnId: COL_STATUS, value: OPT_IN_PROG },
      ]);
    }

    const autoOffSetup = recalc(makeDoc({ kanbanAutoCompleteOnDone: false }));
    const autoOff = planKanbanCardMove({
      doc: autoOffSetup.doc,
      result: autoOffSetup.result,
      rowId: 'r-leaf-1',
      targetOptionId: OPT_DONE,
    });
    expect(autoOff.status).toBe('valid');
    if (autoOff.status === 'valid') {
      expect(autoOff.autoCompleted).toBe(false);
      expect(autoOff.ops).toEqual([
        { type: 'cell.set', rowId: 'r-leaf-1', columnId: COL_STATUS, value: OPT_DONE },
      ]);
    }

    const unmappedPctSetup = recalc(makeDoc({ percentCompleteColId: null }));
    const unmappedPct = planKanbanCardMove({
      doc: unmappedPctSetup.doc,
      result: unmappedPctSetup.result,
      rowId: 'r-leaf-1',
      targetOptionId: OPT_DONE,
    });
    expect(unmappedPct.status).toBe('valid');
    if (unmappedPct.status === 'valid') {
      expect(unmappedPct.autoCompleted).toBe(false);
      expect(unmappedPct.ops).toHaveLength(1);
    }

    const already100Rows = doc.rows.map((r) =>
      r.id === 'r-leaf-1' ? { ...r, cells: { ...r.cells, [COL_PCT]: 100 } } : r,
    );
    const already100Setup = recalc(makeDoc({ rows: already100Rows }));
    const already100 = planKanbanCardMove({
      doc: already100Setup.doc,
      result: already100Setup.result,
      rowId: 'r-leaf-1',
      targetOptionId: OPT_DONE,
    });
    expect(already100.status).toBe('valid');
    if (already100.status === 'valid') {
      expect(already100.autoCompleted).toBe(false);
      expect(already100.ops).toHaveLength(1);
    }
  });

  it('blocks locked parent moves, allows unlocked parent moves without % Complete, and guards no-ops', () => {
    const lockedSetup = recalc(makeDoc({ autoStatusRollupEnabled: true }));
    expect(
      planKanbanCardMove({
        doc: lockedSetup.doc,
        result: lockedSetup.result,
        rowId: 'r-parent',
        targetOptionId: OPT_DONE,
      }),
    ).toMatchObject({ status: 'blocked', reason: 'locked' });

    const unlockedSetup = recalc(makeDoc({ autoStatusRollupEnabled: false }));
    const unlockedParentMove = planKanbanCardMove({
      doc: unlockedSetup.doc,
      result: unlockedSetup.result,
      rowId: 'r-parent',
      targetOptionId: OPT_DONE,
    });
    expect(unlockedParentMove.status).toBe('valid');
    if (unlockedParentMove.status === 'valid') {
      expect(unlockedParentMove.autoCompleted).toBe(false);
      expect(unlockedParentMove.ops).toEqual([
        { type: 'cell.set', rowId: 'r-parent', columnId: COL_STATUS, value: OPT_DONE },
      ]);
    }

    // Same-lane drop is a no-op.
    expect(
      planKanbanCardMove({
        doc: lockedSetup.doc,
        result: lockedSetup.result,
        rowId: 'r-leaf-1',
        targetOptionId: OPT_IN_PROG,
      }),
    ).toEqual({ status: 'noop' });

    // Clearing an orphaned option ID to "No value" is NOT a no-op so users can normalize stale data.
    const normalizeOrphan = planKanbanCardMove({
      doc: lockedSetup.doc,
      result: lockedSetup.result,
      rowId: 'r-orphan',
      targetOptionId: null,
    });
    expect(normalizeOrphan.status).toBe('valid');
    if (normalizeOrphan.status === 'valid') {
      expect(normalizeOrphan.ops).toEqual([
        { type: 'cell.set', rowId: 'r-orphan', columnId: COL_STATUS, value: null },
      ]);
    }
  });

  it('buildSetKanbanHideParentRowsOps emits viewConfig.update and skips no-ops', () => {
    const doc = makeDoc({ kanbanHideParentRows: true });
    expect(buildSetKanbanHideParentRowsOps(doc, true)).toEqual([]);
    expect(buildSetKanbanHideParentRowsOps(doc, false)).toEqual([
      { type: 'viewConfig.update', patch: { kanbanHideParentRows: false } },
    ]);
  });

  it('getKanbanMoveTargets lists all lanes incl. No value and flags isCurrent and willAutoComplete', () => {
    const { doc, result } = recalc(
      makeDoc({
        kanbanHideParentRows: false,
        autoStatusRollupEnabled: true,
        kanbanAutoCompleteOnDone: true,
      }),
    );
    const board = buildKanbanBoardModel(
      doc,
      result,
      getVisibleRows(doc, { today: TODAY, ignoreCollapse: true }),
    );
    const leafCard = board.cardByRowId.get('r-leaf-1')!; // In Progress, 50%
    const doneCard = board.cardByRowId.get('r-leaf-2')!; // Done, 100%
    const parentCard = board.cardByRowId.get('r-parent')!; // Parent, locked

    const leafTargets = getKanbanMoveTargets({
      lanes: board.lanes,
      card: leafCard,
      autoCompleteOnDone: true,
      hasPercentMapping: true,
    });
    expect(leafTargets.map((t) => t.title)).toEqual(['Not Started', 'In Progress', 'Done', 'No value']);
    expect(leafTargets.find((t) => t.optionId === OPT_IN_PROG)?.isCurrent).toBe(true);
    expect(leafTargets.find((t) => t.optionId === OPT_DONE)?.willAutoComplete).toBe(true);
    expect(leafTargets.find((t) => t.optionId === OPT_TODO)?.willAutoComplete).toBe(false);
    expect(leafTargets.find((t) => t.optionId === null)?.willAutoComplete).toBe(false);

    // Disabled auto-complete or missing percent mapping suppresses → 100% hint.
    expect(
      getKanbanMoveTargets({
        lanes: board.lanes,
        card: leafCard,
        autoCompleteOnDone: false,
        hasPercentMapping: true,
      }).some((t) => t.willAutoComplete),
    ).toBe(false);
    expect(
      getKanbanMoveTargets({
        lanes: board.lanes,
        card: leafCard,
        autoCompleteOnDone: true,
        hasPercentMapping: false,
      }).some((t) => t.willAutoComplete),
    ).toBe(false);

    // Already-100% or parent/locked cards never show auto-complete.
    expect(
      getKanbanMoveTargets({
        lanes: board.lanes,
        card: doneCard,
        autoCompleteOnDone: true,
        hasPercentMapping: true,
      }).some((t) => t.willAutoComplete),
    ).toBe(false);
    expect(
      getKanbanMoveTargets({
        lanes: board.lanes,
        card: parentCard,
        autoCompleteOnDone: true,
        hasPercentMapping: true,
      }).some((t) => t.willAutoComplete),
    ).toBe(false);
  });
});
