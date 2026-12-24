import { buildTree, type EngineRow, type TreeIndex } from '@/engine';
import {
  createConditionEvalContext,
  evaluateConditions,
  type FilterDefinition,
} from './conditions';
import type { Column, Id, IsoDate, Row, SheetDocument } from './types';

export const MAX_SORT_KEYS = 3;

export interface VisibleRow {
  rowId: Id;
  depth: number;
  isParent: boolean;
  isContext: boolean;
  displayNumber: number;
}

export interface GetVisibleRowsOptions {
  filter?: FilterDefinition | null;
  today: IsoDate;
  ignoreCollapse?: boolean;
}

interface PredecessorSortTuple {
  displayNumber: number;
  lagDays: number;
}

export function isFilterActive(filter: FilterDefinition | null | undefined): boolean {
  return Boolean(filter && (filter.search.trim().length > 0 || filter.conditions.length > 0));
}

export function isSortActive(filter: FilterDefinition | null | undefined): boolean {
  return Boolean(filter && filter.sort.length > 0);
}

export function isHierarchyMutationLocked(filter: FilterDefinition | null | undefined): boolean {
  return isFilterActive(filter) || isSortActive(filter);
}

function comparePredecessorTuples(
  a: readonly PredecessorSortTuple[],
  b: readonly PredecessorSortTuple[],
): number {
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i++) {
    const itemA = a[i]!;
    const itemB = b[i]!;
    if (itemA.displayNumber !== itemB.displayNumber) {
      return itemA.displayNumber - itemB.displayNumber;
    }
    if (itemA.lagDays !== itemB.lagDays) {
      return itemA.lagDays - itemB.lagDays;
    }
  }
  return a.length - b.length;
}

function formatMultiSelectLabels(
  raw: unknown,
  optionLabelById: ReadonlyMap<Id, string> | undefined,
  optionIndexById: ReadonlyMap<Id, number> | undefined,
): string {
  if (!Array.isArray(raw) || raw.length === 0 || !optionLabelById || !optionIndexById) {
    return '';
  }
  const resolved: { index: number; label: string }[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      continue;
    }
    const label = optionLabelById.get(item);
    const index = optionIndexById.get(item);
    if (label !== undefined && index !== undefined) {
      resolved.push({ index, label });
    }
  }
  resolved.sort((a, b) => a.index - b.index);
  return resolved.map((entry) => entry.label).join(', ');
}

function rowMatchesSearch(
  row: Row,
  needle: string,
  searchableColumns: readonly Column[],
  optionLabelByCol: ReadonlyMap<Id, ReadonlyMap<Id, string>>,
  optionIndexByCol: ReadonlyMap<Id, ReadonlyMap<Id, number>>,
): boolean {
  for (const col of searchableColumns) {
    const raw = row.cells[col.id];
    if (raw === undefined) {
      continue;
    }
    if (col.type === 'TEXT' || col.type === 'URL') {
      if (typeof raw === 'string' && raw.toLowerCase().includes(needle)) {
        return true;
      }
      continue;
    }
    if (col.type === 'SINGLE_SELECT') {
      if (typeof raw === 'string') {
        const label = optionLabelByCol.get(col.id)?.get(raw);
        if (label !== undefined && label.toLowerCase().includes(needle)) {
          return true;
        }
      }
      continue;
    }
    if (col.type === 'MULTI_SELECT') {
      const joined = formatMultiSelectLabels(
        raw,
        optionLabelByCol.get(col.id),
        optionIndexByCol.get(col.id),
      );
      if (joined !== '' && joined.toLowerCase().includes(needle)) {
        return true;
      }
    }
  }
  return false;
}

