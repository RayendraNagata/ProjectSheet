import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import {
  buildChangeColumnTypeOps,
  buildDeleteColumnOps,
  buildInsertColumnOps,
  buildRenameColumnOps,
  buildReorderColumnOps,
  buildResizeColumnOps,
  buildSetColumnHiddenOps,
  buildShowAllHiddenColumnsOps,
  buildUpdateNumberConfigOps,
  buildUpdateSelectOptionsOps,
  getOrderedNonPrimaryColumns,
  previewColumnTypeChangeDetails,
} from '@/lib/sheet/column-ops';
import { diffDocuments } from '@/lib/sheet/diff';
import type { OpsRequest, OpsResponse, SheetOp } from '@/lib/sheet/ops';
import type { Column, SheetBundle } from '@/lib/sheet/types';
import { createSheetStore } from './sheet-store';
import { createUndoStore } from './undo-stack';

const SHEET_ID = 'sheet-col-test';
const COL_PRIMARY = 'col-primary';
const COL_START = 'col-start';
const COL_END = 'col-end';
const COL_STATUS = 'col-status';
const COL_BUDGET = 'col-budget';
const OPT_TODO = 'opt-todo';
const OPT_PROG = 'opt-prog';
const OPT_DONE = 'opt-done';
const ROW_1 = 'row-1';

