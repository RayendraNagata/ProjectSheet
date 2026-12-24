import { afterEach, describe, expect, it } from 'vitest';
import { buildTree } from '@/engine';
import type { ErrorEnvelope } from '@/lib/api/errors';
import { closeDb, getDb } from '@/lib/db/client';
import { loadBundle } from '@/lib/db/repositories/sheet-repo';
import { getWorkspaceTree } from '@/lib/db/repositories/workspace-repo';
import { toEngineInput } from '@/lib/sheet/engine-adapter';
import type { Id, SheetBundle } from '@/lib/sheet/types';
import { POST as duplicatePost } from './route';

const originalDbPath = process.env.DATABASE_PATH;
const originalSeedDemo = process.env.PROJECTSHEET_SEED_DEMO;

function setupSeededDemo(): { sheetId: Id; folderId: Id } {
  process.env.DATABASE_PATH = ':memory:';
  delete process.env.PROJECTSHEET_SEED_DEMO;
  const db = getDb();
  const folder = getWorkspaceTree(db).folders[0]!;
  return { sheetId: folder.sheets[0]!.id, folderId: folder.id };
}

function makeRequest(sheetId: string, body: unknown): Request {
  return new Request(`http://127.0.0.1/api/sheets/${sheetId}/duplicate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function collectIds(bundle: SheetBundle): Set<Id> {
  const ids = new Set<Id>();
  ids.add(bundle.sheet.id);
  for (const col of bundle.columns) {
    ids.add(col.id);
    if (col.type === 'SINGLE_SELECT' || col.type === 'MULTI_SELECT') {
      for (const opt of col.config.options) {
        ids.add(opt.id);
      }
    }
  }
  for (const row of bundle.rows) {
    ids.add(row.id);
    for (const link of row.links) {
      ids.add(link.id);
    }
  }
  for (const dep of bundle.dependencies) {
    ids.add(dep.id);
  }
  for (const filter of bundle.savedFilters) {
    ids.add(filter.id);
  }
  for (const rule of bundle.conditionalRules) {
    ids.add(rule.id);
  }
  return ids;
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

describe('POST /api/sheets/[sheetId]/duplicate', () => {
  it('AC-SH-02: duplicates seeded demo plan with a Monday start date, preserving durations, deps, filters, rules, and recomputing rollups', async () => {
    const { sheetId: sourceId, folderId } = setupSeededDemo();
    const source = loadBundle(sourceId)!;
    const targetMonday = '2027-03-01';

    const res = await duplicatePost(
      makeRequest(sourceId, {
        name: 'Website Redesign 2027',
        folderId,
        includeRows: true,
        newStartDate: targetMonday,
      }),
      { params: Promise.resolve({ sheetId: sourceId }) },
    );
    expect(res.status).toBe(201);
    const { sheetId: dupId } = (await res.json()) as { sheetId: Id };
    expect(dupId).not.toBe(sourceId);

    const dup = loadBundle(dupId)!;
    expect(dup).not.toBeNull();
    expect(dup.sheet.name).toBe('Website Redesign 2027');
    expect(dup.sheet.folderId).toBe(folderId);
    expect(dup.sheet.version).toBe(0);

    // Zero shared IDs between source and duplicate
    const srcIds = collectIds(source);
    const dupIds = collectIds(dup);
    for (const id of dupIds) {
      expect(srcIds.has(id)).toBe(false);
    }

    const srcTree = buildTree(toEngineInput(source).rows);
    const dupTree = buildTree(toEngineInput(dup).rows);
    expect(srcTree.ok && dupTree.ok).toBe(true);
    if (!srcTree.ok || !dupTree.ok) return;

    const dupStartColId = dup.viewConfig.startDateColId!;
    const dupEndColId = dup.viewConfig.endDateColId!;
    const dupDurColId = dup.viewConfig.durationColId!;
    const srcDurColId = source.viewConfig.durationColId!;
    const dupPrimaryColId = dup.viewConfig.primaryColId;
    const srcPrimaryColId = source.viewConfig.primaryColId;

    // Earliest leaf start date equals requested Monday
    const dupLeafStarts = dup.rows
      .filter((r) => (dupTree.value.children.get(r.id)?.length ?? 0) === 0)
      .map((r) => r.cells[dupStartColId])
      .filter((v): v is string => typeof v === 'string')
      .sort();
    expect(dupLeafStarts[0]).toBe(targetMonday);

    // All leaf durations (incl. 3 milestones = 0) unchanged
    const srcLeafDurs = srcTree.value.order
      .filter((id) => (srcTree.value.children.get(id)?.length ?? 0) === 0)
      .map((id) => source.rows.find((r) => r.id === id)!.cells[srcDurColId]);
    const dupLeafDurs = dupTree.value.order
      .filter((id) => (dupTree.value.children.get(id)?.length ?? 0) === 0)
      .map((id) => dup.rows.find((r) => r.id === id)!.cells[dupDurColId]);
    expect(dupLeafDurs).toEqual(srcLeafDurs);
    expect(dupLeafDurs.filter((d) => d === 0)).toHaveLength(3);

    // Exact dependency pairs + lagDays preserved
    const srcNameOf = (id: Id) => source.rows.find((r) => r.id === id)!.cells[srcPrimaryColId];
    const dupNameOf = (id: Id) => dup.rows.find((r) => r.id === id)!.cells[dupPrimaryColId];
    const srcDeps = source.dependencies
      .map((d) => `${srcNameOf(d.predecessorRowId)}->${srcNameOf(d.successorRowId)}:${d.lagDays}`)
      .sort();
    const dupDeps = dup.dependencies
      .map((d) => `${dupNameOf(d.predecessorRowId)}->${dupNameOf(d.successorRowId)}:${d.lagDays}`)
      .sort();
    expect(dupDeps).toEqual(srcDeps);

    // Parent rollups match children MIN/MAX
    const dupRowById = new Map(dup.rows.map((r) => [r.id, r]));
    for (const row of dup.rows) {
      const children = dupTree.value.children.get(row.id) ?? [];
      if (children.length === 0) continue;
      const starts = children
        .map((id) => dupRowById.get(id)!.cells[dupStartColId])
        .filter((v): v is string => typeof v === 'string')
        .sort();
      const ends = children
        .map((id) => dupRowById.get(id)!.cells[dupEndColId])
        .filter((v): v is string => typeof v === 'string')
        .sort();
      expect(row.cells[dupStartColId]).toBe(starts[0]);
      expect(row.cells[dupEndColId]).toBe(ends[ends.length - 1]);
    }

    // Saved filters & conditional rules copied with remapped column/option IDs
    expect(dup.savedFilters).toHaveLength(source.savedFilters.length);
    expect(dup.conditionalRules).toHaveLength(source.conditionalRules.length);
    const dupColIds = new Set(dup.columns.map((c) => c.id));
    expect(dupColIds.has(dup.savedFilters[0]!.definition.conditions[0]!.columnId)).toBe(true);
    expect(dupColIds.has(dup.conditionalRules[0]!.condition.columnId)).toBe(true);

    // Source sheet untouched
    const reloadedSource = loadBundle(sourceId)!;
    expect(reloadedSource).toEqual(source);
  });

  it('copies structure with 0 rows and 0 dependencies when includeRows is false', async () => {
    const { sheetId: sourceId } = setupSeededDemo();
    const source = loadBundle(sourceId)!;

    const res = await duplicatePost(
      makeRequest(sourceId, {
        name: 'Template Copy',
        folderId: null,
        includeRows: false,
        newStartDate: '2027-03-01',
      }),
      { params: Promise.resolve({ sheetId: sourceId }) },
    );
    expect(res.status).toBe(201);
    const { sheetId: dupId } = (await res.json()) as { sheetId: Id };

    const dup = loadBundle(dupId)!;
    expect(dup.sheet.folderId).toBeNull();
    expect(dup.rows).toEqual([]);
    expect(dup.dependencies).toEqual([]);
    expect(dup.columns).toHaveLength(source.columns.length);
    expect(dup.savedFilters).toHaveLength(source.savedFilters.length);
    expect(dup.conditionalRules).toHaveLength(source.conditionalRules.length);
  });

  it('returns 400 VALIDATION_ERROR, 404 NOT_FOUND, and 422 INVALID_DATE appropriately', async () => {
    const { sheetId: sourceId, folderId } = setupSeededDemo();

    const blankNameRes = await duplicatePost(
      makeRequest(sourceId, {
        name: '   ',
        folderId,
        includeRows: true,
        newStartDate: null,
      }),
      { params: Promise.resolve({ sheetId: sourceId }) },
    );
    expect(blankNameRes.status).toBe(400);
    expect(((await blankNameRes.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    const badCalendarDateRes = await duplicatePost(
      makeRequest(sourceId, {
        name: 'Bad Date',
        folderId,
        includeRows: true,
        newStartDate: '2027-02-30',
      }),
      { params: Promise.resolve({ sheetId: sourceId }) },
    );
    expect(badCalendarDateRes.status).toBe(400);
    expect(((await badCalendarDateRes.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    const oldYearRes = await duplicatePost(
      makeRequest(sourceId, {
        name: 'Old Year',
        folderId,
        includeRows: true,
        newStartDate: '1800-01-01',
      }),
      { params: Promise.resolve({ sheetId: sourceId }) },
    );
    expect(oldYearRes.status).toBe(400);
    expect(((await oldYearRes.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    const missingSheetRes = await duplicatePost(
      makeRequest('missing-sheet', {
        name: 'Copy',
        folderId: null,
        includeRows: true,
        newStartDate: null,
      }),
      { params: Promise.resolve({ sheetId: 'missing-sheet' }) },
    );
    expect(missingSheetRes.status).toBe(404);
    expect(((await missingSheetRes.json()) as ErrorEnvelope).error.code).toBe('NOT_FOUND');

    const missingFolderRes = await duplicatePost(
      makeRequest(sourceId, {
        name: 'Copy',
        folderId: 'missing-folder',
        includeRows: true,
        newStartDate: null,
      }),
      { params: Promise.resolve({ sheetId: sourceId }) },
    );
    expect(missingFolderRes.status).toBe(404);
    expect(((await missingFolderRes.json()) as ErrorEnvelope).error.code).toBe('NOT_FOUND');

    // Out-of-range shifted date rolls back cleanly with 422 INVALID_DATE
    const overflowRes = await duplicatePost(
      makeRequest(sourceId, {
        name: 'Too Far',
        folderId,
        includeRows: true,
        newStartDate: '2199-12-30',
      }),
      { params: Promise.resolve({ sheetId: sourceId }) },
    );
    expect(overflowRes.status).toBe(422);
    expect(((await overflowRes.json()) as ErrorEnvelope).error.code).toBe('INVALID_DATE');
    expect(getWorkspaceTree(getDb()).folders[0]!.sheets).toHaveLength(3);
  });
});
