import 'server-only';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { AppError } from '@/lib/api/errors';
import { keyBetween, needsRebalance, rebalance } from '@/lib/fractional-index';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import { diffDocuments } from '@/lib/sheet/diff';
import { buildDuplicatedSheetBundle } from '@/lib/sheet/duplicate-sheet';
import type { OpsResponse, SheetOp, SheetPatch, SheetWarning } from '@/lib/sheet/ops';
import type {
  Column,
  Id,
  IsoDate,
  Sheet,
  SheetBundle,
  SheetDocument,
} from '@/lib/sheet/types';
import { instantiateTemplate, type TemplateId } from '@/lib/templates';
import { getDb, type AppDb } from '../client';
import { insertSheetBundle, upsertRowsParentsFirst } from '../persist-bundle';
import * as schema from '../schema';
import {
  columns,
  conditionalRules,
  dependencies,
  folders,
  rows,
  savedFilters,
  sheets,
  viewConfigs,
} from '../schema';
import { getDefaultWorkspace } from './workspace-repo';

export type DbTx = Pick<
  BetterSQLite3Database<typeof schema>,
  'select' | 'insert' | 'update' | 'delete'
>;

export interface PersistPatchResult {
  version: number;
  cleanupPatch: Pick<SheetPatch, 'savedFilters' | 'conditionalRules'>;
  warnings: SheetWarning[];
}

function sheetScopeWhere(workspaceId: Id, folderId: Id | null) {
  return folderId === null
    ? and(eq(sheets.workspaceId, workspaceId), isNull(sheets.folderId))
    : and(eq(sheets.workspaceId, workspaceId), eq(sheets.folderId, folderId));
}

function nextSheetPosition(tx: DbTx, workspaceId: Id, folderId: Id | null): string {
  const siblings = tx
    .select({ position: sheets.position })
    .from(sheets)
    .where(sheetScopeWhere(workspaceId, folderId))
    .orderBy(asc(sheets.position), asc(sheets.id))
    .all();
  const lastPos = siblings.length > 0 ? siblings[siblings.length - 1]!.position : null;
  return keyBetween(lastPos, null);
}

function rebalanceSheetsIfNeeded(tx: DbTx, workspaceId: Id, folderId: Id | null, now: number): void {
  const ordered = tx
    .select({ id: sheets.id, position: sheets.position })
    .from(sheets)
    .where(sheetScopeWhere(workspaceId, folderId))
    .orderBy(asc(sheets.position), asc(sheets.id))
    .all();
  if (!ordered.some((s) => needsRebalance(s.position))) {
    return;
  }
  const keys = rebalance(ordered.length);
  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[i]!;
    const key = keys[i]!;
    if (s.position !== key) {
      tx.update(sheets).set({ position: key, updatedAt: now }).where(eq(sheets.id, s.id)).run();
    }
  }
}

export function loadSheetDocument(sheetId: Id, db: DbTx = getDb()): SheetDocument | null {
  const sheet = db.select().from(sheets).where(eq(sheets.id, sheetId)).get();
  if (!sheet) {
    return null;
  }
  const viewConfig = db.select().from(viewConfigs).where(eq(viewConfigs.sheetId, sheetId)).get();
  if (!viewConfig) {
    return null;
  }
  const colRows = db
    .select()
    .from(columns)
    .where(eq(columns.sheetId, sheetId))
    .orderBy(asc(columns.position), asc(columns.id))
    .all() as Column[];
  const rowRows = db
    .select()
    .from(rows)
    .where(eq(rows.sheetId, sheetId))
    .orderBy(asc(rows.position), asc(rows.id))
    .all();
  const depRows = db.select().from(dependencies).where(eq(dependencies.sheetId, sheetId)).all();

  return {
    sheet,
    viewConfig,
    columns: colRows,
    rows: rowRows,
    dependencies: depRows,
  };
}

export function loadBundle(sheetId: Id, db: DbTx = getDb()): SheetBundle | null {
  const doc = loadSheetDocument(sheetId, db);
  if (!doc) {
    return null;
  }
  const filterRows = db
    .select()
    .from(savedFilters)
    .where(eq(savedFilters.sheetId, sheetId))
    .orderBy(asc(savedFilters.position), asc(savedFilters.id))
    .all();
  const ruleRows = db
    .select()
    .from(conditionalRules)
    .where(eq(conditionalRules.sheetId, sheetId))
    .orderBy(asc(conditionalRules.position), asc(conditionalRules.id))
    .all();

  return {
    ...doc,
    savedFilters: filterRows,
    conditionalRules: ruleRows,
  };
}

