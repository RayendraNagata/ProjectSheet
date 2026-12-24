import 'server-only';
import { and, asc, eq } from 'drizzle-orm';
import { AppError } from '@/lib/api/errors';
import { keyBetween, needsRebalance, rebalance } from '@/lib/fractional-index';
import type { FilterDefinition } from '@/lib/sheet/conditions';
import { MAX_FILTER_NAME_LENGTH, validateFilterDefinition } from '@/lib/sheet/filter-ops';
import type { Column, Id, SavedFilter } from '@/lib/sheet/types';
import { getDb, type AppDb } from '../client';
import { columns, savedFilters, sheets, viewConfigs } from '../schema';
import type { DbTx } from './sheet-repo';

function validateFilterName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_FILTER_NAME_LENGTH) {
    throw new AppError(
      'VALIDATION_ERROR',
      `Saved filter name must be between 1 and ${MAX_FILTER_NAME_LENGTH} characters.`,
    );
  }
  return trimmed;
}

function validateDefinitionForSheet(
  tx: DbTx,
  sheetId: Id,
  definition: FilterDefinition,
): void {
  const sheetCols = tx
    .select()
    .from(columns)
    .where(eq(columns.sheetId, sheetId))
    .orderBy(asc(columns.position), asc(columns.id))
    .all() as Column[];
  const outcome = validateFilterDefinition(definition, sheetCols);
  if (!outcome.ok) {
    throw new AppError(
      'VALIDATION_ERROR',
      outcome.errors[0]?.message ?? 'Invalid filter definition.',
      { errors: outcome.errors },
    );
  }
}

function rebalanceFiltersIfNeeded(tx: DbTx, sheetId: Id, now: number): void {
  const ordered = tx
    .select({ id: savedFilters.id, position: savedFilters.position })
    .from(savedFilters)
    .where(eq(savedFilters.sheetId, sheetId))
    .orderBy(asc(savedFilters.position), asc(savedFilters.id))
    .all();
  if (!ordered.some((f) => needsRebalance(f.position))) {
    return;
  }
  const keys = rebalance(ordered.length);
  for (let i = 0; i < ordered.length; i++) {
    const f = ordered[i]!;
    const key = keys[i]!;
    if (f.position !== key) {
      tx.update(savedFilters)
        .set({ position: key, updatedAt: now })
        .where(eq(savedFilters.id, f.id))
        .run();
    }
  }
}

export function listSavedFilters(sheetId: Id, db: AppDb = getDb()): SavedFilter[] {
  const sheet = db.select({ id: sheets.id }).from(sheets).where(eq(sheets.id, sheetId)).get();
  if (!sheet) {
    throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
  }
  return db
    .select()
    .from(savedFilters)
    .where(eq(savedFilters.sheetId, sheetId))
    .orderBy(asc(savedFilters.position), asc(savedFilters.id))
    .all();
}

export function createSavedFilter(
  sheetId: Id,
  input: { name: string; definition: FilterDefinition },
  db: AppDb = getDb(),
): SavedFilter {
  const now = Date.now();
  return db.transaction((tx) => {
    const sheet = tx.select({ id: sheets.id }).from(sheets).where(eq(sheets.id, sheetId)).get();
    if (!sheet) {
      throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
    }
    const name = validateFilterName(input.name);
    validateDefinitionForSheet(tx, sheetId, input.definition);

    const existing = tx
      .select({ position: savedFilters.position })
      .from(savedFilters)
      .where(eq(savedFilters.sheetId, sheetId))
      .orderBy(asc(savedFilters.position), asc(savedFilters.id))
      .all();
    const lastPos = existing.length > 0 ? existing[existing.length - 1]!.position : null;
    const position = keyBetween(lastPos, null);
    const row: SavedFilter = {
      id: crypto.randomUUID(),
      sheetId,
      name,
      position,
      definition: input.definition,
      createdAt: now,
      updatedAt: now,
    };
    tx.insert(savedFilters).values(row).run();
    if (needsRebalance(position)) {
      rebalanceFiltersIfNeeded(tx, sheetId, now);
      return tx.select().from(savedFilters).where(eq(savedFilters.id, row.id)).get()!;
    }
    return row;
  });
}

export function updateSavedFilter(
  sheetId: Id,
  filterId: Id,
  patch: { name?: string; definition?: FilterDefinition; position?: string },
  db: AppDb = getDb(),
): SavedFilter {
  const now = Date.now();
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(savedFilters)
      .where(and(eq(savedFilters.id, filterId), eq(savedFilters.sheetId, sheetId)))
      .get();
    if (!existing) {
      throw new AppError('NOT_FOUND', `Saved filter "${filterId}" not found.`);
    }
    const nextName = patch.name !== undefined ? validateFilterName(patch.name) : undefined;
    if (patch.definition !== undefined) {
      validateDefinitionForSheet(tx, sheetId, patch.definition);
    }

    tx.update(savedFilters)
      .set({
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(patch.definition !== undefined ? { definition: patch.definition } : {}),
        ...(patch.position !== undefined ? { position: patch.position } : {}),
        updatedAt: now,
      })
      .where(eq(savedFilters.id, filterId))
      .run();

    if (patch.position !== undefined && needsRebalance(patch.position)) {
      rebalanceFiltersIfNeeded(tx, sheetId, now);
    }
    return tx.select().from(savedFilters).where(eq(savedFilters.id, filterId)).get()!;
  });
}

export function deleteSavedFilter(sheetId: Id, filterId: Id, db: AppDb = getDb()): void {
  const now = Date.now();
  db.transaction((tx) => {
    const existing = tx
      .select({ id: savedFilters.id })
      .from(savedFilters)
      .where(and(eq(savedFilters.id, filterId), eq(savedFilters.sheetId, sheetId)))
      .get();
    if (!existing) {
      throw new AppError('NOT_FOUND', `Saved filter "${filterId}" not found.`);
    }
    // FK ON DELETE SET NULL clears active_saved_filter_id automatically; bump updated_at when matched.
    tx.update(viewConfigs)
      .set({ updatedAt: now })
      .where(and(eq(viewConfigs.sheetId, sheetId), eq(viewConfigs.activeSavedFilterId, filterId)))
      .run();
    tx.delete(savedFilters)
      .where(and(eq(savedFilters.id, filterId), eq(savedFilters.sheetId, sheetId)))
      .run();
  });
}
