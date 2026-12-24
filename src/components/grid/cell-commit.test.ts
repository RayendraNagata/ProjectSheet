import { describe, expect, it, vi } from 'vitest';
import { getReadOnlyColumnIds } from '@/lib/sheet/column-mapping';
import type { Column, SheetBundle } from '@/lib/sheet/types';
import { createSheetStore, type SyncApiClient, type SyncNotifier } from '@/store/sheet-store';
import { canEditCell, commitCellEdit } from './cell-edit-helpers';

const SHEET_ID = 'sheet-test';
const PRIMARY_COL = 'col-name';
const START_COL = 'col-start';
const END_COL = 'col-end';
const DUR_COL = 'col-dur';
const PCT_COL = 'col-pct';
const CHK_COL = 'col-done';
const TAGS_COL = 'col-tags';

function makeFixture(workingDaysEnabled: boolean): SheetBundle {
  const columns: Column[] = [
    {
      id: PRIMARY_COL,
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
      id: START_COL,
      sheetId: SHEET_ID,
      name: 'Start Date',
      type: 'DATE',
      config: {},
      position: 'a1',
      width: 120,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: END_COL,
      sheetId: SHEET_ID,
      name: 'End Date',
      type: 'DATE',
      config: {},
      position: 'a2',
      width: 120,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: DUR_COL,
      sheetId: SHEET_ID,
      name: 'Duration',
      type: 'DURATION',
      config: {},
      position: 'a3',
      width: 90,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: PCT_COL,
      sheetId: SHEET_ID,
      name: '% Complete',
      type: 'PROGRESS',
      config: {},
      position: 'a4',
      width: 110,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: CHK_COL,
      sheetId: SHEET_ID,
      name: 'Flag',
      type: 'CHECKBOX',
      config: {},
      position: 'a5',
      width: 70,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: TAGS_COL,
      sheetId: SHEET_ID,
      name: 'Tags',
      type: 'MULTI_SELECT',
      config: {
        options: [
          { id: 'opt-1', label: 'Design', color: 'blue' },
          { id: 'opt-2', label: 'Backend', color: 'green' },
        ],
      },
      position: 'a6',
      width: 160,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
  ];

  return {
    sheet: {
      id: SHEET_ID,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Test Sheet',
      position: 'a0',
      version: 0,
      workingDaysEnabled,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: 2,
      createdAt: 0,
      updatedAt: 0,
    },
    viewConfig: {
      sheetId: SHEET_ID,
      primaryColId: PRIMARY_COL,
      startDateColId: START_COL,
      endDateColId: END_COL,
      durationColId: DUR_COL,
      percentCompleteColId: PCT_COL,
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
      updatedAt: 0,
    },
    columns,
    rows: [
      {
        id: 'parent-1',
        sheetId: SHEET_ID,
        parentId: null,
        position: 'a0',
        cells: { [PRIMARY_COL]: 'Phase 1' },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: 0,
        updatedAt: 0,
      },
      {
        id: 'leaf-1',
        sheetId: SHEET_ID,
        parentId: 'parent-1',
        position: 'a0',
        cells: {
          [PRIMARY_COL]: 'Task A',
          [START_COL]: '2027-01-08',
          [DUR_COL]: 1,
          [END_COL]: '2027-01-08',
          [PCT_COL]: 20,
        },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: 0,
        updatedAt: 0,
      },
    ],
    dependencies: [],
    savedFilters: [],
    conditionalRules: [],
  };
}

function setupStore(workingDaysEnabled = true) {
  const api: SyncApiClient = {
    postOps: vi.fn(async () => ({ version: 1, patch: {}, warnings: [] })),
    getBundle: vi.fn(async () => makeFixture(workingDaysEnabled)),
  };
  const notify: SyncNotifier = {
    error: vi.fn(),
    warning: vi.fn(),
  };
  const store = createSheetStore({ api, notify });
  store.getState().initSheet(makeFixture(workingDaysEnabled));
  return { store, notify, api };
}

describe('cell commit integration', () => {
  it('skips dispatch when normalized value is unchanged', () => {
    const { store } = setupStore(true);
    const outcome = commitCellEdit({
      doc: store.getState().doc!,
      rowId: 'leaf-1',
      columnId: PRIMARY_COL,
      nextValue: 'Task A',
      isReadOnly: false,
      dispatch: store.getState().dispatch,
    });

    expect(outcome).toEqual({ ok: true, skipped: true });
    expect(store.getState().pending).toHaveLength(0);
  });

  it('AC-DATE-01: Fri 2027-01-08 + Duration 2 yields Mon 2027-01-11 (working days ON) and Sat 2027-01-09 (OFF)', () => {
    const on = setupStore(true);
    const resOn = commitCellEdit({
      doc: on.store.getState().doc!,
      rowId: 'leaf-1',
      columnId: DUR_COL,
      nextValue: 2,
      isReadOnly: false,
      dispatch: on.store.getState().dispatch,
    });
    expect(resOn).toEqual({ ok: true, skipped: false });
    const leafOn = on.store.getState().doc!.rows.find((r) => r.id === 'leaf-1')!;
    expect(leafOn.cells[END_COL]).toBe('2027-01-11');

    const off = setupStore(false);
    const resOff = commitCellEdit({
      doc: off.store.getState().doc!,
      rowId: 'leaf-1',
      columnId: DUR_COL,
      nextValue: 2,
      isReadOnly: false,
      dispatch: off.store.getState().dispatch,
    });
    expect(resOff).toEqual({ ok: true, skipped: false });
    const leafOff = off.store.getState().doc!.rows.find((r) => r.id === 'leaf-1')!;
    expect(leafOff.cells[END_COL]).toBe('2027-01-09');
  });

  it('AC-DATE-03: rejects End before Start, keeps previous value, and honors notifyError', () => {
    const { store, notify } = setupStore(true);

    const silentRes = commitCellEdit({
      doc: store.getState().doc!,
      rowId: 'leaf-1',
      columnId: END_COL,
      nextValue: '2027-01-07',
      isReadOnly: false,
      dispatch: store.getState().dispatch,
      notifyError: false,
    });
    expect(silentRes.ok).toBe(false);
    if (!silentRes.ok) {
      expect(silentRes.code).toBe('END_BEFORE_START');
    }
    expect(notify.error).not.toHaveBeenCalled();
    expect(store.getState().pending).toHaveLength(0);
    expect(store.getState().doc!.rows.find((r) => r.id === 'leaf-1')!.cells[END_COL]).toBe(
      '2027-01-08',
    );

    const toastedRes = commitCellEdit({
      doc: store.getState().doc!,
      rowId: 'leaf-1',
      columnId: END_COL,
      nextValue: '2027-01-07',
      isReadOnly: false,
      dispatch: store.getState().dispatch,
      notifyError: true,
    });
    expect(toastedRes.ok).toBe(false);
    expect(notify.error).toHaveBeenCalledTimes(1);
  });

  it('AC-HIER-04: locks parent rollup cells and updates parent rollups on leaf edit', () => {
    const { store } = setupStore(true);
    const doc = store.getState().doc!;
    const result = store.getState().result!;
    const readOnly = getReadOnlyColumnIds('parent-1', doc, result);

    expect(readOnly.has(START_COL)).toBe(true);
    expect(readOnly.has(END_COL)).toBe(true);
    expect(readOnly.has(DUR_COL)).toBe(true);
    expect(readOnly.has(PCT_COL)).toBe(true);

    const endCol = doc.columns.find((c) => c.id === END_COL)!;
    expect(canEditCell(endCol, readOnly.has(END_COL))).toBe(false);

    const rejected = commitCellEdit({
      doc,
      rowId: 'parent-1',
      columnId: END_COL,
      nextValue: '2027-01-20',
      isReadOnly: readOnly.has(END_COL),
      dispatch: store.getState().dispatch,
      notifyError: false,
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.code).toBe('READ_ONLY_CELL');
    }

    const leafEdit = commitCellEdit({
      doc,
      rowId: 'leaf-1',
      columnId: PCT_COL,
      nextValue: 80,
      isReadOnly: false,
      dispatch: store.getState().dispatch,
    });
    expect(leafEdit).toEqual({ ok: true, skipped: false });
    expect(store.getState().doc!.rows.find((r) => r.id === 'parent-1')!.cells[PCT_COL]).toBe(80);
  });

  it('toggles CHECKBOX directly and commits MULTI_SELECT in option order as a single op', () => {
    const { store } = setupStore(true);

    const chkOn = commitCellEdit({
      doc: store.getState().doc!,
      rowId: 'leaf-1',
      columnId: CHK_COL,
      nextValue: true,
      isReadOnly: false,
      dispatch: store.getState().dispatch,
    });
    expect(chkOn).toEqual({ ok: true, skipped: false });
    expect(store.getState().doc!.rows.find((r) => r.id === 'leaf-1')!.cells[CHK_COL]).toBe(true);

    const chkOff = commitCellEdit({
      doc: store.getState().doc!,
      rowId: 'leaf-1',
      columnId: CHK_COL,
      nextValue: undefined,
      isReadOnly: false,
      dispatch: store.getState().dispatch,
    });
    expect(chkOff).toEqual({ ok: true, skipped: false });
    expect(store.getState().doc!.rows.find((r) => r.id === 'leaf-1')!.cells[CHK_COL]).toBeUndefined();

    const multiRes = commitCellEdit({
      doc: store.getState().doc!,
      rowId: 'leaf-1',
      columnId: TAGS_COL,
      nextValue: ['opt-2', 'opt-1'],
      isReadOnly: false,
      dispatch: store.getState().dispatch,
    });
    expect(multiRes).toEqual({ ok: true, skipped: false });
    expect(store.getState().doc!.rows.find((r) => r.id === 'leaf-1')!.cells[TAGS_COL]).toEqual([
      'opt-1',
      'opt-2',
    ]);
  });
});