export function insertSheetInWorkspace(
  input: {
    folderId: Id | null;
    buildBundle: (ctx: { workspaceId: Id; position: string; now: number }) => SheetBundle;
  },
  db: AppDb = getDb(),
): Id {
  const workspace = getDefaultWorkspace(db);
  const now = Date.now();

  return db.transaction((tx) => {
    if (input.folderId !== null) {
      const folder = tx
        .select({ id: folders.id })
        .from(folders)
        .where(and(eq(folders.id, input.folderId), eq(folders.workspaceId, workspace.id)))
        .get();
      if (!folder) {
        throw new AppError('NOT_FOUND', `Folder "${input.folderId}" not found.`);
      }
    }

    const position = nextSheetPosition(tx, workspace.id, input.folderId);
    const bundle = input.buildBundle({ workspaceId: workspace.id, position, now });
    insertSheetBundle(tx, bundle);
    rebalanceSheetsIfNeeded(tx, workspace.id, input.folderId, now);
    return bundle.sheet.id;
  });
}

export function createSheetFromTemplate(
  input: { name: string; folderId: Id | null; templateId: TemplateId },
  db: AppDb = getDb(),
): { sheetId: Id } {
  const sheetId = insertSheetInWorkspace(
    {
      folderId: input.folderId,
      buildBundle: ({ workspaceId, position, now }) =>
        instantiateTemplate({
          templateId: input.templateId,
          workspaceId,
          folderId: input.folderId,
          name: input.name.trim(),
          position,
          now,
        }).bundle,
    },
    db,
  );
  return { sheetId };
}

export function updateSheetMetadata(
  sheetId: Id,
  patch: { name?: string; folderId?: Id | null; position?: string },
  db: AppDb = getDb(),
): Sheet {
  const now = Date.now();
  return db.transaction((tx) => {
    const existing = tx.select().from(sheets).where(eq(sheets.id, sheetId)).get();
    if (!existing) {
      throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
    }

    const targetFolderId = patch.folderId !== undefined ? patch.folderId : existing.folderId;
    if (patch.folderId !== undefined && patch.folderId !== null) {
      const folder = tx
        .select({ id: folders.id })
        .from(folders)
        .where(and(eq(folders.id, patch.folderId), eq(folders.workspaceId, existing.workspaceId)))
        .get();
      if (!folder) {
        throw new AppError('NOT_FOUND', `Folder "${patch.folderId}" not found.`);
      }
    }

    let targetPosition = patch.position ?? existing.position;
    if (
      patch.folderId !== undefined &&
      patch.folderId !== existing.folderId &&
      patch.position === undefined
    ) {
      targetPosition = nextSheetPosition(tx, existing.workspaceId, targetFolderId);
    }

    tx.update(sheets)
      .set({
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        folderId: targetFolderId,
        position: targetPosition,
        updatedAt: now,
      })
      .where(eq(sheets.id, sheetId))
      .run();

    if (needsRebalance(targetPosition)) {
      rebalanceSheetsIfNeeded(tx, existing.workspaceId, targetFolderId, now);
    }

    return tx.select().from(sheets).where(eq(sheets.id, sheetId)).get()!;
  });
}

export function duplicateSheet(
  sheetId: Id,
  input: {
    name: string;
    folderId: Id | null;
    includeRows: boolean;
    newStartDate: IsoDate | null;
  },
  db: AppDb = getDb(),
): { sheetId: Id } {
  const now = Date.now();
  return db.transaction((tx) => {
    const source = loadBundle(sheetId, tx);
    if (!source) {
      throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
    }

    if (input.folderId !== null) {
      const folder = tx
        .select({ id: folders.id })
        .from(folders)
        .where(and(eq(folders.id, input.folderId), eq(folders.workspaceId, source.sheet.workspaceId)))
        .get();
      if (!folder) {
        throw new AppError('NOT_FOUND', `Folder "${input.folderId}" not found.`);
      }
    }

    const position = nextSheetPosition(tx, source.sheet.workspaceId, input.folderId);
    const built = buildDuplicatedSheetBundle(source, {
      name: input.name,
      folderId: input.folderId,
      includeRows: input.includeRows,
      newStartDate: input.newStartDate,
      workspaceId: source.sheet.workspaceId,
      position,
      now,
    });
    if (!built.ok) {
      throw AppError.fromDomainError(built.error);
    }

    insertSheetBundle(tx, built.value);
    rebalanceSheetsIfNeeded(tx, source.sheet.workspaceId, input.folderId, now);
    return { sheetId: built.value.sheet.id };
  });
}

