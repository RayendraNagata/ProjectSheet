import { describe, expect, it } from 'vitest';
import { buildDemoProjectBundle } from '@/lib/templates/demo-project';
import { applyOpsAndRecalculate } from './apply-ops';
import { defaultColumnConfig } from './cell-values';
import { computeSheetCriticalPath, recalculateDocument } from './engine-adapter';
import { buildInverse } from './inverse-ops';
import {
  buildSetActiveViewOps,
  buildSetGanttZoomOps,
  buildSetGridPaneWidthOps,
  buildSetShowCriticalPathOps,
  buildSheetSettingsOps,
  buildToggleAutoScheduleOps,
  countRescheduledLeafRows,
  createSheetSettingsDraft,
  getAutoScheduleToggleLabel,
  getDoneOptionGroups,
  getEligibleColumnsForSlot,
  getViewGatingState,
  isSheetSettingsDraftDirty,
  parseDueSoonDays,
  toggleDraftDoneOption,
  toggleDraftWorkingWeekday,
  updateDraftKanbanColumn,
  updateDraftStatusColumn,
  updateDraftStatusDoneOption,
  validateSheetSettingsDraft,
} from './sheet-settings-ops';
import type { Column, Dependency, Row, SelectOption, SheetDocument } from './types';

const NOW = 1_700_000_000_000;

const STATUS_OPTS: SelectOption[] = [
  { id: 'st-todo', label: 'Not Started', color: 'gray' },
  { id: 'st-prog', label: 'In Progress', color: 'blue' },
  { id: 'st-done', label: 'Done', color: 'green' },
];

const KANBAN_OPTS: SelectOption[] = [
  { id: 'kb-backlog', label: 'Backlog', color: 'gray' },
  { id: 'kb-shipped', label: 'Shipped', color: 'green' },
];

function makeCol<T extends Column['type']>(
  id: string,
  name: string,
  position: string,
  type: T,
  config?: Extract<Column, { type: T }>['config'],
): Extract<Column, { type: T }> {
  return {
    id,
    sheetId: 'sheet-1',
    name,
    type,
    config: config ?? defaultColumnConfig(type),
    position,
    width: 160,
    hidden: false,
    createdAt: NOW,
    updatedAt: NOW,
  } as Extract<Column, { type: T }>;
}

function makeDoc(overrides?: {
  columns?: Column[];
  rows?: Row[];
  dependencies?: Dependency[];
  sheet?: Partial<SheetDocument['sheet']>;
  viewConfig?: Partial<SheetDocument['viewConfig']>;
}): SheetDocument {
  const columns: Column[] = overrides?.columns ?? [
    makeCol('primary', 'Task Name', 'a0', 'TEXT'),
    makeCol('start', 'Start Date', 'a1', 'DATE'),
    makeCol('end', 'End Date', 'a2', 'DATE'),
    makeCol('due', 'Due Date', 'a3', 'DATE'),
    makeCol('dur', 'Duration', 'a4', 'DURATION'),
    makeCol('pct', '% Complete', 'a5', 'PROGRESS'),
    makeCol('numPct', 'Completion %', 'a6', 'NUMBER', {
      format: 'PERCENT',
      decimals: 0,
      currencyCode: 'USD',
    }),
    makeCol('numPlain', 'Estimate', 'a7', 'NUMBER', {
      format: 'PLAIN',
      decimals: 0,
      currencyCode: 'USD',
    }),
    makeCol('numCurr', 'Budget', 'a8', 'NUMBER', {
      format: 'CURRENCY',
      decimals: 2,
      currencyCode: 'USD',
    }),
    makeCol('pred', 'Predecessors', 'a9', 'PREDECESSOR'),
    makeCol('status', 'Status', 'aA', 'SINGLE_SELECT', { options: STATUS_OPTS }),
    makeCol('kanban', 'Stage', 'aB', 'SINGLE_SELECT', { options: KANBAN_OPTS }),
    makeCol('tags', 'Tags', 'aC', 'MULTI_SELECT', { options: [] }),
  ];

  return {
    sheet: {
      id: 'sheet-1',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Project Plan',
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
      ...overrides?.sheet,
    },
    viewConfig: {
      sheetId: 'sheet-1',
      primaryColId: 'primary',
      startDateColId: 'start',
      endDateColId: 'end',
      durationColId: 'dur',
      percentCompleteColId: 'pct',
      predecessorColId: 'pred',
      statusColId: 'status',
      kanbanGroupByColId: 'status',
      doneOptionIds: ['st-done'],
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
      updatedAt: NOW,
      ...overrides?.viewConfig,
    },
    columns,
    rows: overrides?.rows ?? [],
    dependencies: overrides?.dependencies ?? [],
  };
}

function getRow(doc: SheetDocument, id: string): Row {
  const row = doc.rows.find((r) => r.id === id);
  if (!row) {
    throw new Error(`Missing row ${id}`);
  }
  return row;
}

