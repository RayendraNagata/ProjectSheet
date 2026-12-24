import { isValidIsoDate } from '@/engine';
import type { CellValue, Column, ColumnConfigMap, ColumnType } from './types';

export const TEXT_MAX_LENGTH = 10_000;
export const DURATION_MIN = 0;
export const DURATION_MAX = 9999;
export const PROGRESS_MIN = 0;
export const PROGRESS_MAX = 100;
export const ALLOWED_URL_PROTOCOLS = ['http:', 'https:', 'mailto:'] as const;

export type CellValidationOutcome =
  | { ok: true; value: CellValue | undefined }
  | { ok: false; code: 'INVALID_CELL_VALUE'; message: string };

export interface FormatCellOptions {
  locale?: string;
  predecessorText?: string;
}

function invalid(message: string): CellValidationOutcome {
  return { ok: false, code: 'INVALID_CELL_VALUE', message };
}

function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

export function isValidCellUrl(value: string): boolean {
  if (value.length === 0 || value.trim() !== value) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  if (!(ALLOWED_URL_PROTOCOLS as readonly string[]).includes(parsed.protocol)) {
    return false;
  }

  if (parsed.protocol === 'mailto:') {
    return value.slice('mailto:'.length).trim().length > 0;
  }

  return true;
}

export function defaultColumnConfig<T extends ColumnType>(type: T): ColumnConfigMap[T] {
  const build = (t: ColumnType): ColumnConfigMap[ColumnType] => {
    switch (t) {
      case 'NUMBER':
        return { format: 'PLAIN', decimals: 0, currencyCode: 'USD' };
      case 'SINGLE_SELECT':
      case 'MULTI_SELECT':
        return { options: [] };
      case 'TEXT':
      case 'CHECKBOX':
      case 'URL':
      case 'DATE':
      case 'DURATION':
      case 'PREDECESSOR':
      case 'PROGRESS':
        return {};
      default: {
        const _exhaustive: never = t;
        return _exhaustive;
      }
    }
  };
  return build(type) as ColumnConfigMap[T];
}

