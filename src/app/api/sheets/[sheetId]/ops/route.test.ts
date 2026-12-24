import { afterEach, describe, expect, it } from 'vitest';
import { addWorkingDays } from '@/engine';
import type { ErrorEnvelope } from '@/lib/api/errors';
import { closeDb, getDb } from '@/lib/db/client';
import { createConditionalRule } from '@/lib/db/repositories/rule-repo';
import { loadBundle } from '@/lib/db/repositories/sheet-repo';
import { getWorkspaceTree } from '@/lib/db/repositories/workspace-repo';
import { applyPatch } from '@/lib/sheet/diff';
import type { OpsResponse, SheetOp } from '@/lib/sheet/ops';
import type { SheetBundle } from '@/lib/sheet/types';
import { OPS_MAX_BODY_BYTES } from '@/lib/validation/ops-schema';
import { POST as opsPost } from './route';

const originalDbPath = process.env.DATABASE_PATH;
const originalSeedDemo = process.env.PROJECTSHEET_SEED_DEMO;

function setupSeededDemo(): { sheetId: string; bundle: SheetBundle } {
  process.env.DATABASE_PATH = ':memory:';
  delete process.env.PROJECTSHEET_SEED_DEMO;
  const db = getDb();
  const sheetId = getWorkspaceTree(db).folders[0]!.sheets[0]!.id;
  const bundle = loadBundle(sheetId, db)!;
  return { sheetId, bundle };
}

