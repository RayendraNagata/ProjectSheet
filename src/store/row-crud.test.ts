import { describe, expect, it, vi } from 'vitest';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import { diffDocuments } from '@/lib/sheet/diff';
import type { OpsRequest, OpsResponse } from '@/lib/sheet/ops';
import {
  buildBulkSingleSelectOps,
  buildDeleteRowsOps,
  buildDuplicateRowOps,
  buildInsertRowOps,
} from '@/lib/sheet/tree-ops';
import type { Column, Dependency, Row, SheetBundle } from '@/lib/sheet/types';
import { createSheetStore, type SyncApiClient, type SyncNotifier } from './sheet-store';
import { createUndoStore } from './undo-stack';

const SHEET_ID = 'sheet-1';
const COL_PRIMARY = 'col-primary';
const COL_STATUS = 'col-status';
const OPT_TODO = 'opt-todo';
const OPT_IN_PROG = 'opt-in-prog';
const OPT_DONE = 'opt-done';

function makeRow(
  id: string,
  parentId: string | null,
  position: string,
  name: string,
  status?: string,
): Row {
  return {
    id,
    sheetId: SHEET_ID,
    parentId,
    position,
    cells: {
      [COL_PRIMARY]: name,
      ...(status !== undefined ? { [COL_STATUS]: status } : {}),
    },
    notes: '',
    links: [],
    collapsed: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

function makeBundle(): SheetBundle {
  const columns: Column[] = [
    {
      id: COL_PRIMARY,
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
          { id: OPT_TODO, label: 'Not Started', color: 'gray' },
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
  ];

  const rows: Row[] = [
    makeRow('sec-1', null, 'a0', 'Section 1', OPT_TODO),
    makeRow('task-1', 'sec-1', 'a0', 'Task 1', OPT_TODO),
    makeRow('sub-1', 'task-1', 'a0', 'Subtask 1', OPT_TODO),
    makeRow('task-2', 'sec-1', 'a1', 'Task 2', OPT_TODO),
    makeRow('sec-2', null, 'a1', 'Section 2', OPT_TODO),
    makeRow('other-task', 'sec-2', 'a0', 'Other Task', OPT_TODO),
  ];

  const dependencies: Dependency[] = [
    {
      id: 'dep-internal',
      sheetId: SHEET_ID,
      predecessorRowId: 'sub-1',
      successorRowId: 'task-2',
      type: 'FS',
      lagDays: 1,
      createdAt: 0,
    },
    {
      id: 'dep-cross-out',
      sheetId: SHEET_ID,
      predecessorRowId: 'task-2',
      successorRowId: 'other-task',
      type: 'FS',
      lagDays: 0,
      createdAt: 0,
    },
  ];

  return {
    sheet: {
      id: SHEET_ID,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Row CRUD Sheet',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: true,
      dueSoonDays: 2,
      createdAt: 0,
      updatedAt: 0,
    },
    viewConfig: {
      sheetId: SHEET_ID,
      primaryColId: COL_PRIMARY,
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
    dependencies,
    savedFilters: [],
    conditionalRules: [],
  };
}

function makeOkApi(initialBundle: SheetBundle): SyncApiClient {
  let serverDoc = initialBundle;
  let version = initialBundle.sheet.version;
  return {
    getBundle: vi.fn(async () => serverDoc),
    postOps: vi.fn(async (_sheetId: string, body: OpsRequest): Promise<OpsResponse> => {
      const outcome = applyOpsAndRecalculate(serverDoc, body.ops);
      if (!outcome.ok) {
        throw new Error(outcome.error.message);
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

function setup() {
  const bundle = makeBundle();
  const notify: SyncNotifier = { error: vi.fn(), warning: vi.fn() };
  const sheetStore = createSheetStore({ api: makeOkApi(bundle), notify });
  const undoStore = createUndoStore(sheetStore);
  sheetStore.getState().initSheet(bundle);
  return { bundle, notify, sheetStore, undoStore };
}

describe('row CRUD & bulk actions integration (AC-GRID-02, FR-HIER-7)', () => {
  it('supports insert above/below and duplicate subtree (no deps copied) with undo/redo', () => {
    const { sheetStore, undoStore } = setup();

    const insertPlan = buildInsertRowOps(sheetStore.getState().doc!, {
      referenceRowId: 'task-2',
      placement: 'below',
    })!;
    expect(sheetStore.getState().dispatch({ ops: insertPlan.ops, label: 'Insert row' }).ok).toBe(true);
    expect(sheetStore.getState().doc!.rows.some((r) => r.id === insertPlan.newRowId)).toBe(true);

    undoStore.getState().undo();
    expect(sheetStore.getState().doc!.rows.some((r) => r.id === insertPlan.newRowId)).toBe(false);

    undoStore.getState().redo();
    expect(sheetStore.getState().doc!.rows.some((r) => r.id === insertPlan.newRowId)).toBe(true);

    const dupPlan = buildDuplicateRowOps(sheetStore.getState().doc!, 'sec-1')!;
    expect(sheetStore.getState().dispatch({ ops: dupPlan.ops, label: 'Duplicate row' }).ok).toBe(true);
    expect(sheetStore.getState().doc!.dependencies).toHaveLength(2);
    expect(sheetStore.getState().doc!.rows).toHaveLength(12);

    undoStore.getState().undo();
    expect(sheetStore.getState().doc!.rows).toHaveLength(7);
  });

  it('AC-GRID-02: executes bulk SINGLE_SELECT update (skipping locked parents) and bulk delete as single undo steps', () => {
    const { sheetStore, undoStore } = setup();

    const bulkStatusOps = buildBulkSingleSelectOps(
      sheetStore.getState().doc!,
      sheetStore.getState().result,
      ['sec-1', 'task-1', 'sub-1', 'task-2'],
      COL_STATUS,
      OPT_DONE,
    );
    expect(bulkStatusOps).toHaveLength(2);

    const statusRes = sheetStore.getState().dispatch({
      ops: bulkStatusOps,
      label: 'Set Status to Done (2 rows)',
    });
    expect(statusRes.ok).toBe(true);
    expect(undoStore.getState().past).toHaveLength(1);

    const afterStatus = sheetStore.getState().doc!;
    expect(afterStatus.rows.find((r) => r.id === 'sub-1')?.cells[COL_STATUS]).toBe(OPT_DONE);
    expect(afterStatus.rows.find((r) => r.id === 'task-2')?.cells[COL_STATUS]).toBe(OPT_DONE);
    // Parent statuses automatically rolled up to Done.
    expect(afterStatus.rows.find((r) => r.id === 'task-1')?.cells[COL_STATUS]).toBe(OPT_DONE);
    expect(afterStatus.rows.find((r) => r.id === 'sec-1')?.cells[COL_STATUS]).toBe(OPT_DONE);

    undoStore.getState().undo();
    const undoneStatus = sheetStore.getState().doc!;
    expect(undoneStatus.rows.find((r) => r.id === 'sub-1')?.cells[COL_STATUS]).toBe(OPT_TODO);
    expect(undoneStatus.rows.find((r) => r.id === 'task-2')?.cells[COL_STATUS]).toBe(OPT_TODO);
    expect(undoneStatus.rows.find((r) => r.id === 'sec-1')?.cells[COL_STATUS]).toBe(OPT_TODO);

    const bulkDeleteOps = buildDeleteRowsOps(sheetStore.getState().doc!, ['task-2', 'other-task']);
    expect(sheetStore.getState().dispatch({ ops: bulkDeleteOps, label: 'Delete 2 rows' }).ok).toBe(true);
    expect(sheetStore.getState().doc!.rows.map((r) => r.id)).not.toContain('task-2');
    expect(sheetStore.getState().doc!.rows.map((r) => r.id)).not.toContain('other-task');
    expect(undoStore.getState().past).toHaveLength(1);
    expect(undoStore.getState().past[0]?.label).toBe('Delete 2 rows');
    expect(undoStore.getState().future).toHaveLength(0);

    undoStore.getState().undo();
    expect(sheetStore.getState().doc!.rows).toHaveLength(6);
    expect(sheetStore.getState().doc!.dependencies).toHaveLength(2);
  });

  it('AC-HIER-07 / FR-HIER-7: deletes a parent subtree and restores entire subtree + dependencies on undo', () => {
    const { sheetStore, undoStore } = setup();

    const deleteOps = buildDeleteRowsOps(sheetStore.getState().doc!, ['sec-1']);
    expect(sheetStore.getState().dispatch({ ops: deleteOps, label: 'Delete 4 rows' }).ok).toBe(true);

    expect(sheetStore.getState().doc!.rows.map((r) => r.id)).toEqual(['sec-2', 'other-task']);
    expect(sheetStore.getState().doc!.dependencies).toEqual([]);

    undoStore.getState().undo();
    const restored = sheetStore.getState().doc!;
    expect(restored.rows.map((r) => r.id).sort()).toEqual([
      'other-task',
      'sec-1',
      'sec-2',
      'sub-1',
      'task-1',
      'task-2',
    ]);
    expect(restored.rows.find((r) => r.id === 'sub-1')?.parentId).toBe('task-1');
    expect(restored.rows.find((r) => r.id === 'task-1')?.parentId).toBe('sec-1');
    expect(restored.dependencies).toHaveLength(2);
    expect(restored.dependencies.map((d) => d.id).sort()).toEqual(['dep-cross-out', 'dep-internal']);

    undoStore.getState().redo();
    expect(sheetStore.getState().doc!.rows.map((r) => r.id)).toEqual(['sec-2', 'other-task']);
    expect(sheetStore.getState().doc!.dependencies).toEqual([]);
  });
});