function makeRow(
  id: string,
  parentId: string | null,
  position: string,
  cells: Row['cells'] = {},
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

describe('sheet-settings-ops', () => {
  describe('getEligibleColumnsForSlot', () => {
    it('filters columns strictly by DATA_MODEL §7.2 and enforces distinct DATE columns', () => {
      const doc = makeDoc();

      expect(
        getEligibleColumnsForSlot(doc.columns, 'startDateColId', {
          startDateColId: 'start',
          endDateColId: 'end',
        }).map((c) => c.id),
      ).toEqual(['start', 'due']);

      expect(
        getEligibleColumnsForSlot(doc.columns, 'endDateColId', {
          startDateColId: 'start',
          endDateColId: 'end',
        }).map((c) => c.id),
      ).toEqual(['end', 'due']);

      expect(getEligibleColumnsForSlot(doc.columns, 'durationColId').map((c) => c.id)).toEqual([
        'dur',
      ]);

      expect(
        getEligibleColumnsForSlot(doc.columns, 'percentCompleteColId').map((c) => c.id),
      ).toEqual(['pct', 'numPct']);

      expect(getEligibleColumnsForSlot(doc.columns, 'predecessorColId').map((c) => c.id)).toEqual([
        'pred',
      ]);

      expect(getEligibleColumnsForSlot(doc.columns, 'statusColId').map((c) => c.id)).toEqual([
        'status',
        'kanban',
      ]);

      expect(getEligibleColumnsForSlot(doc.columns, 'kanbanGroupByColId').map((c) => c.id)).toEqual(
        ['status', 'kanban'],
      );
    });
  });

  describe('getDoneOptionGroups', () => {
    it('handles all 5 status/kanban column mapping combinations', () => {
      const { columns } = makeDoc();

      // 1. Same column
      expect(getDoneOptionGroups(columns, 'status', 'status')).toEqual([
        {
          columnId: 'status',
          columnName: 'Status',
          roleLabel: 'Status & Kanban',
          options: STATUS_OPTS,
        },
      ]);

      // 2. Distinct columns (Kanban first, then Status)
      expect(getDoneOptionGroups(columns, 'status', 'kanban')).toEqual([
        {
          columnId: 'kanban',
          columnName: 'Stage',
          roleLabel: 'Kanban Group By',
          options: KANBAN_OPTS,
        },
        {
          columnId: 'status',
          columnName: 'Status',
          roleLabel: 'Status',
          options: STATUS_OPTS,
        },
      ]);

      // 3. Status only
      expect(getDoneOptionGroups(columns, 'status', null)).toEqual([
        {
          columnId: 'status',
          columnName: 'Status',
          roleLabel: 'Status',
          options: STATUS_OPTS,
        },
      ]);

      // 4. Kanban only
      expect(getDoneOptionGroups(columns, null, 'kanban')).toEqual([
        {
          columnId: 'kanban',
          columnName: 'Stage',
          roleLabel: 'Kanban Group By',
          options: KANBAN_OPTS,
        },
      ]);

      // 5. Neither mapped
      expect(getDoneOptionGroups(columns, null, null)).toEqual([]);
      expect(getDoneOptionGroups(columns, 'tags', 'missing')).toEqual([]);
    });
  });

  describe('draft coherence helpers', () => {
    it('toggles weekdays in ascending sorted order without mutating input', () => {
      const draft = createSheetSettingsDraft(makeDoc());
      const withSun = toggleDraftWorkingWeekday(draft, 0);
      expect(withSun.workingWeekdays).toEqual([0, 1, 2, 3, 4, 5]);
      expect(draft.workingWeekdays).toEqual([1, 2, 3, 4, 5]);

      const withoutWed = toggleDraftWorkingWeekday(withSun, 3);
      expect(withoutWed.workingWeekdays).toEqual([0, 1, 2, 4, 5]);
    });

    it('clears incompatible status options and prunes doneOptionIds when statusColId changes', () => {
      const doc = makeDoc({
        viewConfig: {
          statusColId: 'status',
          kanbanGroupByColId: 'kanban',
          doneOptionIds: ['st-done', 'kb-shipped'],
          statusNotStartedOptionId: 'st-todo',
          statusInProgressOptionId: 'st-prog',
          statusDoneOptionId: 'st-done',
        },
      });
      const draft = createSheetSettingsDraft(doc);

      const switched = updateDraftStatusColumn(draft, 'kanban', doc.columns);
      expect(switched.statusColId).toBe('kanban');
      expect(switched.statusNotStartedOptionId).toBeNull();
      expect(switched.statusInProgressOptionId).toBeNull();
      expect(switched.statusDoneOptionId).toBeNull();
      // Keeps valid kanban option, drops removed status option.
      expect(switched.doneOptionIds).toEqual(['kb-shipped']);

      const cleared = updateDraftStatusColumn(switched, null, doc.columns);
      expect(cleared.doneOptionIds).toEqual(['kb-shipped']);
    });

    it('prunes doneOptionIds when kanbanGroupByColId changes while preserving status options', () => {
      const doc = makeDoc({
        viewConfig: {
          statusColId: 'status',
          kanbanGroupByColId: 'kanban',
          doneOptionIds: ['st-done', 'kb-shipped'],
          statusNotStartedOptionId: 'st-todo',
          statusInProgressOptionId: 'st-prog',
          statusDoneOptionId: 'st-done',
        },
      });
      const draft = createSheetSettingsDraft(doc);

      const cleared = updateDraftKanbanColumn(draft, null, doc.columns);
      expect(cleared.kanbanGroupByColId).toBeNull();
      expect(cleared.statusNotStartedOptionId).toBe('st-todo');
      expect(cleared.statusInProgressOptionId).toBe('st-prog');
      expect(cleared.statusDoneOptionId).toBe('st-done');
      expect(cleared.doneOptionIds).toEqual(['st-done']);
    });

    it('auto-adds statusDoneOptionId to doneOptionIds and toggles done options cleanly', () => {
      const doc = makeDoc({ viewConfig: { doneOptionIds: [] } });
      const draft = createSheetSettingsDraft(doc);

      const selected = updateDraftStatusDoneOption(draft, 'st-done');
      expect(selected.statusDoneOptionId).toBe('st-done');
      expect(selected.doneOptionIds).toEqual(['st-done']);

      const unchecked = toggleDraftDoneOption(selected, 'st-done');
      expect(unchecked.doneOptionIds).toEqual([]);
      expect(unchecked.statusDoneOptionId).toBe('st-done');

      const rechecked = toggleDraftDoneOption(unchecked, 'st-done');
      expect(rechecked.doneOptionIds).toEqual(['st-done']);
    });
  });

  describe('parseDueSoonDays', () => {
    it('accepts strict non-negative integer strings within [0, 365]', () => {
      expect(parseDueSoonDays('0')).toBe(0);
      expect(parseDueSoonDays('2')).toBe(2);
      expect(parseDueSoonDays(' 14 ')).toBe(14);
      expect(parseDueSoonDays('365')).toBe(365);
    });

    it('rejects scientific notation, decimals, signs, empty strings, and out-of-range values', () => {
      expect(parseDueSoonDays('1e2')).toBeNull();
      expect(parseDueSoonDays('2.0')).toBeNull();
      expect(parseDueSoonDays('1.5')).toBeNull();
      expect(parseDueSoonDays('+2')).toBeNull();
      expect(parseDueSoonDays('-1')).toBeNull();
      expect(parseDueSoonDays('366')).toBeNull();
      expect(parseDueSoonDays('')).toBeNull();
      expect(parseDueSoonDays('   ')).toBeNull();
      expect(parseDueSoonDays('abc')).toBeNull();
    });
  });

  describe('validateSheetSettingsDraft', () => {
    it('validates workingWeekdays when Working Days is ON and allows empty when OFF', () => {
      const doc = makeDoc();
      const draft = createSheetSettingsDraft(doc);

      expect(
        validateSheetSettingsDraft(doc, { ...draft, workingDaysEnabled: true, workingWeekdays: [] }),
      ).toMatchObject({
        ok: false,
        errors: [
          {
            tab: 'scheduling',
            field: 'workingWeekdays',
          },
        ],
      });

      expect(
        validateSheetSettingsDraft(doc, { ...draft, workingDaysEnabled: false, workingWeekdays: [] }),
      ).toEqual({ ok: true, dueSoonDays: 2 });
    });

    it('blocks invalid dueSoonDays and duplicate start/end date columns', () => {
      const doc = makeDoc();
      const draft = createSheetSettingsDraft(doc);

      expect(
        validateSheetSettingsDraft(doc, { ...draft, dueSoonDaysInput: '1e2' }),
      ).toMatchObject({
        ok: false,
        errors: [{ tab: 'scheduling', field: 'dueSoonDays' }],
      });

      const dupDate = validateSheetSettingsDraft(doc, {
        ...draft,
        startDateColId: 'start',
        endDateColId: 'start',
      });
      expect(dupDate.ok).toBe(false);
      if (!dupDate.ok) {
        expect(dupDate.errors.some((e) => e.tab === 'mapping' && e.field === 'endDateColId')).toBe(
          true,
        );
      }
    });

    it('blocks Auto-Status Rollup when status column or any of the 3 options is missing', () => {
      const doc = makeDoc();
      const baseDraft = createSheetSettingsDraft(doc);

      const noStatusCol = validateSheetSettingsDraft(doc, {
        ...baseDraft,
        statusColId: null,
        autoStatusRollupEnabled: true,
      });
      expect(noStatusCol.ok).toBe(false);
      if (!noStatusCol.ok) {
        expect(
          noStatusCol.errors.some(
            (e) => e.tab === 'scheduling' && e.field === 'autoStatusRollupEnabled',
          ),
        ).toBe(true);
        expect(noStatusCol.errors.some((e) => e.tab === 'mapping' && e.field === 'statusColId')).toBe(
          true,
        );
      }

      const missingOptions = validateSheetSettingsDraft(doc, {
        ...baseDraft,
        autoStatusRollupEnabled: true,
        statusNotStartedOptionId: null,
        statusInProgressOptionId: 'st-prog',
        statusDoneOptionId: 'st-done',
      });
      expect(missingOptions.ok).toBe(false);
      if (!missingOptions.ok) {
        expect(
          missingOptions.errors.some(
            (e) => e.tab === 'mapping' && e.field === 'statusNotStartedOptionId',
          ),
        ).toBe(true);
        expect(
          missingOptions.errors.some(
            (e) => e.tab === 'scheduling' && e.field === 'autoStatusRollupEnabled',
          ),
        ).toBe(true);
      }

      const doneUnchecked = validateSheetSettingsDraft(doc, {
        ...baseDraft,
        autoStatusRollupEnabled: true,
        statusNotStartedOptionId: 'st-todo',
        statusInProgressOptionId: 'st-prog',
        statusDoneOptionId: 'st-done',
        doneOptionIds: [],
      });
      expect(doneUnchecked.ok).toBe(false);
      if (!doneUnchecked.ok) {
        expect(
          doneUnchecked.errors.some((e) => e.tab === 'kanban' && e.field === 'doneOptionIds'),
        ).toBe(true);
        expect(
          doneUnchecked.errors.some(
            (e) => e.tab === 'scheduling' && e.field === 'autoStatusRollupEnabled',
          ),
        ).toBe(true);
      }
    });
  });

  describe('isSheetSettingsDraftDirty & buildSheetSettingsOps', () => {
    it('returns no ops for unchanged drafts and detects dirtiness accurately', () => {
      const doc = makeDoc();
      const draft = createSheetSettingsDraft(doc);

      expect(isSheetSettingsDraftDirty(doc, draft)).toBe(false);
      expect(buildSheetSettingsOps(doc, draft)).toEqual({
        ok: true,
        value: { ops: [], label: 'Update sheet settings', recordUndo: false },
      });

      const reorderedDone = { ...draft, doneOptionIds: [...draft.doneOptionIds] };
      expect(isSheetSettingsDraftDirty(doc, reorderedDone)).toBe(false);

      const changedDueSoon = { ...draft, dueSoonDaysInput: '5' };
      expect(isSheetSettingsDraftDirty(doc, changedDueSoon)).toBe(true);
      expect(buildSheetSettingsOps(doc, changedDueSoon)).toEqual({
        ok: true,
        value: {
          ops: [{ type: 'sheet.updateSettings', patch: { dueSoonDays: 5 } }],
          label: 'Update sheet settings',
          recordUndo: true,
        },
      });
    });

    it('marks Kanban ViewState-only changes as non-undoable and separates mixed ops', () => {
      const doc = makeDoc();
      const draft = createSheetSettingsDraft(doc);

      const viewOnly = {
        ...draft,
        kanbanAutoCompleteOnDone: false,
        kanbanHideParentRows: false,
      };
      expect(buildSheetSettingsOps(doc, viewOnly)).toEqual({
        ok: true,
        value: {
          ops: [
            {
              type: 'viewConfig.update',
              patch: {
                kanbanAutoCompleteOnDone: false,
                kanbanHideParentRows: false,
              },
            },
          ],
          label: 'Update Kanban preferences',
          recordUndo: false,
        },
      });

      const mixed = {
        ...draft,
        percentCompleteColId: 'numPct',
        kanbanAutoCompleteOnDone: false,
      };
      expect(buildSheetSettingsOps(doc, mixed)).toEqual({
        ok: true,
        value: {
          ops: [
            { type: 'viewConfig.update', patch: { percentCompleteColId: 'numPct' } },
            { type: 'viewConfig.update', patch: { kanbanAutoCompleteOnDone: false } },
          ],
          label: 'Update column mapping',
          recordUndo: true,
        },
      });
    });

    it('orders mapping before settings when enabling Auto-Status Rollup, and reverses when disabling', () => {
      const doc = makeDoc({ sheet: { autoStatusRollupEnabled: false } });
      const draft = createSheetSettingsDraft(doc);
      const enabling = {
        ...draft,
        autoStatusRollupEnabled: true,
        statusNotStartedOptionId: 'st-todo',
        statusInProgressOptionId: 'st-prog',
        statusDoneOptionId: 'st-done',
      };
      const enableRes = buildSheetSettingsOps(doc, enabling);
      expect(enableRes.ok).toBe(true);
      if (enableRes.ok) {
        expect(enableRes.value.label).toBe('Update sheet settings & mapping');
        expect(enableRes.value.ops.map((op) => op.type)).toEqual([
          'viewConfig.update',
          'sheet.updateSettings',
        ]);
      }

      const enabledDoc = makeDoc({
        sheet: { autoStatusRollupEnabled: true },
        viewConfig: {
          statusNotStartedOptionId: 'st-todo',
          statusInProgressOptionId: 'st-prog',
          statusDoneOptionId: 'st-done',
        },
      });
      const disabling = {
        ...createSheetSettingsDraft(enabledDoc),
        autoStatusRollupEnabled: false,
        statusNotStartedOptionId: null,
        statusInProgressOptionId: null,
        statusDoneOptionId: null,
      };
      const disableRes = buildSheetSettingsOps(enabledDoc, disabling);
      expect(disableRes.ok).toBe(true);
      if (disableRes.ok) {
        expect(disableRes.value.ops.map((op) => op.type)).toEqual([
          'sheet.updateSettings',
          'viewConfig.update',
        ]);
      }
    });

    it('buildSetActiveViewOps returns [] when unchanged and viewConfig.update otherwise', () => {
      const doc = makeDoc({ viewConfig: { activeView: 'GRID' } });
      expect(buildSetActiveViewOps(doc, 'GRID')).toEqual([]);
      expect(buildSetActiveViewOps(doc, 'GANTT')).toEqual([
        { type: 'viewConfig.update', patch: { activeView: 'GANTT' } },
      ]);
    });

    it('buildSetGanttZoomOps returns [] when unchanged and viewConfig.update otherwise', () => {
      const doc = makeDoc({ viewConfig: { ganttZoom: 'WEEK' } });
      expect(buildSetGanttZoomOps(doc, 'WEEK')).toEqual([]);
      expect(buildSetGanttZoomOps(doc, 'MONTH')).toEqual([
        { type: 'viewConfig.update', patch: { ganttZoom: 'MONTH' } },
      ]);
    });

    it('buildSetGridPaneWidthOps rounds to a positive integer and rejects invalid or unchanged values', () => {
      const doc = makeDoc({ viewConfig: { gridPaneWidth: 640 } });
      expect(buildSetGridPaneWidthOps(doc, 640)).toEqual([]);
      expect(buildSetGridPaneWidthOps(doc, 640.4)).toEqual([]);
      expect(buildSetGridPaneWidthOps(doc, 0)).toEqual([]);
      expect(buildSetGridPaneWidthOps(doc, -120)).toEqual([]);
      expect(buildSetGridPaneWidthOps(doc, Number.NaN)).toEqual([]);
      expect(buildSetGridPaneWidthOps(doc, Number.POSITIVE_INFINITY)).toEqual([]);
      expect(buildSetGridPaneWidthOps(doc, 512.7)).toEqual([
        { type: 'viewConfig.update', patch: { gridPaneWidth: 513 } },
      ]);
    });
  });

  describe('getViewGatingState', () => {
    it('gates GANTT and KANBAN with exact missing slot names (AC-COL-04)', () => {
      expect(getViewGatingState(makeDoc({ viewConfig: { activeView: 'GRID', startDateColId: null, endDateColId: null } }))).toEqual({
        gated: false,
        activeView: 'GRID',
      });

      expect(
        getViewGatingState(
          makeDoc({ viewConfig: { activeView: 'GANTT', startDateColId: null, endDateColId: 'end' } }),
        ),
      ).toEqual({
        gated: true,
        activeView: 'GANTT',
        missingSlots: ['startDateColId'],
      });

      expect(
        getViewGatingState(
          makeDoc({ viewConfig: { activeView: 'GANTT', startDateColId: null, endDateColId: null } }),
        ),
      ).toEqual({
        gated: true,
        activeView: 'GANTT',
        missingSlots: ['startDateColId', 'endDateColId'],
      });

      expect(
        getViewGatingState(
          makeDoc({ viewConfig: { activeView: 'GANTT', startDateColId: 'start', endDateColId: 'start' } }),
        ),
      ).toEqual({
        gated: true,
        activeView: 'GANTT',
        missingSlots: ['endDateColId'],
      });

      expect(
        getViewGatingState(makeDoc({ viewConfig: { activeView: 'KANBAN', kanbanGroupByColId: null } })),
      ).toEqual({
        gated: true,
        activeView: 'KANBAN',
        missingSlots: ['kanbanGroupByColId'],
      });

      expect(getViewGatingState(makeDoc({ viewConfig: { activeView: 'GANTT' } }))).toEqual({
        gated: false,
        activeView: 'GANTT',
      });
    });
  });

  describe('end-to-end applyOpsAndRecalculate & buildInverse', () => {
    it('recalculates durations and auto-scheduled leaves when toggling Working Days OFF and restores on Undo', () => {
      const doc = makeDoc({
        rows: [
          {
            id: 'parent',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a0',
            cells: { primary: 'Phase 1', start: '2027-01-08', end: '2027-01-12', dur: 3 },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
          {
            id: 'a',
            sheetId: 'sheet-1',
            parentId: 'parent',
            position: 'a0',
            cells: { primary: 'Task A', start: '2027-01-08', end: '2027-01-08', dur: 1 }, // Fri
            notes: '',
            links: [],
            collapsed: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
          {
            id: 'b',
            sheetId: 'sheet-1',
            parentId: 'parent',
            position: 'a1',
            cells: { primary: 'Task B', start: '2027-01-11', end: '2027-01-12', dur: 2 }, // Mon-Tue
            notes: '',
            links: [],
            collapsed: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        dependencies: [
          {
            id: 'dep-1',
            sheetId: 'sheet-1',
            predecessorRowId: 'a',
            successorRowId: 'b',
            type: 'FS',
            lagDays: 0,
            createdAt: NOW,
          },
        ],
      });

      const draft = { ...createSheetSettingsDraft(doc), workingDaysEnabled: false };
      const built = buildSheetSettingsOps(doc, draft);
      expect(built.ok).toBe(true);
      if (!built.ok) return;

      const applied = applyOpsAndRecalculate(doc, built.value.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;

      // With Working Days OFF, Task B starts Sat 2027-01-09 and ends Sun 2027-01-10; parent spans 3 calendar days.
      expect(getRow(applied.value.doc, 'b').cells.start).toBe('2027-01-09');
      expect(getRow(applied.value.doc, 'b').cells.end).toBe('2027-01-10');
      expect(getRow(applied.value.doc, 'parent').cells.end).toBe('2027-01-10');
      expect(getRow(applied.value.doc, 'parent').cells.dur).toBe(3);

      const inverse = buildInverse(doc, applied.value.doc, built.value.ops);
      const undone = applyOpsAndRecalculate(applied.value.doc, inverse);
      expect(undone.ok).toBe(true);
      if (!undone.ok) return;

      expect(undone.value.doc.sheet.workingDaysEnabled).toBe(true);
      expect(getRow(undone.value.doc, 'b').cells.start).toBe('2027-01-11');
      expect(getRow(undone.value.doc, 'b').cells.end).toBe('2027-01-12');
      expect(getRow(undone.value.doc, 'parent').cells.end).toBe('2027-01-12');
    });

    it('switches percentRollupMode between DURATION_WEIGHTED (75%) and SIMPLE (50%) (AC-HIER-05)', () => {
      const doc = makeDoc({
        rows: [
          {
            id: 'parent',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a0',
            cells: { primary: 'Phase 1', pct: 75 },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
          {
            id: 'c1',
            sheetId: 'sheet-1',
            parentId: 'parent',
            position: 'a0',
            cells: { primary: 'Short', dur: 1, pct: 0 },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
          {
            id: 'c2',
            sheetId: 'sheet-1',
            parentId: 'parent',
            position: 'a1',
            cells: { primary: 'Long', dur: 3, pct: 100 },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      });

      const draft = { ...createSheetSettingsDraft(doc), percentRollupMode: 'SIMPLE' as const };
      const built = buildSheetSettingsOps(doc, draft);
      expect(built.ok).toBe(true);
      if (!built.ok) return;

      const applied = applyOpsAndRecalculate(doc, built.value.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(getRow(applied.value.doc, 'parent').cells.pct).toBe(50);

      const inverse = buildInverse(doc, applied.value.doc, built.value.ops);
      const undone = applyOpsAndRecalculate(applied.value.doc, inverse);
      expect(undone.ok).toBe(true);
      if (!undone.ok) return;
      expect(getRow(undone.value.doc, 'parent').cells.pct).toBe(75);
    });

    it('atomically enables and disables Auto-Status Rollup with status mapping and supports undo/redo (AC-HIER-06)', () => {
      const doc = makeDoc({
        rows: [
          {
            id: 'parent',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a0',
            cells: { primary: 'Phase 1', status: 'st-todo' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
          {
            id: 'c1',
            sheetId: 'sheet-1',
            parentId: 'parent',
            position: 'a0',
            cells: { primary: 'Done task', status: 'st-done' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
          {
            id: 'c2',
            sheetId: 'sheet-1',
            parentId: 'parent',
            position: 'a1',
            cells: { primary: 'Active task', status: 'st-prog' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      });

      const enableDraft = {
        ...createSheetSettingsDraft(doc),
        autoStatusRollupEnabled: true,
        statusNotStartedOptionId: 'st-todo',
        statusInProgressOptionId: 'st-prog',
        statusDoneOptionId: 'st-done',
      };
      const enableBuilt = buildSheetSettingsOps(doc, enableDraft);
      expect(enableBuilt.ok).toBe(true);
      if (!enableBuilt.ok) return;

      const enabled = applyOpsAndRecalculate(doc, enableBuilt.value.ops);
      expect(enabled.ok).toBe(true);
      if (!enabled.ok) return;
      expect(getRow(enabled.value.doc, 'parent').cells.status).toBe('st-prog');

      const enableInverse = buildInverse(doc, enabled.value.doc, enableBuilt.value.ops);
      const undoneEnable = applyOpsAndRecalculate(enabled.value.doc, enableInverse);
      expect(undoneEnable.ok).toBe(true);
      if (!undoneEnable.ok) return;
      expect(undoneEnable.value.doc.sheet.autoStatusRollupEnabled).toBe(false);
      expect(undoneEnable.value.doc.viewConfig.statusDoneOptionId).toBeNull();

      const redoneEnable = applyOpsAndRecalculate(undoneEnable.value.doc, enableBuilt.value.ops);
      expect(redoneEnable.ok).toBe(true);
      if (!redoneEnable.ok) return;
      expect(redoneEnable.value.doc.sheet.autoStatusRollupEnabled).toBe(true);
      expect(getRow(redoneEnable.value.doc, 'parent').cells.status).toBe('st-prog');

      const disableDraft = {
        ...createSheetSettingsDraft(enabled.value.doc),
        autoStatusRollupEnabled: false,
        statusNotStartedOptionId: null,
        statusInProgressOptionId: null,
        statusDoneOptionId: null,
      };
      const disableBuilt = buildSheetSettingsOps(enabled.value.doc, disableDraft);
      expect(disableBuilt.ok).toBe(true);
      if (!disableBuilt.ok) return;

      const disabled = applyOpsAndRecalculate(enabled.value.doc, disableBuilt.value.ops);
      expect(disabled.ok).toBe(true);
      if (!disabled.ok) return;
      expect(disabled.value.doc.sheet.autoStatusRollupEnabled).toBe(false);
      expect(disabled.value.doc.viewConfig.statusDoneOptionId).toBeNull();

      const disableInverse = buildInverse(enabled.value.doc, disabled.value.doc, disableBuilt.value.ops);
      const undoneDisable = applyOpsAndRecalculate(disabled.value.doc, disableInverse);
      expect(undoneDisable.ok).toBe(true);
      if (!undoneDisable.ok) return;
      expect(undoneDisable.value.doc.sheet.autoStatusRollupEnabled).toBe(true);
      expect(undoneDisable.value.doc.viewConfig.statusDoneOptionId).toBe('st-done');
    });
  });

  describe('P3.06 Auto-Schedule toggle & Critical Path helpers', () => {
    it('builds toggle Auto-Schedule and showCriticalPath ops with no-op guards and labels', () => {
      const doc = makeDoc({
        sheet: { autoScheduleEnabled: true },
        viewConfig: { showCriticalPath: false },
      });

      expect(buildToggleAutoScheduleOps(doc, true)).toEqual([]);
      expect(buildToggleAutoScheduleOps(doc, false)).toEqual([
        { type: 'sheet.updateSettings', patch: { autoScheduleEnabled: false } },
      ]);
      expect(getAutoScheduleToggleLabel(true)).toBe('Enable Auto-Schedule');
      expect(getAutoScheduleToggleLabel(false)).toBe('Disable Auto-Schedule');

      expect(buildSetShowCriticalPathOps(doc, false)).toEqual([]);
      expect(buildSetShowCriticalPathOps(doc, true)).toEqual([
        { type: 'viewConfig.update', patch: { showCriticalPath: true } },
      ]);
    });

    it('counts rescheduled leaf rows while ignoring parent rollup changes and handling undefined -> date', () => {
      const base = makeDoc({
        rows: [
          makeRow('parent', null, 'a0', { start: '2027-01-04', end: '2027-01-06', dur: 3 }),
          makeRow('a', 'parent', 'a0', { start: '2027-01-04', end: '2027-01-05', dur: 2 }),
          makeRow('b', 'parent', 'a1', { start: '2027-01-06', end: '2027-01-06', dur: 1 }),
          makeRow('c', 'parent', 'a2', {}), // undated leaf
        ],
      });
      const updated = makeDoc({
        rows: [
          makeRow('parent', null, 'a0', { start: '2027-01-04', end: '2027-01-12', dur: 7 }), // parent changed (ignored)
          makeRow('a', 'parent', 'a0', { start: '2027-01-04', end: '2027-01-05', dur: 2 }), // unchanged
          makeRow('b', 'parent', 'a1', { start: '2027-01-11', end: '2027-01-12', dur: 2 }), // moved
          makeRow('c', 'parent', 'a2', { start: '2027-01-11' }), // undefined -> date
        ],
      });
      expect(countRescheduledLeafRows(base, updated)).toBe(2);

      const unmapped = makeDoc({
        viewConfig: { startDateColId: null, endDateColId: null },
      });
      expect(countRescheduledLeafRows(base, unmapped)).toBe(0);
    });

    it('returns null from computeSheetCriticalPath when OFF, result is null, or dates are unmapped', () => {
      const docOff = makeDoc({
        viewConfig: { showCriticalPath: false },
        rows: [makeRow('a', null, 'a0', { start: '2027-01-04', end: '2027-01-06', dur: 3 })],
      });
      const recOff = recalculateDocument(docOff);
      expect(recOff.ok).toBe(true);
      if (!recOff.ok) return;
      expect(computeSheetCriticalPath(docOff, recOff.value.result)).toBeNull();

      const docOn = makeDoc({
        viewConfig: { showCriticalPath: true },
        rows: [makeRow('a', null, 'a0', { start: '2027-01-04', end: '2027-01-06', dur: 3 })],
      });
      expect(computeSheetCriticalPath(docOn, null)).toBeNull();

      const docUnmapped = makeDoc({
        viewConfig: { showCriticalPath: true, startDateColId: null },
        rows: [makeRow('a', null, 'a0', { end: '2027-01-06' })],
      });
      const recUnmapped = recalculateDocument(docUnmapped);
      expect(recUnmapped.ok).toBe(true);
      if (!recUnmapped.ok) return;
      expect(computeSheetCriticalPath(docUnmapped, recUnmapped.value.result)).toBeNull();
    });

    it('computes critical chain, parent rollup membership, positive slack, and negative float (AC-GANTT-05)', () => {
      // Parallel branch: p -> crit1 (5d) -> crit2 (2d) -> m (0d); p -> slack (2d) -> m (0d)
      const doc = makeDoc({
        sheet: { autoScheduleEnabled: true },
        viewConfig: { showCriticalPath: true },
        rows: [
          makeRow('parent', null, 'a0'),
          makeRow('crit1', 'parent', 'a0', { start: '2027-01-04', end: '2027-01-08', dur: 5 }),
          makeRow('crit2', 'parent', 'a1', { start: '2027-01-11', end: '2027-01-12', dur: 2 }),
          makeRow('slack', 'parent', 'a2', { start: '2027-01-04', end: '2027-01-05', dur: 2 }),
          makeRow('gate', 'parent', 'a3', { start: '2027-01-13', end: '2027-01-13', dur: 0 }),
        ],
        dependencies: [
          {
            id: 'd-c1-c2',
            sheetId: 'sheet-1',
            predecessorRowId: 'crit1',
            successorRowId: 'crit2',
            type: 'FS',
            lagDays: 0,
            createdAt: NOW,
          },
          {
            id: 'd-c2-m',
            sheetId: 'sheet-1',
            predecessorRowId: 'crit2',
            successorRowId: 'gate',
            type: 'FS',
            lagDays: 0,
            createdAt: NOW,
          },
          {
            id: 'd-slack-m',
            sheetId: 'sheet-1',
            predecessorRowId: 'slack',
            successorRowId: 'gate',
            type: 'FS',
            lagDays: 0,
            createdAt: NOW,
          },
        ],
      });

      const rec = recalculateDocument(doc);
      expect(rec.ok).toBe(true);
      if (!rec.ok) return;

      const cp = computeSheetCriticalPath(rec.value.doc, rec.value.result);
      expect(cp).not.toBeNull();
      if (!cp) return;

      expect(cp.criticalRowIds.has('parent')).toBe(true);
      expect(cp.criticalRowIds.has('crit1')).toBe(true);
      expect(cp.criticalRowIds.has('crit2')).toBe(true);
      expect(cp.criticalRowIds.has('gate')).toBe(true);
      expect(cp.criticalRowIds.has('slack')).toBe(false);
      expect(cp.totalFloat.get('crit1')).toBe(0);
      expect(cp.totalFloat.get('slack')).toBe(5);
      expect(cp.criticalDependencyIds.has('d-c1-c2')).toBe(true);
      expect(cp.criticalDependencyIds.has('d-c2-m')).toBe(true);
      expect(cp.criticalDependencyIds.has('d-slack-m')).toBe(false);

      // With Auto-Schedule OFF, dragging a successor earlier than its predecessor end creates negative float.
      const manualDoc = makeDoc({
        sheet: { autoScheduleEnabled: false },
        viewConfig: { showCriticalPath: true },
        rows: [
          makeRow('a', null, 'a0', { start: '2027-01-04', end: '2027-01-08', dur: 5 }),
          makeRow('b', null, 'a1', { start: '2027-01-07', end: '2027-01-08', dur: 2 }),
        ],
        dependencies: [
          {
            id: 'd-a-b',
            sheetId: 'sheet-1',
            predecessorRowId: 'a',
            successorRowId: 'b',
            type: 'FS',
            lagDays: 0,
            createdAt: NOW,
          },
        ],
      });
      const manualRec = recalculateDocument(manualDoc);
      expect(manualRec.ok).toBe(true);
      if (!manualRec.ok) return;
      const manualCp = computeSheetCriticalPath(manualRec.value.doc, manualRec.value.result)!;
      expect(manualCp.criticalRowIds.has('a')).toBe(true);
      expect(manualCp.totalFloat.get('a')).toBeLessThan(0);
    });

    it('AC-GANTT-05: highlights the zero-float chain of the demo project seed and excludes slack branches', () => {
      const demo = buildDemoProjectBundle({
        workspaceId: 'ws-1',
        folderId: null,
        position: 'a0',
        referenceDate: '2027-01-06',
        now: NOW,
      });
      const demoWithCp = {
        ...demo,
        viewConfig: { ...demo.viewConfig, showCriticalPath: true },
      };
      const rec = recalculateDocument(demoWithCp);
      expect(rec.ok).toBe(true);
      if (!rec.ok) return;

      const cp = computeSheetCriticalPath(rec.value.doc, rec.value.result);
      expect(cp).not.toBeNull();
      if (!cp) return;

      const primaryColId = rec.value.doc.viewConfig.primaryColId;
      const idByName = new Map<string, string>();
      for (const row of rec.value.doc.rows) {
        const name = row.cells[primaryColId];
        if (typeof name === 'string') {
          idByName.set(name, row.id);
        }
      }

      const expectedCriticalNames = [
        '1. Analysis',
        'Requirement Gathering',
        'Stakeholder Interviews',
        'System Spec Draft',
        'Functional Spec',
        'Analysis Sign-off',
        '2. Design',
        'Information Architecture',
        'Wireframes',
        'Interactive Prototype',
        'Design Review',
        '3. Development',
        'Frontend',
        'Design System Components',
        'Responsive Page Templates',
        'API Integration',
        '4. Testing & Launch',
        'QA & Cross-Browser Testing',
        'User Acceptance Testing',
        'Production Deployment Prep',
        'Go-Live',
        'Post-Launch Smoke Check',
      ];
      for (const name of expectedCriticalNames) {
        const id = idByName.get(name);
        expect(id, `missing demo row "${name}"`).toBeDefined();
        expect(cp.criticalRowIds.has(id!), `expected "${name}" to be critical`).toBe(true);
      }

      const expectedSlackNames = [
        'Technical Spec',
        'Visual Style Guide',
        'Backend API & CMS',
        'Content Migration',
        'Accessibility & Performance',
        'Security & SEO Audit',
        'Analytics & Tracking Setup',
      ];
      for (const name of expectedSlackNames) {
        const id = idByName.get(name);
        expect(id, `missing demo row "${name}"`).toBeDefined();
        expect(cp.criticalRowIds.has(id!), `expected "${name}" to have slack`).toBe(false);
        expect((cp.totalFloat.get(id!) ?? 0) > 0, `expected positive float for "${name}"`).toBe(
          true,
        );
      }
      expect(cp.criticalDependencyIds.size).toBeGreaterThan(0);
    });

    it('re-enabling Auto-Schedule reschedules successors and buildInverse restores all manual dates identically', () => {
      const manualDoc = makeDoc({
        sheet: { autoScheduleEnabled: false },
        rows: [
          makeRow('parent', null, 'a0', { start: '2027-01-04', end: '2027-01-13', dur: 8 }),
          makeRow('a', 'parent', 'a0', { start: '2027-01-04', end: '2027-01-05', dur: 2 }), // Mon-Tue
          makeRow('b', 'parent', 'a1', { start: '2027-01-12', end: '2027-01-13', dur: 2 }), // manually pushed late
        ],
        dependencies: [
          {
            id: 'd-a-b',
            sheetId: 'sheet-1',
            predecessorRowId: 'a',
            successorRowId: 'b',
            type: 'FS',
            lagDays: 0,
            createdAt: NOW,
          },
        ],
      });

      const ops = buildToggleAutoScheduleOps(manualDoc, true);
      const applied = applyOpsAndRecalculate(manualDoc, ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;

      expect(applied.value.doc.sheet.autoScheduleEnabled).toBe(true);
      expect(getRow(applied.value.doc, 'b').cells.start).toBe('2027-01-06');
      expect(getRow(applied.value.doc, 'b').cells.end).toBe('2027-01-07');
      expect(getRow(applied.value.doc, 'parent').cells.end).toBe('2027-01-07');
      expect(countRescheduledLeafRows(manualDoc, applied.value.doc)).toBe(1);

      const inverse = buildInverse(manualDoc, applied.value.doc, ops);
      const undone = applyOpsAndRecalculate(applied.value.doc, inverse);
      expect(undone.ok).toBe(true);
      if (!undone.ok) return;

      expect(undone.value.doc.sheet.autoScheduleEnabled).toBe(false);
      expect(getRow(undone.value.doc, 'a').cells.start).toBe('2027-01-04');
      expect(getRow(undone.value.doc, 'b').cells.start).toBe('2027-01-12');
      expect(getRow(undone.value.doc, 'b').cells.end).toBe('2027-01-13');
      expect(getRow(undone.value.doc, 'parent').cells.end).toBe('2027-01-13');
      expect(undone.value.doc.dependencies[0]?.lagDays).toBe(0);
    });
  });
});
