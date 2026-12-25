import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { diffDocuments } from '@/lib/sheet/diff';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import type { OpsRequest, OpsResponse, SheetOp } from '@/lib/sheet/ops';
import type { Column, Row, SheetBundle } from '@/lib/sheet/types';
import {
  createSheetStore,
  MAX_OPS_PER_BATCH,
  type BatchRejectedEvent,
  type ConflictResetEvent,
  type DispatchedEvent,
  type RollbackAllEvent,
  type SheetInitEvent,
} from './sheet-store';

const SHEET_ID = 'sheet-1';
const OTHER_SHEET_ID = 'sheet-2';
const COL_PRIMARY = 'col-primary';
const COL_START = 'col-start';
const COL_END = 'col-end';
const COL_DURATION = 'col-duration';
const ROW_PARENT = 'row-parent';
const ROW_CHILD_1 = 'row-child-1';
const ROW_CHILD_2 = 'row-child-2';

function makeBundle(overrides?: {
  sheetId?: string;
  name?: string;
  version?: number;
  rows?: Row[];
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
  ];

  const rows: Row[] = overrides?.rows ?? [
    {
      id: ROW_PARENT,
      sheetId,
      parentId: null,
      position: 'a0',
      cells: {
        [COL_PRIMARY]: 'Phase 1',
        [COL_START]: '2026-12-07',
        [COL_END]: '2026-12-09',
        [COL_DURATION]: 3,
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: ROW_CHILD_1,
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
      id: ROW_CHILD_2,
      sheetId,
      parentId: ROW_PARENT,
      position: 'a1',
      cells: {
        [COL_PRIMARY]: 'Task B',
        [COL_START]: '2026-12-09',
        [COL_END]: '2026-12-09',
        [COL_DURATION]: 1,
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  return {
    sheet: {
      id: sheetId,
      workspaceId: 'ws-1',
      folderId: null,
      name: overrides?.name ?? 'Demo Plan',
      position: 'a0',
      version: overrides?.version ?? 1,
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
      sheetId,
      primaryColId: COL_PRIMARY,
      startDateColId: COL_START,
      endDateColId: COL_END,
      durationColId: COL_DURATION,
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
    },
    columns,
    rows,
    dependencies: [],
    savedFilters: [],
    conditionalRules: [],
  };
}

function buildServerSuccessResponse(
  base: SheetBundle,
  ops: readonly SheetOp[],
  nextVersion: number,
  warnings: OpsResponse['warnings'] = [],
): { nextBundle: SheetBundle; response: OpsResponse } {
  const outcome = applyOpsAndRecalculate(base, ops);
  if (!outcome.ok) {
    throw new Error(`Expected valid ops for mock server: ${outcome.error.message}`);
  }
  const nextDoc = {
    ...outcome.value.doc,
    sheet: { ...outcome.value.doc.sheet, version: nextVersion },
  };
  const patch = diffDocuments(base, nextDoc);
  return {
    nextBundle: {
      ...nextDoc,
      savedFilters: base.savedFilters,
      conditionalRules: base.conditionalRules,
    },
    response: { version: nextVersion, patch, warnings },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function parseOpsBody(init?: RequestInit): OpsRequest {
  return JSON.parse(String(init?.body)) as OpsRequest;
}

function createTestHarness() {
  const notify = {
    error: vi.fn<(message: string) => void>(),
    warning: vi.fn<(message: string) => void>(),
  };
  const hooks = {
    onDispatched: vi.fn<(event: DispatchedEvent) => void>(),
    onBatchRejected: vi.fn<(event: BatchRejectedEvent) => void>(),
    onConflictReset: vi.fn<(event: ConflictResetEvent) => void>(),
    onRollbackAll: vi.fn<(event: RollbackAllEvent) => void>(),
    onSheetInit: vi.fn<(event: SheetInitEvent) => void>(),
  };
  const store = createSheetStore({ notify });
  store.getState().subscribeLifecycle(hooks);
  return { store, notify, hooks };
}

async function flushMicrotasks(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

describe('sheet-store & sync-queue', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('hydrates a valid bundle and handles invalid hierarchy bundles defensively without throwing', () => {
    const { store, notify, hooks } = createTestHarness();
    const bundle = makeBundle();

    store.getState().initSheet(bundle);
    expect(store.getState().confirmed).toBe(bundle);
    expect(store.getState().doc?.sheet.id).toBe(SHEET_ID);
    expect(store.getState().result).not.toBeNull();
    expect(store.getState().saveState).toBe('idle');
    expect(hooks.onSheetInit).toHaveBeenCalledWith({ sheetId: SHEET_ID, previousSheetId: null });

    // Same-sheet re-hydration with newer version updates when idle and does not fire onSheetInit.
    const newer = makeBundle({ version: 2, name: 'Demo Plan Renamed' });
    store.getState().initSheet(newer);
    expect(store.getState().confirmed?.sheet.version).toBe(2);
    expect(store.getState().doc?.sheet.name).toBe('Demo Plan Renamed');
    expect(hooks.onSheetInit).toHaveBeenCalledTimes(1);

    // Same-sheet re-hydration with stale version is ignored.
    store.getState().initSheet(makeBundle({ version: 1, name: 'Old Name' }));
    expect(store.getState().confirmed?.sheet.version).toBe(2);

    // Cyclic hierarchy bundle fails recalculateDocument safely (result === null, saveState === 'error').
    const now = 1_700_000_000_000;
    const cyclicBundle = makeBundle({
      sheetId: 'sheet-cyclic',
      rows: [
        {
          id: 'r-a',
          sheetId: 'sheet-cyclic',
          parentId: 'r-b',
          position: 'a0',
          cells: { [COL_PRIMARY]: 'A' },
          notes: '',
          links: [],
          collapsed: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'r-b',
          sheetId: 'sheet-cyclic',
          parentId: 'r-a',
          position: 'a0',
          cells: { [COL_PRIMARY]: 'B' },
          notes: '',
          links: [],
          collapsed: false,
          createdAt: now,
          updatedAt: now,
        },
      ],
    });

    expect(() => store.getState().initSheet(cyclicBundle)).not.toThrow();
    expect(store.getState().result).toBeNull();
    expect(store.getState().saveState).toBe('error');
    expect(notify.error).toHaveBeenCalledTimes(1);
    expect(hooks.onSheetInit).toHaveBeenCalledWith({
      sheetId: 'sheet-cyclic',
      previousSheetId: SHEET_ID,
    });
  });

  it('happy path: applies optimistic update + rollup, sends POST, applies patch, surfaces ApiWarnings', async () => {
    const { store, notify, hooks } = createTestHarness();
    const initial = makeBundle();
    store.getState().initSheet(initial);

    const ops: SheetOp[] = [
      { type: 'cell.set', rowId: ROW_CHILD_2, columnId: COL_END, value: '2026-12-11' },
    ];
    const { response } = buildServerSuccessResponse(initial, ops, 2, [
      { code: 'END_ADJUSTED', message: 'End date adjusted.', rowId: ROW_CHILD_2 },
    ]);

    const deferred = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(deferred.promise);

    const dispatchRes = store.getState().dispatch({ ops, label: 'Extend Task B', id: 'cmd-1' });
    expect(dispatchRes).toEqual({ ok: true, commandId: 'cmd-1' });
    expect(store.getState().saveState).toBe('saving');
    // Parent rolled-up end date updates optimistically before server responds.
    expect(store.getState().doc?.rows.find((r) => r.id === ROW_PARENT)?.cells[COL_END]).toBe(
      '2026-12-11',
    );
    expect(hooks.onDispatched).toHaveBeenCalledTimes(1);
    expect(hooks.onDispatched.mock.calls[0]?.[0]).toMatchObject({
      commandId: 'cmd-1',
      label: 'Extend Task B',
      recordUndo: true,
    });

    // Same-sheet re-hydration while pending must not clobber optimistic edits.
    store.getState().initSheet(makeBundle({ version: 1, name: 'Stale RSC' }));
    expect(store.getState().doc?.rows.find((r) => r.id === ROW_PARENT)?.cells[COL_END]).toBe(
      '2026-12-11',
    );

    await flushMicrotasks(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(parseOpsBody(fetchMock.mock.calls[0]?.[1])).toMatchObject({
      baseVersion: 1,
      ops,
    });

    deferred.resolve(jsonResponse(response));
    await flushMicrotasks();

    expect(store.getState().confirmed?.sheet.version).toBe(2);
    expect(store.getState().pending).toHaveLength(0);
    expect(store.getState().saveState).toBe('idle');
    expect(notify.warning).toHaveBeenCalledWith('End date adjusted.');
    expect(notify.error).not.toHaveBeenCalled();
  });

  it('enforces strict same-tick coalescing, max 1 in flight, and splits batches over 1000 ops', async () => {
    const { store } = createTestHarness();
    const initial = makeBundle();
    store.getState().initSheet(initial);

    const firstDeferred = createDeferred<Response>();
    const secondDeferred = createDeferred<Response>();
    const thirdDeferred = createDeferred<Response>();
    fetchMock
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise)
      .mockReturnValueOnce(thirdDeferred.promise);

    // Tick 1: two synchronous dispatches coalesce into ONE batch.
    const op1: SheetOp = {
      type: 'cell.set',
      rowId: ROW_CHILD_1,
      columnId: COL_PRIMARY,
      value: 'Task A1',
    };
    const op2: SheetOp = {
      type: 'cell.set',
      rowId: ROW_CHILD_2,
      columnId: COL_PRIMARY,
      value: 'Task B1',
    };
    store.getState().dispatch({ ops: [op1], id: 'cmd-1' });
    store.getState().dispatch({ ops: [op2], id: 'cmd-2' });
    expect(store.getState().pending).toHaveLength(1);
    expect(store.getState().pending[0]?.commandIds).toEqual(['cmd-1', 'cmd-2']);

    await flushMicrotasks(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(parseOpsBody(fetchMock.mock.calls[0]?.[1]).ops).toEqual([op1, op2]);

    // Tick 2 (while batch 1 is in flight): queues as batch 2.
    const op3: SheetOp = {
      type: 'cell.set',
      rowId: ROW_CHILD_1,
      columnId: COL_PRIMARY,
      value: 'Task A2',
    };
    store.getState().dispatch({ ops: [op3], id: 'cmd-3' });
    await flushMicrotasks(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.getState().pending).toHaveLength(2);

    // Tick 3 (after tick 2's microtask closed coalescing, batch 1 still in flight): MUST be batch 3.
    const op4: SheetOp = {
      type: 'cell.set',
      rowId: ROW_CHILD_2,
      columnId: COL_PRIMARY,
      value: 'Task B2',
    };
    store.getState().dispatch({ ops: [op4], id: 'cmd-4' });
    await flushMicrotasks(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.getState().pending).toHaveLength(3);
    expect(store.getState().pending[1]?.commandIds).toEqual(['cmd-3']);
    expect(store.getState().pending[2]?.commandIds).toEqual(['cmd-4']);

    // Resolve batch 1 → batch 2 flushes with baseVersion 2.
    const step1 = buildServerSuccessResponse(initial, [op1, op2], 2);
    firstDeferred.resolve(jsonResponse(step1.response));
    await flushMicrotasks();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(parseOpsBody(fetchMock.mock.calls[1]?.[1])).toMatchObject({
      baseVersion: 2,
      ops: [op3],
    });

    const step2 = buildServerSuccessResponse(step1.nextBundle, [op3], 3);
    secondDeferred.resolve(jsonResponse(step2.response));
    await flushMicrotasks();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(parseOpsBody(fetchMock.mock.calls[2]?.[1])).toMatchObject({
      baseVersion: 3,
      ops: [op4],
    });

    const step3 = buildServerSuccessResponse(step2.nextBundle, [op4], 4);
    thirdDeferred.resolve(jsonResponse(step3.response));
    await flushMicrotasks();

    expect(store.getState().pending).toHaveLength(0);
    expect(store.getState().confirmed?.sheet.version).toBe(4);
    expect(store.getState().saveState).toBe('idle');

    // Same-tick ops exceeding 1,000 split into two PendingBatches instead of overflowing/rejecting.
    const sixHundredA: SheetOp[] = Array.from({ length: 600 }, (_, i) => ({
      type: 'row.update' as const,
      rowId: ROW_CHILD_1,
      patch: { collapsed: i % 2 === 0 },
    }));
    const sixHundredB: SheetOp[] = Array.from({ length: 600 }, (_, i) => ({
      type: 'row.update' as const,
      rowId: ROW_CHILD_2,
      patch: { collapsed: i % 2 === 0 },
    }));

    const split1 = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(split1.promise);

    const rA = store.getState().dispatch({ ops: sixHundredA, id: 'big-a' });
    const rB = store.getState().dispatch({ ops: sixHundredB, id: 'big-b' });
    expect(rA.ok).toBe(true);
    expect(rB.ok).toBe(true);
    expect(store.getState().pending).toHaveLength(2);
    expect(store.getState().pending[0]?.ops).toHaveLength(600);
    expect(store.getState().pending[1]?.ops).toHaveLength(600);
    store.getState().reset();
  });

  it('rejects locally invalid edits, empty ops, and >1000-op single dispatches without calling fetch', async () => {
    const { store, notify, hooks } = createTestHarness();
    store.getState().initSheet(makeBundle());

    // Parent read-only cell edit
    const roRes = store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_PARENT, columnId: COL_START, value: '2026-12-01' }],
    });
    expect(roRes.ok).toBe(false);
    if (!roRes.ok) {
      expect(roRes.error.code).toBe('READ_ONLY_CELL');
    }

    // Self-dependency
    const selfDepRes = store.getState().dispatch({
      ops: [
        {
          type: 'dependencies.set',
          successorRowId: ROW_CHILD_1,
          predecessors: [{ predecessorRowId: ROW_CHILD_1, lagDays: 0 }],
        },
      ],
    });
    expect(selfDepRes.ok).toBe(false);
    if (!selfDepRes.ok) {
      expect(selfDepRes.error.code).toBe('SELF_DEPENDENCY');
    }

    // Empty ops no-op
    expect(store.getState().dispatch({ ops: [] })).toEqual({ ok: true, commandId: null });

    // Single dispatch over MAX_OPS_PER_BATCH
    const tooMany: SheetOp[] = Array.from({ length: MAX_OPS_PER_BATCH + 1 }, () => ({
      type: 'row.update' as const,
      rowId: ROW_CHILD_1,
      patch: { collapsed: true },
    }));
    const overRes = store.getState().dispatch({ ops: tooMany });
    expect(overRes.ok).toBe(false);
    if (!overRes.ok) {
      expect(overRes.error.code).toBe('VALIDATION_ERROR');
    }

    await flushMicrotasks();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.getState().pending).toHaveLength(0);
    expect(store.getState().saveState).toBe('idle');
    expect(hooks.onDispatched).not.toHaveBeenCalled();
    expect(notify.error).toHaveBeenCalledTimes(3);
  });

  it('422 rollback: keeps valid downstream batch after rebase AND drops invalidated downstream batch', async () => {
    const { store, notify, hooks } = createTestHarness();
    const initial = makeBundle();
    store.getState().initSheet(initial);

    // Case A: valid downstream batch survives rebase after batch 1 gets 422.
    const batch1Deferred = createDeferred<Response>();
    const batch2Deferred = createDeferred<Response>();
    fetchMock
      .mockReturnValueOnce(batch1Deferred.promise)
      .mockReturnValueOnce(batch2Deferred.promise);

    const badOp: SheetOp = {
      type: 'cell.set',
      rowId: ROW_CHILD_1,
      columnId: COL_PRIMARY,
      value: 'Rejected Name',
    };
    const goodOp: SheetOp = {
      type: 'cell.set',
      rowId: ROW_CHILD_2,
      columnId: COL_PRIMARY,
      value: 'Surviving Name',
    };

    store.getState().dispatch({ ops: [badOp], id: 'cmd-bad-1' });
    await flushMicrotasks(2);
    store.getState().dispatch({ ops: [goodOp], id: 'cmd-good-2' });
    await flushMicrotasks(2);

    batch1Deferred.resolve(
      jsonResponse({ error: { code: 'CYCLE_DEPENDENCY', message: 'Server rejected batch 1.' } }, 422),
    );
    await flushMicrotasks();

    expect(hooks.onBatchRejected).toHaveBeenCalledTimes(1);
    expect(hooks.onBatchRejected.mock.calls[0]?.[0].commandIds).toEqual(['cmd-bad-1']);
    expect(notify.error).toHaveBeenCalledWith('Server rejected batch 1.');
    // Batch 1 rolled back; batch 2 survives rebase and flushes next.
    expect(store.getState().doc?.rows.find((r) => r.id === ROW_CHILD_1)?.cells[COL_PRIMARY]).toBe(
      'Task A',
    );
    expect(store.getState().doc?.rows.find((r) => r.id === ROW_CHILD_2)?.cells[COL_PRIMARY]).toBe(
      'Surviving Name',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const stepOk = buildServerSuccessResponse(initial, [goodOp], 2);
    batch2Deferred.resolve(jsonResponse(stepOk.response));
    await flushMicrotasks();
    expect(store.getState().pending).toHaveLength(0);
    expect(store.getState().saveState).toBe('idle');

    // Case B: batch 1 inserts row X and fails 422; batch 2 edits row X and is invalidated on rebase.
    hooks.onBatchRejected.mockClear();
    notify.error.mockClear();

    const insertDeferred = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(insertDeferred.promise);

    const insertOp: SheetOp = {
      type: 'rows.insert',
      rows: [
        {
          id: 'row-new',
          parentId: null,
          position: 'a9',
          cells: { [COL_PRIMARY]: 'New Row' },
          notes: '',
          links: [],
          collapsed: false,
        },
      ],
      dependencies: [],
    };
    const editInsertedOp: SheetOp = {
      type: 'cell.set',
      rowId: 'row-new',
      columnId: COL_PRIMARY,
      value: 'Edited New Row',
    };

    store.getState().dispatch({ ops: [insertOp], id: 'cmd-insert' });
    await flushMicrotasks(2);
    store.getState().dispatch({ ops: [editInsertedOp], id: 'cmd-edit-inserted' });
    await flushMicrotasks(2);

    insertDeferred.resolve(
      jsonResponse({ error: { code: 'VALIDATION_ERROR', message: 'Insert denied.' } }, 422),
    );
    await flushMicrotasks();

    expect(store.getState().pending).toHaveLength(0);
    expect(store.getState().saveState).toBe('idle');
    expect(store.getState().doc?.rows.some((r) => r.id === 'row-new')).toBe(false);
    expect(hooks.onBatchRejected).toHaveBeenCalledTimes(2);
    expect(hooks.onBatchRejected.mock.calls[0]?.[0].commandIds).toEqual(['cmd-insert']);
    expect(hooks.onBatchRejected.mock.calls[1]?.[0].commandIds).toEqual(['cmd-edit-inserted']);
    expect(fetchMock).toHaveBeenCalledTimes(3); // no POST sent for invalidated batch 2
  });

  it('409 VERSION_CONFLICT refetches fresh bundle, clears pending, fires onConflictReset; handles refetch failure', async () => {
    const { store, notify, hooks } = createTestHarness();
    const initial = makeBundle({ version: 1 });
    const fresh = makeBundle({ version: 5, name: 'Updated Elsewhere' });
    store.getState().initSheet(initial);

    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: 'VERSION_CONFLICT', message: 'Version mismatch' } },
          409,
        ),
      )
      .mockResolvedValueOnce(jsonResponse(fresh, 200));

    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Local Edit' }],
      id: 'cmd-conflict',
    });
    await flushMicrotasks();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/sheets/${SHEET_ID}`);
    expect(store.getState().confirmed?.sheet.version).toBe(5);
    expect(store.getState().doc?.sheet.name).toBe('Updated Elsewhere');
    expect(store.getState().doc?.rows.find((r) => r.id === ROW_CHILD_1)?.cells[COL_PRIMARY]).toBe(
      'Task A',
    );
    expect(store.getState().pending).toHaveLength(0);
    expect(store.getState().saveState).toBe('idle');
    expect(hooks.onConflictReset).toHaveBeenCalledWith({ sheetId: SHEET_ID, bundle: fresh });
    expect(notify.error).toHaveBeenCalledTimes(1);

    // Refetch failure rolls back and sets saveState = 'error'.
    notify.error.mockClear();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'VERSION_CONFLICT', message: 'Conflict again' } }, 409),
      )
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }));

    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Another Edit' }],
      id: 'cmd-conflict-2',
    });
    await flushMicrotasks();

    expect(store.getState().pending).toHaveLength(0);
    expect(store.getState().saveState).toBe('error');
    expect(store.getState().doc?.rows.find((r) => r.id === ROW_CHILD_1)?.cells[COL_PRIMARY]).toBe(
      'Task A',
    );
    expect(hooks.onRollbackAll).toHaveBeenCalledWith({
      sheetId: SHEET_ID,
      commandIds: ['cmd-conflict-2'],
      reason: 'conflict_refetch_failed',
    });
    expect(notify.error).toHaveBeenCalledTimes(1);
  });

  it('retries non-JSON 5xx and network errors with 1s → 2s → 4s backoff, recovers or rolls back all pending (AC-UNDO-02)', async () => {
    const { store, notify, hooks } = createTestHarness();
    const initial = makeBundle();
    store.getState().initSheet(initial);

    // Transient failure then recovery on 3rd attempt (t = 0, +1000ms, +2000ms).
    const recoverOp: SheetOp = {
      type: 'cell.set',
      rowId: ROW_CHILD_1,
      columnId: COL_PRIMARY,
      value: 'Recovered',
    };
    const recoverRes = buildServerSuccessResponse(initial, [recoverOp], 2);
    fetchMock
      .mockResolvedValueOnce(new Response('<html>503</html>', { status: 503 }))
      .mockRejectedValueOnce(new TypeError('Network offline'))
      .mockResolvedValueOnce(jsonResponse(recoverRes.response, 200));

    store.getState().dispatch({ ops: [recoverOp], id: 'cmd-recover' });
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.getState().saveState).toBe('saving');

    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.getState().saveState).toBe('saving');

    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(store.getState().saveState).toBe('idle');
    expect(store.getState().confirmed?.sheet.version).toBe(2);
    expect(notify.error).not.toHaveBeenCalled();

    // Exhausted retries (0ms, 1000ms, 2000ms, 4000ms) roll back ALL pending batches.
    fetchMock.mockReset();
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('Server down')));

    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Fail 1' }],
      id: 'cmd-fail-1',
    });
    await flushMicrotasks();
    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_2, columnId: COL_PRIMARY, value: 'Fail 2' }],
      id: 'cmd-fail-2',
    });
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store.getState().pending).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(2000);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(3999);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(4);

    expect(store.getState().pending).toHaveLength(0);
    expect(store.getState().saveState).toBe('error');
    expect(store.getState().doc?.rows.find((r) => r.id === ROW_CHILD_1)?.cells[COL_PRIMARY]).toBe(
      'Recovered',
    );
    expect(store.getState().doc?.rows.find((r) => r.id === ROW_CHILD_2)?.cells[COL_PRIMARY]).toBe(
      'Task B',
    );
    expect(hooks.onRollbackAll).toHaveBeenCalledWith({
      sheetId: SHEET_ID,
      commandIds: ['cmd-fail-1', 'cmd-fail-2'],
      reason: 'network_or_server',
    });
    expect(notify.error).toHaveBeenCalledTimes(1);
  });

  it('silently aborts in-flight requests and cancels retry timers on sheet switch or reset', async () => {
    const { store, notify, hooks } = createTestHarness();
    const sheetA = makeBundle({ sheetId: SHEET_ID, name: 'Sheet A' });
    const sheetB = makeBundle({ sheetId: OTHER_SHEET_ID, name: 'Sheet B', version: 10 });
    store.getState().initSheet(sheetA);

    // 1. In-flight POST aborted by switching to Sheet B.
    const inflightDeferred = createDeferred<Response>();
    let capturedSignal: AbortSignal | undefined;
    fetchMock.mockImplementationOnce((_url, init) => {
      capturedSignal = init?.signal ?? undefined;
      return inflightDeferred.promise;
    });

    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Stale A' }],
      id: 'cmd-a',
    });
    await flushMicrotasks(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    store.getState().initSheet(sheetB);
    expect(capturedSignal?.aborted).toBe(true);
    expect(store.getState().confirmed?.sheet.id).toBe(OTHER_SHEET_ID);

    // Late AbortError must be completely silent.
    const abortErr = new Error('The operation was aborted.');
    abortErr.name = 'AbortError';
    inflightDeferred.reject(abortErr);
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(notify.error).not.toHaveBeenCalled();
    expect(hooks.onRollbackAll).not.toHaveBeenCalled();
    expect(store.getState().confirmed?.sheet.id).toBe(OTHER_SHEET_ID);
    expect(store.getState().saveState).toBe('idle');

    // 2. Late resolution of stale generation must also be ignored.
    const staleSuccessDeferred = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(staleSuccessDeferred.promise);
    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Stale B' }],
      id: 'cmd-b',
    });
    await flushMicrotasks(2);
    store.getState().initSheet(sheetA);
    staleSuccessDeferred.resolve(
      jsonResponse(
        buildServerSuccessResponse(
          sheetB,
          [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Stale B' }],
          11,
          [{ code: 'END_ADJUSTED', message: 'Should not toast' }],
        ).response,
      ),
    );
    await flushMicrotasks();
    expect(store.getState().confirmed?.sheet.id).toBe(SHEET_ID);
    expect(notify.warning).not.toHaveBeenCalled();

    // 3. Reset during retry backoff cancels pending retry timer cleanly.
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }));
    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Retry Cancel' }],
    });
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    store.getState().reset();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(notify.error).not.toHaveBeenCalled();
    expect(store.getState().confirmed).toBeNull();
    expect(store.getState().saveState).toBe('idle');
  });

  it('upsertSavedFilter and removeSavedFilter sync bundle without disturbing pending ops or row identity', async () => {
    const { store } = createTestHarness();
    const initial = makeBundle();
    store.getState().initSheet(initial);

    const rowBefore = store.getState().doc!.rows[0];
    const inflight = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(inflight.promise);

    // Queue a pending op so we verify saved-filter mutations leave it intact.
    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Pending edit' }],
      id: 'pending-1',
    });
    const pendingBefore = store.getState().pending;
    const rowAfterOp = store.getState().doc!.rows[0];
    expect(rowAfterOp).toBe(rowBefore);

    const filterA = {
      id: 'sf-a',
      sheetId: SHEET_ID,
      name: 'Alpha',
      position: 'a1',
      definition: { search: 'a', match: 'ALL' as const, conditions: [], sort: [] },
      createdAt: 1,
      updatedAt: 1,
    };
    const filterB = {
      id: 'sf-b',
      sheetId: SHEET_ID,
      name: 'Beta',
      position: 'a0',
      definition: { search: 'b', match: 'ALL' as const, conditions: [], sort: [] },
      createdAt: 1,
      updatedAt: 1,
    };

    store.getState().upsertSavedFilter(filterA);
    store.getState().upsertSavedFilter(filterB);
    expect(store.getState().doc!.savedFilters.map((f) => f.id)).toEqual(['sf-b', 'sf-a']);
    expect(store.getState().confirmed!.savedFilters.map((f) => f.id)).toEqual(['sf-b', 'sf-a']);
    expect(store.getState().pending).toBe(pendingBefore);
    expect(store.getState().doc!.rows[0]).toBe(rowBefore);

    // Simulate activeSavedFilterId pointing to sf-a, then remove sf-a.
    store.setState((s) => ({
      confirmed: s.confirmed
        ? { ...s.confirmed, viewConfig: { ...s.confirmed.viewConfig, activeSavedFilterId: 'sf-a' } }
        : null,
      doc: s.doc
        ? { ...s.doc, viewConfig: { ...s.doc.viewConfig, activeSavedFilterId: 'sf-a' } }
        : null,
    }));

    store.getState().removeSavedFilter(SHEET_ID, 'sf-a');
    expect(store.getState().doc!.savedFilters.map((f) => f.id)).toEqual(['sf-b']);
    expect(store.getState().confirmed!.savedFilters.map((f) => f.id)).toEqual(['sf-b']);
    expect(store.getState().confirmed!.viewConfig.activeSavedFilterId).toBeNull();
    expect(store.getState().doc!.viewConfig.activeSavedFilterId).toBeNull();
    expect(store.getState().pending).toBe(pendingBefore);

    // Cross-sheet guard ignores mutations targeting another sheet.
    store.getState().upsertSavedFilter({ ...filterA, sheetId: OTHER_SHEET_ID });
    expect(store.getState().doc!.savedFilters.map((f) => f.id)).toEqual(['sf-b']);

    // Resolve the pending op and confirm savedFilters survive rebase.
    inflight.resolve(
      jsonResponse(
        buildServerSuccessResponse(
          initial,
          [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Pending edit' }],
          2,
        ).response,
      ),
    );
    await flushMicrotasks();
    expect(store.getState().confirmed!.savedFilters.map((f) => f.id)).toEqual(['sf-b']);
    expect(store.getState().doc!.savedFilters.map((f) => f.id)).toEqual(['sf-b']);
  });

  it('upsertConditionalRule, removeConditionalRule, setConditionalRules, and RULES_REMOVED patch sync cleanly', async () => {
    const { store, notify } = createTestHarness();
    const initial = makeBundle();
    store.getState().initSheet(initial);

    const rowBefore = store.getState().doc!.rows[0];
    const inflight = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(inflight.promise);

    // Queue a pending op touching a row.
    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Pending rule test' }],
      id: 'pending-rule-1',
    });
    const pendingBefore = store.getState().pending;
    const resultBefore = store.getState().result;

    const ruleA = {
      id: 'cr-a',
      sheetId: SHEET_ID,
      position: 'a1',
      enabled: true,
      condition: { columnId: COL_PRIMARY, operator: 'CONTAINS' as const, value: 'Phase' },
      target: 'ROW' as const,
      targetColumnId: null,
      style: { background: 'red' as const, textColor: null, bold: false, strikethrough: false },
      createdAt: 1,
      updatedAt: 1,
    };
    const ruleB = {
      id: 'cr-b',
      sheetId: SHEET_ID,
      position: 'a0',
      enabled: true,
      condition: { columnId: COL_PRIMARY, operator: 'IS_NOT_EMPTY' as const, value: null },
      target: 'ROW' as const,
      targetColumnId: null,
      style: { background: 'amber' as const, textColor: null, bold: true, strikethrough: false },
      createdAt: 1,
      updatedAt: 1,
    };

    store.getState().upsertConditionalRule(ruleA);
    store.getState().upsertConditionalRule(ruleB);
    expect(store.getState().doc!.conditionalRules.map((r) => r.id)).toEqual(['cr-b', 'cr-a']);
    expect(store.getState().confirmed!.conditionalRules.map((r) => r.id)).toEqual(['cr-b', 'cr-a']);
    expect(store.getState().pending).toBe(pendingBefore);
    expect(store.getState().result).toBe(resultBefore);
    expect(store.getState().doc!.rows[0]).toBe(rowBefore);

    // Cross-sheet guard ignores mutations for other sheets.
    store.getState().upsertConditionalRule({ ...ruleA, sheetId: OTHER_SHEET_ID });
    expect(store.getState().doc!.conditionalRules.map((r) => r.id)).toEqual(['cr-b', 'cr-a']);

    // setConditionalRules replaces and sorts by position.
    store.getState().setConditionalRules(SHEET_ID, [
      { ...ruleA, position: 'a0' },
      { ...ruleB, position: 'a5' },
    ]);
    expect(store.getState().doc!.conditionalRules.map((r) => r.id)).toEqual(['cr-a', 'cr-b']);

    // removeConditionalRule drops only target rule.
    store.getState().removeConditionalRule(SHEET_ID, 'cr-b');
    expect(store.getState().doc!.conditionalRules.map((r) => r.id)).toEqual(['cr-a']);

    // Server responds with patch.conditionalRules.deleted + RULES_REMOVED warning.
    const serverRes = buildServerSuccessResponse(
      initial,
      [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Pending rule test' }],
      2,
    ).response;
    serverRes.patch.conditionalRules = { upserted: [], deleted: ['cr-a'] };
    serverRes.warnings = [
      {
        code: 'RULES_REMOVED',
        count: 1,
        message: '1 conditional formatting rule(s) referencing deleted column(s) were removed.',
      },
    ];

    inflight.resolve(jsonResponse(serverRes));
    await flushMicrotasks();

    expect(store.getState().confirmed!.conditionalRules).toEqual([]);
    expect(store.getState().doc!.conditionalRules).toEqual([]);
    expect(notify.warning).toHaveBeenCalledWith(
      '1 conditional formatting rule(s) referencing deleted column(s) were removed.',
    );
  });

  it('tracks hasSavedSinceInit and lastSaveError across save, rollback, conflict, sheet switch, reset, and same-version reload', async () => {
    const { store } = createTestHarness();
    const initial = makeBundle({ version: 3 });
    store.getState().initSheet(initial);

    // Pristine initial state
    expect(store.getState().hasSavedSinceInit).toBe(false);
    expect(store.getState().lastSaveError).toBeNull();

    // After first successful save
    const editOp: SheetOp = {
      type: 'cell.set',
      rowId: ROW_CHILD_1,
      columnId: COL_PRIMARY,
      value: 'Saved Name',
    };
    const okRes = buildServerSuccessResponse(initial, [editOp], 4);
    fetchMock.mockResolvedValueOnce(jsonResponse(okRes.response, 200));
    store.getState().dispatch({ ops: [editOp], id: 'cmd-save-ok' });
    await flushMicrotasks();

    expect(store.getState().saveState).toBe('idle');
    expect(store.getState().hasSavedSinceInit).toBe(true);
    expect(store.getState().lastSaveError).toBeNull();

    // Network rollback sets error + lastSaveError while retaining hasSavedSinceInit
    fetchMock.mockReset();
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('Offline')));
    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'Fail Edit' }],
      id: 'cmd-rollback',
    });
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(1000);
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(2000);
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(4000);
    await flushMicrotasks();

    expect(store.getState().saveState).toBe('error');
    expect(store.getState().hasSavedSinceInit).toBe(true);
    expect(store.getState().lastSaveError).toMatch(/could not reach the server/i);

    // Same-version re-hydration (e.g. router.refresh() after rollback) MUST clear saveState and lastSaveError
    const sameVersionReload = makeBundle({ version: 4, name: 'Demo Plan Reloaded' });
    store.getState().initSheet(sameVersionReload);
    expect(store.getState().saveState).toBe('idle');
    expect(store.getState().lastSaveError).toBeNull();
    expect(store.getState().confirmed?.sheet.name).toBe('Demo Plan Reloaded');
    expect(store.getState().hasSavedSinceInit).toBe(true);

    // Conflict refetch failure sets distinct lastSaveError; next dispatch clears it
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'VERSION_CONFLICT', message: 'Conflict' } }, 409),
      )
      .mockResolvedValueOnce(new Response('Bad Gateway', { status: 502 }));
    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_2, columnId: COL_PRIMARY, value: 'Conflict Fail' }],
      id: 'cmd-conflict-err',
    });
    await flushMicrotasks();
    expect(store.getState().saveState).toBe('error');
    expect(store.getState().lastSaveError).toMatch(/updated elsewhere and could not be reloaded/i);

    // Next dispatch clears lastSaveError immediately
    fetchMock.mockReset();
    const recoverDeferred = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(recoverDeferred.promise);
    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_2, columnId: COL_PRIMARY, value: 'Retry' }],
      id: 'cmd-clear-err',
    });
    expect(store.getState().saveState).toBe('saving');
    expect(store.getState().lastSaveError).toBeNull();

    // Switching sheets resets hasSavedSinceInit and clears lastSaveError
    store.getState().initSheet(makeBundle({ sheetId: OTHER_SHEET_ID, version: 1 }));
    expect(store.getState().hasSavedSinceInit).toBe(false);
    expect(store.getState().lastSaveError).toBeNull();

    // Cyclic bundle error populates lastSaveError; reset() clears both fields
    const now = 1_700_000_000_000;
    store.getState().initSheet(
      makeBundle({
        sheetId: 'sheet-cyclic-err',
        rows: [
          {
            id: 'r1',
            sheetId: 'sheet-cyclic-err',
            parentId: 'r2',
            position: 'a0',
            cells: { [COL_PRIMARY]: 'A' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'r2',
            sheetId: 'sheet-cyclic-err',
            parentId: 'r1',
            position: 'a0',
            cells: { [COL_PRIMARY]: 'B' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
    );
    expect(store.getState().saveState).toBe('error');
    expect(store.getState().lastSaveError).toBeTruthy();

    store.getState().reset();
    expect(store.getState().hasSavedSinceInit).toBe(false);
    expect(store.getState().lastSaveError).toBeNull();
  });

  it('updateSheetName updates confirmed and doc names without disturbing pending ops or row identity', async () => {
    const { store } = createTestHarness();
    const initial = makeBundle({ name: 'Original Name' });
    store.getState().initSheet(initial);

    const rowBefore = store.getState().doc!.rows[0];
    const inflight = createDeferred<Response>();
    fetchMock.mockReturnValueOnce(inflight.promise);

    store.getState().dispatch({
      ops: [{ type: 'cell.set', rowId: ROW_CHILD_1, columnId: COL_PRIMARY, value: 'In Flight' }],
      id: 'pending-rename-test',
    });
    const pendingBefore = store.getState().pending;

    // Wrong sheetId is ignored.
    store.getState().updateSheetName(OTHER_SHEET_ID, 'Wrong Sheet');
    expect(store.getState().confirmed!.sheet.name).toBe('Original Name');
    expect(store.getState().doc!.sheet.name).toBe('Original Name');

    // Matching sheetId updates both confirmed and doc without touching pending or rows.
    store.getState().updateSheetName(SHEET_ID, 'Renamed Plan');
    expect(store.getState().confirmed!.sheet.name).toBe('Renamed Plan');
    expect(store.getState().doc!.sheet.name).toBe('Renamed Plan');
    expect(store.getState().pending).toBe(pendingBefore);
    expect(store.getState().doc!.rows[0]).toBe(rowBefore);

    // Identical name is a no-op keeping doc reference.
    const docBeforeNoop = store.getState().doc;
    store.getState().updateSheetName(SHEET_ID, 'Renamed Plan');
    expect(store.getState().doc).toBe(docBeforeNoop);

    store.getState().reset();
  });
});
