import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commitCellEdit, commitPredecessorEdit, formatCellEditLabel } from '@/components/grid/cell-edit-helpers';
import { buildPredecessorTextMap } from '@/components/grid/grid-helpers';
import {
  hasOpenModalDialog,
  isEditableTarget,
  isSearchShortcut,
  resolveUndoRedoShortcut,
} from '@/components/sheet/use-sheet-shortcuts';
import { ApiClientError } from '@/lib/api/client';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import { diffDocuments } from '@/lib/sheet/diff';
import type { OpsRequest, OpsResponse } from '@/lib/sheet/ops';
import { buildDisplayNumberMaps, formatPredecessorError } from '@/lib/sheet/predecessor-edit';
import {
  planAddPredecessor,
  planAddRowLink,
  planRemovePredecessor,
  planRemoveRowLink,
  planUpdatePredecessorLag,
  planUpdateRowLink,
  planUpdateRowNotes,
} from '@/lib/sheet/row-detail-ops';
import {
  buildSetKanbanHideParentRowsOps,
  planKanbanCardMove,
} from '@/lib/sheet/kanban-ops';
import {
  buildSetShowAlertsOps,
  buildSetShowCriticalPathOps,
  buildSheetSettingsOps,
  buildToggleAutoScheduleOps,
  createSheetSettingsDraft,
  getAutoScheduleToggleLabel,
} from '@/lib/sheet/sheet-settings-ops';
import {
  buildCollapseAllOps,
  buildDocumentTree,
  buildExpandAllOps,
  buildIndentRowsOps,
  buildOutdentRowsOps,
  buildToggleCollapseOps,
  resolveRowDropTarget,
} from '@/lib/sheet/tree-ops';
import type { Column, Dependency, Row, SheetBundle, ViewState } from '@/lib/sheet/types';
import { getVisibleRows } from '@/lib/sheet/visible-rows';
import { createSheetStore, type SyncApiClient, type SyncNotifier } from './sheet-store';
import { canUndoCommand, createUndoStore, extractUndoableOps, UNDO_STACK_CAP } from './undo-stack';

const SHEET_ID = 'sheet-1';
const OTHER_SHEET_ID = 'sheet-2';
const COL_PRIMARY = 'col-primary';
const COL_START = 'col-start';
const COL_END = 'col-end';
const COL_DURATION = 'col-duration';
const COL_DONE = 'col-done';
const COL_STATUS = 'col-status';
const OPT_TODO = 'opt-todo';
const OPT_DONE = 'opt-done';
const ROW_PARENT = 'row-parent';
const ROW_TASK_A = 'row-task-a';
const ROW_TASK_B = 'row-task-b';
const DEP_A_B = 'dep-a-b';

