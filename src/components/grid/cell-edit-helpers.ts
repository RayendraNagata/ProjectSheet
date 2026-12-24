import { isValidIsoDate, type EngineResult } from '@/engine';
import {
  DURATION_MAX,
  DURATION_MIN,
  isValidCellUrl,
  normalizeCellValue,
  PROGRESS_MAX,
  PROGRESS_MIN,
} from '@/lib/sheet/cell-values';
import {
  buildDisplayNumberMaps,
  formatPredecessorError,
  planPredecessorEdit,
} from '@/lib/sheet/predecessor-edit';
import type {
  CellValue,
  Column,
  ColumnType,
  Id,
  IsoDate,
  SheetDocument,
} from '@/lib/sheet/types';
import type { SheetStoreState } from '@/store/sheet-store';

const NUMBER_INPUT_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const DURATION_INPUT_PATTERN = /^(\d+)d?$/i;
const PROGRESS_INPUT_PATTERN = /^(\d+)%?$/;

export type ParseCellInputOutcome =
  | { ok: true; value: CellValue | undefined }
  | { ok: false; message: string };

export type CommitCellOutcome =
  | { ok: true; skipped: boolean }
  | { ok: false; message: string; code?: string };

export interface UtcCalendarDay {
  isoDate: IsoDate;
  day: number;
  inCurrentMonth: boolean;
}

export interface CommitCellEditParams {
  doc: SheetDocument;
  rowId: Id;
  columnId: Id;
  nextValue: CellValue | undefined;
  isReadOnly: boolean;
  dispatch: SheetStoreState['dispatch'];
  notifyError?: boolean;
}

export interface CommitPredecessorEditParams {
  doc: SheetDocument;
  result: EngineResult | null;
  rowId: Id;
  columnId: Id;
  rawText: string;
  isReadOnly: boolean;
  dispatch: SheetStoreState['dispatch'];
}

export function isEditableColumnType(type: ColumnType): boolean {
  switch (type) {
    case 'TEXT':
    case 'NUMBER':
    case 'CHECKBOX':
    case 'URL':
    case 'SINGLE_SELECT':
    case 'MULTI_SELECT':
    case 'DATE':
    case 'DURATION':
    case 'PROGRESS':
    case 'PREDECESSOR':
      return true;
    default: {
      const _exhaustive: never = type;
      return _exhaustive;
    }
  }
}

export function canEditCell(column: Column, isReadOnly: boolean): boolean {
  return !isReadOnly && isEditableColumnType(column.type);
}

