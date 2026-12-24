import {
  buildTree,
  formatPredecessorText,
  isValidIsoDate,
  parsePredecessorText,
  validateDependencySet,
  type EngineDependency,
  type EngineOptions,
  type EngineRow,
  type PredecessorSpec,
} from '@/engine';
import {
  DURATION_MAX,
  DURATION_MIN,
  PROGRESS_MAX,
  PROGRESS_MIN,
  TEXT_MAX_LENGTH,
  defaultColumnConfig,
  isValidCellUrl,
} from './cell-values';
import {
  COLOR_TOKENS,
  type CellValue,
  type Column,
  type ColumnConfig,
  type ColumnType,
  type Dependency,
  type Id,
  type Row,
  type SelectOption,
  type SheetDocument,
} from './types';

export interface ConversionContext {
  /** Working mutable list of select options when converting to SINGLE_SELECT or MULTI_SELECT.
   *  Callers wanting non-mutation should pass a shallow copy (planColumnTypeConversion always does). */
  options?: SelectOption[];
  /** Optional deterministic ID generator for newly created SelectOptions. Defaults to crypto.randomUUID. */
  createOptionId?: () => Id;
  /** Canonical predecessor text for the current row when converting from PREDECESSOR to TEXT. */
  predecessorText?: string;
}

export interface TypeConversionPreview {
  /** Non-empty source cells that converted cleanly (for TEXT->PREDECESSOR: cells yielding >= 1 valid dependency). */
  convertedCount: number;
  /** Non-empty source cells that became empty / dropped (including parse & validation rejections). */
  droppedCount: number;
  /** Source cells that were already empty. */
  emptyCount: number;
  /** Newly created SelectOption entries (only when converting to SINGLE_SELECT / MULTI_SELECT). */
  newOptions: SelectOption[];
  /** For TEXT -> PREDECESSOR: total individual ref tokens dropped due to syntax or dependency validation errors. */
  droppedRefCount: number;
}

export interface ColumnTypeConversionPlan {
  columnId: Id;
  toType: ColumnType;
  toConfig: ColumnConfig;
  values: Record<Id, CellValue>;
  /** Present when from.type === 'PREDECESSOR' or toType === 'PREDECESSOR'; replaces doc.dependencies. */
  dependencies?: Dependency[];
  preview: TypeConversionPreview;
}

export type ColumnTypeConversionErrorCode =
  | 'NOT_FOUND'
  | 'PRIMARY_COLUMN_REQUIRED'
  | 'PREDECESSOR_COLUMN_EXISTS';

export type ColumnTypeConversionOutcome =
  | { ok: true; value: ColumnTypeConversionPlan }
  | { ok: false; code: ColumnTypeConversionErrorCode; message: string };

export interface PlanConversionOptions {
  createOptionId?: () => Id;
  createDependencyId?: () => Id;
  now?: number;
}

const CHECKBOX_TRUTHY_TOKENS = new Set(['true', 'yes', 'y', '1', 'x', '✓']);
const SELECT_OPTION_LABEL_MAX = 100;
const BARE_DOMAIN_PATTERN = /^[\w.-]+\.[a-z]{2,}(\/.*)?$/i;
const DATE_ISO_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_SLASH_PATTERN = /^(\d{4})\/(\d{2})\/(\d{2})$/;
const DATE_ISO_DATETIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;
const DURATION_TEXT_PATTERN = /^\s*(\d+)\s*d?\s*$/i;

const MINIMAL_ENGINE_OPTIONS: EngineOptions = {
  calendar: { enabled: false, workingWeekdays: [1, 2, 3, 4, 5] },
  autoSchedule: false,
  percentRollupMode: 'SIMPLE',
  statusRollup: null,
  doneOptionIds: [],
};

function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

function clampProgress(n: number): number {
  return normalizeZero(Math.round(Math.min(PROGRESS_MAX, Math.max(PROGRESS_MIN, n))));
}

