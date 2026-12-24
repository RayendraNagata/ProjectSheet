import { afterEach, describe, expect, it } from 'vitest';
import type { ErrorEnvelope } from '@/lib/api/errors';
import { closeDb, getDb } from '@/lib/db/client';
import { loadBundle } from '@/lib/db/repositories/sheet-repo';
import { getWorkspaceTree } from '@/lib/db/repositories/workspace-repo';
import type { SavedFilter, SheetBundle } from '@/lib/sheet/types';
import { POST as opsPost } from '../ops/route';
import { DELETE as filterDelete, PATCH as filterPatch } from './[filterId]/route';
import { GET as filtersGet, POST as filtersPost } from './route';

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

describe('/api/sheets/[sheetId]/filters routes', () => {
  it('lists seeded saved filters and returns 404 for unknown sheet', async () => {
    const { sheetId } = setupSeededDemo();

    const okRes = await filtersGet(new Request(`http://127.0.0.1/api/sheets/${sheetId}/filters`), {
      params: Promise.resolve({ sheetId }),
    });
    expect(okRes.status).toBe(200);
    const list = (await okRes.json()) as SavedFilter[];
    expect(list).toHaveLength(1);
    expect(list[0]?.name).toBe('In Progress');

    const missingRes = await filtersGet(
      new Request('http://127.0.0.1/api/sheets/missing/filters'),
      { params: Promise.resolve({ sheetId: 'missing' }) },
    );
    expect(missingRes.status).toBe(404);
    expect(((await missingRes.json()) as ErrorEnvelope).error.code).toBe('NOT_FOUND');
  });

  it('creates, updates, and deletes saved filters, clearing active_saved_filter_id on delete', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const statusCol = bundle.columns.find((c) => c.name === 'Status')!;
    const doneOpt =
      statusCol.type === 'SINGLE_SELECT'
        ? statusCol.config.options.find((o) => o.label === 'Done')!
        : undefined;
    expect(doneOpt).toBeDefined();

    // POST valid filter -> 201
    const createRes = await filtersPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/filters`, 'POST', {
        name: '  Done Items  ',
        definition: {
          search: '',
          match: 'ALL',
          conditions: [
            {
              columnId: statusCol.id,
              operator: 'IS_ANY_OF',
              value: [doneOpt!.id],
            },
          ],
          sort: [{ columnId: bundle.viewConfig.primaryColId, direction: 'ASC' }],
        },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as SavedFilter;
    expect(created.name).toBe('Done Items');
    expect(created.sheetId).toBe(sheetId);

    // Activate via /ops so view_configs.active_saved_filter_id points to the new filter.
    const activateRes = await opsPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/ops`, 'POST', {
        baseVersion: 0,
        clientBatchId: 'activate-filter',
        ops: [
          {
            type: 'viewConfig.update',
            patch: { activeSavedFilterId: created.id },
          },
        ],
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(activateRes.status).toBe(200);
    expect(loadBundle(sheetId)!.viewConfig.activeSavedFilterId).toBe(created.id);

    // PATCH rename + position + definition -> 200
    const patchRes = await filterPatch(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/filters/${created.id}`, 'PATCH', {
        name: 'Completed Only',
        position: 'z0',
        definition: {
          search: 'spec',
          match: 'ANY',
          conditions: [
            {
              columnId: statusCol.id,
              operator: 'IS_ANY_OF',
              value: [doneOpt!.id],
            },
          ],
          sort: [],
        },
      }),
      { params: Promise.resolve({ sheetId, filterId: created.id }) },
    );
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()) as SavedFilter;
    expect(updated.name).toBe('Completed Only');
    expect(updated.position).toBe('z0');
    expect(updated.definition.search).toBe('spec');

    // DELETE returns 204 empty body and clears active_saved_filter_id in SQLite.
    const delRes = await filterDelete(
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/filters/${created.id}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ sheetId, filterId: created.id }) },
    );
    expect(delRes.status).toBe(204);
    expect(await delRes.text()).toBe('');

    const reloaded = loadBundle(sheetId)!;
    expect(reloaded.savedFilters.some((f) => f.id === created.id)).toBe(false);
    expect(reloaded.viewConfig.activeSavedFilterId).toBeNull();
  });

  it('rejects invalid payloads (400 VALIDATION_ERROR) and missing sheets/filters (404 NOT_FOUND)', async () => {
    const { sheetId, bundle } = setupSeededDemo();
    const durationCol = bundle.columns.find((c) => c.type === 'DURATION')!;
    const existingFilterId = bundle.savedFilters[0]!.id;

    // Blank name
    const blankName = await filtersPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/filters`, 'POST', {
        name: '   ',
        definition: { search: '', match: 'ALL', conditions: [], sort: [] },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(blankName.status).toBe(400);

    // Unknown column ID
    const unknownCol = await filtersPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/filters`, 'POST', {
        name: 'Bad Col',
        definition: {
          search: '',
          match: 'ALL',
          conditions: [{ columnId: 'nonexistent-col', operator: 'CONTAINS', value: 'x' }],
          sort: [],
        },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(unknownCol.status).toBe(400);
    expect(((await unknownCol.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    // Incompatible operator for column type
    const badOp = await filtersPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/filters`, 'POST', {
        name: 'Bad Op',
        definition: {
          search: '',
          match: 'ALL',
          conditions: [{ columnId: durationCol.id, operator: 'CONTAINS', value: '5' }],
          sort: [],
        },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(badOp.status).toBe(400);
    expect(((await badOp.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    // > 20 conditions
    const tooManyConds = await filtersPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/filters`, 'POST', {
        name: 'Too Many',
        definition: {
          search: '',
          match: 'ALL',
          conditions: Array.from({ length: 21 }, () => ({
            columnId: bundle.viewConfig.primaryColId,
            operator: 'IS_NOT_EMPTY',
            value: null,
          })),
          sort: [],
        },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(tooManyConds.status).toBe(400);

    // > 3 sort specs
    const tooManySorts = await filtersPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/filters`, 'POST', {
        name: 'Too Many Sorts',
        definition: {
          search: '',
          match: 'ALL',
          conditions: [],
          sort: bundle.columns.slice(0, 4).map((c) => ({ columnId: c.id, direction: 'ASC' })),
        },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(tooManySorts.status).toBe(400);

    // Duplicate sort column
    const dupSort = await filtersPost(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/filters`, 'POST', {
        name: 'Dup Sort',
        definition: {
          search: '',
          match: 'ALL',
          conditions: [],
          sort: [
            { columnId: bundle.viewConfig.primaryColId, direction: 'ASC' },
            { columnId: bundle.viewConfig.primaryColId, direction: 'DESC' },
          ],
        },
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(dupSort.status).toBe(400);

    // Empty PATCH body
    const emptyPatch = await filterPatch(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}/filters/${existingFilterId}`, 'PATCH', {}),
      { params: Promise.resolve({ sheetId, filterId: existingFilterId }) },
    );
    expect(emptyPatch.status).toBe(400);

    // Unknown sheet on POST
    const missingSheet = await filtersPost(
      jsonReq('http://127.0.0.1/api/sheets/missing/filters', 'POST', {
        name: 'X',
        definition: { search: '', match: 'ALL', conditions: [], sort: [] },
      }),
      { params: Promise.resolve({ sheetId: 'missing' }) },
    );
    expect(missingSheet.status).toBe(404);

    // Wrong sheetId / unknown filterId on PATCH & DELETE
    const wrongSheetPatch = await filterPatch(
      jsonReq(`http://127.0.0.1/api/sheets/other/filters/${existingFilterId}`, 'PATCH', {
        name: 'Nope',
      }),
      { params: Promise.resolve({ sheetId: 'other', filterId: existingFilterId }) },
    );
    expect(wrongSheetPatch.status).toBe(404);

    const missingDelete = await filterDelete(
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/filters/missing`, { method: 'DELETE' }),
      { params: Promise.resolve({ sheetId, filterId: 'missing' }) },
    );
    expect(missingDelete.status).toBe(404);
  });
});