function makeBundle(overrides?: {
  sheetId?: string;
  version?: number;
  autoScheduleEnabled?: boolean;
  rows?: Row[];
  dependencies?: Dependency[];
}): SheetBundle {
  const sheetId = overrides?.sheetId ?? SHEET_ID;
  const now = 1_700_000_000_000;
  const columns: Column[] = [
    {
      id: COL_PRIMARY,
      sheetId,
      name: 'Task Name',
      type: 'TEXT',
      config: {},
      position: 'a0',
      width: 240,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: COL_START,
      sheetId,
      name: 'Start',
      type: 'DATE',
      config: {},
      position: 'a1',
      width: 120,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: COL_END,
      sheetId,
      name: 'End',
      type: 'DATE',
      config: {},
      position: 'a2',
      width: 120,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: COL_DURATION,
      sheetId,
      name: 'Duration',
      type: 'DURATION',
      config: {},
      position: 'a3',
      width: 90,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: COL_DONE,
      sheetId,
      name: 'Done',
      type: 'CHECKBOX',
      config: {},
      position: 'a4',
      width: 80,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: COL_STATUS,
      sheetId,
      name: 'Status',
      type: 'SINGLE_SELECT',
      config: {
        options: [
          { id: OPT_TODO, label: 'To Do', color: 'gray' },
          { id: OPT_DONE, label: 'Done', color: 'green' },
        ],
      },
      position: 'a5',
      width: 120,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  // 2026-12-07 is Mon, 2026-12-08 Tue, 2026-12-09 Wed, 2026-12-10 Thu, 2026-12-11 Fri
  const rows: Row[] = overrides?.rows ?? [
    {
      id: ROW_PARENT,
      sheetId,
      parentId: null,
      position: 'a0',
      cells: {
        [COL_PRIMARY]: 'Phase 1',
        [COL_START]: '2026-12-07',
        [COL_END]: '2026-12-10',
        [COL_DURATION]: 4,
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: ROW_TASK_A,
      sheetId,
      parentId: ROW_PARENT,
      position: 'a0',
      cells: {
        [COL_PRIMARY]: 'Task A',
        [COL_START]: '2026-12-07',
        [COL_END]: '2026-12-08',
        [COL_DURATION]: 2,
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: ROW_TASK_B,
      sheetId,
      parentId: ROW_PARENT,
      position: 'a1',
      cells: {
        [COL_PRIMARY]: 'Task B',
        [COL_START]: '2026-12-09',
        [COL_END]: '2026-12-10',
        [COL_DURATION]: 2,
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const dependencies: Dependency[] = overrides?.dependencies ?? [
    {
      id: DEP_A_B,
      sheetId,
      predecessorRowId: ROW_TASK_A,
      successorRowId: ROW_TASK_B,
      type: 'FS',
      lagDays: 0,
      createdAt: now,
    },
  ];

  return {
    sheet: {
      id: sheetId,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Demo Sheet',
      position: 'a0',
      version: overrides?.version ?? 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: overrides?.autoScheduleEnabled ?? true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: 2,
      createdAt: now,
      updatedAt: now,
    },
    viewConfig: {
      sheetId,
      primaryColId: COL_PRIMARY,
      startDateColId: COL_START,
      endDateColId: COL_END,
      durationColId: COL_DURATION,
      percentCompleteColId: null,
      predecessorColId: null,
      statusColId: COL_STATUS,
      kanbanGroupByColId: COL_STATUS,
      doneOptionIds: [OPT_DONE],
      statusNotStartedOptionId: null,
      statusInProgressOptionId: null,
      statusDoneOptionId: null,
      activeView: 'GANTT',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 520,
      activeSavedFilterId: null,
      updatedAt: now,
    },
    columns,
    rows,
    dependencies,
    savedFilters: [],
    conditionalRules: [],
  };
}

function getRow(bundle: SheetBundle, rowId: string): Row {
  const row = bundle.rows.find((r) => r.id === rowId);
  if (!row) {
    throw new Error(`Row not found: ${rowId}`);
  }
  return row;
}

function makeNotifier(): SyncNotifier {
  return { error: vi.fn(), warning: vi.fn() };
}

function makeOkApi(initialBundle: SheetBundle): SyncApiClient {
  let serverDoc = initialBundle;
  let version = initialBundle.sheet.version;
  return {
    getBundle: vi.fn(async () => serverDoc),
    postOps: vi.fn(async (_sheetId: string, body: OpsRequest): Promise<OpsResponse> => {
      const outcome = applyOpsAndRecalculate(serverDoc, body.ops);
      if (!outcome.ok) {
        throw new ApiClientError(422, outcome.error.code, outcome.error.message);
      }
      version += 1;
      const nextDoc: SheetBundle = {
        ...outcome.value.doc,
        sheet: { ...outcome.value.doc.sheet, version },
        savedFilters: serverDoc.savedFilters,
        conditionalRules: serverDoc.conditionalRules,
      };
      const patch = diffDocuments(serverDoc, nextDoc);
      serverDoc = nextDoc;
      return { version, patch, warnings: [] };
    }),
  };
}

async function flushMicrotasks(count = 4): Promise<void> {
  for (let i = 0; i < count; i++) {
    await Promise.resolve();
  }
}

describe('undo-stack', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  function setup(options?: {
    bundle?: SheetBundle;
    api?: SyncApiClient;
    retryDelaysMs?: readonly number[];
  }) {
    const bundle = options?.bundle ?? makeBundle();
    const notify = makeNotifier();
    const api = options?.api ?? makeOkApi(bundle);
    const sheetStore = createSheetStore({
      api,
      notify,
      ...(options?.retryDelaysMs !== undefined ? { retryDelaysMs: options.retryDelaysMs } : {}),
    });
    const undoStore = createUndoStore(sheetStore);
    sheetStore.getState().initSheet(bundle);
    return { bundle, api, notify, sheetStore, undoStore };
  }

  describe('cell edits and labels', () => {
    it('formats human-readable labels for edit, clear, and checkbox toggles', () => {
      const bundle = makeBundle();
      const textCol = bundle.columns.find((c) => c.id === COL_PRIMARY)!;
      const checkboxCol = bundle.columns.find((c) => c.id === COL_DONE)!;

      expect(formatCellEditLabel(textCol, 'Updated')).toBe('Edit Task Name');
      expect(formatCellEditLabel(textCol, undefined)).toBe('Clear Task Name');
      expect(formatCellEditLabel(checkboxCol, true)).toBe('Check Done');
      expect(formatCellEditLabel(checkboxCol, undefined)).toBe('Uncheck Done');
    });

    it('undoes and redoes cell edits and cell clears while moving commands between stacks', () => {
      const { sheetStore, undoStore } = setup();

      expect(undoStore.getState().undo()).toBeNull();
      expect(undoStore.getState().redo()).toBeNull();

      const editRes = commitCellEdit({
        doc: sheetStore.getState().doc!,
        rowId: ROW_TASK_A,
        columnId: COL_PRIMARY,
        nextValue: 'Task A Renamed',
        isReadOnly: false,
        dispatch: sheetStore.getState().dispatch,
      });
      expect(editRes).toEqual({ ok: true, skipped: false });
      expect(undoStore.getState().past).toHaveLength(1);
      expect(undoStore.getState().past[0]?.label).toBe('Edit Task Name');

      const clearRes = commitCellEdit({
        doc: sheetStore.getState().doc!,
        rowId: ROW_TASK_A,
        columnId: COL_PRIMARY,
        nextValue: undefined,
        isReadOnly: false,
        dispatch: sheetStore.getState().dispatch,
      });
      expect(clearRes).toEqual({ ok: true, skipped: false });
      expect(undoStore.getState().past).toHaveLength(2);
      expect(undoStore.getState().past[1]?.label).toBe('Clear Task Name');
      expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).cells[COL_PRIMARY]).toBeUndefined();

      undoStore.getState().undo();
      expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).cells[COL_PRIMARY]).toBe('Task A Renamed');
      expect(undoStore.getState().past).toHaveLength(1);
      expect(undoStore.getState().future).toHaveLength(1);

      undoStore.getState().undo();
      expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).cells[COL_PRIMARY]).toBe('Task A');
      expect(undoStore.getState().past).toHaveLength(0);
      expect(undoStore.getState().future).toHaveLength(2);

      undoStore.getState().redo();
      expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).cells[COL_PRIMARY]).toBe('Task A Renamed');
      expect(undoStore.getState().past).toHaveLength(1);
      expect(undoStore.getState().future).toHaveLength(1);

      undoStore.getState().redo();
      expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).cells[COL_PRIMARY]).toBeUndefined();
      expect(undoStore.getState().past).toHaveLength(2);
      expect(undoStore.getState().future).toHaveLength(0);
    });
  });

  describe('schedule edits, derived dates, rollups, and lag adjustment', () => {
    it('restores leaf schedule, auto-scheduled successor dates, and parent rollups on undo/redo', () => {
      const { sheetStore, undoStore } = setup();

      // Move Task A start from Mon 2026-12-07 to Wed 2026-12-09 (duration 2 -> ends Thu 2026-12-10).
      // Task B (FS lag 0, dur 2) shifts to Fri 2026-12-11 .. Mon 2026-12-14.
      // Phase 1 rolls up to 2026-12-09 .. 2026-12-14 (duration 4 working days).
      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_START, value: '2026-12-09' }],
        label: 'Edit Start',
      });

      const after = sheetStore.getState().doc!;
      expect(getRow(after, ROW_TASK_A).cells[COL_END]).toBe('2026-12-10');
      expect(getRow(after, ROW_TASK_B).cells[COL_START]).toBe('2026-12-11');
      expect(getRow(after, ROW_TASK_B).cells[COL_END]).toBe('2026-12-14');
      expect(getRow(after, ROW_PARENT).cells[COL_START]).toBe('2026-12-09');
      expect(getRow(after, ROW_PARENT).cells[COL_END]).toBe('2026-12-14');
      expect(getRow(after, ROW_PARENT).cells[COL_DURATION]).toBe(4);

      undoStore.getState().undo();
      const undone = sheetStore.getState().doc!;
      expect(getRow(undone, ROW_TASK_A).cells[COL_START]).toBe('2026-12-07');
      expect(getRow(undone, ROW_TASK_A).cells[COL_END]).toBe('2026-12-08');
      expect(getRow(undone, ROW_TASK_A).cells[COL_DURATION]).toBe(2);
      expect(getRow(undone, ROW_TASK_B).cells[COL_START]).toBe('2026-12-09');
      expect(getRow(undone, ROW_TASK_B).cells[COL_END]).toBe('2026-12-10');
      expect(getRow(undone, ROW_PARENT).cells[COL_START]).toBe('2026-12-07');
      expect(getRow(undone, ROW_PARENT).cells[COL_END]).toBe('2026-12-10');
      expect(getRow(undone, ROW_PARENT).cells[COL_DURATION]).toBe(4);

      undoStore.getState().redo();
      const redone = sheetStore.getState().doc!;
      expect(getRow(redone, ROW_TASK_A).cells[COL_END]).toBe('2026-12-10');
      expect(getRow(redone, ROW_TASK_B).cells[COL_START]).toBe('2026-12-11');
      expect(getRow(redone, ROW_TASK_B).cells[COL_END]).toBe('2026-12-14');
      expect(getRow(redone, ROW_PARENT).cells[COL_START]).toBe('2026-12-09');
      expect(getRow(redone, ROW_PARENT).cells[COL_END]).toBe('2026-12-14');
    });

    it('restores dependency lagDays and schedule after lag-adjusted row.setSchedule', () => {
      const { sheetStore, undoStore } = setup();

      // Move Task B forward by 2 working days: Wed 2026-12-09 -> Fri 2026-12-11 (end Mon 2026-12-14).
      // Auto-schedule adjusts lagDays from 0 to +2.
      sheetStore.getState().dispatch({
        ops: [
          {
            type: 'row.setSchedule',
            rowId: ROW_TASK_B,
            start: '2026-12-11',
            end: '2026-12-14',
            duration: 2,
          },
        ],
        label: 'Move Task B',
      });

      const after = sheetStore.getState().doc!;
      expect(after.dependencies[0]?.lagDays).toBe(2);
      expect(getRow(after, ROW_TASK_B).cells[COL_START]).toBe('2026-12-11');
      expect(getRow(after, ROW_PARENT).cells[COL_END]).toBe('2026-12-14');

      undoStore.getState().undo();
      const undone = sheetStore.getState().doc!;
      expect(undone.dependencies[0]?.lagDays).toBe(0);
      expect(getRow(undone, ROW_TASK_B).cells[COL_START]).toBe('2026-12-09');
      expect(getRow(undone, ROW_TASK_B).cells[COL_END]).toBe('2026-12-10');
      expect(getRow(undone, ROW_PARENT).cells[COL_END]).toBe('2026-12-10');

      undoStore.getState().redo();
      const redone = sheetStore.getState().doc!;
      expect(redone.dependencies[0]?.lagDays).toBe(2);
      expect(getRow(redone, ROW_TASK_B).cells[COL_START]).toBe('2026-12-11');
      expect(getRow(redone, ROW_PARENT).cells[COL_END]).toBe('2026-12-14');
    });
  });

  describe('stack cap and branching', () => {
    it('caps history at 100 commands and evicts the oldest entries', () => {
      const { sheetStore, undoStore } = setup();
      const total = UNDO_STACK_CAP + 5;

      for (let i = 1; i <= total; i++) {
        sheetStore.getState().dispatch({
          ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: `Edit ${i}` }],
          label: `Edit ${i}`,
        });
      }

      const { past } = undoStore.getState();
      expect(past).toHaveLength(UNDO_STACK_CAP);
      expect(past[0]?.label).toBe('Edit 6');
      expect(past[past.length - 1]?.label).toBe(`Edit ${total}`);
    });

    it('clears future when a new undoable command is dispatched', () => {
      const { sheetStore, undoStore } = setup();

      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'A' }],
        label: 'A',
      });
      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'B' }],
        label: 'B',
      });

      undoStore.getState().undo();
      expect(undoStore.getState().future).toHaveLength(1);

      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'C' }],
        label: 'C',
      });

      expect(undoStore.getState().future).toHaveLength(0);
      expect(undoStore.getState().past.map((cmd) => cmd.label)).toEqual(['A', 'C']);
    });
  });

  describe('non-undoable view-state ops vs mapping ops', () => {
    it('ignores all 8 ViewState fields without pushing to past or clearing future', () => {
      const { sheetStore, undoStore } = setup();

      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'First' }],
        label: 'First',
      });
      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Second' }],
        label: 'Second',
      });
      undoStore.getState().undo();
      expect(undoStore.getState().past).toHaveLength(1);
      expect(undoStore.getState().future).toHaveLength(1);

      const viewStatePatch: ViewState = {
        activeView: 'GRID',
        ganttZoom: 'MONTH',
        showCriticalPath: true,
        showAlerts: false,
        kanbanAutoCompleteOnDone: false,
        kanbanHideParentRows: false,
        gridPaneWidth: 640,
        activeSavedFilterId: null,
      };
      expect(extractUndoableOps([{ type: 'viewConfig.update', patch: viewStatePatch }])).toEqual([]);

      sheetStore.getState().dispatch({
        ops: [{ type: 'viewConfig.update', patch: viewStatePatch }],
        label: 'Change view state',
      });

      expect(undoStore.getState().past).toHaveLength(1);
      expect(undoStore.getState().future).toHaveLength(1);
      expect(sheetStore.getState().doc!.viewConfig.activeView).toBe('GRID');
      expect(sheetStore.getState().doc!.viewConfig.ganttZoom).toBe('MONTH');
    });

    it('records mapping-only viewConfig.update ops and strips ViewState keys from mixed updates', () => {
      const { sheetStore, undoStore } = setup();

      sheetStore.getState().dispatch({
        ops: [
          {
            type: 'viewConfig.update',
            patch: {
              startDateColId: null,
              activeView: 'GRID',
              ganttZoom: 'MONTH',
            },
          },
        ],
        label: 'Update mapping',
      });

      expect(undoStore.getState().past).toHaveLength(1);
      const command = undoStore.getState().past[0]!;
      expect(command.ops).toEqual([{ type: 'viewConfig.update', patch: { startDateColId: null } }]);
      expect(command.inverse).toEqual([
        { type: 'viewConfig.update', patch: { startDateColId: COL_START } },
      ]);

      undoStore.getState().undo();
      const undone = sheetStore.getState().doc!.viewConfig;
      expect(undone.startDateColId).toBe(COL_START);
      expect(undone.activeView).toBe('GRID');
      expect(undone.ganttZoom).toBe('MONTH');

      undoStore.getState().redo();
      const redone = sheetStore.getState().doc!.viewConfig;
      expect(redone.startDateColId).toBeNull();
      expect(redone.activeView).toBe('GRID');
      expect(redone.ganttZoom).toBe('MONTH');
    });

    it('reverts only scheduling/mapping fields on undo when buildSheetSettingsOps includes Kanban ViewState toggles', () => {
      const { sheetStore, undoStore } = setup();
      const before = sheetStore.getState().doc!;
      const draft = {
        ...createSheetSettingsDraft(before),
        dueSoonDaysInput: '7',
        startDateColId: null,
        kanbanAutoCompleteOnDone: false,
        kanbanHideParentRows: false,
      };
      const built = buildSheetSettingsOps(before, draft);
      expect(built.ok).toBe(true);
      if (!built.ok) return;

      expect(built.value.recordUndo).toBe(true);
      expect(built.value.ops).toHaveLength(3);

      const res = sheetStore.getState().dispatch({
        ops: built.value.ops,
        label: built.value.label,
        recordUndo: built.value.recordUndo,
      });
      expect(res.ok).toBe(true);

      const afterSave = sheetStore.getState().doc!;
      expect(afterSave.sheet.dueSoonDays).toBe(7);
      expect(afterSave.viewConfig.startDateColId).toBeNull();
      expect(afterSave.viewConfig.kanbanAutoCompleteOnDone).toBe(false);
      expect(afterSave.viewConfig.kanbanHideParentRows).toBe(false);

      undoStore.getState().undo();
      const afterUndo = sheetStore.getState().doc!;
      expect(afterUndo.sheet.dueSoonDays).toBe(2);
      expect(afterUndo.viewConfig.startDateColId).toBe(COL_START);
      // Non-undoable Kanban ViewState preferences must stay at their new values.
      expect(afterUndo.viewConfig.kanbanAutoCompleteOnDone).toBe(false);
      expect(afterUndo.viewConfig.kanbanHideParentRows).toBe(false);
    });
  });

  describe('lifecycle cleanup', () => {
    it('removes rejected commandIds on 422 while preserving earlier confirmed commands', async () => {
      const bundle = makeBundle();
      let callCount = 0;
      const baseApi = makeOkApi(bundle);
      const api: SyncApiClient = {
        getBundle: baseApi.getBundle,
        postOps: vi.fn(async (sheetId: string, body: OpsRequest) => {
          callCount += 1;
          if (callCount === 2) {
            throw new ApiClientError(422, 'INVALID_CELL_VALUE', 'Rejected by server.');
          }
          return baseApi.postOps(sheetId, body);
        }),
      };

      const { sheetStore, undoStore } = setup({ bundle, api });

      sheetStore.getState().dispatch({
        id: 'cmd-ok',
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Confirmed' }],
        label: 'Confirmed edit',
      });
      await flushMicrotasks(8);

      sheetStore.getState().dispatch({
        id: 'cmd-422',
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Rejected' }],
        label: 'Rejected edit',
      });
      await flushMicrotasks(8);

      expect(undoStore.getState().past.map((c) => c.id)).toEqual(['cmd-ok']);
      expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).cells[COL_PRIMARY]).toBe('Confirmed');
    });

    it('clears past and future on 409 VERSION_CONFLICT refetch', async () => {
      const bundle = makeBundle();
      const freshBundle = makeBundle({ version: 5 });
      const api: SyncApiClient = {
        getBundle: vi.fn(async () => freshBundle),
        postOps: vi.fn(async () => {
          throw new ApiClientError(409, 'VERSION_CONFLICT', 'Version mismatch.');
        }),
      };

      const { sheetStore, undoStore } = setup({ bundle, api });

      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'One' }],
        label: 'One',
      });
      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Two' }],
        label: 'Two',
      });
      undoStore.getState().undo();
      expect(undoStore.getState().past).toHaveLength(1);
      expect(undoStore.getState().future).toHaveLength(1);

      await flushMicrotasks(12);
      expect(undoStore.getState().past).toEqual([]);
      expect(undoStore.getState().future).toEqual([]);
    });

    it('clears past and future when exhausted retries trigger full rollback', async () => {
      const bundle = makeBundle();
      const api: SyncApiClient = {
        getBundle: vi.fn(async () => bundle),
        postOps: vi.fn(async () => {
          throw new ApiClientError(500, 'INTERNAL_ERROR', 'Server down.');
        }),
      };

      const { sheetStore, undoStore } = setup({ bundle, api, retryDelaysMs: [0, 0, 0] });

      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Pending' }],
        label: 'Pending',
      });
      expect(undoStore.getState().past).toHaveLength(1);

      await vi.waitFor(
        () => {
          expect(sheetStore.getState().saveState).toBe('error');
        },
        { timeout: 1000, interval: 5 },
      );
      expect(undoStore.getState().past).toEqual([]);
      expect(undoStore.getState().future).toEqual([]);
    });

    it('clears stack on sheet switch but preserves it on same-sheet re-init', () => {
      const { sheetStore, undoStore } = setup();

      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Keep' }],
        label: 'Keep',
      });
      expect(undoStore.getState().past).toHaveLength(1);

      // Same sheet re-init must NOT clear the stack (e.g. RSC refresh).
      sheetStore.getState().initSheet(makeBundle({ sheetId: SHEET_ID, version: 2 }));
      expect(undoStore.getState().past).toHaveLength(1);

      // Switching to a different sheet clears both past and future.
      sheetStore.getState().initSheet(makeBundle({ sheetId: OTHER_SHEET_ID, version: 1 }));
      expect(undoStore.getState().past).toEqual([]);
      expect(undoStore.getState().future).toEqual([]);
    });

    it('stops receiving lifecycle events after dispose()', () => {
      const { sheetStore, undoStore } = setup();
      undoStore.getState().dispose();

      sheetStore.getState().dispatch({
        ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Ignored' }],
        label: 'Ignored',
      });
      expect(undoStore.getState().past).toEqual([]);
    });
  });
});