function parseNumericText(raw: string): number | undefined {
  const cleaned = raw.trim().replace(/[\s,]+|\p{Sc}/gu, '').replace(/%$/, '');
  if (cleaned === '') {
    return undefined;
  }
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? normalizeZero(parsed) : undefined;
}

function parseUnambiguousDate(raw: string): string | undefined {
  const trimmed = raw.trim();
  const match =
    DATE_ISO_PATTERN.exec(trimmed) ??
    DATE_SLASH_PATTERN.exec(trimmed) ??
    DATE_ISO_DATETIME_PATTERN.exec(trimmed);
  if (!match) {
    return undefined;
  }
  const candidate = `${match[1]}-${match[2]}-${match[3]}`;
  return isValidIsoDate(candidate) ? candidate : undefined;
}

function normalizeSelectOptionLabel(raw: string): string {
  return raw.trim().slice(0, SELECT_OPTION_LABEL_MAX).trim();
}

function getOrCreateOption(
  label: string,
  options: SelectOption[],
  createOptionId: () => Id,
): SelectOption | undefined {
  const normalized = normalizeSelectOptionLabel(label);
  if (normalized === '') {
    return undefined;
  }
  const key = normalized.toLowerCase();
  const existing = options.find((opt) => opt.label.trim().toLowerCase() === key);
  if (existing) {
    return existing;
  }
  const color = COLOR_TOKENS[options.length % COLOR_TOKENS.length]!;
  const created: SelectOption = { id: createOptionId(), label: normalized, color };
  options.push(created);
  return created;
}

function getTargetOptions(toConfig: ColumnConfig, ctx: ConversionContext): SelectOption[] {
  if (ctx.options) {
    return ctx.options;
  }
  const copied =
    'options' in toConfig && Array.isArray(toConfig.options)
      ? toConfig.options.map((opt) => ({ ...opt }))
      : [];
  ctx.options = copied;
  return copied;
}

function cloneConfig(type: ColumnType, config: ColumnConfig): ColumnConfig {
  if (type === 'SINGLE_SELECT' || type === 'MULTI_SELECT') {
    const opts =
      'options' in config && Array.isArray(config.options)
        ? config.options.map((opt) => ({ ...opt }))
        : [];
    return { options: opts };
  }
  return { ...config } as ColumnConfig;
}

function toMinimalEngineRows(rows: readonly Row[]): EngineRow[] {
  return rows.map((row) => ({
    id: row.id,
    parentId: row.parentId,
    position: row.position,
    start: null,
    end: null,
    duration: null,
    percentComplete: null,
    statusOptionId: null,
  }));
}

function toEngineDep(dep: Dependency): EngineDependency {
  return {
    id: dep.id,
    predecessorId: dep.predecessorRowId,
    successorId: dep.successorRowId,
    lagDays: dep.lagDays,
  };
}

function orderedRows(doc: SheetDocument): Row[] {
  const treeOutcome = buildTree(toMinimalEngineRows(doc.rows));
  if (!treeOutcome.ok) {
    return [...doc.rows];
  }
  const byId = new Map(doc.rows.map((row) => [row.id, row]));
  const result: Row[] = [];
  for (const id of treeOutcome.value.order) {
    const row = byId.get(id);
    if (row) {
      result.push(row);
    }
  }
  return result;
}

