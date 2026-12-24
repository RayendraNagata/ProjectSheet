import 'server-only';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { IsoDate } from '@/engine';
import { keyBetween } from '@/lib/fractional-index';
import type { Id } from '@/lib/sheet/types';
import { buildLargeProjectBundle, LARGE_SHEET_NAME } from '@/lib/templates/large-project';
import type { AppDb } from './client';
import { insertSheetBundle } from './persist-bundle';
import { getDefaultWorkspace } from './repositories/workspace-repo';
import { sheets } from './schema';

export interface SeedLargeResult {
  sheetId: Id;
  replaced: boolean;
  rows: number;
  columns: number;
  dependencies: number;
}

export function seedLargeSheet(
  db: AppDb,
  options?: { referenceDate?: IsoDate; now?: number },
): SeedLargeResult {
  const workspace = getDefaultWorkspace(db);
  const now = options?.now ?? Date.now();

  return db.transaction((tx) => {
    const existing = tx
      .select({ id: sheets.id, folderId: sheets.folderId, position: sheets.position })
      .from(sheets)
      .where(and(eq(sheets.workspaceId, workspace.id), eq(sheets.name, LARGE_SHEET_NAME)))
      .orderBy(asc(sheets.createdAt), asc(sheets.id))
      .all();

    let targetFolderId: Id | null = null;
    let targetPosition: string;
    const replaced = existing.length > 0;

    if (replaced) {
      const first = existing[0]!;
      targetFolderId = first.folderId;
      targetPosition = first.position;
      for (const row of existing) {
        tx.delete(sheets).where(eq(sheets.id, row.id)).run();
      }
    } else {
      const rootSiblings = tx
        .select({ position: sheets.position })
        .from(sheets)
        .where(and(eq(sheets.workspaceId, workspace.id), isNull(sheets.folderId)))
        .orderBy(asc(sheets.position), asc(sheets.id))
        .all();
      const lastPos = rootSiblings.length > 0 ? rootSiblings[rootSiblings.length - 1]!.position : null;
      targetPosition = keyBetween(lastPos, null);
    }

    const bundle = buildLargeProjectBundle({
      workspaceId: workspace.id,
      folderId: targetFolderId,
      position: targetPosition,
      referenceDate: options?.referenceDate,
      now,
    });

    insertSheetBundle(tx, bundle);

    return {
      sheetId: bundle.sheet.id,
      replaced,
      rows: bundle.rows.length,
      columns: bundle.columns.length,
      dependencies: bundle.dependencies.length,
    };
  });
}
