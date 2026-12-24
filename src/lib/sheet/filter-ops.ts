import { isValidIsoDate } from '@/engine';
import {
  getAllowedOperators,
  isOperatorAllowedForColumn,
  isValidCondition,
  type Condition,
  type ConditionOperator,
  type ConditionValue,
  type FilterDefinition,
  type SortSpec,
} from './conditions';
import type { SheetOp } from './ops';
import type { Column, ColumnType, Id, IsoDate, SavedFilter, SheetDocument } from './types';
import {
  isFilterActive,
  isHierarchyMutationLocked,
  isSortActive,
  MAX_SORT_KEYS,
} from './visible-rows';

export { MAX_SORT_KEYS };

export const MAX_FILTER_CONDITIONS = 20;
export const MAX_FILTER_SEARCH_LENGTH = 500;
export const MAX_FILTER_NAME_LENGTH = 100;

export type ConditionValueKind = 'none' | 'text' | 'number' | 'date' | 'days' | 'select_options';

export interface OperatorOption {
  operator: ConditionOperator;
  label: string;
  valueKind: ConditionValueKind;
}

export interface FilterValidationError {
  path: string;
  message: string;
}

export type FilterValidationResult =
  | { ok: true }
  | { ok: false; errors: FilterValidationError[] };

export const CONDITION_OPERATOR_LABELS: Readonly<Record<ConditionOperator, string>> = {
  EQUALS: 'equals',
  NOT_EQUALS: 'does not equal',
  CONTAINS: 'contains',
  NOT_CONTAINS: 'does not contain',
  GT: '>',
  GTE: '>=',
  LT: '<',
  LTE: '<=',
  IS_CHECKED: 'is checked',
  IS_NOT_CHECKED: 'is not checked',
  IS_ANY_OF: 'is any of',
  IS_NONE_OF: 'is none of',
  HAS_ANY_OF: 'has any of',
  HAS_ALL_OF: 'has all of',
  HAS_NONE_OF: 'has none of',
  BEFORE: 'is before',
  AFTER: 'is after',
  ON_OR_BEFORE: 'is on or before',
  ON_OR_AFTER: 'is on or after',
  IS_TODAY: 'is today',
  IS_PAST: 'is in the past',
  IS_FUTURE: 'is in the future',
  WITHIN_NEXT_DAYS: 'within next N days',
  WITHIN_PAST_DAYS: 'within past N days',
  IS_EMPTY: 'is empty',
  IS_NOT_EMPTY: 'is not empty',
};

export function createEmptyFilterDefinition(): FilterDefinition {
  return {
    search: '',
    match: 'ALL',
    conditions: [],
    sort: [],
  };
}

export function getConditionValueKind(
  columnType: ColumnType,
  operator: ConditionOperator,
): ConditionValueKind {
  switch (operator) {
    case 'IS_EMPTY':
    case 'IS_NOT_EMPTY':
    case 'IS_CHECKED':
    case 'IS_NOT_CHECKED':
    case 'IS_TODAY':
    case 'IS_PAST':
    case 'IS_FUTURE':
      return 'none';

    case 'EQUALS':
      if (columnType === 'DATE') return 'date';
      if (columnType === 'NUMBER' || columnType === 'DURATION' || columnType === 'PROGRESS') {
        return 'number';
      }
      if (columnType === 'TEXT' || columnType === 'URL') return 'text';
      return 'none';

    case 'NOT_EQUALS':
      if (columnType === 'NUMBER' || columnType === 'DURATION' || columnType === 'PROGRESS') {
        return 'number';
      }
      if (columnType === 'TEXT' || columnType === 'URL') return 'text';
      return 'none';

    case 'CONTAINS':
    case 'NOT_CONTAINS':
      return 'text';

    case 'GT':
    case 'GTE':
    case 'LT':
    case 'LTE':
      return 'number';

    case 'IS_ANY_OF':
    case 'IS_NONE_OF':
    case 'HAS_ANY_OF':
    case 'HAS_ALL_OF':
    case 'HAS_NONE_OF':
      return 'select_options';

    case 'BEFORE':
    case 'AFTER':
    case 'ON_OR_BEFORE':
    case 'ON_OR_AFTER':
      return 'date';

    case 'WITHIN_NEXT_DAYS':
    case 'WITHIN_PAST_DAYS':
      return 'days';

    default: {
      const _exhaustive: never = operator;
      return _exhaustive;
    }
  }
}

