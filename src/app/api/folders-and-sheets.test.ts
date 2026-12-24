import { afterEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '@/lib/db/client';
import {
  columns,
  conditionalRules,
  dependencies,
  rows,
  savedFilters,
  sheets,
  workspaces,
} from '@/lib/db/schema';
import type { SheetBundle } from '@/lib/sheet/types';
import { TEMPLATE_IDS } from '@/lib/templates';
import { POST as createFolderPost } from './folders/route';
import {
  DELETE as deleteFolderRoute,
  PATCH as patchFolderRoute,
} from './folders/[folderId]/route';
import { POST as createSheetPost } from './sheets/route';
import {
  DELETE as deleteSheetRoute,
  GET as getSheetRoute,
  PATCH as patchSheetRoute,
} from './sheets/[sheetId]/route';

const originalDbPath = process.env.DATABASE_PATH;
const originalSeedDemo = process.env.PROJECTSHEET_SEED_DEMO;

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

describe('folder & sheet API routes', () => {
  it('AC-SH-01: creates sheets from all 4 templates on an unseeded DB (auto-resolving default workspace)', async () => {
    process.env.DATABASE_PATH = ':memory:';
    process.env.PROJECTSHEET_SEED_DEMO = 'false';

    const created = new Map<string, SheetBundle>();
    for (const templateId of TEMPLATE_IDS) {
      const res = await createSheetPost(
        jsonReq('http://127.0.0.1/api/sheets', 'POST', {
          name: `My ${templateId}`,
          folderId: null,
          templateId,
        }),
      );
      expect(res.status).toBe(201);
      const { sheetId } = (await res.json()) as { sheetId: string };
      expect(typeof sheetId).toBe('string');

      const getRes = await getSheetRoute(new Request(`http://127.0.0.1/api/sheets/${sheetId}`), {
        params: Promise.resolve({ sheetId }),
      });
      expect(getRes.status).toBe(200);
      created.set(templateId, (await getRes.json()) as SheetBundle);
    }

    expect(getDb().select().from(workspaces).all()).toHaveLength(1);

    const blank = created.get('blank')!;
    expect(blank.columns.map((c) => [c.name, c.type])).toEqual([['Name', 'TEXT']]);
    expect(blank.rows).toHaveLength(1);
    expect(blank.viewConfig.activeView).toBe('GRID');

    const gantt = created.get('project-plan-gantt')!;
    expect(gantt.columns).toHaveLength(9);
    expect(gantt.viewConfig.activeView).toBe('GANTT');
    expect(gantt.sheet.autoStatusRollupEnabled).toBe(true);

    const tracker = created.get('simple-task-tracker')!;
    expect(tracker.columns).toHaveLength(6);
    expect(tracker.viewConfig.activeView).toBe('GRID');
    expect(tracker.viewConfig.endDateColId).toBe(tracker.columns[3]!.id);

    const kanban = created.get('kanban-board')!;
    expect(kanban.columns).toHaveLength(6);
    expect(kanban.viewConfig.activeView).toBe('KANBAN');
    expect(kanban.viewConfig.kanbanGroupByColId).toBe(kanban.columns[1]!.id);
  });

  it('handles folder create, rename, reorder, and cascade delete (204 empty body)', async () => {
    process.env.DATABASE_PATH = ':memory:';
    process.env.PROJECTSHEET_SEED_DEMO = 'false';

    const fRes = await createFolderPost(
      jsonReq('http://127.0.0.1/api/folders', 'POST', { name: 'Q1 Plans' }),
    );
    expect(fRes.status).toBe(201);
    const folder = (await fRes.json()) as { id: string; workspaceId: string; name: string };
    expect(folder.name).toBe('Q1 Plans');
    expect(getDb().select().from(workspaces).all()).toHaveLength(1);

    const pRes = await patchFolderRoute(
      jsonReq(`http://127.0.0.1/api/folders/${folder.id}`, 'PATCH', {
        name: 'Q2 Plans',
        position: 'a5',
      }),
      { params: Promise.resolve({ folderId: folder.id }) },
    );
    expect(pRes.status).toBe(200);
    const updated = (await pRes.json()) as { name: string; position: string };
    expect(updated.name).toBe('Q2 Plans');
    expect(updated.position).toBe('a5');

    const sRes = await createSheetPost(
      jsonReq('http://127.0.0.1/api/sheets', 'POST', {
        name: 'Inside Folder',
        folderId: folder.id,
        templateId: 'blank',
      }),
    );
    expect(sRes.status).toBe(201);
    const { sheetId } = (await sRes.json()) as { sheetId: string };

    const dRes = await deleteFolderRoute(
      new Request(`http://127.0.0.1/api/folders/${folder.id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ folderId: folder.id }) },
    );
    expect(dRes.status).toBe(204);
    expect(await dRes.text()).toBe('');

    const missing = await getSheetRoute(new Request(`http://127.0.0.1/api/sheets/${sheetId}`), {
      params: Promise.resolve({ sheetId }),
    });
    expect(missing.status).toBe(404);
    const db = getDb();
    expect(db.select().from(sheets).all()).toEqual([]);
    expect(db.select().from(rows).all()).toEqual([]);
    expect(db.select().from(columns).all()).toEqual([]);
  });

  it('handles sheet rename, move between folder/root, and delete cascade (no orphans)', async () => {
    process.env.DATABASE_PATH = ':memory:';
    process.env.PROJECTSHEET_SEED_DEMO = 'false';

    const folder = (await (
      await createFolderPost(jsonReq('http://127.0.0.1/api/folders', 'POST', { name: 'Folder A' }))
    ).json()) as { id: string };

    const { sheetId } = (await (
      await createSheetPost(
        jsonReq('http://127.0.0.1/api/sheets', 'POST', {
          name: 'Roadmap',
          folderId: folder.id,
          templateId: 'project-plan-gantt',
        }),
      )
    ).json()) as { sheetId: string };

    const moveToRoot = await patchSheetRoute(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}`, 'PATCH', {
        name: 'Root Roadmap',
        folderId: null,
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(moveToRoot.status).toBe(200);
    expect(await moveToRoot.json()).toMatchObject({ name: 'Root Roadmap', folderId: null });

    const moveBack = await patchSheetRoute(
      jsonReq(`http://127.0.0.1/api/sheets/${sheetId}`, 'PATCH', {
        folderId: folder.id,
        position: 'z0',
      }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(moveBack.status).toBe(200);
    expect(await moveBack.json()).toMatchObject({ folderId: folder.id, position: 'z0' });

    const delRes = await deleteSheetRoute(
      new Request(`http://127.0.0.1/api/sheets/${sheetId}`, { method: 'DELETE' }),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(delRes.status).toBe(204);
    expect(await delRes.text()).toBe('');

    const db = getDb();
    expect(db.select().from(sheets).all()).toEqual([]);
    expect(db.select().from(rows).all()).toEqual([]);
    expect(db.select().from(columns).all()).toEqual([]);
    expect(db.select().from(dependencies).all()).toEqual([]);
    expect(db.select().from(savedFilters).all()).toEqual([]);
    expect(db.select().from(conditionalRules).all()).toEqual([]);
  });

  it('returns 400 VALIDATION_ERROR and 404 NOT_FOUND envelopes cleanly', async () => {
    process.env.DATABASE_PATH = ':memory:';
    process.env.PROJECTSHEET_SEED_DEMO = 'false';

    expect(
      (
        await createFolderPost(
          jsonReq('http://127.0.0.1/api/folders', 'POST', { name: '   ' }),
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await createFolderPost(
          new Request('http://127.0.0.1/api/folders', { method: 'POST', body: '{bad' }),
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await patchFolderRoute(jsonReq('http://127.0.0.1/api/folders/x', 'PATCH', {}), {
          params: Promise.resolve({ folderId: 'x' }),
        })
      ).status,
    ).toBe(400);

    expect(
      (
        await createSheetPost(
          jsonReq('http://127.0.0.1/api/sheets', 'POST', {
            name: 'Bad',
            folderId: null,
            templateId: 'nope',
          }),
        )
      ).status,
    ).toBe(400);

    expect(
      (
        await createSheetPost(
          jsonReq('http://127.0.0.1/api/sheets', 'POST', {
            name: 'Orphan',
            folderId: 'missing-folder',
            templateId: 'blank',
          }),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await getSheetRoute(new Request('http://127.0.0.1/api/sheets/missing'), {
          params: Promise.resolve({ sheetId: 'missing' }),
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await patchSheetRoute(
          jsonReq('http://127.0.0.1/api/sheets/missing', 'PATCH', { name: 'X' }),
          { params: Promise.resolve({ sheetId: 'missing' }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await deleteSheetRoute(
          new Request('http://127.0.0.1/api/sheets/missing', { method: 'DELETE' }),
          { params: Promise.resolve({ sheetId: 'missing' }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await patchFolderRoute(
          jsonReq('http://127.0.0.1/api/folders/missing', 'PATCH', { name: 'X' }),
          { params: Promise.resolve({ folderId: 'missing' }) },
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await deleteFolderRoute(
          new Request('http://127.0.0.1/api/folders/missing', { method: 'DELETE' }),
          { params: Promise.resolve({ folderId: 'missing' }) },
        )
      ).status,
    ).toBe(404);
  });
});
