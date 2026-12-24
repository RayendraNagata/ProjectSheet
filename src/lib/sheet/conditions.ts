import { isValidIsoDate, toDayNum, type DayNum } from '@/engine';
import type {
  ColorToken,
  Column,
  ColumnType,
  Dependency,
  Id,
  IsoDate,
  Row,
  SheetDocument,
} from './types';

export type ConditionOperator =
  | 'EQUALS'
  | 'NOT_EQUALS'
  | 'CONTAINS'
  | 'NOT_CONTAINS'
  | 'GT'
  | 'GTE'
  | 'LT'
  | 'LTE'
  | 'IS_CHECKED'
  | 'IS_NOT_CHECKED'
  | 'IS_ANY_OF'
  | 'IS_NONE_OF' // SINGLE_SELECT
  | 'HAS_ANY_OF'
  | 'HAS_ALL_OF'
  | 'HAS_NONE_OF' // MULTI_SELECT
  | 'BEFORE'
  | 'AFTER'
  | 'ON_OR_BEFORE'
  | 'ON_OR_AFTER'
  | 'IS_TODAY'
  | 'IS_PAST'
  | 'IS_FUTURE'
  | 'WITHIN_NEXT_DAYS'
  | 'WITHIN_PAST_DAYS'
  | 'IS_EMPTY'
  | 'IS_NOT_EMPTY';

export type ConditionValue = string | number | boolean | string[] | null;

export interface Condition {
  columnId: Id;
  operator: ConditionOperator;
  value: ConditionValue;
}

export interface SortSpec {
  columnId: Id;
  direction: 'ASC' | 'DESC';
}

export interface FilterDefinition {
  search: string; // case-insensitive substring over all visible TEXT/URL/select labels
  match: 'ALL' | 'ANY';
  conditions: Condition[]; // max 20
  sort: SortSpec[]; // max 3
}

export interface HighlightStyle {
  background: ColorToken | null;
  textColor: ColorToken | null;
  bold: boolean;
  strikethrough: boolean;
}

export const ALLOWED_OPERATORS_BY_COLUMN_TYPE: Readonly<
  Record<ColumnType, readonly ConditionOperator[]>