export function convertCellValue(
  value: CellValue,
  from: Column,
  toType: ColumnType,
  toConfig: ColumnConfig,
  ctx: ConversionContext,
): CellValue | undefined {
  if (from.type === toType) {
    return value;
  }

  switch (toType) {
    case 'TEXT': {
      let text: string | undefined;
      switch (from.type) {
        case 'TEXT':
        case 'URL':
        case 'DATE':
          text = typeof value === 'string' && value.length > 0 ? value : undefined;
          break;
        case 'NUMBER':
          text = typeof value === 'number' ? String(value) : undefined;
          break;
        case 'DURATION':
          text = typeof value === 'number' ? `${value}d` : undefined;
          break;
        case 'PROGRESS':
          text = typeof value === 'number' ? `${value}%` : undefined;
          break;
        case 'CHECKBOX':
          text = value === true ? 'true' : undefined;
          break;
        case 'SINGLE_SELECT': {
          if (typeof value !== 'string') {
            return undefined;
          }
          const label = from.config.options.find((opt) => opt.id === value)?.label;
          text = label && label.length > 0 ? label : undefined;
          break;
        }
        case 'MULTI_SELECT': {
          if (!Array.isArray(value)) {
            return undefined;
          }
          const selected = new Set(value);
          const joined = from.config.options
            .filter((opt) => selected.has(opt.id))
            .map((opt) => opt.label)
            .join(', ');
          text = joined.length > 0 ? joined : undefined;
          break;
        }
        case 'PREDECESSOR':
          text =
            ctx.predecessorText && ctx.predecessorText.length > 0 ? ctx.predecessorText : undefined;
          break;
        default: {
          const _exhaustive: never = from;
          return _exhaustive;
        }
      }
      if (text === undefined || text.length > TEXT_MAX_LENGTH) {
        return undefined;
      }
      return text;
    }

    case 'NUMBER': {
      if (from.type === 'TEXT') {
        return typeof value === 'string' ? parseNumericText(value) : undefined;
      }
      if (from.type === 'DURATION' || from.type === 'PROGRESS') {
        return typeof value === 'number' && Number.isFinite(value)
          ? normalizeZero(value)
          : undefined;
      }
      if (from.type === 'CHECKBOX') {
        return value === true ? 1 : undefined;
      }
      return undefined;
    }

    case 'CHECKBOX': {
      if (from.type === 'TEXT') {
        if (typeof value !== 'string') {
          return undefined;
        }
        return CHECKBOX_TRUTHY_TOKENS.has(value.trim().toLowerCase()) ? true : undefined;
      }
      if (from.type === 'NUMBER') {
        return typeof value === 'number' && Number.isFinite(value) && value !== 0
          ? true
          : undefined;
      }
      return undefined;
    }

    case 'URL': {
      if (from.type !== 'TEXT' || typeof value !== 'string') {
        return undefined;
      }
      const trimmed = value.trim();
      if (trimmed === '') {
        return undefined;
      }
      if (isValidCellUrl(trimmed)) {
        return trimmed;
      }
      if (BARE_DOMAIN_PATTERN.test(trimmed)) {
        const domain = trimmed.split('/')[0] ?? '';
        if (domain.includes('..') || domain.startsWith('.')) {
          return undefined;
        }
        const prefixed = `https://${trimmed}`;
        return isValidCellUrl(prefixed) ? prefixed : undefined;
      }
      return undefined;
    }

    case 'SINGLE_SELECT': {
      const options = getTargetOptions(toConfig, ctx);
      const createId = ctx.createOptionId ?? (() => crypto.randomUUID());

      if (from.type === 'TEXT' || from.type === 'URL') {
        if (typeof value !== 'string') {
          return undefined;
        }
        return getOrCreateOption(value, options, createId)?.id;
      }
      if (from.type === 'NUMBER') {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          return undefined;
        }
        return getOrCreateOption(String(value), options, createId)?.id;
      }
      if (from.type === 'MULTI_SELECT') {
        if (!Array.isArray(value) || value.length === 0) {
          return undefined;
        }
        const validIds = new Set(options.map((opt) => opt.id));
        return value.find((id) => validIds.has(id));
      }
      if (from.type === 'CHECKBOX') {
        return value === true ? getOrCreateOption('Checked', options, createId)?.id : undefined;
      }
      return undefined;
    }

    case 'MULTI_SELECT': {
      const options = getTargetOptions(toConfig, ctx);
      const createId = ctx.createOptionId ?? (() => crypto.randomUUID());

      if (from.type === 'TEXT') {
        if (typeof value !== 'string') {
          return undefined;
        }
        const tokens = value
          .split(/[,;]/)
          .map((token) => token.trim())
          .filter((token) => token.length > 0);
        if (tokens.length === 0) {
          return undefined;
        }
        const selected = new Set<Id>();
        for (const token of tokens) {
          const opt = getOrCreateOption(token, options, createId);
          if (opt) {
            selected.add(opt.id);
          }
        }
        const ordered = options.filter((opt) => selected.has(opt.id)).map((opt) => opt.id);
        return ordered.length > 0 ? ordered : undefined;
      }
      if (from.type === 'SINGLE_SELECT') {
        if (typeof value !== 'string') {
          return undefined;
        }
        return options.some((opt) => opt.id === value) ? [value] : undefined;
      }
      return undefined;
    }

    case 'DATE': {
      if (from.type !== 'TEXT' || typeof value !== 'string') {
        return undefined;
      }
      return parseUnambiguousDate(value);
    }

    case 'DURATION': {
      if (from.type === 'NUMBER' || from.type === 'PROGRESS') {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
          return undefined;
        }
        const rounded = Math.round(value);
        return rounded >= DURATION_MIN && rounded <= DURATION_MAX
          ? normalizeZero(rounded)
          : undefined;
      }
      if (from.type === 'TEXT' && typeof value === 'string') {
        const match = DURATION_TEXT_PATTERN.exec(value);
        if (!match) {
          return undefined;
        }
        const parsed = Number(match[1]);
        if (!Number.isSafeInteger(parsed) || parsed < DURATION_MIN || parsed > DURATION_MAX) {
          return undefined;
        }
        return normalizeZero(parsed);
      }
      return undefined;
    }

    case 'PROGRESS': {
      if (from.type === 'NUMBER' || from.type === 'DURATION') {
        return typeof value === 'number' && Number.isFinite(value)
          ? clampProgress(value)
          : undefined;
      }
      if (from.type === 'TEXT' && typeof value === 'string') {
        const parsed = parseNumericText(value);
        return parsed === undefined ? undefined : clampProgress(parsed);
      }
      if (from.type === 'CHECKBOX') {
        return value === true ? 100 : undefined;
      }
      return undefined;
    }

    case 'PREDECESSOR':
      return undefined;

    default: {
      const _exhaustive: never = toType;
      return _exhaustive;
    }
  }
}