function makeOpsRequest(sheetId: string, body: unknown, headers?: Record<string, string>): Request {
  return new Request(`http://127.0.0.1/api/sheets/${sheetId}/ops`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function postOps(sheetId: string, req: Request): Promise<Response> {
  return opsPost(req, { params: Promise.resolve({ sheetId }) });
}

function normalizeBundle(bundle: SheetBundle): SheetBundle {
  const byId = <T extends { id: string }>(items: readonly T[]): T[] =>
    [...items].sort((a, b) => a.id.localeCompare(b.id));
  return {
    ...bundle,
    columns: byId(bundle.columns),
    rows: byId(bundle.rows),
    dependencies: byId(bundle.dependencies),
    savedFilters: byId(bundle.savedFilters),
    conditionalRules: byId(bundle.conditionalRules),
  };
}

afterEach(() => {
  closeDb();
  if (originalDbPath === undefined) {
    delete process.env.DATABASE_PATH;
  } else {
    process.env.DATABASE_PATH = originalDbPath;
  }
  if (originalSeedDemo === undefined) {
    delete process.env.PROJECTSHEET_SEED_DEMO;
  } else {
    process.env.PROJECTSHEET_SEED_DEMO = originalSeedDemo;
  }
});

describe('POST /api/sheets/[sheetId]/ops', () => {
  it('applies a multi-op batch atomically, increments version sequentially, and returns an authoritative patch (200)', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const { primaryColId, startDateColId, durationColId } = bundle.viewConfig;
    expect(startDateColId).not.toBeNull();
    expect(durationColId).not.toBeNull();

    // Pick a leaf row that is a predecessor so updating its start date triggers both rollup and auto-schedule.
    const parentIds = new Set(bundle.rows.map((r) => r.parentId).filter((id) => id !== null));
    const dep = bundle.dependencies.find(
      (d) =>
        !parentIds.has(d.predecessorRowId) &&
        typeof bundle.rows.find((r) => r.id === d.predecessorRowId)?.cells[startDateColId!] ===
          'string',
    )!;
    const predRow = bundle.rows.find((r) => r.id === dep.predecessorRowId)!;
    const currentStart = predRow.cells[startDateColId!] as string;
    const shiftedStart = addWorkingDays(currentStart, 2, {
      enabled: bundle.sheet.workingDaysEnabled,
      workingWeekdays: bundle.sheet.workingWeekdays,
    });

    const ops: SheetOp[] = [
      { type: 'cell.set', rowId: predRow.id, columnId: primaryColId, value: 'Shifted Task' },
      { type: 'cell.set', rowId: predRow.id, columnId: startDateColId!, value: shiftedStart },
    ];

    const res1 = await postOps(
      sheetId,
      makeOpsRequest(sheetId, { baseVersion: 0, clientBatchId: 'batch-1', ops }),
    );
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as OpsResponse;

    expect(body1.version).toBe(1);
    expect(body1.patch.sheet?.version).toBe(1);
    expect(Array.isArray(body1.warnings)).toBe(true);

    const upsertedRowIds = new Set((body1.patch.rows?.upserted ?? []).map((r) => r.id));
    expect(upsertedRowIds.has(predRow.id)).toBe(true);
    expect(upsertedRowIds.has(dep.successorRowId)).toBe(true);
    if (predRow.parentId !== null) {
      expect(upsertedRowIds.has(predRow.parentId)).toBe(true);
    }

    const after1 = loadBundle(sheetId)!;
    expect(after1.sheet.version).toBe(1);
    expect(normalizeBundle(applyPatch(bundle, body1.patch))).toEqual(normalizeBundle(after1));

    // Sequential second batch at baseVersion: 1 -> version: 2
    const res2 = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 1,
        clientBatchId: 'batch-2',
        ops: [{ type: 'cell.set', rowId: predRow.id, columnId: primaryColId, value: 'Shifted Task v2' }],
      }),
    );
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as OpsResponse;
    expect(body2.version).toBe(2);
    expect(body2.patch.sheet?.version).toBe(2);

    const after2 = loadBundle(sheetId)!;
    expect(after2.sheet.version).toBe(2);
    expect(normalizeBundle(applyPatch(after1, body2.patch))).toEqual(normalizeBundle(after2));
  });

  it('keeps version and updatedAt in lockstep for a valid no-op batch (200)', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const { primaryColId } = bundle.viewConfig;
    const task = bundle.rows.find((r) => typeof r.cells[primaryColId] === 'string')!;
    const currentValue = task.cells[primaryColId] as string;

    const res = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 0,
        clientBatchId: 'noop-batch',
        ops: [
          { type: 'cell.set', rowId: task.id, columnId: primaryColId, value: currentValue },
          {
            type: 'sheet.updateSettings',
            patch: { dueSoonDays: bundle.sheet.dueSoonDays },
          },
        ],
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as OpsResponse;
    expect(body.version).toBe(1);
    expect(body.patch.sheet?.version).toBe(1);

    const reloaded = loadBundle(sheetId)!;
    expect(reloaded.sheet.version).toBe(1);
    expect(body.patch.sheet?.updatedAt).toBe(reloaded.sheet.updatedAt);
    expect(normalizeBundle(applyPatch(bundle, body.patch))).toEqual(normalizeBundle(reloaded));
  });

  it('returns 409 VERSION_CONFLICT with current version details and checks version before domain ops', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const task = bundle.rows.find((r) => r.parentId !== null)!;

    // Advance version 0 -> 1
    const okRes = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 0,
        clientBatchId: 'b1',
        ops: [{ type: 'cell.set', rowId: task.id, columnId: bundle.viewConfig.primaryColId, value: 'v1' }],
      }),
    );
    expect(okRes.status).toBe(200);

    // Stale baseVersion with valid op -> 409
    const staleRes = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 0,
        clientBatchId: 'stale-valid',
        ops: [{ type: 'cell.set', rowId: task.id, columnId: bundle.viewConfig.primaryColId, value: 'stale' }],
      }),
    );
    expect(staleRes.status).toBe(409);
    const staleErr = (await staleRes.json()) as ErrorEnvelope;
    expect(staleErr.error.code).toBe('VERSION_CONFLICT');
    expect(staleErr.error.details).toEqual({ expectedVersion: 0, currentVersion: 1 });

    // Stale baseVersion with an op that would fail domain validation -> still 409 (not 404/422)
    const staleBadOpRes = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 0,
        clientBatchId: 'stale-bad',
        ops: [{ type: 'cell.set', rowId: 'non-existent-row', columnId: bundle.viewConfig.primaryColId, value: 'x' }],
      }),
    );
    expect(staleBadOpRes.status).toBe(409);
    const staleBadErr = (await staleBadOpRes.json()) as ErrorEnvelope;
    expect(staleBadErr.error.code).toBe('VERSION_CONFLICT');
    expect(staleBadErr.error.details).toEqual({ expectedVersion: 0, currentVersion: 1 });

    const reloaded = loadBundle(sheetId)!;
    expect(reloaded.sheet.version).toBe(1);
    expect(reloaded.rows.find((r) => r.id === task.id)?.cells[bundle.viewConfig.primaryColId]).toBe(
      'v1',
    );
  });

  it('rejects domain errors with 422 and leaves DB completely unchanged (atomic rollback)', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const dep = bundle.dependencies[0]!;
    const predRow = bundle.rows.find((r) => r.id === dep.predecessorRowId)!;
    const originalName = predRow.cells[bundle.viewConfig.primaryColId];
    const parentRow = bundle.rows.find((r) => bundle.rows.some((c) => c.parentId === r.id))!;

    // First op is valid, second op introduces a dependency cycle -> entire batch rolls back.
    const cycleRes = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 0,
        clientBatchId: 'cycle-batch',
        ops: [
          {
            type: 'cell.set',
            rowId: predRow.id,
            columnId: bundle.viewConfig.primaryColId,
            value: 'Should Not Persist',
          },
          {
            type: 'dependencies.set',
            successorRowId: dep.predecessorRowId,
            predecessors: [{ predecessorRowId: dep.successorRowId, lagDays: 0 }],
          },
        ],
      }),
    );
    expect(cycleRes.status).toBe(422);
    const cycleErr = (await cycleRes.json()) as ErrorEnvelope;
    expect(cycleErr.error.code).toBe('CYCLE_DEPENDENCY');

    // Read-only parent rollup cell -> 422 READ_ONLY_CELL
    const readOnlyRes = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 0,
        clientBatchId: 'readonly-batch',
        ops: [
          {
            type: 'cell.set',
            rowId: parentRow.id,
            columnId: bundle.viewConfig.durationColId!,
            value: 5,
          },
        ],
      }),
    );
    expect(readOnlyRes.status).toBe(422);
    const readOnlyErr = (await readOnlyRes.json()) as ErrorEnvelope;
    expect(readOnlyErr.error.code).toBe('READ_ONLY_CELL');

    const reloaded = loadBundle(sheetId)!;
    expect(reloaded.sheet.version).toBe(0);
    expect(reloaded.rows.find((r) => r.id === predRow.id)?.cells[bundle.viewConfig.primaryColId]).toBe(
      originalName,
    );
  });

  it('returns 400 VALIDATION_ERROR, 413 PAYLOAD_TOO_LARGE, and 404 NOT_FOUND with zero DB mutation', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const task = bundle.rows.find((r) => r.parentId !== null)!;

    // Malformed JSON
    const badJson = await postOps(
      sheetId,
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/ops`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not-json',
      }),
    );
    expect(badJson.status).toBe(400);
    expect(((await badJson.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    // Empty ops array
    const emptyOps = await postOps(
      sheetId,
      makeOpsRequest(sheetId, { baseVersion: 0, clientBatchId: 'empty', ops: [] }),
    );
    expect(emptyOps.status).toBe(400);
    expect(((await emptyOps.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    // > 1000 ops
    const tooManyOps = Array.from({ length: 1001 }, () => ({
      type: 'row.update' as const,
      rowId: task.id,
      patch: { collapsed: false },
    }));
    const batchTooBig = await postOps(
      sheetId,
      makeOpsRequest(sheetId, { baseVersion: 0, clientBatchId: 'big-batch', ops: tooManyOps }),
    );
    expect(batchTooBig.status).toBe(400);
    expect(((await batchTooBig.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    // Invalid op shape
    const badOp = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 0,
        clientBatchId: 'bad-op',
        ops: [{ type: 'unknown.op' }],
      }),
    );
    expect(badOp.status).toBe(400);
    expect(((await badOp.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    // 413 via declared Content-Length header
    const tooLargeHeader = await postOps(
      sheetId,
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/ops`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(OPS_MAX_BODY_BYTES + 1),
        },
        body: '{}',
      }),
    );
    expect(tooLargeHeader.status).toBe(413);
    expect(((await tooLargeHeader.json()) as ErrorEnvelope).error.code).toBe('PAYLOAD_TOO_LARGE');

    // 413 via actual UTF-8 body byte size without Content-Length header
    const oversizedPayload = JSON.stringify({
      baseVersion: 0,
      clientBatchId: 'huge',
      ops: [
        {
          type: 'row.update',
          rowId: task.id,
          patch: { notes: 'a'.repeat(OPS_MAX_BODY_BYTES + 128) },
        },
      ],
    });
    const tooLargeBody = await postOps(
      sheetId,
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/ops`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: oversizedPayload,
      }),
    );
    expect(tooLargeBody.status).toBe(413);
    expect(((await tooLargeBody.json()) as ErrorEnvelope).error.code).toBe('PAYLOAD_TOO_LARGE');

    // Missing sheetId -> 404
    const missingSheet = await postOps(
      'non-existent-sheet',
      makeOpsRequest('non-existent-sheet', {
        baseVersion: 0,
        clientBatchId: 'missing-sheet',
        ops: [{ type: 'row.update', rowId: task.id, patch: { collapsed: false } }],
      }),
    );
    expect(missingSheet.status).toBe(404);
    expect(((await missingSheet.json()) as ErrorEnvelope).error.code).toBe('NOT_FOUND');

    // Non-existent activeSavedFilterId -> 404 (not unhandled FK 500)
    const missingFilter = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 0,
        clientBatchId: 'missing-filter',
        ops: [{ type: 'viewConfig.update', patch: { activeSavedFilterId: 'does-not-exist' } }],
      }),
    );
    expect(missingFilter.status).toBe(404);
    expect(((await missingFilter.json()) as ErrorEnvelope).error.code).toBe('NOT_FOUND');

    expect(loadBundle(sheetId)!.sheet.version).toBe(0);
  });

  it('propagates cleanupPatch and merged warnings (RULES_REMOVED, MAPPING_CLEARED, STATUS_ROLLUP_DISABLED) on column delete', async () => {
    const { sheetId } = setupSeededDemo();
    const db = getDb();
    const initial = loadBundle(sheetId, db)!;
    const priorityCol = initial.columns.find((c) => c.name === 'Priority')!;
    const statusCol = initial.columns.find((c) => c.name === 'Status')!;
    const assigneeCol = initial.columns.find((c) => c.name === 'Assigned To')!;

    // Add a CELL-targeted rule whose condition is on primaryColId and targetColumnId is Assigned To.
    const cellRule = createConditionalRule(
      sheetId,
      {
        condition: {
          columnId: initial.viewConfig.primaryColId,
          operator: 'IS_NOT_EMPTY',
          value: null,
        },
        target: 'CELL',
        targetColumnId: assigneeCol.id,
        style: { background: 'amber', textColor: null, bold: true, strikethrough: false },
      },
      db,
    );

    const before = loadBundle(sheetId, db)!;
    const res = await postOps(
      sheetId,
      makeOpsRequest(sheetId, {
        baseVersion: 0,
        clientBatchId: 'delete-cols',
        ops: [
          { type: 'column.delete', columnId: priorityCol.id },
          { type: 'column.delete', columnId: statusCol.id },
          { type: 'column.delete', columnId: assigneeCol.id },
        ],
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as OpsResponse;
    expect(body.version).toBe(1);

    const warningCodes = body.warnings.map((w) => w.code);
    expect(warningCodes).toContain('RULES_REMOVED');
    expect(body.warnings.find((w) => w.code === 'RULES_REMOVED')?.count).toBe(2);
    expect(warningCodes).toContain('MAPPING_CLEARED');
    expect(warningCodes).toContain('STATUS_ROLLUP_DISABLED');

    expect(body.patch.conditionalRules?.deleted).toHaveLength(2);
    expect(body.patch.conditionalRules?.deleted).toContain(cellRule.id);
    expect(body.patch.savedFilters?.upserted).toHaveLength(1);
    expect(body.patch.savedFilters?.upserted[0]?.definition.conditions).toEqual([]);

    for (const [key, value] of Object.entries(body.patch)) {
      expect(value, `patch.${key} should not be undefined`).not.toBeUndefined();
    }

    const reloaded = loadBundle(sheetId, db)!;
    expect(reloaded.conditionalRules).toEqual([]);
    expect(reloaded.savedFilters[0]?.definition.conditions).toEqual([]);
    expect(normalizeBundle(applyPatch(before, body.patch))).toEqual(normalizeBundle(reloaded));
  });
});