describe('use-sheet-shortcuts helpers', () => {
  describe('resolveUndoRedoShortcut', () => {
    it('maps Ctrl/Cmd+Z to undo and Ctrl/Cmd+Y or Ctrl/Cmd+Shift+Z to redo', () => {
      expect(
        resolveUndoRedoShortcut({ key: 'z', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }),
      ).toBe('undo');
      expect(
        resolveUndoRedoShortcut({ key: 'Z', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }),
      ).toBe('undo');
      expect(
        resolveUndoRedoShortcut({ key: 'z', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false }),
      ).toBe('redo');
      expect(
        resolveUndoRedoShortcut({ key: 'Z', ctrlKey: false, metaKey: true, shiftKey: true, altKey: false }),
      ).toBe('redo');
      expect(
        resolveUndoRedoShortcut({ key: 'y', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }),
      ).toBe('redo');
      expect(
        resolveUndoRedoShortcut({ key: 'Y', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }),
      ).toBe('redo');
    });

    it('ignores unsupported combinations, Alt, IME composition, and defaultPrevented events', () => {
      expect(
        resolveUndoRedoShortcut({ key: 'y', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false }),
      ).toBeNull();
      expect(
        resolveUndoRedoShortcut({ key: 'z', ctrlKey: true, metaKey: false, shiftKey: false, altKey: true }),
      ).toBeNull();
      expect(
        resolveUndoRedoShortcut({
          key: 'z',
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          isComposing: true,
        }),
      ).toBeNull();
      expect(
        resolveUndoRedoShortcut({
          key: 'z',
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          defaultPrevented: true,
        }),
      ).toBeNull();
      expect(
        resolveUndoRedoShortcut({ key: 'z', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }),
      ).toBeNull();
    });
  });

  describe('isSearchShortcut', () => {
    it('matches Ctrl/Cmd+F without Shift/Alt/IME/defaultPrevented', () => {
      expect(
        isSearchShortcut({ key: 'f', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }),
      ).toBe(true);
      expect(
        isSearchShortcut({ key: 'F', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }),
      ).toBe(true);
      expect(
        isSearchShortcut({ key: 'f', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false }),
      ).toBe(false);
      expect(
        isSearchShortcut({ key: 'f', ctrlKey: true, metaKey: false, shiftKey: false, altKey: true }),
      ).toBe(false);
      expect(
        isSearchShortcut({
          key: 'f',
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          isComposing: true,
        }),
      ).toBe(false);
      expect(
        isSearchShortcut({
          key: 'f',
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          defaultPrevented: true,
        }),
      ).toBe(false);
      expect(
        isSearchShortcut({ key: 'f', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }),
      ).toBe(false);
    });
  });

  describe('isEditableTarget', () => {
    it('returns true for text inputs, textareas, contenteditable elements, and text nodes inside them', () => {
      expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true);
      expect(isEditableTarget({ tagName: 'input', type: 'text' })).toBe(true);
      expect(isEditableTarget({ tagName: 'INPUT', type: 'date' })).toBe(true);
      expect(isEditableTarget({ tagName: 'TEXTAREA' })).toBe(true);
      expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
      expect(
        isEditableTarget({ tagName: 'DIV', getAttribute: (name: string) => (name === 'contenteditable' ? '' : null) }),
      ).toBe(true);
      expect(
        isEditableTarget({
          tagName: 'DIV',
          getAttribute: (name: string) => (name === 'contenteditable' ? 'plaintext-only' : null),
        }),
      ).toBe(true);
      expect(
        isEditableTarget({
          tagName: 'SPAN',
          closest: (selector: string) =>
            selector === '[contenteditable]'
              ? { getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null) }
              : null,
        }),
      ).toBe(true);
      expect(
        isEditableTarget({
          nodeType: 3,
          parentElement: { tagName: 'TEXTAREA' },
        }),
      ).toBe(true);
    });

    it('returns false for non-editable targets and non-text inputs', () => {
      expect(isEditableTarget(null)).toBe(false);
      expect(isEditableTarget(undefined)).toBe(false);
      expect(isEditableTarget({ tagName: 'DIV' })).toBe(false);
      expect(isEditableTarget({ tagName: 'BUTTON' })).toBe(false);
      expect(isEditableTarget({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
      expect(isEditableTarget({ tagName: 'INPUT', type: 'radio' })).toBe(false);
      expect(
        isEditableTarget({
          tagName: 'DIV',
          getAttribute: (name: string) => (name === 'contenteditable' ? 'false' : null),
        }),
      ).toBe(false);
    });
  });

  describe('hasOpenModalDialog', () => {
    it('detects open dialog, alertdialog, or aria-modal elements', () => {
      expect(hasOpenModalDialog(null)).toBe(false);
      expect(hasOpenModalDialog(undefined)).toBe(false);
      expect(hasOpenModalDialog({ querySelector: () => null })).toBe(false);
      expect(
        hasOpenModalDialog({
          querySelector: (selector) =>
            selector.includes('[role="dialog"]') && selector.includes('[aria-modal="true"]') ? {} : null,
        }),
      ).toBe(true);
    });
  });
});

describe('hierarchy operations & undo', () => {
  const TODAY = '2026-12-08';

  function makeHierarchyRow(
    id: string,
    parentId: string | null,
    position: string,
    overrides?: Partial<Row>,
  ): Row {
    const now = 1_700_000_000_000;
    return {
      id,
      sheetId: SHEET_ID,
      parentId,
      position,
      cells: { [COL_PRIMARY]: id },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  }

  function snapshotTree(bundle: SheetBundle) {
    return bundle.rows
      .map((r) => ({ id: r.id, parentId: r.parentId, position: r.position, collapsed: r.collapsed }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  function setupHierarchy(bundle: SheetBundle, api?: SyncApiClient) {
    const notify = makeNotifier();
    const effectiveApi = api ?? makeOkApi(bundle);
    const sheetStore = createSheetStore({ api: effectiveApi, notify });
    const undoStore = createUndoStore(sheetStore);
    sheetStore.getState().initSheet(bundle);
    return { notify, api: effectiveApi, sheetStore, undoStore };
  }

  it('AC-HIER-01: nests 5+ levels deep, outdents preserving visual order, and restores exact state on undo/redo', () => {
    const bundle = makeBundle({
      dependencies: [],
      rows: [
        makeHierarchyRow('r0', null, 'a0'),
        makeHierarchyRow('r1', null, 'a1'),
        makeHierarchyRow('r2', null, 'a2'),
        makeHierarchyRow('r3', null, 'a3'),
        makeHierarchyRow('r4', null, 'a4'),
        makeHierarchyRow('r5', null, 'a5', {
          cells: {
            [COL_PRIMARY]: 'Leaf 5',
            [COL_START]: '2026-12-07',
            [COL_END]: '2026-12-09',
            [COL_DURATION]: 3,
          },
        }),
      ],
    });
    const { sheetStore, undoStore } = setupHierarchy(bundle);

    const historySnapshots = [snapshotTree(sheetStore.getState().doc!)];
    for (let level = 1; level <= 5; level++) {
      const targets = ['r1', 'r2', 'r3', 'r4', 'r5'].slice(level - 1);
      const ops = buildIndentRowsOps(sheetStore.getState().doc!, targets);
      const res = sheetStore.getState().dispatch({ ops, label: `Indent level ${level}` });
      expect(res.ok).toBe(true);
      historySnapshots.push(snapshotTree(sheetStore.getState().doc!));
    }

    const nestedDoc = sheetStore.getState().doc!;
    const nestedTree = buildDocumentTree(nestedDoc.rows);
    expect(nestedTree.order).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5']);
    expect(nestedTree.depth.get('r5')).toBe(5);
    expect(getRow(nestedDoc, 'r0').cells[COL_START]).toBe('2026-12-07');
    expect(getRow(nestedDoc, 'r0').cells[COL_END]).toBe('2026-12-09');
    expect(getRow(nestedDoc, 'r0').cells[COL_DURATION]).toBe(3);

    // Outdent r3 (under r2) -> r3 moves under r1, keeping r4->r5 nested inside r3.
    const outdentOps = buildOutdentRowsOps(nestedDoc, ['r3']);
    expect(sheetStore.getState().dispatch({ ops: outdentOps, label: 'Outdent r3' }).ok).toBe(true);
    const outdentedDoc = sheetStore.getState().doc!;
    const outdentedTree = buildDocumentTree(outdentedDoc.rows);
    expect(outdentedTree.order).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5']);
    expect(outdentedTree.depth.get('r3')).toBe(2);
    expect(getRow(outdentedDoc, 'r3').parentId).toBe('r1');
    expect(getRow(outdentedDoc, 'r0').cells[COL_END]).toBe('2026-12-09');

    // Undo outdent -> back to depth-5 chain.
    undoStore.getState().undo();
    expect(snapshotTree(sheetStore.getState().doc!)).toEqual(historySnapshots[5]);
    expect(buildDocumentTree(sheetStore.getState().doc!.rows).depth.get('r5')).toBe(5);

    // Undo all 5 indents -> back to flat root rows with cleared parent rollups.
    for (let i = 4; i >= 0; i--) {
      undoStore.getState().undo();
      expect(snapshotTree(sheetStore.getState().doc!)).toEqual(historySnapshots[i]);
    }
    expect(getRow(sheetStore.getState().doc!, 'r0').cells[COL_START]).toBeUndefined();

    // Redo all 5 indents + outdent.
    for (let i = 0; i < 6; i++) {
      undoStore.getState().redo();
    }
    const redoneDoc = sheetStore.getState().doc!;
    expect(buildDocumentTree(redoneDoc.rows).order).toEqual(['r0', 'r1', 'r2', 'r3', 'r4', 'r5']);
    expect(getRow(redoneDoc, 'r3').parentId).toBe('r1');
    expect(getRow(redoneDoc, 'r0').cells[COL_END]).toBe('2026-12-09');
  });

  it('undoes and redoes multi-select outdent with adopted following siblings and duplicate-key rebalance', () => {
    const bundle = makeBundle({
      dependencies: [],
      rows: [
        makeHierarchyRow('p1', null, 'a0'),
        makeHierarchyRow('a', 'p1', 'a0'),
        makeHierarchyRow('b', 'p1', 'a1'),
        makeHierarchyRow('c', 'p1', 'a2'),
        makeHierarchyRow('d', 'p1', 'a3'),
        makeHierarchyRow('p2', null, 'a0'),
      ],
    });
    const { sheetStore, undoStore } = setupHierarchy(bundle);
    const beforeSnap = snapshotTree(sheetStore.getState().doc!);

    const ops = buildOutdentRowsOps(sheetStore.getState().doc!, ['b', 'c']);
    const moveOp = ops.find((op) => op.type === 'rows.move');
    expect(moveOp).toBeDefined();
    if (!moveOp || moveOp.type !== 'rows.move') return;
    const moveIds = moveOp.moves.map((m) => m.rowId);
    expect(new Set(moveIds).size).toBe(moveIds.length);

    expect(sheetStore.getState().dispatch({ ops, label: 'Outdent 2 rows' }).ok).toBe(true);
    const afterDoc = sheetStore.getState().doc!;
    const afterSnap = snapshotTree(afterDoc);
    expect(buildDocumentTree(afterDoc.rows).order).toEqual(['p1', 'a', 'b', 'c', 'd', 'p2']);
    expect(getRow(afterDoc, 'b').parentId).toBeNull();
    expect(getRow(afterDoc, 'c').parentId).toBeNull();
    expect(getRow(afterDoc, 'd').parentId).toBe('c');

    undoStore.getState().undo();
    const undoneDoc = sheetStore.getState().doc!;
    expect(snapshotTree(undoneDoc)).toEqual(beforeSnap);
    expect(buildDocumentTree(undoneDoc.rows).order).toEqual(['p1', 'a', 'b', 'c', 'd', 'p2']);

    undoStore.getState().redo();
    const redoneDoc = sheetStore.getState().doc!;
    expect(snapshotTree(redoneDoc)).toEqual(afterSnap);
    expect(getRow(redoneDoc, 'd').parentId).toBe('c');
  });

  it('AC-HIER-02: collapses/expands a parent with persistence and supports single-step undo for expand/collapse all', async () => {
    const bundle = makeBundle({
      dependencies: [],
      rows: [
        makeHierarchyRow('sec-1', null, 'a0', { collapsed: false }),
        makeHierarchyRow('task-1', 'sec-1', 'a0', { collapsed: true }),
        makeHierarchyRow('sub-1', 'task-1', 'a0', { collapsed: false }),
        makeHierarchyRow('sec-2', null, 'a1', { collapsed: false }),
      ],
    });
    const api = makeOkApi(bundle);
    const { sheetStore, undoStore } = setupHierarchy(bundle, api);

    const collapseOps = buildToggleCollapseOps(sheetStore.getState().doc!, 'sec-1');
    expect(collapseOps).toEqual([{ type: 'row.update', rowId: 'sec-1', patch: { collapsed: true } }]);
    expect(sheetStore.getState().dispatch({ ops: collapseOps, label: 'Collapse row' }).ok).toBe(true);
    expect(getVisibleRows(sheetStore.getState().doc!, { today: TODAY }).map((r) => r.rowId)).toEqual([
      'sec-1',
      'sec-2',
    ]);

    await flushMicrotasks(8);
    expect(api.postOps).toHaveBeenCalledTimes(1);
    const sentReq = vi.mocked(api.postOps).mock.calls[0]?.[1];
    expect(sentReq?.ops).toEqual([{ type: 'row.update', rowId: 'sec-1', patch: { collapsed: true } }]);

    undoStore.getState().undo();
    expect(getVisibleRows(sheetStore.getState().doc!, { today: TODAY }).map((r) => r.rowId)).toEqual([
      'sec-1',
      'task-1',
      'sec-2',
    ]);

    // Mixed state: sec-1 expanded, task-1 collapsed -> Collapse all touches only sec-1 in 1 undo step.
    const collapseAllOps = buildCollapseAllOps(sheetStore.getState().doc!);
    expect(collapseAllOps).toEqual([{ type: 'row.update', rowId: 'sec-1', patch: { collapsed: true } }]);
    expect(
      sheetStore.getState().dispatch({ ops: collapseAllOps, label: 'Collapse all rows' }).ok,
    ).toBe(true);
    expect(getRow(sheetStore.getState().doc!, 'sec-1').collapsed).toBe(true);
    expect(getRow(sheetStore.getState().doc!, 'task-1').collapsed).toBe(true);

    // Expand all touches both collapsed parents in 1 undo step.
    const expandAllOps = buildExpandAllOps(sheetStore.getState().doc!);
    expect(expandAllOps).toEqual([
      { type: 'row.update', rowId: 'sec-1', patch: { collapsed: false } },
      { type: 'row.update', rowId: 'task-1', patch: { collapsed: false } },
    ]);
    expect(sheetStore.getState().dispatch({ ops: expandAllOps, label: 'Expand all rows' }).ok).toBe(
      true,
    );
    expect(getVisibleRows(sheetStore.getState().doc!, { today: TODAY }).map((r) => r.rowId)).toEqual([
      'sec-1',
      'task-1',
      'sub-1',
      'sec-2',
    ]);

    undoStore.getState().undo();
    expect(getRow(sheetStore.getState().doc!, 'sec-1').collapsed).toBe(true);
    expect(getRow(sheetStore.getState().doc!, 'task-1').collapsed).toBe(true);

    undoStore.getState().undo();
    expect(getRow(sheetStore.getState().doc!, 'sec-1').collapsed).toBe(false);
    expect(getRow(sheetStore.getState().doc!, 'task-1').collapsed).toBe(true);
  });

  it('rejects indenting a successor under its own predecessor with CYCLE_DEPENDENCY and rolls back cleanly', async () => {
    const bundle = makeBundle(); // ROW_TASK_A -> ROW_TASK_B FS dependency
    const api = makeOkApi(bundle);
    const { notify, sheetStore, undoStore } = setupHierarchy(bundle, api);
    const beforeDoc = sheetStore.getState().doc!;

    const ops = buildIndentRowsOps(beforeDoc, [ROW_TASK_B]);
    expect(ops).toHaveLength(1);

    const res = sheetStore.getState().dispatch({ ops, label: 'Indent row' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('CYCLE_DEPENDENCY');
    expect(notify.error).toHaveBeenCalledTimes(1);
    expect(sheetStore.getState().doc).toBe(beforeDoc);
    expect(sheetStore.getState().pending).toHaveLength(0);
    expect(undoStore.getState().past).toHaveLength(0);
    await flushMicrotasks(4);
    expect(api.postOps).not.toHaveBeenCalled();
  });

  it('AC-GRID-03: drag-reorder updates exactly 1 row for sibling and parent subtree moves and undoes/redoes cleanly', async () => {
    const bundle = makeBundle({
      dependencies: [],
      rows: [
        makeHierarchyRow('p1', null, 'a0'),
        makeHierarchyRow('c1', 'p1', 'a0'),
        makeHierarchyRow('g1', 'c1', 'a0'),
        makeHierarchyRow('p2', null, 'a1'),
        makeHierarchyRow('p3', null, 'a2'),
      ],
    });
    const api = makeOkApi(bundle);
    const { sheetStore, undoStore } = setupHierarchy(bundle, api);
    const initialDoc = sheetStore.getState().doc!;
    const initialSnap = snapshotTree(initialDoc);

    // 1. Sibling reorder: move p3 before p2 (gapIndex 3, depth 0).
    const sibVisible = getVisibleRows(initialDoc, { today: TODAY });
    const sibDrop = resolveRowDropTarget({
      doc: initialDoc,
      visibleRows: sibVisible,
      draggedRowId: 'p3',
      gapIndex: 3,
      desiredDepth: 0,
    });
    expect(sibDrop.status).toBe('valid');
    if (sibDrop.status !== 'valid') return;
    expect(sibDrop.ops).toHaveLength(1);
    expect(sibDrop.ops[0]?.type).toBe('rows.move');
    if (sibDrop.ops[0]?.type !== 'rows.move') return;
    expect(sibDrop.ops[0].moves).toHaveLength(1);

    expect(sheetStore.getState().dispatch({ ops: sibDrop.ops, label: 'Move row' }).ok).toBe(true);
    const afterSibDoc = sheetStore.getState().doc!;
    expect(buildDocumentTree(afterSibDoc.rows).order).toEqual(['p1', 'c1', 'g1', 'p3', 'p2']);
    expect(diffDocuments(initialDoc, afterSibDoc).rows?.upserted.map((r) => r.id)).toEqual(['p3']);

    await flushMicrotasks(8);
    expect(api.postOps).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.postOps).mock.calls[0]?.[1].ops).toEqual(sibDrop.ops);

    undoStore.getState().undo();
    expect(snapshotTree(sheetStore.getState().doc!)).toEqual(initialSnap);
    undoStore.getState().redo();
    expect(buildDocumentTree(sheetStore.getState().doc!.rows).order).toEqual([
      'p1',
      'c1',
      'g1',
      'p3',
      'p2',
    ]);

    // 2. Parent subtree move: move p1 (with c1 -> g1) to bottom (gapIndex 5, depth 0).
    const midDoc = sheetStore.getState().doc!;
    const midSnap = snapshotTree(midDoc);
    const midVisible = getVisibleRows(midDoc, { today: TODAY });
    const parentDrop = resolveRowDropTarget({
      doc: midDoc,
      visibleRows: midVisible,
      draggedRowId: 'p1',
      gapIndex: 5,
      desiredDepth: 0,
    });
    expect(parentDrop.status).toBe('valid');
    if (parentDrop.status !== 'valid') return;
    expect(parentDrop.ops[0]?.type).toBe('rows.move');
    if (parentDrop.ops[0]?.type !== 'rows.move') return;
    expect(parentDrop.ops[0].moves).toHaveLength(1);

    expect(sheetStore.getState().dispatch({ ops: parentDrop.ops, label: 'Move row' }).ok).toBe(true);
    const afterParentDoc = sheetStore.getState().doc!;
    expect(buildDocumentTree(afterParentDoc.rows).order).toEqual(['p3', 'p2', 'p1', 'c1', 'g1']);
    expect(diffDocuments(midDoc, afterParentDoc).rows?.upserted.map((r) => r.id)).toEqual(['p1']);

    undoStore.getState().undo();
    expect(snapshotTree(sheetStore.getState().doc!)).toEqual(midSnap);
    undoStore.getState().redo();
    expect(buildDocumentTree(sheetStore.getState().doc!.rows).order).toEqual([
      'p3',
      'p2',
      'p1',
      'c1',
      'g1',
    ]);
  });

  it('AC-HIER-03: refuses dropping a parent into its own descendant with zero state mutation', async () => {
    const bundle = makeBundle({
      dependencies: [],
      rows: [
        makeHierarchyRow('p1', null, 'a0'),
        makeHierarchyRow('c1', 'p1', 'a0'),
        makeHierarchyRow('g1', 'c1', 'a0'),
      ],
    });
    const api = makeOkApi(bundle);
    const { notify, sheetStore, undoStore } = setupHierarchy(bundle, api);
    const beforeDoc = sheetStore.getState().doc!;
    const visible = getVisibleRows(beforeDoc, { today: TODAY });

    const drop = resolveRowDropTarget({
      doc: beforeDoc,
      visibleRows: visible,
      draggedRowId: 'p1',
      gapIndex: 2,
      desiredDepth: 2,
    });
    expect(drop.status).toBe('invalid');
    if (drop.status === 'invalid') {
      expect(drop.code).toBe('CYCLE_HIERARCHY');
    }

    // Even if a cyclic rows.move were dispatched directly, the store rejects it cleanly.
    const directRes = sheetStore.getState().dispatch({
      ops: [{ type: 'rows.move', moves: [{ rowId: 'p1', parentId: 'g1', position: 'a0' }] }],
      label: 'Move row',
    });
    expect(directRes.ok).toBe(false);
    if (!directRes.ok) {
      expect(directRes.error.code).toBe('CYCLE_HIERARCHY');
    }
    expect(notify.error).toHaveBeenCalledTimes(1);
    expect(sheetStore.getState().doc).toBe(beforeDoc);
    expect(sheetStore.getState().pending).toHaveLength(0);
    expect(undoStore.getState().past).toHaveLength(0);
    await flushMicrotasks(4);
    expect(api.postOps).not.toHaveBeenCalled();
  });

  it('rejects dragging a successor under its own predecessor with CYCLE_DEPENDENCY and rolls back cleanly', async () => {
    const bundle = makeBundle(); // ROW_TASK_A -> ROW_TASK_B FS dependency
    const api = makeOkApi(bundle);
    const { notify, sheetStore, undoStore } = setupHierarchy(bundle, api);
    const beforeDoc = sheetStore.getState().doc!;
    const visible = getVisibleRows(beforeDoc, { today: TODAY });

    // ROW_PARENT (0), ROW_TASK_A (1), ROW_TASK_B (2). Drop B at gap 2, depth 2 (child of A).
    const drop = resolveRowDropTarget({
      doc: beforeDoc,
      visibleRows: visible,
      draggedRowId: ROW_TASK_B,
      gapIndex: 2,
      desiredDepth: 2,
    });
    expect(drop.status).toBe('valid');
    if (drop.status !== 'valid') return;

    const res = sheetStore.getState().dispatch({ ops: drop.ops, label: 'Move row' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('CYCLE_DEPENDENCY');
    expect(notify.error).toHaveBeenCalledTimes(1);
    expect(sheetStore.getState().doc).toBe(beforeDoc);
    expect(sheetStore.getState().pending).toHaveLength(0);
    expect(undoStore.getState().past).toHaveLength(0);
    await flushMicrotasks(4);
    expect(api.postOps).not.toHaveBeenCalled();
  });
});

describe('predecessor column editing (P2.11)', () => {
  const COL_PRED = 'col-pred';

  function makePredBundle(rows: Row[], dependencies: Dependency[] = []): SheetBundle {
    const base = makeBundle({ rows, dependencies });
    const now = 1_700_000_000_000;
    const predCol: Column = {
      id: COL_PRED,
      sheetId: SHEET_ID,
      name: 'Predecessors',
      type: 'PREDECESSOR',
      config: {},
      position: 'a6',
      width: 140,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    };
    return {
      ...base,
      columns: [...base.columns, predCol],
      viewConfig: { ...base.viewConfig, predecessorColId: COL_PRED },
    };
  }

  function makePredRow(
    id: string,
    parentId: string | null,
    position: string,
    schedule?: { start: string; end: string; duration: number },
  ): Row {
    const now = 1_700_000_000_000;
    return {
      id,
      sheetId: SHEET_ID,
      parentId,
      position,
      cells: {
        [COL_PRIMARY]: id,
        ...(schedule
          ? {
              [COL_START]: schedule.start,
              [COL_END]: schedule.end,
              [COL_DURATION]: schedule.duration,
            }
          : {}),
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    };
  }

  function setupPred(bundle: SheetBundle) {
    const notify = makeNotifier();
    const api = makeOkApi(bundle);
    const sheetStore = createSheetStore({ api, notify });
    const undoStore = createUndoStore(sheetStore);
    sheetStore.getState().initSheet(bundle);
    return { notify, api, sheetStore, undoStore };
  }

  it('AC-GRID-04: sets 3FS+2d with auto-schedule and parent rollup, follows moved row to 6FS+2d, and undoes/redoes cleanly', () => {
    // 1: p1 (parent)
    // 2: t2
    // 3: t3 (Mon 2026-12-07 .. Tue 2026-12-08, dur 2)
    // 4: t4 (Mon 2026-12-07 .. Tue 2026-12-08, dur 2) -> will get pred 3FS+2d
    // 5: t5
    // 6: t6
    const bundle = makePredBundle([
      makePredRow('p1', null, 'a0'),
      makePredRow('t2', 'p1', 'a0', { start: '2026-12-07', end: '2026-12-07', duration: 1 }),
      makePredRow('t3', 'p1', 'a1', { start: '2026-12-07', end: '2026-12-08', duration: 2 }),
      makePredRow('t4', 'p1', 'a2', { start: '2026-12-07', end: '2026-12-08', duration: 2 }),
      makePredRow('t5', null, 'a1'),
      makePredRow('t6', null, 'a2'),
    ]);
    const { sheetStore, undoStore } = setupPred(bundle);

    const editRes = commitPredecessorEdit({
      doc: sheetStore.getState().doc!,
      result: sheetStore.getState().result,
      rowId: 't4',
      columnId: COL_PRED,
      rawText: '3FS+2d',
      isReadOnly: false,
      dispatch: sheetStore.getState().dispatch,
    });
    expect(editRes).toEqual({ ok: true, skipped: false });

    const afterEdit = sheetStore.getState().doc!;
    expect(afterEdit.dependencies).toHaveLength(1);
    expect(afterEdit.dependencies[0]).toMatchObject({
      predecessorRowId: 't3',
      successorRowId: 't4',
      type: 'FS',
      lagDays: 2,
    });
    // t3 ends Tue 2026-12-08; +1 working day -> Wed 2026-12-09; +2d lag -> Fri 2026-12-11 (dur 2 -> Mon 2026-12-14).
    expect(getRow(afterEdit, 't4').cells[COL_START]).toBe('2026-12-11');
    expect(getRow(afterEdit, 't4').cells[COL_END]).toBe('2026-12-14');
    expect(getRow(afterEdit, 'p1').cells[COL_END]).toBe('2026-12-14');

    // Move t3 to display position 6 (after t6).
    const moveRes = sheetStore.getState().dispatch({
      ops: [{ type: 'rows.move', moves: [{ rowId: 't3', parentId: null, position: 'a3' }] }],
      label: 'Move row',
    });
    expect(moveRes.ok).toBe(true);

    const afterMove = sheetStore.getState().doc!;
    const afterMoveResult = sheetStore.getState().result;
    const { displayNumberByRowId } = buildDisplayNumberMaps(afterMove, afterMoveResult);
    expect(displayNumberByRowId.get('t3')).toBe(6);
    expect(buildPredecessorTextMap(afterMove.dependencies, displayNumberByRowId).get('t4')).toBe(
      '6FS+2d',
    );
    expect(afterMove.dependencies[0]?.predecessorRowId).toBe('t3');

    // Undo move -> back to 3FS+2d.
    undoStore.getState().undo();
    const undoneMoveMaps = buildDisplayNumberMaps(
      sheetStore.getState().doc!,
      sheetStore.getState().result,
    );
    expect(
      buildPredecessorTextMap(
        sheetStore.getState().doc!.dependencies,
        undoneMoveMaps.displayNumberByRowId,
      ).get('t4'),
    ).toBe('3FS+2d');

    // Undo predecessor edit -> dependency cleared, dates & rollup restored.
    undoStore.getState().undo();
    const undoneEdit = sheetStore.getState().doc!;
    expect(undoneEdit.dependencies).toHaveLength(0);
    expect(getRow(undoneEdit, 't4').cells[COL_START]).toBe('2026-12-07');
    expect(getRow(undoneEdit, 't4').cells[COL_END]).toBe('2026-12-08');
    expect(getRow(undoneEdit, 'p1').cells[COL_END]).toBe('2026-12-08');

    // Redo predecessor edit + move -> 6FS+2d & shifted rollup restored.
    undoStore.getState().redo();
    undoStore.getState().redo();
    const redone = sheetStore.getState().doc!;
    const redoneMaps = buildDisplayNumberMaps(redone, sheetStore.getState().result);
    expect(buildPredecessorTextMap(redone.dependencies, redoneMaps.displayNumberByRowId).get('t4')).toBe(
      '6FS+2d',
    );
    expect(getRow(redone, 't4').cells[COL_START]).toBe('2026-12-11');
  });

  it('AC-GRID-05: rejects 5SS and cycles with display-number messages and zero state mutation', async () => {
    const now = 1_700_000_000_000;
    const bundle = makePredBundle(
      [
        makePredRow('p1', null, 'a0'),
        makePredRow('r2', 'p1', 'a0'),
        makePredRow('r3', 'p1', 'a1'),
        makePredRow('r4', 'p1', 'a2'),
        makePredRow('r5', null, 'a1'),
      ],
      [
        { id: 'd23', sheetId: SHEET_ID, predecessorRowId: 'r2', successorRowId: 'r3', type: 'FS', lagDays: 0, createdAt: now },
        { id: 'd34', sheetId: SHEET_ID, predecessorRowId: 'r3', successorRowId: 'r4', type: 'FS', lagDays: 0, createdAt: now },
      ],
    );
    const { notify, api, sheetStore, undoStore } = setupPred(bundle);
    const beforeDoc = sheetStore.getState().doc!;

    const ssRes = commitPredecessorEdit({
      doc: beforeDoc,
      result: sheetStore.getState().result,
      rowId: 'r4',
      columnId: COL_PRED,
      rawText: '5SS',
      isReadOnly: false,
      dispatch: sheetStore.getState().dispatch,
    });
    expect(ssRes).toEqual({
      ok: false,
      code: 'UNSUPPORTED_DEPENDENCY_TYPE',
      message: 'Only Finish-to-Start (FS) dependencies are supported',
    });

    const cycleRes = commitPredecessorEdit({
      doc: beforeDoc,
      result: sheetStore.getState().result,
      rowId: 'r2',
      columnId: COL_PRED,
      rawText: '4FS',
      isReadOnly: false,
      dispatch: sheetStore.getState().dispatch,
    });
    expect(cycleRes).toEqual({
      ok: false,
      code: 'CYCLE_DEPENDENCY',
      message: 'Circular dependency: 2 → 3 → 4 → 2',
    });

    expect(notify.error).not.toHaveBeenCalled();
    expect(sheetStore.getState().doc).toBe(beforeDoc);
    expect(sheetStore.getState().pending).toHaveLength(0);
    expect(undoStore.getState().past).toHaveLength(0);
    await flushMicrotasks(4);
    expect(api.postOps).not.toHaveBeenCalled();
  });

  it('locks parent rows and supports Delete/empty clearing with undo/redo', () => {
    const now = 1_700_000_000_000;
    const bundle = makePredBundle(
      [
        makePredRow('p1', null, 'a0'),
        makePredRow('c1', 'p1', 'a0'),
        makePredRow('r3', null, 'a1'),
      ],
      [
        { id: 'd31', sheetId: SHEET_ID, predecessorRowId: 'r3', successorRowId: 'c1', type: 'FS', lagDays: 0, createdAt: now },
      ],
    );
    const { notify, sheetStore, undoStore } = setupPred(bundle);
    const beforeDoc = sheetStore.getState().doc!;

    const parentRes = commitPredecessorEdit({
      doc: beforeDoc,
      result: sheetStore.getState().result,
      rowId: 'p1',
      columnId: COL_PRED,
      rawText: '3FS',
      isReadOnly: true,
      dispatch: sheetStore.getState().dispatch,
    });
    expect(parentRes).toEqual({
      ok: false,
      code: 'PARENT_CANNOT_BE_SUCCESSOR',
      message: 'Parent row 1 cannot have predecessors',
    });
    expect(sheetStore.getState().doc).toBe(beforeDoc);
    expect(notify.error).not.toHaveBeenCalled();

    // Clear c1's predecessors (simulates Delete / Backspace or submitting empty text).
    const clearRes = commitPredecessorEdit({
      doc: sheetStore.getState().doc!,
      result: sheetStore.getState().result,
      rowId: 'c1',
      columnId: COL_PRED,
      rawText: '',
      isReadOnly: false,
      dispatch: sheetStore.getState().dispatch,
    });
    expect(clearRes).toEqual({ ok: true, skipped: false });
    expect(sheetStore.getState().doc!.dependencies).toHaveLength(0);
    expect(undoStore.getState().past[0]?.label).toBe('Clear Predecessors');

    // Clearing again is a no-op.
    const noopRes = commitPredecessorEdit({
      doc: sheetStore.getState().doc!,
      result: sheetStore.getState().result,
      rowId: 'c1',
      columnId: COL_PRED,
      rawText: '',
      isReadOnly: false,
      dispatch: sheetStore.getState().dispatch,
    });
    expect(noopRes).toEqual({ ok: true, skipped: true });
    expect(undoStore.getState().past).toHaveLength(1);

    undoStore.getState().undo();
    expect(sheetStore.getState().doc!.dependencies).toHaveLength(1);
    undoStore.getState().redo();
    expect(sheetStore.getState().doc!.dependencies).toHaveLength(0);
  });
});

describe('row detail drawer operations (P2.12)', () => {
  const COL_HIDDEN = 'col-hidden';

  function makeDrawerBundle(): SheetBundle {
    const base = makeBundle({ dependencies: [] });
    const now = 1_700_000_000_000;
    const hiddenCol: Column = {
      id: COL_HIDDEN,
      sheetId: SHEET_ID,
      name: 'Internal Note',
      type: 'TEXT',
      config: {},
      position: 'a6',
      width: 140,
      hidden: true,
      createdAt: now,
      updatedAt: now,
    };
    return {
      ...base,
      columns: [...base.columns, hiddenCol],
    };
  }

  it('AC-DRW-01 & FR-DRW-3: persists hidden field, notes, links, and structured predecessors with full undo/redo', async () => {
    const bundle = makeDrawerBundle();
    const notify = makeNotifier();
    const api = makeOkApi(bundle);
    const sheetStore = createSheetStore({ api, notify });
    const undoStore = createUndoStore(sheetStore);
    sheetStore.getState().initSheet(bundle);

    // 1. Edit a hidden column field from the drawer.
    expect(
      commitCellEdit({
        doc: sheetStore.getState().doc!,
        rowId: ROW_TASK_A,
        columnId: COL_HIDDEN,
        nextValue: 'Secret spec',
        isReadOnly: false,
        dispatch: sheetStore.getState().dispatch,
        notifyError: false,
      }),
    ).toEqual({ ok: true, skipped: false });
    expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).cells[COL_HIDDEN]).toBe('Secret spec');

    // 2. Edit notes (including markdown & raw <script> text kept intact as plain Markdown string).
    const mdNotes = '## Brief\n- <script>alert(1)</script>\n- [Docs](https://example.com)';
    const notesPlan = planUpdateRowNotes({
      doc: sheetStore.getState().doc!,
      rowId: ROW_TASK_A,
      notes: mdNotes,
    });
    expect(notesPlan.ok && !notesPlan.skipped).toBe(true);
    if (!notesPlan.ok || notesPlan.skipped) return;
    expect(
      sheetStore.getState().dispatch({
        ops: [notesPlan.op],
        label: notesPlan.label,
        notifyError: false,
      }).ok,
    ).toBe(true);
    expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).notes).toBe(mdNotes);

    // 3. Reject javascript: link with zero mutation, then add, edit, and remove valid link.
    const badLink = planAddRowLink({
      doc: sheetStore.getState().doc!,
      rowId: ROW_TASK_A,
      url: 'javascript:alert(1)',
      label: 'Unsafe',
    });
    expect(badLink.ok).toBe(false);

    const addLinkPlan = planAddRowLink({
      doc: sheetStore.getState().doc!,
      rowId: ROW_TASK_A,
      url: 'https://www.figma.com/file/abc',
      label: 'Figma',
      createLinkId: () => 'link-1',
    });
    expect(addLinkPlan.ok && !addLinkPlan.skipped).toBe(true);
    if (!addLinkPlan.ok || addLinkPlan.skipped) return;
    expect(
      sheetStore.getState().dispatch({
        ops: [addLinkPlan.op],
        label: addLinkPlan.label,
        notifyError: false,
      }).ok,
    ).toBe(true);
    expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).links).toEqual([
      { id: 'link-1', url: 'https://www.figma.com/file/abc', label: 'Figma' },
    ]);

    const editLinkPlan = planUpdateRowLink({
      doc: sheetStore.getState().doc!,
      rowId: ROW_TASK_A,
      linkId: 'link-1',
      url: 'https://github.com/acme/repo',
      label: 'Repo',
    });
    expect(editLinkPlan.ok && !editLinkPlan.skipped).toBe(true);
    if (!editLinkPlan.ok || editLinkPlan.skipped) return;
    sheetStore.getState().dispatch({
      ops: [editLinkPlan.op],
      label: editLinkPlan.label,
      notifyError: false,
    });
    expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).links[0]?.label).toBe('Repo');

    const removeLinkPlan = planRemoveRowLink({
      doc: sheetStore.getState().doc!,
      rowId: ROW_TASK_A,
      linkId: 'link-1',
    });
    expect(removeLinkPlan.ok && !removeLinkPlan.skipped).toBe(true);
    if (!removeLinkPlan.ok || removeLinkPlan.skipped) return;
    sheetStore.getState().dispatch({
      ops: [removeLinkPlan.op],
      label: removeLinkPlan.label,
      notifyError: false,
    });
    expect(getRow(sheetStore.getState().doc!, ROW_TASK_A).links).toEqual([]);

    // 4. Structured predecessors: add -> auto-schedule + parent rollup, update lag, remove.
    const addPredPlan = planAddPredecessor({
      doc: sheetStore.getState().doc!,
      result: sheetStore.getState().result,
      successorRowId: ROW_TASK_B,
      predecessorRowId: ROW_TASK_A,
      lagDays: 0,
    });
    expect(addPredPlan.ok && !addPredPlan.skipped).toBe(true);
    if (!addPredPlan.ok || addPredPlan.skipped) return;
    expect(
      sheetStore.getState().dispatch({
        ops: [addPredPlan.op],
        label: addPredPlan.label,
        notifyError: false,
      }).ok,
    ).toBe(true);
    expect(getRow(sheetStore.getState().doc!, ROW_TASK_B).cells[COL_START]).toBe('2026-12-09');

    const lagPlan = planUpdatePredecessorLag({
      doc: sheetStore.getState().doc!,
      result: sheetStore.getState().result,
      successorRowId: ROW_TASK_B,
      predecessorRowId: ROW_TASK_A,
      lagDays: 2,
    });
    expect(lagPlan.ok && !lagPlan.skipped).toBe(true);
    if (!lagPlan.ok || lagPlan.skipped) return;
    sheetStore.getState().dispatch({
      ops: [lagPlan.op],
      label: lagPlan.label,
      notifyError: false,
    });
    // Task A ends Tue 2026-12-08; +1 wd -> Wed 09; +2d lag -> Fri 11 (dur 2 -> Mon 14).
    expect(getRow(sheetStore.getState().doc!, ROW_TASK_B).cells[COL_START]).toBe('2026-12-11');
    expect(getRow(sheetStore.getState().doc!, ROW_TASK_B).cells[COL_END]).toBe('2026-12-14');
    expect(getRow(sheetStore.getState().doc!, ROW_PARENT).cells[COL_END]).toBe('2026-12-14');

    const remPredPlan = planRemovePredecessor({
      doc: sheetStore.getState().doc!,
      result: sheetStore.getState().result,
      successorRowId: ROW_TASK_B,
      predecessorRowId: ROW_TASK_A,
    });
    expect(remPredPlan.ok && !remPredPlan.skipped).toBe(true);
    if (!remPredPlan.ok || remPredPlan.skipped) return;
    sheetStore.getState().dispatch({
      ops: [remPredPlan.op],
      label: remPredPlan.label,
      notifyError: false,
    });
    expect(sheetStore.getState().doc!.dependencies).toHaveLength(0);

    // Flush batched ops to mocked server API and verify zero errors.
    await flushMicrotasks(12);
    expect(api.postOps).toHaveBeenCalled();
    expect(notify.error).not.toHaveBeenCalled();

    // Undo all 8 commands and confirm full restoration.
    for (let i = 0; i < 8; i++) {
      expect(undoStore.getState().undo()).not.toBeNull();
    }
    const undone = sheetStore.getState().doc!;
    expect(getRow(undone, ROW_TASK_A).cells[COL_HIDDEN]).toBeUndefined();
    expect(getRow(undone, ROW_TASK_A).notes).toBe('');
    expect(getRow(undone, ROW_TASK_A).links).toEqual([]);
    expect(undone.dependencies).toHaveLength(0);

    // Redo all 8 commands and confirm end state restored.
    for (let i = 0; i < 8; i++) {
      expect(undoStore.getState().redo()).not.toBeNull();
    }
    const redone = sheetStore.getState().doc!;
    expect(getRow(redone, ROW_TASK_A).cells[COL_HIDDEN]).toBe('Secret spec');
    expect(getRow(redone, ROW_TASK_A).notes).toBe(mdNotes);
    expect(getRow(redone, ROW_TASK_A).links).toEqual([]);
    expect(redone.dependencies).toHaveLength(0);
  });

  it('locks parent cells/predecessors and formats cycle & ancestor/descendant errors by display number', () => {
    const bundle = makeBundle(); // ROW_PARENT (1) -> ROW_TASK_A (2) -> ROW_TASK_B (3)
    const notify = makeNotifier();
    const api = makeOkApi(bundle);
    const sheetStore = createSheetStore({ api, notify });
    sheetStore.getState().initSheet(bundle);
    const doc = sheetStore.getState().doc!;
    const result = sheetStore.getState().result;
    const { displayNumberByRowId } = buildDisplayNumberMaps(doc, result);

    // Parent read-only cell rejected.
    expect(
      commitCellEdit({
        doc,
        rowId: ROW_PARENT,
        columnId: COL_START,
        nextValue: '2026-12-01',
        isReadOnly: true,
        dispatch: sheetStore.getState().dispatch,
        notifyError: false,
      }),
    ).toMatchObject({ ok: false, code: 'READ_ONLY_CELL' });

    // Parent predecessor locked.
    expect(
      planAddPredecessor({
        doc,
        result,
        successorRowId: ROW_PARENT,
        predecessorRowId: ROW_TASK_A,
        lagDays: 0,
      }),
    ).toEqual({
      ok: false,
      code: 'PARENT_CANNOT_BE_SUCCESSOR',
      message: 'Parent row 1 cannot have predecessors',
    });

    // Cycle attempt (A depends on B when A -> B exists) rejected with formatted display numbers.
    const cyclePlan = planAddPredecessor({
      doc,
      result,
      successorRowId: ROW_TASK_A,
      predecessorRowId: ROW_TASK_B,
      lagDays: 0,
    });
    expect(cyclePlan.ok && !cyclePlan.skipped).toBe(true);
    if (!cyclePlan.ok || cyclePlan.skipped) return;
    const cycleDispatch = sheetStore.getState().dispatch({
      ops: [cyclePlan.op],
      label: cyclePlan.label,
      notifyError: false,
    });
    expect(cycleDispatch.ok).toBe(false);
    if (!cycleDispatch.ok) {
      expect(formatPredecessorError(cycleDispatch.error, displayNumberByRowId)).toBe(
        'Circular dependency: 2 → 3 → 2',
      );
    }

    // Ancestor/descendant attempt (Task A depends on Phase 1) rejected with exact row numbers.
    const ancPlan = planAddPredecessor({
      doc,
      result,
      successorRowId: ROW_TASK_A,
      predecessorRowId: ROW_PARENT,
      lagDays: 0,
    });
    expect(ancPlan.ok && !ancPlan.skipped).toBe(true);
    if (!ancPlan.ok || ancPlan.skipped) return;
    const ancDispatch = sheetStore.getState().dispatch({
      ops: [ancPlan.op],
      label: ancPlan.label,
      notifyError: false,
    });
    expect(ancDispatch.ok).toBe(false);
    if (!ancDispatch.ok) {
      expect(formatPredecessorError(ancDispatch.error, displayNumberByRowId)).toBe(
        'Row 2 cannot depend on row 1 (parent/child relationship)',
      );
    }

    expect(sheetStore.getState().doc).toBe(doc);
    expect(notify.error).not.toHaveBeenCalled();
  });

  it('P3.06: ignores showCriticalPath in undo stack and undoes/redoes Auto-Schedule toggle rescheduling', () => {
    const manualBundle = makeBundle({
      autoScheduleEnabled: false,
      rows: [
        {
          id: ROW_PARENT,
          sheetId: SHEET_ID,
          parentId: null,
          position: 'a0',
          cells: {
            [COL_PRIMARY]: 'Phase 1',
            [COL_START]: '2026-12-07',
            [COL_END]: '2026-12-15',
            [COL_DURATION]: 7,
          },
          notes: '',
          links: [],
          collapsed: false,
          createdAt: 0,
          updatedAt: 0,
        },
        {
          id: ROW_TASK_A,
          sheetId: SHEET_ID,
          parentId: ROW_PARENT,
          position: 'a0',
          cells: {
            [COL_PRIMARY]: 'Task A',
            [COL_START]: '2026-12-07',
            [COL_END]: '2026-12-08',
            [COL_DURATION]: 2,
          },
          notes: '',
          links: [],
          collapsed: false,
          createdAt: 0,
          updatedAt: 0,
        },
        {
          id: ROW_TASK_B,
          sheetId: SHEET_ID,
          parentId: ROW_PARENT,
          position: 'a1',
          cells: {
            [COL_PRIMARY]: 'Task B',
            [COL_START]: '2026-12-14',
            [COL_END]: '2026-12-15',
            [COL_DURATION]: 2,
          },
          notes: '',
          links: [],
          collapsed: false,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    });

    const notify = makeNotifier();
    const api = makeOkApi(manualBundle);
    const sheetStore = createSheetStore({ api, notify });
    const undoStore = createUndoStore(sheetStore);
    sheetStore.getState().initSheet(manualBundle);

    const cpOps = buildSetShowCriticalPathOps(sheetStore.getState().doc!, true);
    expect(extractUndoableOps(cpOps)).toEqual([]);
    sheetStore.getState().dispatch({ ops: cpOps, label: 'Show Critical Path', recordUndo: false });
    expect(sheetStore.getState().doc?.viewConfig.showCriticalPath).toBe(true);
    expect(undoStore.getState().past).toHaveLength(0);

    const enableOps = buildToggleAutoScheduleOps(sheetStore.getState().doc!, true);
    sheetStore.getState().dispatch({
      ops: enableOps,
      label: getAutoScheduleToggleLabel(true),
    });
    expect(sheetStore.getState().doc?.sheet.autoScheduleEnabled).toBe(true);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_TASK_B)?.cells[COL_START],
    ).toBe('2026-12-09');
    expect(undoStore.getState().past.map((c) => c.label)).toEqual(['Enable Auto-Schedule']);

    undoStore.getState().undo();
    expect(sheetStore.getState().doc?.sheet.autoScheduleEnabled).toBe(false);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_TASK_B)?.cells[COL_START],
    ).toBe('2026-12-14');

    undoStore.getState().redo();
    expect(sheetStore.getState().doc?.sheet.autoScheduleEnabled).toBe(true);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_TASK_B)?.cells[COL_START],
    ).toBe('2026-12-09');
  });

  it('P3.07: treats kanbanHideParentRows as non-undoable and records Kanban auto-complete move as one undo step', () => {
    const COL_PCT = 'col-pct';
    const base = makeBundle();
    const kanbanBundle: SheetBundle = {
      ...base,
      sheet: {
        ...base.sheet,
        autoStatusRollupEnabled: true,
        percentRollupMode: 'SIMPLE',
      },
      viewConfig: {
        ...base.viewConfig,
        activeView: 'KANBAN',
        percentCompleteColId: COL_PCT,
        statusColId: COL_STATUS,
        kanbanGroupByColId: COL_STATUS,
        doneOptionIds: [OPT_DONE],
        statusNotStartedOptionId: OPT_TODO,
        statusInProgressOptionId: OPT_TODO,
        statusDoneOptionId: OPT_DONE,
        kanbanAutoCompleteOnDone: true,
        kanbanHideParentRows: true,
      },
      columns: [
        ...base.columns,
        {
          id: COL_PCT,
          sheetId: SHEET_ID,
          name: '% Complete',
          type: 'PROGRESS',
          config: {},
          position: 'a9',
          width: 120,
          hidden: false,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      rows: [
        {
          id: ROW_PARENT,
          sheetId: SHEET_ID,
          parentId: null,
          position: 'a0',
          cells: {
            [COL_PRIMARY]: 'Section',
            [COL_STATUS]: OPT_TODO,
            [COL_PCT]: 50,
          },
          notes: '',
          links: [],
          collapsed: false,
          createdAt: 0,
          updatedAt: 0,
        },
        {
          id: ROW_TASK_A,
          sheetId: SHEET_ID,
          parentId: ROW_PARENT,
          position: 'a0',
          cells: {
            [COL_PRIMARY]: 'Leaf A',
            [COL_STATUS]: OPT_TODO,
            [COL_PCT]: 0,
          },
          notes: '',
          links: [],
          collapsed: false,
          createdAt: 0,
          updatedAt: 0,
        },
        {
          id: ROW_TASK_B,
          sheetId: SHEET_ID,
          parentId: ROW_PARENT,
          position: 'a1',
          cells: {
            [COL_PRIMARY]: 'Leaf B',
            [COL_STATUS]: OPT_DONE,
            [COL_PCT]: 100,
          },
          notes: '',
          links: [],
          collapsed: false,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    };

    const notify = makeNotifier();
    const api = makeOkApi(kanbanBundle);
    const sheetStore = createSheetStore({ api, notify });
    const undoStore = createUndoStore(sheetStore);
    sheetStore.getState().initSheet(kanbanBundle);

    const toggleOps = buildSetKanbanHideParentRowsOps(sheetStore.getState().doc!, false);
    expect(extractUndoableOps(toggleOps)).toEqual([]);
    sheetStore.getState().dispatch({
      ops: toggleOps,
      label: 'Show parent rows',
      recordUndo: false,
    });
    expect(sheetStore.getState().doc?.viewConfig.kanbanHideParentRows).toBe(false);
    expect(undoStore.getState().past).toHaveLength(0);

    const movePlan = planKanbanCardMove({
      doc: sheetStore.getState().doc!,
      result: sheetStore.getState().result,
      rowId: ROW_TASK_A,
      targetOptionId: OPT_DONE,
    });
    expect(movePlan.status).toBe('valid');
    if (movePlan.status !== 'valid') return;
    expect(movePlan.autoCompleted).toBe(true);

    sheetStore.getState().dispatch({ ops: movePlan.ops, label: movePlan.label });
    expect(undoStore.getState().past).toHaveLength(1);
    expect(undoStore.getState().past[0]?.label).toBe('Move "Leaf A" to Done');
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_TASK_A)?.cells[COL_STATUS],
    ).toBe(OPT_DONE);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_TASK_A)?.cells[COL_PCT],
    ).toBe(100);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_PARENT)?.cells[COL_PCT],
    ).toBe(100);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_PARENT)?.cells[COL_STATUS],
    ).toBe(OPT_DONE);

    undoStore.getState().undo();
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_TASK_A)?.cells[COL_STATUS],
    ).toBe(OPT_TODO);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_TASK_A)?.cells[COL_PCT],
    ).toBe(0);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_PARENT)?.cells[COL_PCT],
    ).toBe(50);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_PARENT)?.cells[COL_STATUS],
    ).toBe(OPT_TODO);

    undoStore.getState().redo();
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_TASK_A)?.cells[COL_PCT],
    ).toBe(100);
    expect(
      sheetStore.getState().doc?.rows.find((r) => r.id === ROW_PARENT)?.cells[COL_STATUS],
    ).toBe(OPT_DONE);
  });

  it('treats showAlerts toggle (buildSetShowAlertsOps) as non-undoable and leaves past/future intact', () => {
    const bundle = makeBundle();
    const sheetStore = createSheetStore({ api: makeOkApi(bundle), notify: makeNotifier() });
    const undoStore = createUndoStore(sheetStore);
    sheetStore.getState().initSheet(bundle);

    sheetStore.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Initial edit' }],
      label: 'Initial edit',
    });
    expect(undoStore.getState().past).toHaveLength(1);
    expect(sheetStore.getState().doc!.viewConfig.showAlerts).toBe(true);

    const hideOps = buildSetShowAlertsOps(sheetStore.getState().doc!, false);
    expect(hideOps).toEqual([{ type: 'viewConfig.update', patch: { showAlerts: false } }]);
    expect(buildSetShowAlertsOps(sheetStore.getState().doc!, true)).toEqual([]);

    sheetStore.getState().dispatch({ ops: hideOps, label: 'Hide visual alerts', recordUndo: false });
    expect(sheetStore.getState().doc!.viewConfig.showAlerts).toBe(false);
    expect(undoStore.getState().past).toHaveLength(1);
    expect(undoStore.getState().future).toHaveLength(0);

    // Even if a caller omits recordUndo: false, extractUndoableOps skips showAlerts.
    sheetStore.getState().dispatch({
      ops: buildSetShowAlertsOps(sheetStore.getState().doc!, true),
      label: 'Show visual alerts',
    });
    expect(sheetStore.getState().doc!.viewConfig.showAlerts).toBe(true);
    expect(undoStore.getState().past).toHaveLength(1);
    expect(undoStore.getState().future).toHaveLength(0);
  });

  it('canUndoCommand returns true only when commandId matches the top of past', () => {
    const past = [{ id: 'cmd-1' }, { id: 'cmd-2' }];
    expect(canUndoCommand(past, 'cmd-2')).toBe(true);
    expect(canUndoCommand(past, 'cmd-1')).toBe(false);
    expect(canUndoCommand(past, 'cmd-3')).toBe(false);
    expect(canUndoCommand(past, null)).toBe(false);
    expect(canUndoCommand([], 'cmd-1')).toBe(false);

    // Simulates Ctrl+Z removing the top command before a stale toast Undo click.
    const bundle = makeBundle();
    const sheetStore = createSheetStore({ api: makeOkApi(bundle), notify: makeNotifier() });
    const undoStore = createUndoStore(sheetStore);
    sheetStore.getState().initSheet(bundle);

    const res1 = sheetStore.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'First' }],
      label: 'First edit',
    });
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;
    expect(canUndoCommand(undoStore.getState().past, res1.commandId)).toBe(true);

    undoStore.getState().undo();
    expect(canUndoCommand(undoStore.getState().past, res1.commandId)).toBe(false);

    // A newer command on top also invalidates an older toast commandId.
    const res2 = sheetStore.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Second' }],
      label: 'Second edit',
    });
    const res3 = sheetStore.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_TASK_A, columnId: COL_PRIMARY, value: 'Third' }],
      label: 'Third edit',
    });
    expect(res2.ok && res3.ok).toBe(true);
    if (!res2.ok || !res3.ok) return;
    expect(canUndoCommand(undoStore.getState().past, res2.commandId)).toBe(false);
    expect(canUndoCommand(undoStore.getState().past, res3.commandId)).toBe(true);
  });
});