> = {
  TEXT: ['EQUALS', 'NOT_EQUALS', 'CONTAINS', 'NOT_CONTAINS', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  URL: ['EQUALS', 'NOT_EQUALS', 'CONTAINS', 'NOT_CONTAINS', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  NUMBER: ['EQUALS', 'NOT_EQUALS', 'GT', 'GTE', 'LT', 'LTE', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  DURATION: ['EQUALS', 'NOT_EQUALS', 'GT', 'GTE', 'LT', 'LTE', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  PROGRESS: ['EQUALS', 'NOT_EQUALS', 'GT', 'GTE', 'LT', 'LTE', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  CHECKBOX: ['IS_CHECKED', 'IS_NOT_CHECKED'],
  SINGLE_SELECT: ['IS_ANY_OF', 'IS_NONE_OF', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  MULTI_SELECT: ['HAS_ANY_OF', 'HAS_ALL_OF', 'HAS_NONE_OF', 'IS_EMPTY', 'IS_NOT_EMPTY'],
  DATE: [
    'EQUALS',
    'BEFORE',
    'AFTER',
    'ON_OR_BEFORE',
    'ON_OR_AFTER',
    'IS_TODAY',
    'IS_PAST',
    'IS_FUTURE',
    'WITHIN_NEXT_DAYS',
    'WITHIN_PAST_DAYS',
    'IS_EMPTY',
    'IS_NOT_EMPTY',
  ],
  PREDECESSOR: ['IS_EMPTY', 'IS_NOT_EMPTY'],
};

export interface ConditionEvalContext {
  columnsById: ReadonlyMap<Id, Column>;
  dependenciesBySuccessor: ReadonlyMap<Id, readonly Dependency[]>;
  today: IsoDate;
  todayDayNum: DayNum | null;
}

export function getAllowedOperators(columnType: ColumnType): readonly ConditionOperator[] {
  return ALLOWED_OPERATORS_BY_COLUMN_TYPE[columnType];
}

export function isOperatorAllowedForColumn(
  columnType: ColumnType,
  operator: ConditionOperator,
): boolean {
  return ALLOWED_OPERATORS_BY_COLUMN_TYPE[columnType].includes(operator);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function isValidCondition(condition: Condition, column: Column | undefined): boolean {
  if (!column || !isOperatorAllowedForColumn(column.type, condition.operator)) {
    return false;
  }

  switch (condition.operator) {
    case 'IS_EMPTY':
    case 'IS_NOT_EMPTY':
    case 'IS_CHECKED':
    case 'IS_NOT_CHECKED':
    case 'IS_TODAY':
    case 'IS_PAST':
    case 'IS_FUTURE':
      return condition.value === null;

    case 'EQUALS':
      if (column.type === 'TEXT' || column.type === 'URL') {
        return typeof condition.value === 'string';
      }
      if (
        column.type === 'NUMBER' ||
        column.type === 'DURATION' ||
        column.type === 'PROGRESS'
      ) {
        return typeof condition.value === 'number' && Number.isFinite(condition.value);
      }
      if (column.type === 'DATE') {
        return typeof condition.value === 'string' && isValidIsoDate(condition.value);
      }
      return false;

    case 'NOT_EQUALS':
      if (column.type === 'TEXT' || column.type === 'URL') {
        return typeof condition.value === 'string';
      }
      if (
        column.type === 'NUMBER' ||
        column.type === 'DURATION' ||
        column.type === 'PROGRESS'
      ) {
        return typeof condition.value === 'number' && Number.isFinite(condition.value);
      }
      return false;

    case 'CONTAINS':
    case 'NOT_CONTAINS':
      return typeof condition.value === 'string';

    case 'GT':
    case 'GTE':
    case 'LT':
    case 'LTE':
      return typeof condition.value === 'number' && Number.isFinite(condition.value);

    case 'IS_ANY_OF':
    case 'IS_NONE_OF':
    case 'HAS_ANY_OF':
    case 'HAS_ALL_OF':
    case 'HAS_NONE_OF':
      return isStringArray(condition.value);

    case 'BEFORE':
    case 'AFTER':
    case 'ON_OR_BEFORE':
    case 'ON_OR_AFTER':
      return typeof condition.value === 'string' && isValidIsoDate(condition.value);

    case 'WITHIN_NEXT_DAYS':
    case 'WITHIN_PAST_DAYS':
      return (
        typeof condition.value === 'number' &&
        Number.isInteger(condition.value) &&
        condition.value >= 0
      );

    default: {
      const _exhaustive: never = condition.operator;
      return _exhaustive;
    }
  }
}

const EMPTY_DEPENDENCIES_BY_SUCCESSOR: ReadonlyMap<Id, readonly Dependency[]> = new Map();

export interface ConditionEvalContextOptions {
  includeDependencies?: boolean;
}

export function createConditionEvalContext(
  doc: Pick<SheetDocument, 'columns' | 'dependencies'>,
  today: IsoDate,
  options?: ConditionEvalContextOptions,
): ConditionEvalContext {
  const columnsById = new Map<Id, Column>();
  for (const col of doc.columns) {
    columnsById.set(col.id, col);
  }

  let dependenciesBySuccessor: ReadonlyMap<Id, readonly Dependency[]> =
    EMPTY_DEPENDENCIES_BY_SUCCESSOR;
  if (options?.includeDependencies !== false && doc.dependencies.length > 0) {
    const map = new Map<Id, Dependency[]>();
    for (const dep of doc.dependencies) {
      const bucket = map.get(dep.successorRowId);
      if (bucket) {
        bucket.push(dep);
      } else {
        map.set(dep.successorRowId, [dep]);
      }
    }
    dependenciesBySuccessor = map;
  }

  return {
    columnsById,
    dependenciesBySuccessor,
    today,
    todayDayNum: isValidIsoDate(today) ? toDayNum(today) : null,
  };
}

function readTextCell(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw !== '' ? raw : undefined;
}

function readNumberCell(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
}

function readDateCell(raw: unknown): IsoDate | undefined {
  return typeof raw === 'string' && isValidIsoDate(raw) ? raw : undefined;
}

function readSingleSelectCell(raw: unknown): Id | undefined {
  return typeof raw === 'string' && raw !== '' ? raw : undefined;
}

function readMultiSelectCell(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is string => typeof item === 'string' && item !== '');
}

function isCellEmpty(row: Row, column: Column, ctx: ConditionEvalContext): boolean {
  const raw = row.cells[column.id];
  switch (column.type) {
    case 'PREDECESSOR':
      return (ctx.dependenciesBySuccessor.get(row.id)?.length ?? 0) === 0;
    case 'TEXT':
    case 'URL':
      return readTextCell(raw) === undefined;
    case 'NUMBER':
    case 'DURATION':
    case 'PROGRESS':
      return readNumberCell(raw) === undefined;
    case 'DATE':
      return readDateCell(raw) === undefined;
    case 'CHECKBOX':
      return raw !== true;
    case 'SINGLE_SELECT':
      return readSingleSelectCell(raw) === undefined;
    case 'MULTI_SELECT':
      return readMultiSelectCell(raw).length === 0;
    default: {
      const _exhaustive: never = column;
      return _exhaustive;
    }
  }
}

export function evaluateCondition(
  row: Row,
  condition: Condition,
  ctx: ConditionEvalContext,
): boolean {
  const column = ctx.columnsById.get(condition.columnId);
  if (!column || !isOperatorAllowedForColumn(column.type, condition.operator)) {
    return false;
  }

  const raw = row.cells[column.id];

  switch (condition.operator) {
    case 'IS_EMPTY':
      return isCellEmpty(row, column, ctx);

    case 'IS_NOT_EMPTY':
      return !isCellEmpty(row, column, ctx);

    case 'EQUALS': {
      if (column.type === 'TEXT' || column.type === 'URL') {
        if (typeof condition.value !== 'string') {
          return false;
        }
        return (readTextCell(raw) ?? '').toLowerCase() === condition.value.toLowerCase();
      }
      if (
        column.type === 'NUMBER' ||
        column.type === 'DURATION' ||
        column.type === 'PROGRESS'
      ) {
        if (typeof condition.value !== 'number' || !Number.isFinite(condition.value)) {
          return false;
        }
        const num = readNumberCell(raw);
        return num !== undefined && num === condition.value;
      }
      if (column.type === 'DATE') {
        if (typeof condition.value !== 'string' || !isValidIsoDate(condition.value)) {
          return false;
        }
        const date = readDateCell(raw);
        return date !== undefined && date === condition.value;
      }
      return false;
    }

    case 'NOT_EQUALS': {
      if (column.type === 'TEXT' || column.type === 'URL') {
        if (typeof condition.value !== 'string') {
          return false;
        }
        return (readTextCell(raw) ?? '').toLowerCase() !== condition.value.toLowerCase();
      }
      if (
        column.type === 'NUMBER' ||
        column.type === 'DURATION' ||
        column.type === 'PROGRESS'
      ) {
        if (typeof condition.value !== 'number' || !Number.isFinite(condition.value)) {
          return false;
        }
        const num = readNumberCell(raw);
        // Exact negation of EQUALS: empty cells do not equal any target number.
        return num === undefined || num !== condition.value;
      }
      return false;
    }

    case 'CONTAINS': {
      if (typeof condition.value !== 'string') {
        return false;
      }
      return (readTextCell(raw) ?? '').toLowerCase().includes(condition.value.toLowerCase());
    }

    case 'NOT_CONTAINS': {
      if (typeof condition.value !== 'string') {
        return false;
      }
      return !(readTextCell(raw) ?? '').toLowerCase().includes(condition.value.toLowerCase());
    }

    case 'GT': {
      if (typeof condition.value !== 'number' || !Number.isFinite(condition.value)) {
        return false;
      }
      const num = readNumberCell(raw);
      return num !== undefined && num > condition.value;
    }

    case 'GTE': {
      if (typeof condition.value !== 'number' || !Number.isFinite(condition.value)) {
        return false;
      }
      const num = readNumberCell(raw);
      return num !== undefined && num >= condition.value;
    }

    case 'LT': {
      if (typeof condition.value !== 'number' || !Number.isFinite(condition.value)) {
        return false;
      }
      const num = readNumberCell(raw);
      return num !== undefined && num < condition.value;
    }

    case 'LTE': {
      if (typeof condition.value !== 'number' || !Number.isFinite(condition.value)) {
        return false;
      }
      const num = readNumberCell(raw);
      return num !== undefined && num <= condition.value;
    }

    case 'IS_CHECKED':
      return raw === true;

    case 'IS_NOT_CHECKED':
      return raw !== true;

    case 'IS_ANY_OF': {
      if (!isStringArray(condition.value)) {
        return false;
      }
      const optId = readSingleSelectCell(raw);
      return optId !== undefined && condition.value.includes(optId);
    }

    case 'IS_NONE_OF': {
      if (!isStringArray(condition.value)) {
        return false;
      }
      const optId = readSingleSelectCell(raw);
      return optId === undefined || !condition.value.includes(optId);
    }

    case 'HAS_ANY_OF': {
      if (!isStringArray(condition.value) || condition.value.length === 0) {
        return false;
      }
      const selected = readMultiSelectCell(raw);
      return condition.value.some((id) => selected.includes(id));
    }

    case 'HAS_ALL_OF': {
      if (!isStringArray(condition.value) || condition.value.length === 0) {
        return false;
      }
      const selected = readMultiSelectCell(raw);
      return condition.value.every((id) => selected.includes(id));
    }

    case 'HAS_NONE_OF': {
      if (!isStringArray(condition.value)) {
        return false;
      }
      const selected = readMultiSelectCell(raw);
      return condition.value.every((id) => !selected.includes(id));
    }

    case 'BEFORE': {
      if (typeof condition.value !== 'string' || !isValidIsoDate(condition.value)) {
        return false;
      }
      const date = readDateCell(raw);
      return date !== undefined && date < condition.value;
    }

    case 'AFTER': {
      if (typeof condition.value !== 'string' || !isValidIsoDate(condition.value)) {
        return false;
      }
      const date = readDateCell(raw);
      return date !== undefined && date > condition.value;
    }

    case 'ON_OR_BEFORE': {
      if (typeof condition.value !== 'string' || !isValidIsoDate(condition.value)) {
        return false;
      }
      const date = readDateCell(raw);
      return date !== undefined && date <= condition.value;
    }

    case 'ON_OR_AFTER': {
      if (typeof condition.value !== 'string' || !isValidIsoDate(condition.value)) {
        return false;
      }
      const date = readDateCell(raw);
      return date !== undefined && date >= condition.value;
    }

    case 'IS_TODAY': {
      if (ctx.todayDayNum === null) {
        return false;
      }
      const date = readDateCell(raw);
      return date !== undefined && date === ctx.today;
    }

    case 'IS_PAST': {
      if (ctx.todayDayNum === null) {
        return false;
      }
      const date = readDateCell(raw);
      return date !== undefined && date < ctx.today;
    }

    case 'IS_FUTURE': {
      if (ctx.todayDayNum === null) {
        return false;
      }
      const date = readDateCell(raw);
      return date !== undefined && date > ctx.today;
    }

    case 'WITHIN_NEXT_DAYS': {
      if (
        ctx.todayDayNum === null ||
        typeof condition.value !== 'number' ||
        !Number.isInteger(condition.value) ||
        condition.value < 0
      ) {
        return false;
      }
      const date = readDateCell(raw);
      if (date === undefined) {
        return false;
      }
      const dayNum = toDayNum(date);
      return dayNum >= ctx.todayDayNum && dayNum <= ctx.todayDayNum + condition.value;
    }

    case 'WITHIN_PAST_DAYS': {
      if (
        ctx.todayDayNum === null ||
        typeof condition.value !== 'number' ||
        !Number.isInteger(condition.value) ||
        condition.value < 0
      ) {
        return false;
      }
      const date = readDateCell(raw);
      if (date === undefined) {
        return false;
      }
      const dayNum = toDayNum(date);
      return dayNum >= ctx.todayDayNum - condition.value && dayNum <= ctx.todayDayNum;
    }

    default: {
      const _exhaustive: never = condition.operator;
      return _exhaustive;
    }
  }
}

export function evaluateConditions(
  row: Row,
  conditions: readonly Condition[],
  match: 'ALL' | 'ANY',
  ctx: ConditionEvalContext,
): boolean {
  if (conditions.length === 0) {
    return true;
  }
  return match === 'ALL'
    ? conditions.every((cond) => evaluateCondition(row, cond, ctx))
    : conditions.some((cond) => evaluateCondition(row, cond, ctx));
}
