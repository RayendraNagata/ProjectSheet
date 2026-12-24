import { afterEach, describe, expect, it } from 'vitest';
import type { ErrorEnvelope } from '@/lib/api/errors';
import { closeDb, getDb } from '@/lib/db/client';
import { loadBundle } from '@/lib/db/repositories/sheet-repo';
import { getWorkspaceTree } from '@/lib/db/repositories/workspace-repo';
import type { OpsResponse } from '@/lib/sheet/ops';
import type { ConditionalRule, SheetBundle } from '@/lib/sheet/types';
import { POST as opsPost } from '../ops/route';
import { DELETE as ruleDelete, PATCH as rulePatch } from './[ruleId]/route';
import { GET as rulesGet, POST as rulesPost } from './route';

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

function jsonReq(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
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

describe('/api/sheets/[sheetId]/rules routes', () => {
  it('lists seeded conditional rules and returns 404 for unknown sheet', async () => {
    const { sheetId } = setupSeededDemo();

    const okRes = await rulesGet(new Request(`http://127.0.0.1/api/sheets/${sheetId}/rules`), {
      params: Promise.resolve({ sheetId }),
    });
    expect(okRes.status).toBe(200);
    const list = (await okRes.json()) as ConditionalRule[];
    expect(list).toHaveLength(1);
    expect(list[0]?.target).toBe('ROW');
    expect(list[0]?.style.background).toBe('red');

    const missingRes = await rulesGet(new Request('http://127.0.0.1/api/sheets/missing/rules'), {
      params: Promise.resolve({ sheetId: 'missing' }),
    });
    expect(missingRes.status).toBe(404);
    expect(((await missingRes.json()) as ErrorEnvelope).error.code).toBe('NOT_FOUND');
  });

  it('creates, updates, reorders (with rebalance), and deletes conditional rules', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const primaryColId = bundle.viewConfig.primaryColId;
    const assigneeCol = bundle.columns.find((c) => c.name === 'Assigned To')!;

    // POST valid CELL rule -> 201
    const createRes = await rulesPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules`, 'POST', {
        condition: { columnId: primaryColId, operator: 'CONTAINS', value: 'Launch' },
        target: 'CELL',
        targetColumnId: assigneeCol.id,
        style: { background: 'green', textColor: 'green', bold: true, strikethrough: false },
        enabled: true,
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as ConditionalRule;
    expect(created.target).toBe('CELL');
    expect(created.targetColumnId).toBe(assigneeCol.id);
    expect(created.enabled).toBe(true);

    // PATCH disable + reorder with >64 char position triggers server rebalance.
    const longPos = 'a'.repeat(70);
    const patchRes = await rulePatch(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules/${created.id}`, 'PATCH', {
        enabled: false,
        position: longPos,
      }),
      { params: Promise.resolve({ sheetId, ruleId: created.id }) },
    );
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()) as ConditionalRule;
    expect(updated.enabled).toBe(false);
    expect(updated.position.length).toBeLessThanOrEqual(64);
    expect(updated.position).not.toBe(longPos);

    // PATCH target -> ROW clearing targetColumnId
    const rowPatchRes = await rulePatch(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules/${created.id}`, 'PATCH', {
        target: 'ROW',
        targetColumnId: null,
      }),
      { params: Promise.resolve({ sheetId, ruleId: created.id }) },
    );
    expect(rowPatchRes.status).toBe(200);
    const rowUpdated = (await rowPatchRes.json()) as ConditionalRule;
    expect(rowUpdated.target).toBe('ROW');
    expect(rowUpdated.targetColumnId).toBeNull();

    // DELETE -> 204 empty body
    const delRes = await ruleDelete(
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/rules/${created.id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ sheetId, ruleId: created.id }) },
    );
    expect(delRes.status).toBe(204);
    expect(await delRes.text()).toBe('');
    expect(loadBundle(sheetId)!.conditionalRules.some((r) => r.id === created.id)).toBe(false);
  });

  it('rejects invalid payloads (400 VALIDATION_ERROR) and missing sheets/rules (404 NOT_FOUND)', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const primaryColId = bundle.viewConfig.primaryColId;
    const durationCol = bundle.columns.find((c) => c.type === 'DURATION')!;
    const existingRuleId = bundle.conditionalRules[0]!.id;

    // Empty style
    const emptyStyle = await rulesPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules`, 'POST', {
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'ROW',
        targetColumnId: null,
        style: { background: null, textColor: null, bold: false, strikethrough: false },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(emptyStyle.status).toBe(400);

    // CELL without targetColumnId
    const cellNoTarget = await rulesPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules`, 'POST', {
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'CELL',
        targetColumnId: null,
        style: { background: 'amber', textColor: null, bold: false, strikethrough: false },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(cellNoTarget.status).toBe(400);

    // ROW with non-null targetColumnId
    const rowWithTarget = await rulesPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules`, 'POST', {
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'ROW',
        targetColumnId: durationCol.id,
        style: { background: 'amber', textColor: null, bold: false, strikethrough: false },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(rowWithTarget.status).toBe(400);

    // Unknown column ID
    const unknownCol = await rulesPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules`, 'POST', {
        condition: { columnId: 'nonexistent-col', operator: 'CONTAINS', value: 'x' },
        target: 'ROW',
        targetColumnId: null,
        style: { background: 'blue', textColor: null, bold: false, strikethrough: false },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(unknownCol.status).toBe(400);
    expect(((await unknownCol.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    // Incompatible operator for column type
    const badOp = await rulesPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules`, 'POST', {
        condition: { columnId: durationCol.id, operator: 'CONTAINS', value: '5' },
        target: 'ROW',
        targetColumnId: null,
        style: { background: 'blue', textColor: null, bold: false, strikethrough: false },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(badOp.status).toBe(400);

    // Empty PATCH body
    const emptyPatch = await rulePatch(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules/${existingRuleId}`, 'PATCH', {}),
      { params: Promise.resolve({ sheetId, ruleId: existingRuleId }) },
    );
    expect(emptyPatch.status).toBe(400);

    // PATCH changing existing ROW rule to CELL without targetColumnId
    const badMergedPatch = await rulePatch(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules/${existingRuleId}`, 'PATCH', {
        target: 'CELL',
      }),
      { params: Promise.resolve({ sheetId, ruleId: existingRuleId }) },
    );
    expect(badMergedPatch.status).toBe(400);

    // Unknown sheet on POST
    const missingSheet = await rulesPost(
      jsonReq('http://127.0.0.1/api/sheets/missing/rules', 'POST', {
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'ROW',
        targetColumnId: null,
        style: { background: 'blue', textColor: null, bold: false, strikethrough: false },
      }),
      { params: Promise.resolve({ sheetId: 'missing' }) },
    );
    expect(missingSheet.status).toBe(404);

    // Wrong sheetId / unknown ruleId on PATCH & DELETE
    const wrongSheetPatch = await rulePatch(
      jsonReq(`http://127.0.0.1/api/sheets/other/rules/${existingRuleId}`, 'PATCH', {
        enabled: false,
      }),
      { params: Promise.resolve({ sheetId: 'other', ruleId: existingRuleId }) },
    );
    expect(wrongSheetPatch.status).toBe(404);

    const missingDelete = await ruleDelete(
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/rules/missing`, { method: 'DELETE' }),
      { params: Promise.resolve({ sheetId, ruleId: 'missing' }) },
    );
    expect(missingDelete.status).toBe(404);
  });

  it('removes rules via /ops column.delete and returns RULES_REMOVED warning + patch.conditionalRules.deleted', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const priorityCol = bundle.columns.find((c) => c.name === 'Priority')!;
    const assigneeCol = bundle.columns.find((c) => c.name === 'Assigned To')!;
    const seededRuleId = bundle.conditionalRules[0]!.id;

    // Add a CELL rule targeting Assigned To.
    const createCellRes = await rulesPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/rules`, 'POST', {
        condition: {
          columnId: bundle.viewConfig.primaryColId,
          operator: 'IS_NOT_EMPTY',
          value: null,
        },
        target: 'CELL',
        targetColumnId: assigneeCol.id,
        style: { background: 'amber', textColor: null, bold: true, strikethrough: false },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(createCellRes.status).toBe(201);
    const cellRule = (await createCellRes.json()) as ConditionalRule;

    // Delete Priority (referenced by condition.columnId) AND Assigned To (referenced by targetColumnId).
    const opsRes = await opsPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/ops`, 'POST', {
        baseVersion: 0,
        clientBatchId: 'del-cols-with-rules',
        ops: [
          { type: 'column.delete', columnId: priorityCol.id },
          { type: 'column.delete', columnId: assigneeCol.id },
        ],
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(opsRes.status).toBe(200);
    const payload = (await opsRes.json()) as OpsResponse;
    expect(payload.warnings.some((w) => w.code === 'RULES_REMOVED' && w.count === 2)).toBe(true);
    expect(payload.patch.conditionalRules?.deleted).toHaveLength(2);
    expect(payload.patch.conditionalRules?.deleted).toContain(seededRuleId);
    expect(payload.patch.conditionalRules?.deleted).toContain(cellRule.id);
    expect(loadBundle(sheetId)!.conditionalRules).toEqual([]);
  });
});