function makeBundle(): SheetBundle {
  const now = 1_700_000_000_000;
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
      createdAt: now,
      updatedAt: now,
    },
    {
      id: COL_START,
      sheetId: SHEET_ID,
      name: 'Start Date',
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
      sheetId: SHEET_ID,
      name: 'End Date',
      type: 'DATE',
      config: {},
      position: 'a2',
      width: 120,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: COL_STATUS,
      sheetId: SHEET_ID,
      name: 'Status',
      type: 'SINGLE_SELECT',
      config: {
        options: [
          { id: OPT_TODO, label: 'Not Started', color: 'gray' },
          { id: OPT_PROG, label: 'In Progress', color: 'blue' },
          { id: OPT_DONE, label: 'Done', color: 'green' },
        ],
      },
      position: 'a3',
      width: 140,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: COL_BUDGET,
      sheetId: SHEET_ID,
      name: 'Budget',
      type: 'NUMBER',
      config: { format: 'PLAIN', decimals: 0, currencyCode: 'USD' },
      position: 'a4',
      width: 120,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  return {
    sheet: {
      id: SHEET_ID,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Column Test Sheet',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: true,
      dueSoonDays: 2,
      createdAt: now,
      updatedAt: now,
    },
    viewConfig: {
      sheetId: SHEET_ID,
      primaryColId: COL_PRIMARY,
      startDateColId: COL_START,
      endDateColId: COL_END,
      durationColId: null,
      percentCompleteColId: null,
      predecessorColId: null,
      statusColId: COL_STATUS,
      kanbanGroupByColId: null,
      doneOptionIds: [OPT_DONE],
      statusNotStartedOptionId: OPT_TODO,
      statusInProgressOptionId: OPT_PROG,
      statusDoneOptionId: OPT_DONE,
      activeView: 'GRID',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 640,
      activeSavedFilterId: null,
      updatedAt: now,
    },
    columns,
    rows: [
      {
        id: ROW_1,
        sheetId: SHEET_ID,
        parentId: null,
        position: 'a0',
        cells: {
          [COL_PRIMARY]: 'Alpha',
          [COL_START]: '2026-12-07',
          [COL_END]: '2026-12-09',
          [COL_STATUS]: OPT_DONE,
          [COL_BUDGET]: 500,
        },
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

function createMockServer(initial: SheetBundle) {
  let serverBundle: SheetBundle = initial;
  const sentOps: SheetOp[][] = [];
  let extraWarnings: OpsResponse['warnings'] = [];

  const postOps = vi.fn(async (_sheetId: string, body: OpsRequest): Promise<OpsResponse> => {
    sentOps.push(body.ops);
    const outcome = applyOpsAndRecalculate(serverBundle, body.ops);
    if (!outcome.ok) {
      throw new Error(`Unexpected server domain error: ${outcome.error.code} ${outcome.error.message}`);
    }
    const nextVersion = serverBundle.sheet.version + 1;
    const nextDoc = {
      ...outcome.value.doc,
      sheet: { ...outcome.value.doc.sheet, version: nextVersion },
    };
    const patch = diffDocuments(serverBundle, nextDoc);
    serverBundle = {
      ...nextDoc,
      savedFilters: serverBundle.savedFilters,
      conditionalRules: serverBundle.conditionalRules,
    };
    const warnings = [...outcome.value.warnings, ...extraWarnings];
    extraWarnings = [];
    return { version: nextVersion, patch, warnings };
  });

  const getBundle = vi.fn(async () => serverBundle);

  return {
    api: { postOps, getBundle },
    sentOps,
    getServerBundle: () => serverBundle,
    injectExtraWarnings: (warnings: OpsResponse['warnings']) => {
      extraWarnings = warnings;
    },
  };
}

function createHarness() {
  const initial = makeBundle();
  const server = createMockServer(initial);
  const notify = {
    error: vi.fn<(message: string) => void>(),
    warning: vi.fn<(message: string) => void>(),
  };
  const store = createSheetStore({ api: server.api, notify });
  const undo = createUndoStore(store);
  store.getState().initSheet(initial);
  return { store, undo, server, notify };
}

async function flush() {
  await vi.waitFor(() => {
    // Allow microtask queue and mocked promises to settle.
  });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('column management store + undo integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC-COL-01: supports add, rename, reorder (1 write), resize, hide/show/show-all, config edits, delete with undo/redo', async () => {
    const { store, undo, server, notify } = createHarness();

    // 1. Add column right of primary
    const ins = buildInsertColumnOps(store.getState().doc!, {
      name: 'Owner',
      type: 'TEXT',
      referenceColId: COL_PRIMARY,
      placement: 'right',
      createColumnId: () => 'col-owner',
    });
    expect(ins.ok).toBe(true);
    if (!ins.ok) return;
    expect(store.getState().dispatch({ ops: ins.value.ops, label: 'Add Owner' }).ok).toBe(true);
    expect(
      getOrderedNonPrimaryColumns(store.getState().doc!.columns, COL_PRIMARY)[0]?.id,
    ).toBe('col-owner');
    await flush();

    // 2. Rename
    const ren = buildRenameColumnOps(store.getState().doc!, 'col-owner', 'Assignee');
    expect(ren.ok).toBe(true);
    if (!ren.ok) return;
    expect(store.getState().dispatch({ ops: ren.value, label: 'Rename' }).ok).toBe(true);
    expect(store.getState().doc!.columns.find((c) => c.id === 'col-owner')?.name).toBe('Assignee');
    await flush();

    // 3. Reorder (single column.update write)
    const reord = buildReorderColumnOps(store.getState().doc!, 'col-owner', COL_BUDGET);
    expect(reord.ok).toBe(true);
    if (!reord.ok) return;
    expect(reord.value).toHaveLength(1);
    expect(store.getState().dispatch({ ops: reord.value, label: 'Reorder' }).ok).toBe(true);
    expect(
      getOrderedNonPrimaryColumns(store.getState().doc!.columns, COL_PRIMARY).at(-1)?.id,
    ).toBe('col-owner');
    await flush();

    // 4. Resize (clamped)
    const res = buildResizeColumnOps(store.getState().doc!, 'col-owner', 2000);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(store.getState().dispatch({ ops: res.value, label: 'Resize' }).ok).toBe(true);
    expect(store.getState().doc!.columns.find((c) => c.id === 'col-owner')?.width).toBe(1200);
    await flush();

    // 5. Hide / Show / Show all
    const hide1 = buildSetColumnHiddenOps(store.getState().doc!, 'col-owner', true);
    const hide2 = buildSetColumnHiddenOps(store.getState().doc!, COL_BUDGET, true);
    expect(hide1.ok && hide2.ok).toBe(true);
    if (!hide1.ok || !hide2.ok) return;
    store.getState().dispatch({ ops: hide1.value, label: 'Hide Owner' });
    await flush();
    store.getState().dispatch({ ops: hide2.value, label: 'Hide Budget' });
    await flush();
    expect(store.getState().doc!.columns.filter((c) => c.hidden)).toHaveLength(2);

    const showAll = buildShowAllHiddenColumnsOps(store.getState().doc!);
    expect(showAll).toHaveLength(2);
    store.getState().dispatch({ ops: showAll, label: 'Show all' });
    await flush();
    expect(store.getState().doc!.columns.filter((c) => c.hidden)).toHaveLength(0);

    // 6. Number format update
    const fmt = buildUpdateNumberConfigOps(store.getState().doc!, COL_BUDGET, {
      format: 'CURRENCY',
      decimals: 2,
      currencyCode: 'EUR',
    });
    expect(fmt.ok).toBe(true);
    if (!fmt.ok) return;
    store.getState().dispatch({ ops: fmt.value, label: 'Format Budget' });
    await flush();
    expect(store.getState().doc!.columns.find((c) => c.id === COL_BUDGET)?.config).toEqual({
      format: 'CURRENCY',
      decimals: 2,
      currencyCode: 'EUR',
    });

    // Undo format and redo format
    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.find((c) => c.id === COL_BUDGET)?.config).toEqual({
      format: 'PLAIN',
      decimals: 0,
      currencyCode: 'USD',
    });
    expect(undo.getState().redo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.find((c) => c.id === COL_BUDGET)?.config).toEqual({
      format: 'CURRENCY',
      decimals: 2,
      currencyCode: 'EUR',
    });

    // 7. Delete unmapped column & undo/redo
    const del = buildDeleteColumnOps(store.getState().doc!, 'col-owner');
    expect(del.ok).toBe(true);
    if (!del.ok) return;
    store.getState().dispatch({ ops: del.value, label: 'Delete Owner' });
    await flush();
    expect(store.getState().doc!.columns.some((c) => c.id === 'col-owner')).toBe(false);

    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.some((c) => c.id === 'col-owner')).toBe(true);

    // Verify reorder sent only 1 column.update op to the server.
    const reorderBatch = server.sentOps.find(
      (batch) =>
        batch.length === 1 &&
        batch[0]?.type === 'column.update' &&
        'position' in batch[0].patch,
    );
    expect(reorderBatch).toBeDefined();
    expect(notify.error).not.toHaveBeenCalled();

    undo.getState().dispose();
  });

  it('FR-COL-7: inserting a PREDECESSOR column auto-maps predecessorColId and undo clears it', async () => {
    const { store, undo } = createHarness();

    const ins = buildInsertColumnOps(store.getState().doc!, {
      name: 'Predecessors',
      type: 'PREDECESSOR',
      referenceColId: COL_END,
      placement: 'right',
      createColumnId: () => 'col-pred',
    });
    expect(ins.ok).toBe(true);
    if (!ins.ok) return;

    store.getState().dispatch({ ops: ins.value.ops, label: 'Add Predecessors' });
    await flush();
    expect(store.getState().doc!.viewConfig.predecessorColId).toBe('col-pred');

    // Second PREDECESSOR column is refused.
    expect(
      buildInsertColumnOps(store.getState().doc!, {
        name: 'Predecessors 2',
        type: 'PREDECESSOR',
        referenceColId: null,
        placement: 'end',
      }),
    ).toMatchObject({ ok: false, error: { code: 'PREDECESSOR_COLUMN_EXISTS' } });

    // Undo removes the column and clears predecessorColId back to null.
    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.some((c) => c.id === 'col-pred')).toBe(false);
    expect(store.getState().doc!.viewConfig.predecessorColId).toBeNull();

    // Redo restores both.
    expect(undo.getState().redo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.some((c) => c.id === 'col-pred')).toBe(true);
    expect(store.getState().doc!.viewConfig.predecessorColId).toBe('col-pred');

    undo.getState().dispose();
  });

  it('AC-COL-03: protects primary column from delete, hide, insert-left, and reorder', () => {
    const { store, undo, server } = createHarness();
    const doc = store.getState().doc!;

    expect(buildDeleteColumnOps(doc, COL_PRIMARY)).toMatchObject({
      ok: false,
      error: { code: 'PRIMARY_COLUMN_REQUIRED' },
    });
    expect(buildSetColumnHiddenOps(doc, COL_PRIMARY, true)).toMatchObject({
      ok: false,
      error: { code: 'PRIMARY_COLUMN_REQUIRED' },
    });
    expect(
      buildInsertColumnOps(doc, {
        name: 'Before Primary',
        type: 'TEXT',
        referenceColId: COL_PRIMARY,
        placement: 'left',
      }),
    ).toMatchObject({ ok: false, error: { code: 'PRIMARY_COLUMN_REQUIRED' } });
    expect(buildReorderColumnOps(doc, COL_PRIMARY, COL_START)).toMatchObject({
      ok: false,
      error: { code: 'PRIMARY_COLUMN_REQUIRED' },
    });
    expect(buildReorderColumnOps(doc, COL_START, COL_PRIMARY)).toMatchObject({
      ok: false,
      error: { code: 'PRIMARY_COLUMN_REQUIRED' },
    });

    expect(server.api.postOps).not.toHaveBeenCalled();
    undo.getState().dispose();
  });

  it('emits MAPPING_CLEARED warning toast once when deleting mapped Start Date, and undo restores column + mapping', async () => {
    const { store, undo, notify } = createHarness();

    const del = buildDeleteColumnOps(store.getState().doc!, COL_START);
    expect(del.ok).toBe(true);
    if (!del.ok) return;

    store.getState().dispatch({ ops: del.value, label: 'Delete Start Date' });
    await vi.waitFor(() => {
      expect(notify.warning).toHaveBeenCalledTimes(1);
    });

    expect(notify.warning).toHaveBeenCalledWith(
      'Start Date mapping was cleared because the column was removed or changed type.',
    );
    expect(store.getState().doc!.viewConfig.startDateColId).toBeNull();
    expect(store.getState().doc!.rows[0]!.cells[COL_START]).toBeUndefined();

    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.some((c) => c.id === COL_START)).toBe(true);
    expect(store.getState().doc!.viewConfig.startDateColId).toBe(COL_START);
    expect(store.getState().doc!.rows[0]!.cells[COL_START]).toBe('2026-12-07');

    undo.getState().dispose();
  });

  it('emits MAPPING_CLEARED and STATUS_ROLLUP_DISABLED once each when deleting Status column, and undo restores all', async () => {
    const { store, undo, notify } = createHarness();

    const del = buildDeleteColumnOps(store.getState().doc!, COL_STATUS);
    expect(del.ok).toBe(true);
    if (!del.ok) return;

    store.getState().dispatch({ ops: del.value, label: 'Delete Status' });
    await vi.waitFor(() => {
      expect(notify.warning).toHaveBeenCalledTimes(2);
    });

    const messages = notify.warning.mock.calls.map((c) => c[0]);
    expect(messages).toEqual([
      'Status mapping was cleared because the column was removed or changed type.',
      'Auto-Status Rollup was disabled because required status column or options are no longer mapped.',
    ]);
    expect(store.getState().doc!.viewConfig.statusColId).toBeNull();
    expect(store.getState().doc!.sheet.autoStatusRollupEnabled).toBe(false);

    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.some((c) => c.id === COL_STATUS)).toBe(true);
    expect(store.getState().doc!.viewConfig.statusColId).toBe(COL_STATUS);
    expect(store.getState().doc!.viewConfig.statusDoneOptionId).toBe(OPT_DONE);
    expect(store.getState().doc!.viewConfig.doneOptionIds).toEqual([OPT_DONE]);
    expect(store.getState().doc!.sheet.autoStatusRollupEnabled).toBe(true);
    expect(store.getState().doc!.rows[0]!.cells[COL_STATUS]).toBe(OPT_DONE);

    undo.getState().dispose();
  });

  it('emits STATUS_ROLLUP_DISABLED once when deleting a referenced status option, and undo restores option, cell, and rollup', async () => {
    const { store, undo, notify } = createHarness();

    const optUpdate = buildUpdateSelectOptionsOps(store.getState().doc!, COL_STATUS, [
      { id: OPT_TODO, label: 'Not Started', color: 'gray' },
      { id: OPT_PROG, label: 'In Progress', color: 'blue' },
    ]);
    expect(optUpdate.ok).toBe(true);
    if (!optUpdate.ok) return;

    store.getState().dispatch({ ops: optUpdate.value, label: 'Remove Done option' });
    await vi.waitFor(() => {
      expect(notify.warning).toHaveBeenCalledTimes(1);
    });

    expect(notify.warning).toHaveBeenCalledWith(
      'Auto-Status Rollup was disabled because required status column or options are no longer mapped.',
    );
    expect(store.getState().doc!.sheet.autoStatusRollupEnabled).toBe(false);
    expect(store.getState().doc!.viewConfig.statusDoneOptionId).toBeNull();
    expect(store.getState().doc!.viewConfig.doneOptionIds).toEqual([]);
    expect(store.getState().doc!.rows[0]!.cells[COL_STATUS]).toBeUndefined();

    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.sheet.autoStatusRollupEnabled).toBe(true);
    expect(store.getState().doc!.viewConfig.statusDoneOptionId).toBe(OPT_DONE);
    expect(store.getState().doc!.viewConfig.doneOptionIds).toEqual([OPT_DONE]);
    expect(store.getState().doc!.rows[0]!.cells[COL_STATUS]).toBe(OPT_DONE);

    undo.getState().dispose();
  });

  it('deduplicates identical warnings within a single OpsResponse', async () => {
    const { store, undo, server, notify } = createHarness();

    server.injectExtraWarnings([
      {
        code: 'MAPPING_CLEARED',
        message: 'Start Date mapping was cleared because the column was removed or changed type.',
        columnId: COL_START,
      },
    ]);

    const del = buildDeleteColumnOps(store.getState().doc!, COL_START);
    expect(del.ok).toBe(true);
    if (!del.ok) return;

    store.getState().dispatch({ ops: del.value, label: 'Delete Start Date' });
    await vi.waitFor(() => {
      expect(notify.warning).toHaveBeenCalledTimes(1);
    });
    expect(notify.warning).toHaveBeenCalledTimes(1);

    undo.getState().dispose();
  });

  it('AC-COL-02: converts TEXT ("5", "abc", "12%") -> NUMBER with preview, undo, and redo', async () => {
    const { store, undo } = createHarness();
    const now = 1_700_000_000_000;

    // Add a TEXT column and 2 more rows so we have "5", "abc", "12%".
    const insCol = buildInsertColumnOps(store.getState().doc!, {
      name: 'Score',
      type: 'TEXT',
      referenceColId: COL_BUDGET,
      placement: 'right',
      createColumnId: () => 'col-score',
    });
    expect(insCol.ok).toBe(true);
    if (!insCol.ok) return;
    store.getState().dispatch({ ops: insCol.value.ops, label: 'Add Score' });
    await flush();

    store.getState().dispatch({
      ops: [
        {
          type: 'rows.insert',
          rows: [
            {
              id: 'row-2',
              parentId: null,
              position: 'a1',
              cells: { [COL_PRIMARY]: 'Beta', 'col-score': 'abc' },
              notes: '',
              links: [],
              collapsed: false,
            },
            {
              id: 'row-3',
              parentId: null,
              position: 'a2',
              cells: { [COL_PRIMARY]: 'Gamma', 'col-score': '12%' },
              notes: '',
              links: [],
              collapsed: false,
            },
          ],
          dependencies: [],
        },
        { type: 'cell.set', rowId: ROW_1, columnId: 'col-score', value: '5' },
      ],
      label: 'Populate Score',
    });
    await flush();

    const preview = previewColumnTypeChangeDetails(store.getState().doc!, 'col-score', 'NUMBER', {
      format: 'PLAIN',
      decimals: 0,
      currencyCode: 'USD',
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.value.convertedCount).toBe(2);
    expect(preview.value.droppedCount).toBe(1);

    const changeOps = buildChangeColumnTypeOps(store.getState().doc!, 'col-score', 'NUMBER', {
      format: 'PLAIN',
      decimals: 0,
      currencyCode: 'USD',
    });
    expect(changeOps.ok).toBe(true);
    if (!changeOps.ok) return;
    expect(store.getState().dispatch({ ops: changeOps.value, label: 'Score to Number' }).ok).toBe(
      true,
    );
    await flush();

    const rowsAfter = new Map(store.getState().doc!.rows.map((r) => [r.id, r]));
    expect(rowsAfter.get(ROW_1)?.cells['col-score']).toBe(5);
    expect(rowsAfter.get('row-2')?.cells['col-score']).toBeUndefined();
    expect(rowsAfter.get('row-3')?.cells['col-score']).toBe(12);
    expect(store.getState().doc!.columns.find((c) => c.id === 'col-score')?.type).toBe('NUMBER');

    // Undo restores original TEXT values and column type.
    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    const rowsUndone = new Map(store.getState().doc!.rows.map((r) => [r.id, r]));
    expect(store.getState().doc!.columns.find((c) => c.id === 'col-score')?.type).toBe('TEXT');
    expect(rowsUndone.get(ROW_1)?.cells['col-score']).toBe('5');
    expect(rowsUndone.get('row-2')?.cells['col-score']).toBe('abc');
    expect(rowsUndone.get('row-3')?.cells['col-score']).toBe('12%');

    // Redo re-applies NUMBER conversion.
    expect(undo.getState().redo()?.ok).toBe(true);
    await flush();
    const rowsRedone = new Map(store.getState().doc!.rows.map((r) => [r.id, r]));
    expect(store.getState().doc!.columns.find((c) => c.id === 'col-score')?.type).toBe('NUMBER');
    expect(rowsRedone.get(ROW_1)?.cells['col-score']).toBe(5);
    expect(rowsRedone.get('row-2')?.cells['col-score']).toBeUndefined();
    expect(rowsRedone.get('row-3')?.cells['col-score']).toBe(12);

    expect(now).toBeGreaterThan(0);
    undo.getState().dispose();
  });

  it('converts TEXT <-> PREDECESSOR with auto-schedule update, pre-existing A-AR-8 dependency preserved on undo, and canonical text', async () => {
    const { store, undo, notify } = createHarness();

    const insCol = buildInsertColumnOps(store.getState().doc!, {
      name: 'Deps',
      type: 'TEXT',
      referenceColId: COL_BUDGET,
      placement: 'right',
      createColumnId: () => 'col-deps',
    });
    expect(insCol.ok).toBe(true);
    if (!insCol.ok) return;
    store.getState().dispatch({ ops: insCol.value.ops, label: 'Add Deps' });
    await flush();

    // Row 1: 2026-12-07..2026-12-09 (Mon..Wed)
    // Row 2: 2026-12-07..2026-12-08 (will become "1FS+2d" -> moves to 2026-12-14..2026-12-15)
    // Row 3: pre-existing A-AR-8 dependency on Row 1 (empty cell in Deps)
    store.getState().dispatch({
      ops: [
        {
          type: 'rows.insert',
          rows: [
            {
              id: 'row-2',
              parentId: null,
              position: 'a1',
              cells: {
                [COL_PRIMARY]: 'Beta',
                [COL_START]: '2026-12-07',
                [COL_END]: '2026-12-08',
                'col-deps': '1FS+2d',
              },
              notes: '',
              links: [],
              collapsed: false,
            },
            {
              id: 'row-3',
              parentId: null,
              position: 'a2',
              cells: {
                [COL_PRIMARY]: 'Gamma',
                [COL_START]: '2026-12-10',
                [COL_END]: '2026-12-10',
              },
              notes: '',
              links: [],
              collapsed: false,
            },
          ],
          dependencies: [
            {
              id: 'dep-preexisting',
              predecessorRowId: ROW_1,
              successorRowId: 'row-3',
              lagDays: 0,
            },
          ],
        },
      ],
      label: 'Insert rows',
    });
    await flush();

    // Convert TEXT -> PREDECESSOR
    const previewToPred = previewColumnTypeChangeDetails(
      store.getState().doc!,
      'col-deps',
      'PREDECESSOR',
    );
    expect(previewToPred.ok).toBe(true);
    if (!previewToPred.ok) return;
    expect(previewToPred.value.createdDependencyCount).toBe(1);
    expect(previewToPred.value.removedDependencyCount).toBe(0);

    const toPredOps = buildChangeColumnTypeOps(store.getState().doc!, 'col-deps', 'PREDECESSOR');
    expect(toPredOps.ok).toBe(true);
    if (!toPredOps.ok) return;
    expect(store.getState().dispatch({ ops: toPredOps.value, label: 'Deps to Predecessor' }).ok).toBe(
      true,
    );
    await flush();

    expect(store.getState().doc!.viewConfig.predecessorColId).toBe('col-deps');
    expect(store.getState().doc!.dependencies).toHaveLength(2);
    // Row 1 ends Wed 2026-12-09; +1 working day = Thu 12-10; +2d lag = Mon 2026-12-14.
    const row2After = store.getState().doc!.rows.find((r) => r.id === 'row-2')!;
    expect(row2After.cells[COL_START]).toBe('2026-12-14');
    expect(row2After.cells[COL_END]).toBe('2026-12-15');
    expect(row2After.cells['col-deps']).toBeUndefined();

    // Undo TEXT -> PREDECESSOR restores text, clears predecessorColId, preserves dep-preexisting, and restores dates.
    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.find((c) => c.id === 'col-deps')?.type).toBe('TEXT');
    expect(store.getState().doc!.viewConfig.predecessorColId).toBeNull();
    expect(store.getState().doc!.dependencies.map((d) => d.id)).toEqual(['dep-preexisting']);
    const row2Undone = store.getState().doc!.rows.find((r) => r.id === 'row-2')!;
    expect(row2Undone.cells['col-deps']).toBe('1FS+2d');
    expect(row2Undone.cells[COL_START]).toBe('2026-12-07');
    expect(row2Undone.cells[COL_END]).toBe('2026-12-08');

    // Redo TEXT -> PREDECESSOR, then convert PREDECESSOR -> TEXT.
    expect(undo.getState().redo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.viewConfig.predecessorColId).toBe('col-deps');
    expect(store.getState().doc!.dependencies).toHaveLength(2);

    notify.warning.mockClear();
    const toTextOps = buildChangeColumnTypeOps(store.getState().doc!, 'col-deps', 'TEXT');
    expect(toTextOps.ok).toBe(true);
    if (!toTextOps.ok) return;
    expect(store.getState().dispatch({ ops: toTextOps.value, label: 'Deps to Text' }).ok).toBe(
      true,
    );
    await vi.waitFor(() => {
      expect(notify.warning).toHaveBeenCalledTimes(1);
    });
    expect(notify.warning).toHaveBeenCalledWith(
      'Predecessors mapping was cleared because the column was removed or changed type.',
    );
    expect(store.getState().doc!.viewConfig.predecessorColId).toBeNull();
    expect(store.getState().doc!.dependencies).toHaveLength(0);
    expect(store.getState().doc!.rows.find((r) => r.id === 'row-2')?.cells['col-deps']).toBe(
      '1FS+2d',
    );
    expect(store.getState().doc!.rows.find((r) => r.id === 'row-3')?.cells['col-deps']).toBe(
      '1FS',
    );

    // Undo PREDECESSOR -> TEXT restores PREDECESSOR column, dependencies, and predecessorColId.
    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.find((c) => c.id === 'col-deps')?.type).toBe(
      'PREDECESSOR',
    );
    expect(store.getState().doc!.viewConfig.predecessorColId).toBe('col-deps');
    expect(store.getState().doc!.dependencies).toHaveLength(2);

    undo.getState().dispose();
  });

  it('AC-COL-03: blocks changing primary column type and emits MAPPING_CLEARED once on mapped column retype', async () => {
    const { store, undo, server, notify } = createHarness();

    expect(buildChangeColumnTypeOps(store.getState().doc!, COL_PRIMARY, 'NUMBER')).toMatchObject({
      ok: false,
      error: { code: 'PRIMARY_COLUMN_REQUIRED' },
    });
    expect(server.api.postOps).not.toHaveBeenCalled();

    const changeStart = buildChangeColumnTypeOps(store.getState().doc!, COL_START, 'TEXT');
    expect(changeStart.ok).toBe(true);
    if (!changeStart.ok) return;

    store.getState().dispatch({ ops: changeStart.value, label: 'Start Date to Text' });
    await vi.waitFor(() => {
      expect(notify.warning).toHaveBeenCalledTimes(1);
    });
    expect(notify.warning).toHaveBeenCalledWith(
      'Start Date mapping was cleared because the column was removed or changed type.',
    );
    expect(store.getState().doc!.viewConfig.startDateColId).toBeNull();
    expect(store.getState().doc!.rows[0]!.cells[COL_START]).toBe('2026-12-07');

    // Undo restores DATE column type, original value, and startDateColId mapping.
    expect(undo.getState().undo()?.ok).toBe(true);
    await flush();
    expect(store.getState().doc!.columns.find((c) => c.id === COL_START)?.type).toBe('DATE');
    expect(store.getState().doc!.viewConfig.startDateColId).toBe(COL_START);
    expect(store.getState().doc!.rows[0]!.cells[COL_START]).toBe('2026-12-07');

    undo.getState().dispose();
  });
});