export function deleteSheet(sheetId: Id, db: AppDb = getDb()): void {
  const res = db.delete(sheets).where(eq(sheets.id, sheetId)).run();
  if (res.changes === 0) {
    throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
  }
}

export function persistPatchInTx(
  tx: DbTx,
  sheetId: Id,
  expectedVersion: number,
  patch: SheetPatch,
  now = Date.now(),
): PersistPatchResult {
  const current = tx
    .select({ id: sheets.id, version: sheets.version })
    .from(sheets)
    .where(eq(sheets.id, sheetId))
    .get();
  if (!current) {
    throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
  }
  if (current.version !== expectedVersion) {
    throw new AppError(
      'VERSION_CONFLICT',
      `Sheet version conflict: expected ${expectedVersion}, found ${current.version}.`,
      { expectedVersion, currentVersion: current.version },
    );
  }

  const nextVersion = expectedVersion + 1;
  const sheetSet = {
    ...(patch.sheet
      ? {
          workingDaysEnabled: patch.sheet.workingDaysEnabled,
          workingWeekdays: patch.sheet.workingWeekdays,
          autoScheduleEnabled: patch.sheet.autoScheduleEnabled,
          percentRollupMode: patch.sheet.percentRollupMode,
          autoStatusRollupEnabled: patch.sheet.autoStatusRollupEnabled,
          dueSoonDays: patch.sheet.dueSoonDays,
        }
      : {}),
    version: nextVersion,
    updatedAt: now,
  };
  const updatedSheet = tx
    .update(sheets)
    .set(sheetSet)
    .where(and(eq(sheets.id, sheetId), eq(sheets.version, expectedVersion)))
    .run();
  if (updatedSheet.changes !== 1) {
    throw new AppError('VERSION_CONFLICT', 'Sheet was modified concurrently.');
  }

  // 1. Upsert columns, savedFilters, and viewConfig before any deletes.
  if (patch.columns?.upserted && patch.columns.upserted.length > 0) {
    for (const col of patch.columns.upserted) {
      tx.insert(columns)
        .values(col)
        .onConflictDoUpdate({
          target: columns.id,
          set: {
            name: col.name,
            type: col.type,
            config: col.config,
            position: col.position,
            width: col.width,
            hidden: col.hidden,
            updatedAt: col.updatedAt,
          },
        })
        .run();
    }
  }

  if (patch.savedFilters?.upserted && patch.savedFilters.upserted.length > 0) {
    for (const filter of patch.savedFilters.upserted) {
      tx.insert(savedFilters)
        .values(filter)
        .onConflictDoUpdate({
          target: savedFilters.id,
          set: {
            name: filter.name,
            position: filter.position,
            definition: filter.definition,
            updatedAt: filter.updatedAt,
          },
        })
        .run();
    }
  }

  if (patch.viewConfig) {
    tx.update(viewConfigs)
      .set({
        primaryColId: patch.viewConfig.primaryColId,
        startDateColId: patch.viewConfig.startDateColId,
        endDateColId: patch.viewConfig.endDateColId,
        durationColId: patch.viewConfig.durationColId,
        percentCompleteColId: patch.viewConfig.percentCompleteColId,
        predecessorColId: patch.viewConfig.predecessorColId,
        statusColId: patch.viewConfig.statusColId,
        kanbanGroupByColId: patch.viewConfig.kanbanGroupByColId,
        doneOptionIds: patch.viewConfig.doneOptionIds,
        statusNotStartedOptionId: patch.viewConfig.statusNotStartedOptionId,
        statusInProgressOptionId: patch.viewConfig.statusInProgressOptionId,
        statusDoneOptionId: patch.viewConfig.statusDoneOptionId,
        activeView: patch.viewConfig.activeView,
        ganttZoom: patch.viewConfig.ganttZoom,
        showCriticalPath: patch.viewConfig.showCriticalPath,
        showAlerts: patch.viewConfig.showAlerts,
        kanbanAutoCompleteOnDone: patch.viewConfig.kanbanAutoCompleteOnDone,
        kanbanHideParentRows: patch.viewConfig.kanbanHideParentRows,
        gridPaneWidth: patch.viewConfig.gridPaneWidth,
        activeSavedFilterId: patch.viewConfig.activeSavedFilterId,
        updatedAt: patch.viewConfig.updatedAt,
      })
      .where(eq(viewConfigs.sheetId, sheetId))
      .run();
  }

  // 2. Upsert rows (parents first), then swap dependencies, then delete rows.
  if (patch.rows?.upserted && patch.rows.upserted.length > 0) {
    upsertRowsParentsFirst(tx, patch.rows.upserted);
  }

  if (patch.dependencies?.deleted && patch.dependencies.deleted.length > 0) {
    tx.delete(dependencies)
      .where(and(eq(dependencies.sheetId, sheetId), inArray(dependencies.id, patch.dependencies.deleted)))
      .run();
  }
  if (patch.dependencies?.upserted && patch.dependencies.upserted.length > 0) {
    for (const dep of patch.dependencies.upserted) {
      tx.insert(dependencies)
        .values(dep)
        .onConflictDoUpdate({
          target: dependencies.id,
          set: {
            predecessorRowId: dep.predecessorRowId,
            successorRowId: dep.successorRowId,
            type: dep.type,
            lagDays: dep.lagDays,
          },
        })
        .run();
    }
  }

  if (patch.rows?.deleted && patch.rows.deleted.length > 0) {
    tx.delete(rows)
      .where(and(eq(rows.sheetId, sheetId), inArray(rows.id, patch.rows.deleted)))
      .run();
  }

  // 3. Clean up rules/filters referencing deleted columns BEFORE deleting the columns
  //    so ON DELETE CASCADE cannot silently erase rows before RULES_REMOVED is recorded.
  const warnings: SheetWarning[] = [];
  const cleanupPatch: Pick<SheetPatch, 'savedFilters' | 'conditionalRules'> = {};

  if (patch.columns?.deleted && patch.columns.deleted.length > 0) {
    const deletedColSet = new Set<Id>(patch.columns.deleted);

    const existingRules = tx
      .select()
      .from(conditionalRules)
      .where(eq(conditionalRules.sheetId, sheetId))
      .all();
    const removedRuleIds = existingRules
      .filter(
        (rule) =>
          deletedColSet.has(rule.condition.columnId) ||
          (rule.targetColumnId !== null && deletedColSet.has(rule.targetColumnId)),
      )
      .map((rule) => rule.id);

    if (removedRuleIds.length > 0) {
      tx.delete(conditionalRules)
        .where(
          and(
            eq(conditionalRules.sheetId, sheetId),
            inArray(conditionalRules.id, removedRuleIds),
          ),
        )
        .run();
      cleanupPatch.conditionalRules = { upserted: [], deleted: removedRuleIds };
      warnings.push({
        code: 'RULES_REMOVED',
        count: removedRuleIds.length,
        message: `${removedRuleIds.length} conditional formatting rule(s) referencing deleted column(s) were removed.`,
      });
    }

    const existingFilters = tx
      .select()
      .from(savedFilters)
      .where(eq(savedFilters.sheetId, sheetId))
      .all();
    const updatedFilters = [];
    for (const filter of existingFilters) {
      const nextConditions = filter.definition.conditions.filter(
        (c) => !deletedColSet.has(c.columnId),
      );
      const nextSort = filter.definition.sort.filter((s) => !deletedColSet.has(s.columnId));
      if (
        nextConditions.length !== filter.definition.conditions.length ||
        nextSort.length !== filter.definition.sort.length
      ) {
        const updated = {
          ...filter,
          definition: { ...filter.definition, conditions: nextConditions, sort: nextSort },
          updatedAt: now,
        };
        tx.update(savedFilters)
          .set({ definition: updated.definition, updatedAt: now })
          .where(eq(savedFilters.id, filter.id))
          .run();
        updatedFilters.push(updated);
      }
    }
    if (updatedFilters.length > 0) {
      cleanupPatch.savedFilters = { upserted: updatedFilters, deleted: [] };
    }

    tx.delete(columns)
      .where(and(eq(columns.sheetId, sheetId), inArray(columns.id, patch.columns.deleted)))
      .run();
  }

  // 4. Remaining filter/rule mutations if supplied explicitly.
  if (patch.savedFilters?.deleted && patch.savedFilters.deleted.length > 0) {
    tx.delete(savedFilters)
      .where(and(eq(savedFilters.sheetId, sheetId), inArray(savedFilters.id, patch.savedFilters.deleted)))
      .run();
  }
  if (patch.conditionalRules?.deleted && patch.conditionalRules.deleted.length > 0) {
    tx.delete(conditionalRules)
      .where(
        and(
          eq(conditionalRules.sheetId, sheetId),
          inArray(conditionalRules.id, patch.conditionalRules.deleted),
        ),
      )
      .run();
  }
  if (patch.conditionalRules?.upserted && patch.conditionalRules.upserted.length > 0) {
    for (const rule of patch.conditionalRules.upserted) {
      tx.insert(conditionalRules)
        .values(rule)
        .onConflictDoUpdate({
          target: conditionalRules.id,
          set: {
            position: rule.position,
            enabled: rule.enabled,
            condition: rule.condition,
            target: rule.target,
            targetColumnId: rule.targetColumnId,
            style: rule.style,
            updatedAt: rule.updatedAt,
          },
        })
        .run();
    }
  }

  return { version: nextVersion, cleanupPatch, warnings };
}