export function getOperatorOptionsForColumn(columnType: ColumnType): OperatorOption[] {
  return getAllowedOperators(columnType).map((operator) => ({
    operator,
    label: CONDITION_OPERATOR_LABELS[operator],
    valueKind: getConditionValueKind(columnType, operator),
  }));
}

export function getDefaultConditionValue(
  column: Column,
  operator: ConditionOperator,
  today: IsoDate,
): ConditionValue {
  const kind = getConditionValueKind(column.type, operator);
  switch (kind) {
    case 'none':
      return null;
    case 'text':
      return '';
    case 'number':
      return 0;
    case 'date':
      return isValidIsoDate(today) ? today : '2026-01-01';
    case 'days':
      return 7;
    case 'select_options':
      if (
        (column.type === 'SINGLE_SELECT' || column.type === 'MULTI_SELECT') &&
        column.config.options.length > 0
      ) {
        return [column.config.options[0]!.id];
      }
      return [];
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

export function createDefaultCondition(column: Column, today: IsoDate): Condition {
  switch (column.type) {
    case 'TEXT':
    case 'URL':
      return { columnId: column.id, operator: 'CONTAINS', value: '' };
    case 'NUMBER':
    case 'DURATION':
    case 'PROGRESS':
    case 'DATE':
    case 'PREDECESSOR':
      return { columnId: column.id, operator: 'IS_NOT_EMPTY', value: null };
    case 'CHECKBOX':
      return { columnId: column.id, operator: 'IS_CHECKED', value: null };
    case 'SINGLE_SELECT':
      return column.config.options.length > 0
        ? {
            columnId: column.id,
            operator: 'IS_ANY_OF',
            value: [column.config.options[0]!.id],
          }
        : { columnId: column.id, operator: 'IS_NOT_EMPTY', value: null };
    case 'MULTI_SELECT':
      return column.config.options.length > 0
        ? {
            columnId: column.id,
            operator: 'HAS_ANY_OF',
            value: [column.config.options[0]!.id],
          }
        : { columnId: column.id, operator: 'IS_NOT_EMPTY', value: null };
    default: {
      const _exhaustive: never = column;
      void today;
      return _exhaustive;
    }
  }
}

export function normalizeConditionOnColumnChange(
  _condition: Condition,
  nextColumn: Column,
  today: IsoDate,
): Condition {
  return createDefaultCondition(nextColumn, today);
}

export function normalizeConditionOnOperatorChange(
  condition: Condition,
  column: Column,
  nextOperator: ConditionOperator,
  today: IsoDate,
): Condition {
  if (!isOperatorAllowedForColumn(column.type, nextOperator)) {
    return createDefaultCondition(column, today);
  }
  const prevKind = getConditionValueKind(column.type, condition.operator);
  const nextKind = getConditionValueKind(column.type, nextOperator);
  if (prevKind === nextKind) {
    const candidate: Condition = {
      columnId: column.id,
      operator: nextOperator,
      value: condition.value,
    };
    if (isValidCondition(candidate, column)) {
      return candidate;
    }
  }
  return {
    columnId: column.id,
    operator: nextOperator,
    value: getDefaultConditionValue(column, nextOperator, today),
  };
}

export function validateFilterDefinition(
  definition: FilterDefinition,
  columns: readonly Column[],
): FilterValidationResult {
  const errors: FilterValidationError[] = [];
  const columnsById = new Map<Id, Column>();
  for (const col of columns) {
    columnsById.set(col.id, col);
  }

  if (definition.search.length > MAX_FILTER_SEARCH_LENGTH) {
    errors.push({
      path: 'search',
      message: `Search text must be at most ${MAX_FILTER_SEARCH_LENGTH} characters.`,
    });
  }

  if (definition.conditions.length > MAX_FILTER_CONDITIONS) {
    errors.push({
      path: 'conditions',
      message: `At most ${MAX_FILTER_CONDITIONS} filter conditions are allowed.`,
    });
  }

  if (definition.sort.length > MAX_SORT_KEYS) {
    errors.push({
      path: 'sort',
      message: `At most ${MAX_SORT_KEYS} sort keys are allowed.`,
    });
  }

  for (let i = 0; i < definition.conditions.length; i++) {
    const cond = definition.conditions[i]!;
    const col = columnsById.get(cond.columnId);
    if (!col) {
      errors.push({
        path: `conditions.${i}.columnId`,
        message: `Condition ${i + 1} references an unknown column.`,
      });
      continue;
    }
    if (!isOperatorAllowedForColumn(col.type, cond.operator)) {
      errors.push({
        path: `conditions.${i}.operator`,
        message: `Operator "${CONDITION_OPERATOR_LABELS[cond.operator]}" is not supported for column "${col.name}" (${col.type}).`,
      });
      continue;
    }
    if (!isValidCondition(cond, col)) {
      errors.push({
        path: `conditions.${i}.value`,
        message: `Condition ${i + 1} has an invalid value for column "${col.name}".`,
      });
    }
  }

  const seenSortColumns = new Set<Id>();
  for (let i = 0; i < definition.sort.length; i++) {
    const spec = definition.sort[i]!;
    if (!columnsById.has(spec.columnId)) {
      errors.push({
        path: `sort.${i}.columnId`,
        message: `Sort key ${i + 1} references an unknown column.`,
      });
      continue;
    }
    if (seenSortColumns.has(spec.columnId)) {
      errors.push({
        path: `sort.${i}.columnId`,
        message: `Duplicate sort column in sort key ${i + 1}.`,
      });
      continue;
    }
    seenSortColumns.add(spec.columnId);
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

export function pruneFilterDefinitionForColumns(
  definition: FilterDefinition,
  columns: readonly Column[],
): FilterDefinition {
  const columnsById = new Map<Id, Column>();
  for (const col of columns) {
    columnsById.set(col.id, col);
  }

  let conditionsChanged = false;
  const nextConditions: Condition[] = [];

  for (const cond of definition.conditions) {
    const col = columnsById.get(cond.columnId);
    if (!col || !isValidCondition(cond, col)) {
      conditionsChanged = true;
      continue;
    }
    if (
      (col.type === 'SINGLE_SELECT' || col.type === 'MULTI_SELECT') &&
      Array.isArray(cond.value)
    ) {
      const validOptionIds = new Set(col.config.options.map((opt) => opt.id));
      const filtered = cond.value.filter((id) => validOptionIds.has(id));
      if (filtered.length !== cond.value.length) {
        conditionsChanged = true;
        nextConditions.push({ ...cond, value: filtered });
        continue;
      }
    }
    nextConditions.push(cond);
  }

  let sortChanged = false;
  const seenSortIds = new Set<Id>();
  const nextSort: SortSpec[] = [];

  for (const spec of definition.sort) {
    if (
      !columnsById.has(spec.columnId) ||
      seenSortIds.has(spec.columnId) ||
      nextSort.length >= MAX_SORT_KEYS
    ) {
      sortChanged = true;
      continue;
    }
    seenSortIds.add(spec.columnId);
    nextSort.push(spec);
  }

  if (!conditionsChanged && !sortChanged) {
    return definition;
  }

  return {
    search: definition.search,
    match: definition.match,
    conditions: conditionsChanged ? nextConditions : definition.conditions,
    sort: sortChanged ? nextSort : definition.sort,
  };
}

export function getColumnSortState(
  sort: readonly SortSpec[],
  columnId: Id,
): { direction: 'ASC' | 'DESC'; priority: number } | null {
  const idx = sort.findIndex((spec) => spec.columnId === columnId);
  if (idx < 0) {
    return null;
  }
  return { direction: sort[idx]!.direction, priority: idx + 1 };
}

export function toggleHeaderSort(
  currentSort: readonly SortSpec[],
  columnId: Id,
  multiKey: boolean,
): { sort: SortSpec[]; capped: boolean } {
  if (!multiKey) {
    if (currentSort.length === 1 && currentSort[0]!.columnId === columnId) {
      return currentSort[0]!.direction === 'ASC'
        ? { sort: [{ columnId, direction: 'DESC' }], capped: false }
        : { sort: [], capped: false };
    }
    if (currentSort[0]?.columnId === columnId && currentSort[0].direction === 'ASC') {
      return { sort: [{ columnId, direction: 'DESC' }], capped: false };
    }
    return { sort: [{ columnId, direction: 'ASC' }], capped: false };
  }

  const idx = currentSort.findIndex((spec) => spec.columnId === columnId);
  if (idx >= 0) {
    const existing = currentSort[idx]!;
    if (existing.direction === 'ASC') {
      const next = [...currentSort];
      next[idx] = { columnId, direction: 'DESC' };
      return { sort: next, capped: false };
    }
    return {
      sort: currentSort.filter((_, i) => i !== idx),
      capped: false,
    };
  }

  if (currentSort.length >= MAX_SORT_KEYS) {
    return { sort: [...currentSort], capped: true };
  }

  return {
    sort: [...currentSort, { columnId, direction: 'ASC' }],
    capped: false,
  };
}

export function setColumnSort(
  currentSort: readonly SortSpec[],
  columnId: Id,
  direction: 'ASC' | 'DESC' | null,
): SortSpec[] {
  if (direction === null) {
    return currentSort.filter((spec) => spec.columnId !== columnId);
  }
  const idx = currentSort.findIndex((spec) => spec.columnId === columnId);
  if (idx >= 0) {
    const next = [...currentSort];
    next[idx] = { columnId, direction };
    return next;
  }
  return [{ columnId, direction }];
}

export function addSortSpec(
  currentSort: readonly SortSpec[],
  columns: readonly Column[],
): SortSpec[] {
  if (currentSort.length >= MAX_SORT_KEYS) {
    return [...currentSort];
  }
  const used = new Set(currentSort.map((spec) => spec.columnId));
  const candidate = columns.find((col) => !used.has(col.id));
  if (!candidate) {
    return [...currentSort];
  }
  return [...currentSort, { columnId: candidate.id, direction: 'ASC' }];
}

export function updateSortSpec(
  currentSort: readonly SortSpec[],
  index: number,
  patch: Partial<SortSpec>,
): SortSpec[] {
  if (index < 0 || index >= currentSort.length) {
    return [...currentSort];
  }
  const existing = currentSort[index]!;
  const nextColumnId = patch.columnId ?? existing.columnId;
  const nextDirection = patch.direction ?? existing.direction;

  if (
    nextColumnId !== existing.columnId &&
    currentSort.some((spec, i) => i !== index && spec.columnId === nextColumnId)
  ) {
    return [...currentSort];
  }

  const next = [...currentSort];
  next[index] = { columnId: nextColumnId, direction: nextDirection };
  return next;
}

export function removeSortSpec(currentSort: readonly SortSpec[], index: number): SortSpec[] {
  if (index < 0 || index >= currentSort.length) {
    return [...currentSort];
  }
  return currentSort.filter((_, i) => i !== index);
}

function areConditionValuesEqual(a: ConditionValue, b: ConditionValue): boolean {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        return false;
      }
    }
    return true;
  }
  return false;
}

export function areFilterDefinitionsEqual(a: FilterDefinition, b: FilterDefinition): boolean {
  if (a === b) {
    return true;
  }
  if (a.search !== b.search || a.match !== b.match) {
    return false;
  }
  if (a.conditions.length !== b.conditions.length || a.sort.length !== b.sort.length) {
    return false;
  }
  for (let i = 0; i < a.conditions.length; i++) {
    const ca = a.conditions[i]!;
    const cb = b.conditions[i]!;
    if (
      ca.columnId !== cb.columnId ||
      ca.operator !== cb.operator ||
      !areConditionValuesEqual(ca.value, cb.value)
    ) {
      return false;
    }
  }
  for (let i = 0; i < a.sort.length; i++) {
    const sa = a.sort[i]!;
    const sb = b.sort[i]!;
    if (sa.columnId !== sb.columnId || sa.direction !== sb.direction) {
      return false;
    }
  }
  return true;
}

export function isSavedFilterDirty(
  effectiveFilter: FilterDefinition,
  activeSavedFilter: SavedFilter | null,
): boolean {
  return (
    activeSavedFilter !== null &&
    !areFilterDefinitionsEqual(effectiveFilter, activeSavedFilter.definition)
  );
}

export function buildSetActiveSavedFilterOps(doc: SheetDocument, filterId: Id | null): SheetOp[] {
  if (doc.viewConfig.activeSavedFilterId === filterId) {
    return [];
  }
  return [{ type: 'viewConfig.update', patch: { activeSavedFilterId: filterId } }];
}

export function formatConditionSummary(
  condition: Condition,
  columnsById: ReadonlyMap<Id, Column>,
): string {
  const col = columnsById.get(condition.columnId);
  const colName = col?.name ?? 'Deleted column';
  const opLabel = CONDITION_OPERATOR_LABELS[condition.operator];

  if (!col) {
    return `${colName} ${opLabel}`;
  }

  const kind = getConditionValueKind(col.type, condition.operator);
  switch (kind) {
    case 'none':
      return `${colName} ${opLabel}`;
    case 'text':
      return `${colName} ${opLabel} "${typeof condition.value === 'string' ? condition.value : ''}"`;
    case 'number':
      return `${colName} ${opLabel} ${typeof condition.value === 'number' ? condition.value : ''}`;
    case 'date':
      return `${colName} ${opLabel} ${typeof condition.value === 'string' ? condition.value : ''}`;
    case 'days': {
      const n = typeof condition.value === 'number' ? condition.value : 0;
      const prefix = condition.operator === 'WITHIN_NEXT_DAYS' ? 'within next' : 'within past';
      return `${colName} ${prefix} ${n} ${n === 1 ? 'day' : 'days'}`;
    }
    case 'select_options': {
      if (col.type !== 'SINGLE_SELECT' && col.type !== 'MULTI_SELECT') {
        return `${colName} ${opLabel}`;
      }
      const optionLabels = new Map(col.config.options.map((opt) => [opt.id, opt.label]));
      const ids = Array.isArray(condition.value) ? condition.value : [];
      const labels = ids
        .map((id) => optionLabels.get(id))
        .filter((label): label is string => label !== undefined);
      if (labels.length === 0) {
        return `${colName} ${opLabel} (none)`;
      }
      return `${colName} ${opLabel} ${labels.join(', ')}`;
    }
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

export function getHierarchyLockReason(filter: FilterDefinition): string | null {
  const hasSearch = filter.search.trim().length > 0;
  const hasConditions = filter.conditions.length > 0;
  const hasSort = isSortActive(filter);

  const parts: string[] = [];
  if (hasSearch) parts.push('search');
  if (hasConditions) parts.push('filter');
  if (hasSort) parts.push('sort');

  if (parts.length === 0) {
    return null;
  }
  if (parts.length === 1) {
    return parts[0]!;
  }
  if (parts.length === 2) {
    return `${parts[0]} and ${parts[1]}`;
  }
  return `${parts[0]}, ${parts[1]}, and ${parts[2]}`;
}

export function getHierarchyLockTooltip(
  action: 'Indent' | 'Outdent' | 'Row reordering',
  filter: FilterDefinition,
): string {
  const reason = getHierarchyLockReason(filter);
  if (reason === null) {
    return `${action} is disabled while search, filter, or sort is active`;
  }
  const verb = reason.includes(' and ') ? 'are' : 'is';
  return `${action} is disabled while ${reason} ${verb} active`;
}

export interface ActiveFilterSummary {
  hasSearch: boolean;
  searchText: string;
  conditionCount: number;
  sortCount: number;
  totalActiveCount: number;
  conditionSummaries: string[];
  sortSummaries: { columnId: Id; columnName: string; direction: 'ASC' | 'DESC' }[];
  isFilterActive: boolean;
  isHierarchyLocked: boolean;
  lockReason: string | null;
}

export function summarizeActiveFilter(
  filter: FilterDefinition,
  columns: readonly Column[],
): ActiveFilterSummary {
  const columnsById = new Map<Id, Column>();
  for (const col of columns) {
    columnsById.set(col.id, col);
  }

  const searchText = filter.search.trim();
  const hasSearch = searchText.length > 0;
  const conditionSummaries = filter.conditions.map((cond) =>
    formatConditionSummary(cond, columnsById),
  );
  const sortSummaries = filter.sort.map((spec) => ({
    columnId: spec.columnId,
    columnName: columnsById.get(spec.columnId)?.name ?? 'Deleted column',
    direction: spec.direction,
  }));

  return {
    hasSearch,
    searchText,
    conditionCount: filter.conditions.length,
    sortCount: filter.sort.length,
    totalActiveCount: (hasSearch ? 1 : 0) + filter.conditions.length + filter.sort.length,
    conditionSummaries,
    sortSummaries,
    isFilterActive: isFilterActive(filter),
    isHierarchyLocked: isHierarchyMutationLocked(filter),
    lockReason: getHierarchyLockReason(filter),
  };
}
