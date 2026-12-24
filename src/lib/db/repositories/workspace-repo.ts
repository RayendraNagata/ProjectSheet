import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { AppError } from '@/lib/api/errors';
import { keyBetween, needsRebalance, rebalance } from '@/lib/fractional-index';
import type {
  FolderSummary,
  Id,
  SheetSummary,
  WorkspaceSummary,
  WorkspaceTree,
} from '@/lib/sheet/types';
import { getDb, type AppDb } from '../client';
import { folders, sheets, workspaces } from '../schema';

export type { FolderSummary, SheetSummary, WorkspaceSummary, WorkspaceTree };

export function getDefaultWorkspace(db: AppDb = getDb()): WorkspaceSummary {
  const existing = db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .orderBy(asc(workspaces.createdAt), asc(workspaces.id))
    .limit(1)
    .get();
  if (existing) {
    return existing;
  }

  const now = Date.now();
  const created = { id: crypto.randomUUID(), name: 'My Workspace', createdAt: now, updatedAt: now };
  db.insert(workspaces).values(created).run();
  return { id: created.id, name: created.name };
}

export function getWorkspaceTree(db: AppDb = getDb()): WorkspaceTree {
  const workspace = getDefaultWorkspace(db);
  const folderRows = db
    .select({
      id: folders.id,
      workspaceId: folders.workspaceId,
      name: folders.name,
      position: folders.position,
    })
    .from(folders)
    .where(eq(folders.workspaceId, workspace.id))
    .orderBy(asc(folders.position), asc(folders.id))
    .all();

  const sheetRows = db
    .select({
      id: sheets.id,
      folderId: sheets.folderId,
      name: sheets.name,
      position: sheets.position,
      version: sheets.version,
    })
    .from(sheets)
    .where(eq(sheets.workspaceId, workspace.id))
    .orderBy(asc(sheets.position), asc(sheets.id))
    .all();

  const sheetsByFolder = new Map<Id, SheetSummary[]>();
  const rootSheets: SheetSummary[] = [];

  for (const s of sheetRows) {
    if (s.folderId === null) {
      rootSheets.push(s);
    } else {
      const bucket = sheetsByFolder.get(s.folderId);
      if (bucket) {
        bucket.push(s);
      } else {
        sheetsByFolder.set(s.folderId, [s]);
      }
    }
  }

  return {
    workspace,
    folders: folderRows.map((f) => ({
      ...f,
      sheets: sheetsByFolder.get(f.id) ?? [],
    })),
    rootSheets,
  };
}

function rebalanceFoldersIfNeeded(db: AppDb, workspaceId: Id, now: number): void {
  const ordered = db
    .select({ id: folders.id, position: folders.position })
    .from(folders)
    .where(eq(folders.workspaceId, workspaceId))
    .orderBy(asc(folders.position), asc(folders.id))
    .all();
  if (!ordered.some((f) => needsRebalance(f.position))) {
    return;
  }
  const keys = rebalance(ordered.length);
  for (let i = 0; i < ordered.length; i++) {
    const f = ordered[i]!;
    const key = keys[i]!;
    if (f.position !== key) {
      db.update(folders).set({ position: key, updatedAt: now }).where(eq(folders.id, f.id)).run();
    }
  }
}

export function createFolder(
  input: { name: string },
  db: AppDb = getDb(),
): Omit<FolderSummary, 'sheets'> {
  const workspace = getDefaultWorkspace(db);
  const now = Date.now();

  return db.transaction((tx) => {
    const existing = tx
      .select({ position: folders.position })
      .from(folders)
      .where(eq(folders.workspaceId, workspace.id))
      .orderBy(asc(folders.position), asc(folders.id))
      .all();
    const lastPos = existing.length > 0 ? existing[existing.length - 1]!.position : null;
    const position = keyBetween(lastPos, null);
    const id = crypto.randomUUID();

    tx.insert(folders)
      .values({ id, workspaceId: workspace.id, name: input.name.trim(), position, createdAt: now, updatedAt: now })
      .run();

    rebalanceFoldersIfNeeded(tx as unknown as AppDb, workspace.id, now);
    const row = tx
      .select({
        id: folders.id,
        workspaceId: folders.workspaceId,
        name: folders.name,
        position: folders.position,
      })
      .from(folders)
      .where(eq(folders.id, id))
      .get()!;
    return row;
  });
}

export function updateFolder(
  folderId: Id,
  patch: { name?: string; position?: string },
  db: AppDb = getDb(),
): Omit<FolderSummary, 'sheets'> {
  const now = Date.now();
  return db.transaction((tx) => {
    const existing = tx.select().from(folders).where(eq(folders.id, folderId)).get();
    if (!existing) {
      throw new AppError('NOT_FOUND', `Folder "${folderId}" not found.`);
    }

    tx.update(folders)
      .set({
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.position !== undefined ? { position: patch.position } : {}),
        updatedAt: now,
      })
      .where(eq(folders.id, folderId))
      .run();

    if (patch.position !== undefined && needsRebalance(patch.position)) {
      rebalanceFoldersIfNeeded(tx as unknown as AppDb, existing.workspaceId, now);
    }

    return tx
      .select({
        id: folders.id,
        workspaceId: folders.workspaceId,
        name: folders.name,
        position: folders.position,
      })
      .from(folders)
      .where(eq(folders.id, folderId))
      .get()!;
  });
}

export function deleteFolder(folderId: Id, db: AppDb = getDb()): void {
  const res = db.delete(folders).where(eq(folders.id, folderId)).run();
  if (res.changes === 0) {
    throw new AppError('NOT_FOUND', `Folder "${folderId}" not found.`);
  }
}
