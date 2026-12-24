import 'server-only';
import { sql } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type { Row, SheetBundle } from '@/lib/sheet/types';
import * as schema from './schema';
import {
  columns,
  conditionalRules,
  dependencies,
  rows,
  savedFilters,
  sheets,
  viewConfigs,
} from './schema';

export type DbOrTx = Pick<BetterSQLite3Database<typeof schema>, 'insert'>;

/** Orders rows so any parent that is also in `list` is processed before its children. */
export function orderRowsParentsFirst(list: readonly Row[]): Row[] {
  if (list.length <= 1) {
    return [...list];
  }

  const batchIds = new Set<string>();
  for (const row of list) {
    batchIds.add(row.id);
  }

  const childrenByParent = new Map<string, Row[]>();
  const queue: Row[] = [];

  for (const row of list) {
    // Rows whose parent is null or already exists outside this batch are ready immediately.
    if (row.parentId === null || !batchIds.has(row.parentId)) {
      queue.push(row);
    } else {
      const bucket = childrenByParent.get(row.parentId);
      if (bucket) {
        bucket.push(row);
      } else {
        childrenByParent.set(row.parentId, [row]);
      }
    }
  }

  const ordered: Row[] = [];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]!;
    ordered.push(current);
    const children = childrenByParent.get(current.id);
    if (children) {
      for (const child of children) {
        queue.push(child);
      }
    }
  }

  if (ordered.length !== list.length) {
    throw new Error('Cannot persist rows with unresolved or cyclic parent_id references.');
  }

  return ordered;
}

export function upsertRowsParentsFirst(db: DbOrTx, list: readonly Row[]): void {
  if (list.length === 0) {
    return;
  }
  const ordered = orderRowsParentsFirst(list);
  for (const row of ordered) {
    db.insert(rows)
      .values(row)
      .onConflictDoUpdate({
        target: rows.id,
        set: {
          parentId: row.parentId,
          position: row.position,
          cells: row.cells,
          notes: row.notes,
          links: row.links,
          collapsed: row.collapsed,
          updatedAt: row.updatedAt,
        },
      })
      .run();
  }
}

/** Persists a full SheetBundle in strict FK order inside the caller's transaction. */
export function insertSheetBundle(db: DbOrTx, bundle: SheetBundle): void {
  db.insert(sheets).values(bundle.sheet).run();

  if (bundle.columns.length > 0) {
    db.insert(columns).values(bundle.columns).run();
  }
  if (bundle.savedFilters.length > 0) {
    db.insert(savedFilters).values(bundle.savedFilters).run();
  }

  db.insert(viewConfigs).values(bundle.viewConfig).run();

  if (bundle.rows.length > 0) {
    const ordered = orderRowsParentsFirst(bundle.rows);
    for (const row of ordered) {
      db.insert(rows).values(row).run();
    }
  }

  if (bundle.dependencies.length > 0) {
    db.insert(dependencies).values(bundle.dependencies).run();
  }
  if (bundle.conditionalRules.length > 0) {
    db.insert(conditionalRules).values(bundle.conditionalRules).run();
  }
}

// Re-exported for convenience in transaction helpers that check affected row counts.
export { sql };
