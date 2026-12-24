import 'server-only';
import type { IsoDate } from '@/engine';
import { nKeysBetween } from '@/lib/fractional-index';
import type { SheetBundle } from '@/lib/sheet/types';
import {
  buildDemoProjectBundle,
  buildDemoTaskTrackerBundle,
  buildDemoTeamBoardBundle,
} from '@/lib/templates/demo-project';
import type { AppDb } from './client';
import { insertSheetBundle } from './persist-bundle';
import { folders, workspaces } from './schema';

export { insertSheetBundle };

export interface SeedOptions {
  referenceDate?: IsoDate;
  force?: boolean;
}

export function seedIfEmpty(db: AppDb, options?: SeedOptions): boolean {
  if (!options?.force && process.env.PROJECTSHEET_SEED_DEMO === 'false') {
    return false;
  }

  const existing = db.select({ id: workspaces.id }).from(workspaces).limit(1).all();
  if (existing.length > 0) {
    return false;
  }

  const now = Date.now();
  const workspaceId = crypto.randomUUID();
  const folderId = crypto.randomUUID();
  const [pos1, pos2, pos3] = nKeysBetween(null, null, 3);

  const demoBundles: SheetBundle[] = [
    buildDemoProjectBundle({
      workspaceId,
      folderId,
      position: pos1!,
      referenceDate: options?.referenceDate,
      now,
    }),
    buildDemoTaskTrackerBundle({
      workspaceId,
      folderId,
      position: pos2!,
      referenceDate: options?.referenceDate,
      now,
    }),
    buildDemoTeamBoardBundle({
      workspaceId,
      folderId,
      position: pos3!,
      referenceDate: options?.referenceDate,
      now,
    }),
  ];

  db.transaction((tx) => {
    tx.insert(workspaces)
      .values({ id: workspaceId, name: 'My Workspace', createdAt: now, updatedAt: now })
      .run();
    tx.insert(folders)
      .values({
        id: folderId,
        workspaceId,
        name: 'Demo Projects',
        position: 'a0',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    for (const bundle of demoBundles) {
      insertSheetBundle(tx, bundle);
    }
  });

  return true;
}