export function isCellValueEqual(
  a: CellValue | undefined,
  b: CellValue | undefined,
): boolean {
  if (a === b) {
    return true;
  }
  if (a === undefined || b === undefined) {
    return false;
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

export function formatInitialEditValue(value: CellValue | undefined, column: Column): string {
  if (value === undefined) {
    return '';
  }

  switch (column.type) {
    case 'TEXT':
    case 'URL':
    case 'DATE':
    case 'PREDECESSOR':
      return typeof value === 'string' ? value : '';
    case 'NUMBER':
    case 'DURATION':
    case 'PROGRESS':
      // Use raw stored number so PERCENT/CURRENCY display formatting never corrupts the edit value.
      return typeof value === 'number' ? String(value) : '';
    case 'CHECKBOX':
    case 'SINGLE_SELECT':
    case 'MULTI_SELECT':
      return '';
    default: {
      const _exhaustive: never = column;
      return _exhaustive;
    }
  }
}

export function parseEditedCellInput(rawText: string, column: Column): ParseCellInputOutcome {
  switch (column.type) {
    case 'TEXT': {
      const outcome = normalizeCellValue(rawText, column);
      return outcome.ok ? { ok: true, value: outcome.value } : { ok: false, message: outcome.message };
    }

    case 'NUMBER': {
      let cleaned = rawText.trim().replaceAll(',', '').replaceAll(/\s+/g, '');
      if (cleaned === '') {
        return { ok: true, value: undefined };
      }
      if (column.config.format === 'PERCENT' && cleaned.endsWith('%')) {
        cleaned = cleaned.slice(0, -1);
      }
      if (!NUMBER_INPUT_PATTERN.test(cleaned)) {
        return { ok: false, message: 'Enter a valid number.' };
      }
      const parsed = Number(cleaned);
      if (!Number.isFinite(parsed)) {
        return { ok: false, message: 'Enter a valid finite number.' };
      }
      const outcome = normalizeCellValue(parsed, column);
      return outcome.ok ? { ok: true, value: outcome.value } : { ok: false, message: outcome.message };
    }

    case 'URL': {
      const trimmed = rawText.trim();
      if (trimmed === '') {
        return { ok: true, value: undefined };
      }
      if (!isValidCellUrl(trimmed)) {
        return { ok: false, message: 'Enter a valid http:, https:, or mailto: URL.' };
      }
      const outcome = normalizeCellValue(trimmed, column);
      return outcome.ok ? { ok: true, value: outcome.value } : { ok: false, message: outcome.message };
    }

    case 'DATE': {
      const trimmed = rawText.trim();
      if (trimmed === '') {
        return { ok: true, value: undefined };
      }
      if (!isValidIsoDate(trimmed)) {
        return { ok: false, message: 'Enter a valid date (YYYY-MM-DD).' };
      }
      const outcome = normalizeCellValue(trimmed, column);
      return outcome.ok ? { ok: true, value: outcome.value } : { ok: false, message: outcome.message };
    }

    case 'DURATION': {
      const trimmed = rawText.trim();
      if (trimmed === '') {
        return { ok: true, value: undefined };
      }
      const match = DURATION_INPUT_PATTERN.exec(trimmed);
      if (!match) {
        return {
          ok: false,
          message: `Enter a whole number between ${DURATION_MIN} and ${DURATION_MAX}.`,
        };
      }
      const parsed = Number(match[1]);
      if (!Number.isInteger(parsed) || parsed < DURATION_MIN || parsed > DURATION_MAX) {
        return {
          ok: false,
          message: `Enter a whole number between ${DURATION_MIN} and ${DURATION_MAX}.`,
        };
      }
      const outcome = normalizeCellValue(parsed, column);
      return outcome.ok ? { ok: true, value: outcome.value } : { ok: false, message: outcome.message };
    }

    case 'PROGRESS': {
      const trimmed = rawText.trim();
      if (trimmed === '') {
        return { ok: true, value: undefined };
      }
      const match = PROGRESS_INPUT_PATTERN.exec(trimmed);
      if (!match) {
        return {
          ok: false,
          message: `Enter a whole number between ${PROGRESS_MIN} and ${PROGRESS_MAX}.`,
        };
      }
      const parsed = Number(match[1]);
      if (!Number.isInteger(parsed) || parsed < PROGRESS_MIN || parsed > PROGRESS_MAX) {
        return {
          ok: false,
          message: `Enter a whole number between ${PROGRESS_MIN} and ${PROGRESS_MAX}.`,
        };
      }
      const outcome = normalizeCellValue(parsed, column);
      return outcome.ok ? { ok: true, value: outcome.value } : { ok: false, message: outcome.message };
    }

    case 'PREDECESSOR':
      // Defer parsing and validation to commitPredecessorEdit so errors map to display row numbers.
      return { ok: true, value: rawText };

    case 'CHECKBOX':
    case 'SINGLE_SELECT':
    case 'MULTI_SELECT': {
      const outcome = normalizeCellValue(rawText, column);
      return outcome.ok ? { ok: true, value: outcome.value } : { ok: false, message: outcome.message };
    }

    default: {
      const _exhaustive: never = column;
      return _exhaustive;
    }
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcDate(date: Date): IsoDate {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

export function parseIsoYearMonth(isoDate: string): { year: number; month: number } | null {
  if (!isValidIsoDate(isoDate)) {
    return null;
  }
  const parts = isoDate.split('-');
  return {
    year: Number(parts[0]),
    month: Number(parts[1]),
  };
}

export function shiftUtcMonth(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } {
  const shifted = new Date(Date.UTC(year, month - 1 + delta, 1));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
  };
}

export function buildUtcMonthGrid(year: number, month: number): UtcCalendarDay[] {
  const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
  const leadingOffset = firstOfMonth.getUTCDay();
  const gridStart = new Date(Date.UTC(year, month - 1, 1 - leadingOffset));

  const days: UtcCalendarDay[] = [];
  for (let i = 0; i < 42; i++) {
    const current = new Date(
      Date.UTC(gridStart.getUTCFullYear(), gridStart.getUTCMonth(), gridStart.getUTCDate() + i),
    );
    days.push({
      isoDate: formatUtcDate(current),
      day: current.getUTCDate(),
      inCurrentMonth: current.getUTCFullYear() === year && current.getUTCMonth() + 1 === month,
    });
  }
  return days;
}

export function formatCellEditLabel(column: Column, nextValue: CellValue | undefined): string {
  if (column.type === 'CHECKBOX') {
    return nextValue === true ? `Check ${column.name}` : `Uncheck ${column.name}`;
  }
  return nextValue === undefined ? `Clear ${column.name}` : `Edit ${column.name}`;
}

export function commitCellEdit({
  doc,
  rowId,
  columnId,
  nextValue,
  isReadOnly,
  dispatch,
  notifyError,
}: CommitCellEditParams): CommitCellOutcome {
  const row = doc.rows.find((item) => item.id === rowId);
  if (!row) {
    return { ok: false, code: 'NOT_FOUND', message: 'Row not found.' };
  }
  const column = doc.columns.find((item) => item.id === columnId);
  if (!column) {
    return { ok: false, code: 'NOT_FOUND', message: 'Column not found.' };
  }
  if (column.type === 'PREDECESSOR') {
    return {
      ok: false,
      code: 'INVALID_CELL_VALUE',
      message: 'PREDECESSOR cells must be committed via commitPredecessorEdit.',
    };
  }
  if (!canEditCell(column, isReadOnly)) {
    return {
      ok: false,
      code: 'READ_ONLY_CELL',
      message: 'This cell is read-only and cannot be edited.',
    };
  }

  const normalized = normalizeCellValue(nextValue ?? null, column);
  if (!normalized.ok) {
    return { ok: false, code: normalized.code, message: normalized.message };
  }

  if (isCellValueEqual(row.cells[columnId], normalized.value)) {
    return { ok: true, skipped: true };
  }

  const result = dispatch({
    ops: [{ type: 'cell.set', rowId, columnId, value: normalized.value ?? null }],
    label: formatCellEditLabel(column, normalized.value),
    ...(notifyError !== undefined ? { notifyError } : {}),
  });

  if (!result.ok) {
    return { ok: false, code: result.error.code, message: result.error.message };
  }

  return { ok: true, skipped: false };
}

export function commitPredecessorEdit({
  doc,
  result,
  rowId,
  columnId,
  rawText,
  isReadOnly,
  dispatch,
}: CommitPredecessorEditParams): CommitCellOutcome {
  const column = doc.columns.find((item) => item.id === columnId);
  if (!column) {
    return { ok: false, code: 'NOT_FOUND', message: 'Column not found.' };
  }
  if (column.type !== 'PREDECESSOR') {
    return {
      ok: false,
      code: 'INVALID_CELL_VALUE',
      message: 'Column is not a PREDECESSOR column.',
    };
  }

  const plan = planPredecessorEdit({
    doc,
    result,
    rowId,
    rawText,
    isReadOnly,
    columnName: column.name,
  });
  if (!plan.ok) {
    return { ok: false, code: plan.code, message: plan.message };
  }
  if (plan.skipped) {
    return { ok: true, skipped: true };
  }

  const dispatchResult = dispatch({
    ops: [plan.op],
    label: plan.label,
    notifyError: false,
  });
  if (!dispatchResult.ok) {
    const { displayNumberByRowId } = buildDisplayNumberMaps(doc, result);
    return {
      ok: false,
      code: dispatchResult.error.code,
      message: formatPredecessorError(dispatchResult.error, displayNumberByRowId),
    };
  }

  return { ok: true, skipped: false };
}