export function getVisibleRows(
  doc: Pick<SheetDocument, 'columns' | 'rows' | 'dependencies'>,
  options: GetVisibleRowsOptions,
): VisibleRow[] {
  const engineRows: EngineRow[] = doc.rows.map((row) => ({
    id: row.id,
    parentId: row.parentId,
    position: row.position,
    start: null,
    end: null,
    duration: null,
    percentComplete: null,
    statusOptionId: null,
  }));

  const treeOutcome = buildTree(engineRows);
  if (!treeOutcome.ok) {
    return [];
  }
  const tree: TreeIndex = treeOutcome.value;

  const filter = options.filter ?? null;
  const searchNeedle = filter ? filter.search.trim().toLowerCase() : '';
  const conditions = filter ? filter.conditions : [];
  const filterActive = searchNeedle.length > 0 || conditions.length > 0;

  const rowsById = new Map<Id, Row>();
  for (const row of doc.rows) {
    rowsById.set(row.id, row);
  }

  const rawSortSpecs = filter?.sort ?? [];
  const sortActive = rawSortSpecs.length > 0;
  const ignoreCollapse = options.ignoreCollapse === true;

  // Fast path: default unfiltered, unsorted traversal skips eval context and option maps.
  if (!filterActive && !sortActive) {
    const result: VisibleRow[] = [];
    const visitPlain = (parentId: Id | null): void => {
      const children = tree.children.get(parentId);
      if (!children || children.length === 0) {
        return;
      }
      for (const rowId of children) {
        const row = rowsById.get(rowId);
        if (!row) {
          continue;
        }
        const isParent = (tree.children.get(rowId)?.length ?? 0) > 0;
        const depth = tree.depth.get(rowId) ?? 0;
        const displayNumber = tree.displayNumber.get(rowId) ?? 0;
        result.push({ rowId, depth, isParent, isContext: false, displayNumber });
        if (ignoreCollapse || !row.collapsed) {
          visitPlain(rowId);
        }
      }
    };
    visitPlain(null);
    return result;
  }

  const colTypeById = new Map<Id, Column['type']>();
  for (const col of doc.columns) {
    colTypeById.set(col.id, col.type);
  }

  const needsDependencies =
    conditions.some((cond) => colTypeById.get(cond.columnId) === 'PREDECESSOR') ||
    rawSortSpecs.slice(0, MAX_SORT_KEYS).some((spec) => colTypeById.get(spec.columnId) === 'PREDECESSOR');

  const evalCtx = createConditionEvalContext(doc, options.today, {
    includeDependencies: needsDependencies,
  });

  // Pre-index select option lookup maps once outside search and sort comparators.
  const optionIndexByCol = new Map<Id, Map<Id, number>>();
  const optionLabelByCol = new Map<Id, Map<Id, string>>();
  for (const col of doc.columns) {
    if (col.type === 'SINGLE_SELECT' || col.type === 'MULTI_SELECT') {
      const indexMap = new Map<Id, number>();
      const labelMap = new Map<Id, string>();
      for (let i = 0; i < col.config.options.length; i++) {
        const opt = col.config.options[i]!;
        indexMap.set(opt.id, i);
        labelMap.set(opt.id, opt.label);
      }
      optionIndexByCol.set(col.id, indexMap);
      optionLabelByCol.set(col.id, labelMap);
    }
  }

  const searchableColumns: Column[] =
    searchNeedle.length > 0
      ? doc.columns.filter(
          (col) =>
            !col.hidden &&
            (col.type === 'TEXT' ||
              col.type === 'URL' ||
              col.type === 'SINGLE_SELECT' ||
              col.type === 'MULTI_SELECT'),
        )
      : [];

  let matchedIds: Set<Id> | null = null;
  let includedIds: Set<Id> | null = null;

  if (filterActive && filter) {
    matchedIds = new Set<Id>();
    for (const rowId of tree.order) {
      const row = rowsById.get(rowId);
      if (!row) {
        continue;
      }
      const matchesSearch =
        searchNeedle.length === 0 ||
        rowMatchesSearch(row, searchNeedle, searchableColumns, optionLabelByCol, optionIndexByCol);
      if (!matchesSearch) {
        continue;
      }
      const matchesConds =
        conditions.length === 0 || evaluateConditions(row, conditions, filter.match, evalCtx);
      if (matchesConds) {
        matchedIds.add(rowId);
      }
    }

    includedIds = new Set<Id>();
    for (const id of matchedIds) {
      let current: Id | null | undefined = id;
      while (current !== null && current !== undefined && !includedIds.has(current)) {
        includedIds.add(current);
        current = tree.parent.get(current);
      }
    }
  }

  const sortSpecs = rawSortSpecs
    .slice(0, MAX_SORT_KEYS)
    .filter((spec) => evalCtx.columnsById.has(spec.columnId));

  // Pre-compute natural predecessor sort tuples only when sorting by a PREDECESSOR column.
  const sortsByPredecessor = sortSpecs.some(
    (spec) => evalCtx.columnsById.get(spec.columnId)?.type === 'PREDECESSOR',
  );
  const predecessorTuplesByRow = new Map<Id, readonly PredecessorSortTuple[]>();
  if (sortsByPredecessor) {
    for (const [successorId, deps] of evalCtx.dependenciesBySuccessor) {
      const tuples: PredecessorSortTuple[] = [];
      for (const dep of deps) {
        const displayNumber = tree.displayNumber.get(dep.predecessorRowId);
        if (displayNumber !== undefined) {
          tuples.push({ displayNumber, lagDays: dep.lagDays });
        }
      }
      if (tuples.length > 0) {
        tuples.sort((a, b) => a.displayNumber - b.displayNumber || a.lagDays - b.lagDays);
        predecessorTuplesByRow.set(successorId, tuples);
      }
    }
  }

  const compareSiblingIds = (idA: Id, idB: Id): number => {
    const rowA = rowsById.get(idA);
    const rowB = rowsById.get(idB);
    if (!rowA || !rowB) {
      return 0;
    }

    for (const spec of sortSpecs) {
      const col = evalCtx.columnsById.get(spec.columnId);
      if (!col) {
        continue;
      }
      const dir = spec.direction === 'ASC' ? 1 : -1;
      const rawA = rowA.cells[col.id];
      const rawB = rowB.cells[col.id];
      let cmp = 0;

      switch (col.type) {
        case 'CHECKBOX': {
          const a = rawA === true ? 1 : 0;
          const b = rawB === true ? 1 : 0;
          cmp = (a - b) * dir;
          break;
        }

        case 'TEXT':
        case 'URL':
        case 'DATE': {
          const a = typeof rawA === 'string' && rawA !== '' ? rawA : undefined;
          const b = typeof rawB === 'string' && rawB !== '' ? rawB : undefined;
          if (a === undefined && b === undefined) break;
          if (a === undefined) return 1;
          if (b === undefined) return -1;
          if (col.type === 'DATE') {
            cmp = (a < b ? -1 : a > b ? 1 : 0) * dir;
          } else {
            cmp = a.localeCompare(b, undefined, { sensitivity: 'base' }) * dir;
          }
          break;
        }

        case 'NUMBER':
        case 'DURATION':
        case 'PROGRESS': {
          const a = typeof rawA === 'number' && Number.isFinite(rawA) ? rawA : undefined;
          const b = typeof rawB === 'number' && Number.isFinite(rawB) ? rawB : undefined;
          if (a === undefined && b === undefined) break;
          if (a === undefined) return 1;
          if (b === undefined) return -1;
          cmp = (a - b) * dir;
          break;
        }

        case 'SINGLE_SELECT': {
          const indexMap = optionIndexByCol.get(col.id);
          const a = typeof rawA === 'string' ? indexMap?.get(rawA) : undefined;
          const b = typeof rawB === 'string' ? indexMap?.get(rawB) : undefined;
          if (a === undefined && b === undefined) break;
          if (a === undefined) return 1;
          if (b === undefined) return -1;
          cmp = (a - b) * dir;
          break;
        }

        case 'MULTI_SELECT': {
          const labelMap = optionLabelByCol.get(col.id);
          const indexMap = optionIndexByCol.get(col.id);
          const a = formatMultiSelectLabels(rawA, labelMap, indexMap);
          const b = formatMultiSelectLabels(rawB, labelMap, indexMap);
          if (a === '' && b === '') break;
          if (a === '') return 1;
          if (b === '') return -1;
          cmp = a.localeCompare(b, undefined, { sensitivity: 'base' }) * dir;
          break;
        }

        case 'PREDECESSOR': {
          const a = predecessorTuplesByRow.get(idA);
          const b = predecessorTuplesByRow.get(idB);
          if (!a && !b) break;
          if (!a) return 1;
          if (!b) return -1;
          cmp = comparePredecessorTuples(a, b) * dir;
          break;
        }

        default: {
          const _exhaustive: never = col;
          return _exhaustive;
        }
      }

      if (cmp !== 0) {
        return cmp;
      }
    }

    return 0;
  };

  const result: VisibleRow[] = [];

  const visit = (parentId: Id | null): void => {
    const rawChildren = tree.children.get(parentId);
    if (!rawChildren || rawChildren.length === 0) {
      return;
    }

    let siblings = includedIds
      ? rawChildren.filter((id) => includedIds.has(id))
      : rawChildren;
    if (siblings.length === 0) {
      return;
    }

    if (sortSpecs.length > 0) {
      siblings = [...siblings].sort(compareSiblingIds);
    }

    for (const rowId of siblings) {
      const row = rowsById.get(rowId);
      if (!row) {
        continue;
      }
      const isParent = (tree.children.get(rowId)?.length ?? 0) > 0;
      const depth = tree.depth.get(rowId) ?? 0;
      const displayNumber = tree.displayNumber.get(rowId) ?? 0;
      const isContext = matchedIds !== null && !matchedIds.has(rowId);

      result.push({ rowId, depth, isParent, isContext, displayNumber });

      if (filterActive || ignoreCollapse || !row.collapsed) {
        visit(rowId);
      }
    }
  };

  visit(null);
  return result;
}