export function persistPatch(
  sheetId: Id,
  expectedVersion: number,
  patch: SheetPatch,
  db: AppDb = getDb(),
  now = Date.now(),
): PersistPatchResult {
  return db.transaction((tx) => persistPatchInTx(tx, sheetId, expectedVersion, patch, now));
}

export function applySheetOps(
  sheetId: Id,
  input: { baseVersion: number; ops: readonly SheetOp[] },
  db: AppDb = getDb(),
  now = Date.now(),
): OpsResponse {
  return db.transaction((tx) => {
    const before = loadSheetDocument(sheetId, tx);
    if (!before) {
      throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
    }

    if (input.baseVersion !== before.sheet.version) {
      throw new AppError(
        'VERSION_CONFLICT',
        `Sheet version conflict: expected ${input.baseVersion}, found ${before.sheet.version}.`,
        { expectedVersion: input.baseVersion, currentVersion: before.sheet.version },
      );
    }

    const applied = applyOpsAndRecalculate(before, input.ops, { now });
    if (!applied.ok) {
      throw AppError.fromDomainError(applied.error);
    }

    const rawPatch = diffDocuments(before, applied.value.doc);

    if (
      rawPatch.viewConfig !== undefined &&
      rawPatch.viewConfig.activeSavedFilterId !== null &&
      rawPatch.viewConfig.activeSavedFilterId !== before.viewConfig.activeSavedFilterId
    ) {
      const filterId = rawPatch.viewConfig.activeSavedFilterId;
      const filterExists = tx
        .select({ id: savedFilters.id })
        .from(savedFilters)
        .where(and(eq(savedFilters.id, filterId), eq(savedFilters.sheetId, sheetId)))
        .get();
      if (!filterExists) {
        throw new AppError('NOT_FOUND', `Saved filter "${filterId}" not found.`);
      }
    }

    const persisted = persistPatchInTx(tx, sheetId, input.baseVersion, rawPatch, now);

    // Always include updated sheet version/updatedAt so even no-op batches match SQLite.
    const responsePatch: SheetPatch = {
      ...rawPatch,
      sheet: { ...applied.value.doc.sheet, version: persisted.version, updatedAt: now },
      ...(persisted.cleanupPatch.savedFilters !== undefined
        ? { savedFilters: persisted.cleanupPatch.savedFilters }
        : {}),
      ...(persisted.cleanupPatch.conditionalRules !== undefined
        ? { conditionalRules: persisted.cleanupPatch.conditionalRules }
        : {}),
    };

    return {
      version: persisted.version,
      patch: responsePatch,
      warnings: [...applied.value.warnings, ...persisted.warnings],
    };
  });
}
