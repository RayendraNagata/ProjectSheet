import { describe, expect, it } from 'vitest';
import { applyOpsAndRecalculate } from './apply-ops';
import { buildInverse } from './inverse-ops';
import { getViewGatingState } from './sheet-settings-ops';
import { COLOR_TOKENS, type Column, type SheetBundle } from './types';
import { buildScaffoldViewColumnsOps, getViewScaffoldPlan } from './view-scaffold';

const SHEET_ID = 'sheet-blank';
const PRIMARY_COL = 'col-name';
const ROW_1 = 'row-1';

function makeBlankBundle(overrides?: {
  extraColumns?: Column[];
  viewConfig?: Partial<SheetBundle['viewConfig']>;
}): SheetBundle {
  const now = 1_700_000_000_000;
  return {
    sheet: {
      id: SHEET_ID,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Blank Sheet',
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
      primaryColId: PRIMARY_COL,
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
      activeSavedFilterId: null,
      updatedAt: now,
      ...overrides?.viewConfig,
    },
    columns: [
      {
        id: PRIMARY_COL,
        sheetId: SHEET_ID,
        name: 'Name',
        type: 'TEXT',
        config: {},
        position: 'a0',
        width: 260,
        hidden: false,
        createdAt: now,
        updatedAt: now,
      },
      ...(overrides?.extraColumns ?? []),
    ],
    rows: [
      {
        id: ROW_1,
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
    ],
    dependencies: [],
    savedFilters: [],
    conditionalRules: [],
  };
}

function makeTextCol(id: string, name: string, position: string): Column {
  return {
    id,
    sheetId: SHEET_ID,
    name,
    type: 'TEXT',
    config: {},
    position,
    width: 140,
    hidden: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

function makeDateCol(id: string, name: string, position: string): Column {
  return {
    id,
    sheetId: SHEET_ID,
    name,
    type: 'DATE',
    config: {},
    position,
    width: 120,
    hidden: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

function makeSelectCol(
  id: string,
  name: string,
  position: string,
  options: { id: string; label: string; color: (typeof COLOR_TOKENS)[number] }[],
): Column {
  return {
    id,
    sheetId: SHEET_ID,
    name,
    type: 'SINGLE_SELECT',
    config: { options },
    position,
    width: 140,
    hidden: false,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

function createIdGenerator() {
  let seq = 0;
  return () => `id-${++seq}`;
}

describe('view-scaffold', () => {
  describe('getViewScaffoldPlan', () => {
    it('reports eligible existing column availability for Gantt and Kanban', () => {
      const blank = makeBlankBundle();
      expect(getViewScaffoldPlan(blank, 'GANTT')).toEqual({
        needed: true,
        activeView: 'GANTT',
        hasEligibleExistingColumns: false,
        plannedColumnNames: ['Start Date', 'End Date'],
        ctaLabel: 'Create & map Start Date & End Date',
      });
      expect(getViewScaffoldPlan(blank, 'KANBAN')).toEqual({
        needed: true,
        activeView: 'KANBAN',
        hasEligibleExistingColumns: false,
        plannedColumnNames: ['Status'],
        ctaLabel: 'Create & map Status column',
      });

      const withOneDate = makeBlankBundle({
        extraColumns: [makeDateCol('d1', 'Begin', 'a1')],
      });
      const planOneDate = getViewScaffoldPlan(withOneDate, 'GANTT');
      expect(planOneDate.needed && planOneDate.hasEligibleExistingColumns).toBe(false);

      const withTwoDates = makeBlankBundle({
        extraColumns: [makeDateCol('d1', 'Begin', 'a1'), makeDateCol('d2', 'Finish', 'a2')],
      });
      const planTwoDates = getViewScaffoldPlan(withTwoDates, 'GANTT');
      expect(planTwoDates.needed && planTwoDates.hasEligibleExistingColumns).toBe(true);

      const withStartMappedAndOneFreeDate = makeBlankBundle({
        extraColumns: [makeDateCol('d1', 'Begin', 'a1'), makeDateCol('d2', 'Finish', 'a2')],
        viewConfig: { startDateColId: 'd1' },
      });
      expect(getViewScaffoldPlan(withStartMappedAndOneFreeDate, 'GANTT')).toEqual({
        needed: true,
        activeView: 'GANTT',
        hasEligibleExistingColumns: true,
        plannedColumnNames: ['End Date'],
        ctaLabel: 'Create & map End Date column',
      });

      const withSelect = makeBlankBundle({
        extraColumns: [makeSelectCol('s1', 'Stage', 'a1', [{ id: 'o1', label: 'Todo', color: 'gray' }])],
      });
      const kanbanPlan = getViewScaffoldPlan(withSelect, 'KANBAN');
      expect(kanbanPlan.needed && kanbanPlan.hasEligibleExistingColumns).toBe(true);
    });

    it('returns needed: false when the view is already mapped', () => {
      const mapped = makeBlankBundle({
        extraColumns: [
          makeDateCol('d1', 'Start', 'a1'),
          makeDateCol('d2', 'End', 'a2'),
          makeSelectCol('s1', 'Stage', 'a3', []),
        ],
        viewConfig: { startDateColId: 'd1', endDateColId: 'd2', kanbanGroupByColId: 's1' },
      });
      expect(getViewScaffoldPlan(mapped, 'GANTT')).toEqual({ needed: false });
      expect(getViewScaffoldPlan(mapped, 'KANBAN')).toEqual({ needed: false });
    });
  });

  describe('buildScaffoldViewColumnsOps', () => {
    it('scaffolds Start Date & End Date for Gantt on a blank sheet and un-gates the view', () => {
      const blank = makeBlankBundle({ viewConfig: { activeView: 'GANTT' } });
      expect(getViewGatingState(blank).gated).toBe(true);

      const outcome = buildScaffoldViewColumnsOps(blank, 'GANTT', { createId: createIdGenerator() });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.value.createdColumnIds).toEqual(['id-1', 'id-2']);

      const applied = applyOpsAndRecalculate(blank, outcome.value.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.warnings).toEqual([]);
      expect(applied.value.doc.columns.map((c) => [c.id, c.name, c.type])).toEqual([
        [PRIMARY_COL, 'Name', 'TEXT'],
        ['id-1', 'Start Date', 'DATE'],
        ['id-2', 'End Date', 'DATE'],
      ]);
      expect(applied.value.doc.viewConfig.startDateColId).toBe('id-1');
      expect(applied.value.doc.viewConfig.endDateColId).toBe('id-2');
      expect(getViewGatingState(applied.value.doc).gated).toBe(false);
    });

    it('creates only the missing Date column when one Gantt slot is already mapped', () => {
      const partialStart = makeBlankBundle({
        extraColumns: [makeDateCol('d-start', 'Kickoff', 'a1')],
        viewConfig: { activeView: 'GANTT', startDateColId: 'd-start' },
      });
      const resEnd = buildScaffoldViewColumnsOps(partialStart, 'GANTT', {
        createId: createIdGenerator(),
      });
      expect(resEnd.ok).toBe(true);
      if (!resEnd.ok) return;
      expect(resEnd.value.createdColumnIds).toEqual(['id-1']);
      const appliedEnd = applyOpsAndRecalculate(partialStart, resEnd.value.ops);
      expect(appliedEnd.ok).toBe(true);
      if (!appliedEnd.ok) return;
      expect(appliedEnd.value.doc.viewConfig.startDateColId).toBe('d-start');
      expect(appliedEnd.value.doc.viewConfig.endDateColId).toBe('id-1');
      expect(getViewGatingState(appliedEnd.value.doc).gated).toBe(false);

      const partialEnd = makeBlankBundle({
        extraColumns: [makeDateCol('d-end', 'Deadline', 'a1')],
        viewConfig: { activeView: 'GANTT', endDateColId: 'd-end' },
      });
      const resStart = buildScaffoldViewColumnsOps(partialEnd, 'GANTT', {
        createId: createIdGenerator(),
      });
      expect(resStart.ok).toBe(true);
      if (!resStart.ok) return;
      const appliedStart = applyOpsAndRecalculate(partialEnd, resStart.value.ops);
      expect(appliedStart.ok).toBe(true);
      if (!appliedStart.ok) return;
      expect(appliedStart.value.doc.viewConfig.startDateColId).toBe('id-1');
      expect(appliedStart.value.doc.viewConfig.endDateColId).toBe('d-end');
      expect(getViewGatingState(appliedStart.value.doc).gated).toBe(false);
    });

    it('scaffolds Status column with starter options and binds statusColId + doneOptionIds when statusColId is null', () => {
      const blank = makeBlankBundle({ viewConfig: { activeView: 'KANBAN' } });
      const outcome = buildScaffoldViewColumnsOps(blank, 'KANBAN', {
        createId: createIdGenerator(),
      });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;

      const applied = applyOpsAndRecalculate(blank, outcome.value.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.warnings).toEqual([]);

      const statusCol = applied.value.doc.columns.find((c) => c.id === 'id-1');
      expect(statusCol?.type).toBe('SINGLE_SELECT');
      if (statusCol?.type !== 'SINGLE_SELECT') return;
      expect(statusCol.name).toBe('Status');
      expect(statusCol.config.options.map((o) => o.label)).toEqual([
        'Not Started',
        'In Progress',
        'Blocked',
        'Done',
      ]);
      for (const opt of statusCol.config.options) {
        expect(COLOR_TOKENS).toContain(opt.color);
      }

      const doneOpt = statusCol.config.options.find((o) => o.label === 'Done')!;
      expect(applied.value.doc.viewConfig.kanbanGroupByColId).toBe('id-1');
      expect(applied.value.doc.viewConfig.statusColId).toBe('id-1');
      expect(applied.value.doc.viewConfig.doneOptionIds).toEqual([doneOpt.id]);
      expect(getViewGatingState(applied.value.doc).gated).toBe(false);
    });

    it('never writes new Kanban Done option into doneOptionIds when statusColId is already mapped to another column', () => {
      const existingStatusCol = makeSelectCol('col-existing-status', 'State', 'a1', [
        { id: 'opt-open', label: 'Open', color: 'gray' },
        { id: 'opt-closed', label: 'Closed', color: 'green' },
      ]);

      // Case A: statusColId mapped with doneOptionIds: []
      const docEmptyDone = makeBlankBundle({
        extraColumns: [existingStatusCol],
        viewConfig: {
          activeView: 'KANBAN',
          statusColId: 'col-existing-status',
          doneOptionIds: [],
        },
      });
      const outA = buildScaffoldViewColumnsOps(docEmptyDone, 'KANBAN', {
        createId: createIdGenerator(),
      });
      expect(outA.ok).toBe(true);
      if (!outA.ok) return;
      const appliedA = applyOpsAndRecalculate(docEmptyDone, outA.value.ops);
      expect(appliedA.ok).toBe(true);
      if (!appliedA.ok) return;
      expect(appliedA.value.doc.viewConfig.kanbanGroupByColId).toBe('id-1');
      expect(appliedA.value.doc.viewConfig.statusColId).toBe('col-existing-status');
      expect(appliedA.value.doc.viewConfig.doneOptionIds).toEqual([]);

      // Case B: statusColId mapped with an existing doneOptionIds entry
      const docWithDone = makeBlankBundle({
        extraColumns: [existingStatusCol],
        viewConfig: {
          activeView: 'KANBAN',
          statusColId: 'col-existing-status',
          doneOptionIds: ['opt-closed'],
        },
      });
      const outB = buildScaffoldViewColumnsOps(docWithDone, 'KANBAN', {
        createId: createIdGenerator(),
      });
      expect(outB.ok).toBe(true);
      if (!outB.ok) return;
      const appliedB = applyOpsAndRecalculate(docWithDone, outB.value.ops);
      expect(appliedB.ok).toBe(true);
      if (!appliedB.ok) return;
      expect(appliedB.value.doc.viewConfig.kanbanGroupByColId).toBe('id-1');
      expect(appliedB.value.doc.viewConfig.statusColId).toBe('col-existing-status');
      expect(appliedB.value.doc.viewConfig.doneOptionIds).toEqual(['opt-closed']);
    });

    it('disambiguates colliding column names case-insensitively', () => {
      const doc = makeBlankBundle({
        extraColumns: [
          makeTextCol('t1', 'start date', 'a1'),
          makeTextCol('t2', 'STATUS', 'a2'),
        ],
      });
      const gantt = buildScaffoldViewColumnsOps(doc, 'GANTT', { createId: createIdGenerator() });
      expect(gantt.ok).toBe(true);
      if (!gantt.ok) return;
      const ganttApplied = applyOpsAndRecalculate(doc, gantt.value.ops);
      expect(ganttApplied.ok).toBe(true);
      if (!ganttApplied.ok) return;
      expect(ganttApplied.value.doc.columns.find((c) => c.id === 'id-1')?.name).toBe('Start Date 2');
      expect(ganttApplied.value.doc.columns.find((c) => c.id === 'id-2')?.name).toBe('End Date');

      const kanban = buildScaffoldViewColumnsOps(doc, 'KANBAN', { createId: createIdGenerator() });
      expect(kanban.ok).toBe(true);
      if (!kanban.ok) return;
      const kanbanApplied = applyOpsAndRecalculate(doc, kanban.value.ops);
      expect(kanbanApplied.ok).toBe(true);
      if (!kanbanApplied.ok) return;
      expect(kanbanApplied.value.doc.columns.find((c) => c.id === 'id-1')?.name).toBe('Status 2');
    });

    it('returns empty ops when view is already un-gated', () => {
      const mapped = makeBlankBundle({
        extraColumns: [makeDateCol('d1', 'Start', 'a1'), makeDateCol('d2', 'End', 'a2')],
        viewConfig: { activeView: 'GANTT', startDateColId: 'd1', endDateColId: 'd2' },
      });
      const outcome = buildScaffoldViewColumnsOps(mapped, 'GANTT');
      expect(outcome).toEqual({
        ok: true,
        value: { ops: [], createdColumnIds: [], label: '' },
      });
    });

    it('supports clean single-step Undo and Redo via buildInverse and applyOpsAndRecalculate', () => {
      const initial = makeBlankBundle({ viewConfig: { activeView: 'KANBAN' } });

      const scaffold = buildScaffoldViewColumnsOps(initial, 'KANBAN', {
        createId: createIdGenerator(),
      });
      expect(scaffold.ok).toBe(true);
      if (!scaffold.ok) return;

      const applied = applyOpsAndRecalculate(initial, scaffold.value.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.warnings).toEqual([]);
      expect(applied.value.doc.columns).toHaveLength(2);
      expect(applied.value.doc.viewConfig.kanbanGroupByColId).toBe('id-1');
      expect(applied.value.doc.viewConfig.statusColId).toBe('id-1');
      expect(applied.value.doc.viewConfig.doneOptionIds).toHaveLength(1);
      expect(getViewGatingState(applied.value.doc).gated).toBe(false);

      // Undo in one step using buildInverse
      const inverseOps = buildInverse(initial, applied.value.doc, scaffold.value.ops);
      const undone = applyOpsAndRecalculate(applied.value.doc, inverseOps);
      expect(undone.ok).toBe(true);
      if (!undone.ok) return;
      expect(undone.value.warnings).toEqual([]);
      expect(undone.value.doc.columns).toHaveLength(1);
      expect(undone.value.doc.viewConfig.kanbanGroupByColId).toBeNull();
      expect(undone.value.doc.viewConfig.statusColId).toBeNull();
      expect(undone.value.doc.viewConfig.doneOptionIds).toEqual([]);
      expect(getViewGatingState(undone.value.doc).gated).toBe(true);

      // Redo in one step by re-applying forward ops
      const redone = applyOpsAndRecalculate(undone.value.doc, scaffold.value.ops);
      expect(redone.ok).toBe(true);
      if (!redone.ok) return;
      expect(redone.value.warnings).toEqual([]);
      expect(redone.value.doc.columns).toHaveLength(2);
      expect(redone.value.doc.viewConfig.kanbanGroupByColId).toBe('id-1');
      expect(redone.value.doc.viewConfig.statusColId).toBe('id-1');
      expect(redone.value.doc.viewConfig.doneOptionIds).toEqual(
        applied.value.doc.viewConfig.doneOptionIds,
      );
      expect(getViewGatingState(redone.value.doc).gated).toBe(false);
    });
  });
});