export function planColumnTypeConversion(
  doc: SheetDocument,
  columnId: Id,
  toType: ColumnType,
  toConfig?: ColumnConfig,
  options?: PlanConversionOptions,
): ColumnTypeConversionOutcome {
  const from = doc.columns.find((col) => col.id === columnId);
  if (!from) {
    return { ok: false, code: 'NOT_FOUND', message: `Column "${columnId}" not found.` };
  }

  if (from.id === doc.viewConfig.primaryColId && toType !== 'TEXT') {
    return {
      ok: false,
      code: 'PRIMARY_COLUMN_REQUIRED',
      message: 'The primary column must remain TEXT.',
    };
  }

  if (
    toType === 'PREDECESSOR' &&
    from.type !== 'PREDECESSOR' &&
    doc.columns.some((col) => col.type === 'PREDECESSOR' && col.id !== from.id)
  ) {
    return {
      ok: false,
      code: 'PREDECESSOR_COLUMN_EXISTS',
      message: 'Only one PREDECESSOR column is allowed per sheet.',
    };
  }

  const createOptionId = options?.createOptionId ?? (() => crypto.randomUUID());
  const createDependencyId = options?.createDependencyId ?? (() => crypto.randomUUID());
  const now = options?.now ?? Date.now();

  let workingOptions: SelectOption[] = [];
  let targetConfig: ColumnConfig;
  if (toType === 'SINGLE_SELECT' || toType === 'MULTI_SELECT') {
    const providedOptions =
      toConfig && 'options' in toConfig && Array.isArray(toConfig.options)
        ? toConfig.options
        : undefined;
    if (providedOptions && providedOptions.length > 0) {
      workingOptions = providedOptions.map((opt) => ({ ...opt }));
    } else if (from.type === 'SINGLE_SELECT' || from.type === 'MULTI_SELECT') {
      workingOptions = from.config.options.map((opt) => ({ ...opt }));
    } else {
      workingOptions = [];
    }
    targetConfig = { options: workingOptions };
  } else {
    targetConfig = toConfig ? cloneConfig(toType, toConfig) : defaultColumnConfig(toType);
  }
  const initialOptionCount = workingOptions.length;

  const values: Record<Id, CellValue> = {};
  let convertedCount = 0;
  let droppedCount = 0;
  let emptyCount = 0;
  let droppedRefCount = 0;

  // Same-type config changes never alter stored values.
  if (from.type === toType) {
    if (from.type === 'PREDECESSOR') {
      emptyCount = doc.rows.length;
    } else {
      for (const row of doc.rows) {
        const raw = row.cells[columnId];
        if (raw === undefined) {
          emptyCount += 1;
        } else {
          values[row.id] = Array.isArray(raw) ? [...raw] : raw;
          convertedCount += 1;
        }
      }
    }
    return {
      ok: true,
      value: {
        columnId,
        toType,
        toConfig: targetConfig,
        values,
        preview: { convertedCount, droppedCount, emptyCount, newOptions: [], droppedRefCount },
      },
    };
  }

  // Converting FROM PREDECESSOR clears all dependencies; writes canonical text when target is TEXT.
  if (from.type === 'PREDECESSOR') {
    const engineRows = toMinimalEngineRows(doc.rows);
    const treeOutcome = buildTree(engineRows);
    const depsBySuccessor = new Map<Id, PredecessorSpec[]>();
    for (const dep of doc.dependencies) {
      const bucket = depsBySuccessor.get(dep.successorRowId);
      const spec: PredecessorSpec = { predecessorId: dep.predecessorRowId, lagDays: dep.lagDays };
      if (bucket) {
        bucket.push(spec);
      } else {
        depsBySuccessor.set(dep.successorRowId, [spec]);
      }
    }

    const rowsInOrder = treeOutcome.ok
      ? orderedRows(doc)
      : [...doc.rows];
    const displayNumberByRowId = (id: Id): number =>
      treeOutcome.ok ? (treeOutcome.value.displayNumber.get(id) ?? 0) : 0;

    for (const row of rowsInOrder) {
      const specs = depsBySuccessor.get(row.id);
      if (!specs || specs.length === 0) {
        emptyCount += 1;
        continue;
      }
      if (toType === 'TEXT') {
        const text = formatPredecessorText(specs, displayNumberByRowId);
        const converted = convertCellValue('', from, 'TEXT', targetConfig, {
          predecessorText: text,
        });
        if (typeof converted === 'string') {
          values[row.id] = converted;
          convertedCount += 1;
        } else {
          droppedCount += 1;
        }
      } else {
        droppedCount += 1;
      }
    }

    return {
      ok: true,
      value: {
        columnId,
        toType,
        toConfig: targetConfig,
        values,
        dependencies: [],
        preview: { convertedCount, droppedCount, emptyCount, newOptions: [], droppedRefCount },
      },
    };
  }

  // Converting TO PREDECESSOR parses TEXT cells deterministically in tree.order.
  if (toType === 'PREDECESSOR') {
    if (from.type !== 'TEXT') {
      for (const row of doc.rows) {
        if (row.cells[columnId] === undefined) {
          emptyCount += 1;
        } else {
          droppedCount += 1;
        }
      }
      return {
        ok: true,
        value: {
          columnId,
          toType,
          toConfig: targetConfig,
          values: {},
          dependencies: doc.dependencies.map((dep) => ({ ...dep })),
          preview: { convertedCount, droppedCount, emptyCount, newOptions: [], droppedRefCount },
        },
      };
    }

    const engineRows = toMinimalEngineRows(doc.rows);
    const treeOutcome = buildTree(engineRows);
    const rowsInOrder = treeOutcome.ok ? orderedRows(doc) : [...doc.rows];
    const rowIdByDisplayNumber = (n: number): Id | undefined =>
      treeOutcome.ok ? treeOutcome.value.order[n - 1] : undefined;

    let acceptedDeps: Dependency[] = doc.dependencies.map((dep) => ({ ...dep }));
    let acceptedEngineDeps: EngineDependency[] = acceptedDeps.map(toEngineDep);

    for (const row of rowsInOrder) {
      const raw = row.cells[columnId];
      if (typeof raw !== 'string' || raw.trim() === '') {
        emptyCount += 1;
        continue;
      }

      const otherDeps = acceptedDeps.filter((dep) => dep.successorRowId !== row.id);
      const otherEngineDeps = acceptedEngineDeps.filter((dep) => dep.successorId !== row.id);
      const rowAcceptedSpecs: PredecessorSpec[] = [];

      for (const part of raw.split(/[,;]/)) {
        const parsed = parsePredecessorText(part, rowIdByDisplayNumber);
        if (!parsed.ok || parsed.value.length !== 1) {
          droppedRefCount += 1;
          continue;
        }
        const spec = parsed.value[0]!;
        if (rowAcceptedSpecs.some((existing) => existing.predecessorId === spec.predecessorId)) {
          droppedRefCount += 1;
          continue;
        }

        const candidateSpecs = [...rowAcceptedSpecs, spec];
        const validation = validateDependencySet(
          { rows: engineRows, dependencies: otherEngineDeps, options: MINIMAL_ENGINE_OPTIONS },
          row.id,
          candidateSpecs,
        );
        if (!validation.ok) {
          droppedRefCount += 1;
          continue;
        }
        rowAcceptedSpecs.push(spec);
      }

      if (rowAcceptedSpecs.length > 0) {
        convertedCount += 1;
        const newDeps: Dependency[] = rowAcceptedSpecs.map((spec) => ({
          id: createDependencyId(),
          sheetId: doc.sheet.id,
          predecessorRowId: spec.predecessorId,
          successorRowId: row.id,
          type: 'FS',
          lagDays: spec.lagDays,
          createdAt: now,
        }));
        acceptedDeps = [...otherDeps, ...newDeps];
        acceptedEngineDeps = [...otherEngineDeps, ...newDeps.map(toEngineDep)];
      } else {
        droppedCount += 1;
        acceptedDeps = otherDeps;
        acceptedEngineDeps = otherEngineDeps;
      }
    }

    return {
      ok: true,
      value: {
        columnId,
        toType,
        toConfig: targetConfig,
        values: {},
        dependencies: acceptedDeps,
        preview: { convertedCount, droppedCount, emptyCount, newOptions: [], droppedRefCount },
      },
    };
  }

  // Standard conversions (neither source nor target is PREDECESSOR).
  const isSelectTarget = toType === 'SINGLE_SELECT' || toType === 'MULTI_SELECT';
  const ctx: ConversionContext = {
    ...(isSelectTarget ? { options: workingOptions } : {}),
    createOptionId,
  };

  for (const row of orderedRows(doc)) {
    const raw = row.cells[columnId];
    if (raw === undefined) {
      emptyCount += 1;
      continue;
    }
    const converted = convertCellValue(raw, from, toType, targetConfig, ctx);
    if (converted === undefined) {
      droppedCount += 1;
    } else {
      values[row.id] = converted;
      convertedCount += 1;
    }
  }

  const newOptions = isSelectTarget ? workingOptions.slice(initialOptionCount) : [];
  const finalConfig: ColumnConfig = isSelectTarget ? { options: workingOptions } : targetConfig;

  return {
    ok: true,
    value: {
      columnId,
      toType,
      toConfig: finalConfig,
      values,
      preview: { convertedCount, droppedCount, emptyCount, newOptions, droppedRefCount },
    },
  };
}

export function previewColumnTypeChange(
  doc: SheetDocument,
  columnId: Id,
  toType: ColumnType,
  toConfig?: ColumnConfig,
  options?: PlanConversionOptions,
):
  | { ok: true; value: TypeConversionPreview }
  | { ok: false; code: ColumnTypeConversionErrorCode; message: string } {
  const outcome = planColumnTypeConversion(doc, columnId, toType, toConfig, options);
  if (!outcome.ok) {
    return outcome;
  }
  return { ok: true, value: outcome.value.preview };
}
