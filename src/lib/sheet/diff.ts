import type { EntityChanges, SheetPatch } from './ops';
import type { ConditionalRule, Id, SavedFilter, SheetBundle, SheetDocument } from './types';

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) {
    return false;
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  for (const key of keysA) {
    if (!(key in recB) || !deepEqual(recA[key], recB[key])) {
      return false;
    }
  }
  return true;
}

function diffEntityList<T extends { id: Id }>(
  before: readonly T[],
  after: readonly T[],
): EntityChanges<T> | undefined {
  const beforeById = new Map(before.map((item) => [item.id, item]));
  const afterIds = new Set<Id>();
  const upserted: T[] = [];

  for (const item of after) {
    afterIds.add(item.id);
    const prev = beforeById.get(item.id);
    if (!prev || (prev !== item && !deepEqual(prev, item))) {
      upserted.push(item);
    }
  }

  const deleted: Id[] = [];
  for (const item of before) {
    if (!afterIds.has(item.id)) {
      deleted.push(item.id);
    }
  }

  return upserted.length === 0 && deleted.length === 0 ? undefined : { upserted, deleted };
}

function applyEntityChanges<T extends { id: Id }>(
  current: readonly T[],
  changes: EntityChanges<T> | undefined,
): T[] {
  if (!changes || (changes.upserted.length === 0 && changes.deleted.length === 0)) {
    return current as T[];
  }
  const deletedSet = new Set(changes.deleted);
  const upsertedById = new Map(changes.upserted.map((item) => [item.id, item]));
  const seen = new Set<Id>();
  const next: T[] = [];

  for (const item of current) {
    if (deletedSet.has(item.id)) {
      continue;
    }
    const replacement = upsertedById.get(item.id);
    if (replacement) {
      next.push(replacement);
      seen.add(item.id);
    } else {
      next.push(item);
    }
  }

  for (const item of changes.upserted) {
    if (!seen.has(item.id) && !deletedSet.has(item.id)) {
      next.push(item);
    }
  }

  return next;
}

export function diffDocuments(before: SheetDocument, after: SheetDocument): SheetPatch {
  const patch: SheetPatch = {};

  if (before.sheet !== after.sheet && !deepEqual(before.sheet, after.sheet)) {
    patch.sheet = after.sheet;
  }
  if (before.viewConfig !== after.viewConfig && !deepEqual(before.viewConfig, after.viewConfig)) {
    patch.viewConfig = after.viewConfig;
  }

  const columns = diffEntityList(before.columns, after.columns);
  if (columns) {
    patch.columns = columns;
  }
  const rows = diffEntityList(before.rows, after.rows);
  if (rows) {
    patch.rows = rows;
  }
  const dependencies = diffEntityList(before.dependencies, after.dependencies);
  if (dependencies) {
    patch.dependencies = dependencies;
  }

  return patch;
}

function isSheetBundle(doc: SheetDocument): doc is SheetBundle {
  return (
    'savedFilters' in doc &&
    'conditionalRules' in doc &&
    Array.isArray((doc as SheetBundle).savedFilters) &&
    Array.isArray((doc as SheetBundle).conditionalRules)
  );
}

export function applyPatch<T extends SheetDocument>(doc: T, patch: SheetPatch): T {
  const nextSheet = patch.sheet ?? doc.sheet;
  const nextViewConfig = patch.viewConfig ?? doc.viewConfig;
  const nextColumns = applyEntityChanges(doc.columns, patch.columns);
  const nextRows = applyEntityChanges(doc.rows, patch.rows);
  const nextDependencies = applyEntityChanges(doc.dependencies, patch.dependencies);

  let changed =
    nextSheet !== doc.sheet ||
    nextViewConfig !== doc.viewConfig ||
    nextColumns !== doc.columns ||
    nextRows !== doc.rows ||
    nextDependencies !== doc.dependencies;

  let extra: Partial<Pick<SheetBundle, 'savedFilters' | 'conditionalRules'>> | undefined;
  if (isSheetBundle(doc)) {
    const nextFilters: SavedFilter[] = applyEntityChanges(doc.savedFilters, patch.savedFilters);
    const nextRules: ConditionalRule[] = applyEntityChanges(
      doc.conditionalRules,
      patch.conditionalRules,
    );
    if (nextFilters !== doc.savedFilters || nextRules !== doc.conditionalRules) {
      changed = true;
      extra = { savedFilters: nextFilters, conditionalRules: nextRules };
    }
  }

  if (!changed) {
    return doc;
  }

  return {
    ...doc,
    sheet: nextSheet,
    viewConfig: nextViewConfig,
    columns: nextColumns,
    rows: nextRows,
    dependencies: nextDependencies,
    ...(extra ?? {}),
  };
}