export function normalizeCellValue(raw: unknown, column: Column): CellValidationOutcome {
  if (column.type === 'PREDECESSOR') {
    return invalid(
      'PREDECESSOR column values are derived from dependencies and cannot be stored in cells.',
    );
  }

  if (raw === null || raw === undefined) {
    return { ok: true, value: undefined };
  }

  switch (column.type) {
    case 'TEXT': {
      if (typeof raw !== 'string') {
        return invalid('TEXT value must be a string.');
      }
      const normalized = raw.replace(/[\r\n]+$/, '');
      if (normalized === '') {
        return { ok: true, value: undefined };
      }
      if (normalized.length > TEXT_MAX_LENGTH) {
        return invalid(`TEXT value must be at most ${TEXT_MAX_LENGTH} characters.`);
      }
      return { ok: true, value: normalized };
    }

    case 'NUMBER': {
      if (raw === '') {
        return { ok: true, value: undefined };
      }
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        return invalid('NUMBER value must be a finite number.');
      }
      return { ok: true, value: normalizeZero(raw) };
    }

    case 'CHECKBOX': {
      if (typeof raw !== 'boolean') {
        return invalid('CHECKBOX value must be a boolean.');
      }
      return { ok: true, value: raw ? true : undefined };
    }

    case 'URL': {
      if (typeof raw !== 'string') {
        return invalid('URL value must be a string.');
      }
      const trimmed = raw.trim();
      if (trimmed === '') {
        return { ok: true, value: undefined };
      }
      if (!isValidCellUrl(trimmed)) {
        return invalid('URL must use http:, https:, or mailto: and be properly formatted.');
      }
      return { ok: true, value: trimmed };
    }

    case 'SINGLE_SELECT': {
      if (typeof raw !== 'string') {
        return invalid('SINGLE_SELECT value must be an option ID string.');
      }
      if (raw === '') {
        return { ok: true, value: undefined };
      }
      if (!column.config.options.some((opt) => opt.id === raw)) {
        return invalid(`Unknown option ID "${raw}" for column "${column.name}".`);
      }
      return { ok: true, value: raw };
    }

    case 'MULTI_SELECT': {
      if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
        return invalid('MULTI_SELECT value must be an array of option ID strings.');
      }
      if (raw.length === 0) {
        return { ok: true, value: undefined };
      }
      const validIds = new Set(column.config.options.map((opt) => opt.id));
      for (const id of raw as string[]) {
        if (!validIds.has(id)) {
          return invalid(`Unknown option ID "${id}" for column "${column.name}".`);
        }
      }
      const selected = new Set(raw as string[]);
      const ordered = column.config.options
        .filter((opt) => selected.has(opt.id))
        .map((opt) => opt.id);
      return { ok: true, value: ordered };
    }

    case 'DATE': {
      if (typeof raw !== 'string') {
        return invalid('DATE value must be an ISO YYYY-MM-DD string.');
      }
      if (raw === '') {
        return { ok: true, value: undefined };
      }
      if (!isValidIsoDate(raw)) {
        return invalid(`Invalid date "${raw}". Expected YYYY-MM-DD between 1900 and 2199.`);
      }
      return { ok: true, value: raw };
    }

    case 'DURATION': {
      if (raw === '') {
        return { ok: true, value: undefined };
      }
      if (
        typeof raw !== 'number' ||
        !Number.isInteger(raw) ||
        raw < DURATION_MIN ||
        raw > DURATION_MAX
      ) {
        return invalid(`DURATION must be an integer between ${DURATION_MIN} and ${DURATION_MAX}.`);
      }
      return { ok: true, value: normalizeZero(raw) };
    }

    case 'PROGRESS': {
      if (raw === '') {
        return { ok: true, value: undefined };
      }
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        return invalid('PROGRESS value must be a finite number.');
      }
      const clamped = Math.round(Math.min(PROGRESS_MAX, Math.max(PROGRESS_MIN, raw)));
      return { ok: true, value: normalizeZero(clamped) };
    }

    default: {
      const _exhaustive: never = column;
      return _exhaustive;
    }
  }
}

export function formatCellValue(
  value: CellValue | undefined,
  column: Column,
  options?: FormatCellOptions,
): string {
  if (column.type === 'PREDECESSOR') {
    return options?.predecessorText ?? '';
  }
  if (value === undefined) {
    return '';
  }

  switch (column.type) {
    case 'TEXT':
    case 'URL':
    case 'DATE':
      return typeof value === 'string' ? value : '';

    case 'CHECKBOX':
      return value === true ? 'true' : '';

    case 'DURATION':
      return typeof value === 'number' ? `${value}d` : '';

    case 'PROGRESS':
      return typeof value === 'number' ? `${value}%` : '';

    case 'SINGLE_SELECT': {
      if (typeof value !== 'string') {
        return '';
      }
      return column.config.options.find((opt) => opt.id === value)?.label ?? '';
    }

    case 'MULTI_SELECT': {
      if (!Array.isArray(value)) {
        return '';
      }
      const selected = new Set(value);
      return column.config.options
        .filter((opt) => selected.has(opt.id))
        .map((opt) => opt.label)
        .join(', ');
    }

    case 'NUMBER': {
      if (typeof value !== 'number') {
        return '';
      }
      const decimals = Math.min(6, Math.max(0, Math.trunc(column.config.decimals)));
      const plain = new Intl.NumberFormat(options?.locale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(value);

      if (column.config.format === 'PERCENT') {
        return `${plain}%`;
      }
      if (column.config.format === 'CURRENCY') {
        const currency = column.config.currencyCode || 'USD';
        try {
          return new Intl.NumberFormat(options?.locale, {
            style: 'currency',
            currency,
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
          }).format(value);
        } catch {
          return `${currency} ${plain}`;
        }
      }
      return plain;
    }

    default: {
      const _exhaustive: never = column;
      return _exhaustive;
    }
  }
}
