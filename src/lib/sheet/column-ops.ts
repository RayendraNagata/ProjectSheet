import {
  buildTree,
  formatPredecessorText,
  type EngineRow,
  type PredecessorSpec,
} from '@/engine';
import { compareByPosition, keyBetween, rebalance } from '@/lib/fractional-index';
import { defaultColumnConfig, formatCellValue } from './cell-values';
import { reconcileColumnMapping, type MappingSlotKey } from './column-mapping';
import type { DomainErrorCode, OpsOutcome, SheetOp } from './ops';
import {
  planColumnTypeConversion,
  type ColumnTypeConversionPlan,
  type PlanConversionOptions,
} from './type-conversion';
import {
  COLOR_TOKENS,
  type ColorToken,
  type Column,
  type ColumnConfig,
  type ColumnConfigMap,
  type ColumnType,
  type Dependency,
  type Id,
  type NumberFormat,
  type Row,
  type SelectOption,
  type SheetDocument,
} from './types';

export const DEFAULT_COLUMN_WIDTH = 160;
export const MIN_COLUMN_WIDTH = 48;
export const MAX_COLUMN_WIDTH = 1200;
export const COLUMN_NAME_MIN = 1;
export const COLUMN_NAME_MAX = 100;
export const SELECT_OPTION_LABEL_MAX = 100;
export const NUMBER_DECIMALS_MIN = 0;
export const NUMBER_DECIMALS_MAX = 6;
export const ISO_CURRENCY_CODE_REGEX = /^[A-Z]{3}$/;

export const COLUMN_TYPE_LABELS: Record<ColumnType, string> = {
  TEXT: 'Text',
  NUMBER: 'Number',
  CHECKBOX: 'Checkbox',
  URL: 'URL',
  SINGLE_SELECT: 'Single Select',
  MULTI_SELECT: 'Multi Select',
  DATE: 'Date',
  DURATION: 'Duration',
  PREDECESSOR: 'Predecessors',
  PROGRESS: 'Progress',
};

const VALID_NUMBER_FORMATS: readonly NumberFormat[] = ['PLAIN', 'PERCENT', 'CURRENCY'];

const MAPPING_SLOTS: readonly MappingSlotKey[] = [
  'startDateColId',
  'endDateColId',
  'durationColId',
  'percentCompleteColId',
  'predecessorColId',
  'statusColId',
  'kanbanGroupByColId',
];

const MAX_CONVERSION_SAMPLES = 5;

export interface TypeConversionSampleRow {
  rowId: Id;
  beforeText: string;
  afterText: string | null;
  status: 'converted' | 'dropped';
}

export interface ColumnTypeChangeDetails {
  plan: ColumnTypeConversionPlan;
  convertedCount: number;
  droppedCount: number;
  emptyCount: number;
  droppedRefCount: number;
  newOptionCount: number;
  preservesSelectOptions: boolean;
  createdDependencyCount: number;
  removedDependencyCount: number;
  skippedParentRowCount: number;
  clearedMappingSlots: MappingSlotKey[];
  disablesAutoStatusRollup: boolean;
  sampleRows: TypeConversionSampleRow[];
}

export interface InsertColumnInput {
  name: string;
  type: ColumnType;
  referenceColId: Id | null;
  placement: 'left' | 'right' | 'end';
  width?: number;
  config?: ColumnConfig;
  createColumnId?: () => Id;
}

export type SelectOptionPresetKey = 'status' | 'priority';

export interface SelectOptionPreset {
  key: SelectOptionPresetKey;
  label: string;
  options: readonly { label: string; color: ColorToken }[];
}

export const SELECT_OPTION_PRESETS: Readonly<Record<SelectOptionPresetKey, SelectOptionPreset>> = {
  status: {
    key: 'status',
    label: 'Status',
    options: [
      { label: 'Not Started', color: 'gray' },
      { label: 'In Progress', color: 'blue' },
      { label: 'Blocked', color: 'red' },
      { label: 'Done', color: 'green' },
    ],
  },
  priority: {
    key: 'priority',
    label: 'Priority',
    options: [
      { label: 'Low', color: 'gray' },
      { label: 'Medium', color: 'amber' },
      { label: 'High', color: 'red' },
    ],
  },
};

export interface UpdateNumberConfigInput {
  format: NumberFormat;
  decimals: number;
  currencyCode: string;
}

function fail(code: DomainErrorCode, message: string): OpsOutcome<never> {
  return { ok: false, error: { code, message } };
}

export function clampColumnWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return DEFAULT_COLUMN_WIDTH;
  }
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)));
}

export function validateColumnNameInput(
  name: string,
  columns: readonly Column[],
  excludeColId?: Id,
): OpsOutcome<string> {
  const trimmed = name.trim();
  if (trimmed.length < COLUMN_NAME_MIN || trimmed.length > COLUMN_NAME_MAX) {
    return fail(
      'VALIDATION_ERROR',
      `Column name must be ${COLUMN_NAME_MIN}–${COLUMN_NAME_MAX} characters.`,
    );
  }
  const key = trimmed.toLowerCase();
  const duplicate = columns.some(
    (col) => col.id !== excludeColId && col.name.trim().toLowerCase() === key,
  );
  if (duplicate) {
    return fail('DUPLICATE_COLUMN_NAME', `Column name "${trimmed}" already exists in this sheet.`);
  }
  return { ok: true, value: trimmed };
}

export function pickUniqueColumnName(baseName: string, columns: readonly Column[]): string {
  const taken = new Set(columns.map((col) => col.name.trim().toLowerCase()));
  const trimmed = baseName.trim();
  if (!taken.has(trimmed.toLowerCase())) {
    return trimmed;
  }
  let suffix = 2;
  while (taken.has(`${trimmed} ${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${trimmed} ${suffix}`;
}

export function hasPredecessorColumn(columns: readonly Column[]): boolean {
  return columns.some((col) => col.type === 'PREDECESSOR');
}

export function getOrderedNonPrimaryColumns(
  columns: readonly Column[],
  primaryColId: Id,
): Column[] {
  return columns.filter((col) => col.id !== primaryColId).sort(compareByPosition);
}

export function getHiddenColumns(columns: readonly Column[], primaryColId: Id): Column[] {
  return columns.filter((col) => col.id !== primaryColId && col.hidden).sort(compareByPosition);
}

export function getRemovedReferencedStatusOptionIds(
  doc: SheetDocument,
  columnId: Id,
  nextOptions: readonly SelectOption[],
): { removedDoneIds: Id[]; disablesAutoStatusRollup: boolean } {
  const col = doc.columns.find((c) => c.id === columnId);
  if (!col || (col.type !== 'SINGLE_SELECT' && col.type !== 'MULTI_SELECT')) {
    return { removedDoneIds: [], disablesAutoStatusRollup: false };
  }

  const nextIds = new Set(nextOptions.map((opt) => opt.id));
  const removedIds = new Set(
    col.config.options.filter((opt) => !nextIds.has(opt.id)).map((opt) => opt.id),
  );
  if (removedIds.size === 0) {
    return { removedDoneIds: [], disablesAutoStatusRollup: false };
  }

  const vc = doc.viewConfig;
  const isStatusCol = vc.statusColId === columnId;
  const isKanbanCol = vc.kanbanGroupByColId === columnId;

  const removedDoneIds =
    isStatusCol || isKanbanCol ? vc.doneOptionIds.filter((id) => removedIds.has(id)) : [];

  const disablesAutoStatusRollup =
    doc.sheet.autoStatusRollupEnabled &&
    isStatusCol &&
    ((vc.statusNotStartedOptionId !== null && removedIds.has(vc.statusNotStartedOptionId)) ||
      (vc.statusInProgressOptionId !== null && removedIds.has(vc.statusInProgressOptionId)) ||
      (vc.statusDoneOptionId !== null && removedIds.has(vc.statusDoneOptionId)));

  return { removedDoneIds, disablesAutoStatusRollup };
}

export function buildInsertColumnOps(
  doc: SheetDocument,
  input: InsertColumnInput,
): OpsOutcome<{ columnId: Id; ops: SheetOp[] }> {
  const primaryColId = doc.viewConfig.primaryColId;

  if (input.placement === 'left' && input.referenceColId === primaryColId) {
    return fail(
      'PRIMARY_COLUMN_REQUIRED',
      'Cannot insert a column to the left of the primary column.',
    );
  }

  if (input.referenceColId !== null && !doc.columns.some((c) => c.id === input.referenceColId)) {
    return fail('NOT_FOUND', `Reference column "${input.referenceColId}" not found.`);
  }

  const nameOutcome = validateColumnNameInput(input.name, doc.columns);
  if (!nameOutcome.ok) {
    return nameOutcome;
  }

  if (input.type === 'PREDECESSOR' && hasPredecessorColumn(doc.columns)) {
    return fail('PREDECESSOR_COLUMN_EXISTS', 'Only one PREDECESSOR column is allowed per sheet.');
  }

  const primaryCol = doc.columns.find((c) => c.id === primaryColId);
  const allNonPrimary = getOrderedNonPrimaryColumns(doc.columns, primaryColId);
  const ops: SheetOp[] = [];
  let position: string;

  if (input.referenceColId === primaryColId && input.placement === 'right') {
    if (allNonPrimary.length === 0) {
      position = keyBetween(primaryCol?.position ?? null, null);
    } else {
      position = keyBetween(null, allNonPrimary[0]!.position);
    }
  } else if (input.placement === 'end' || input.referenceColId === null) {
    const last = allNonPrimary[allNonPrimary.length - 1];
    position = keyBetween(last?.position ?? primaryCol?.position ?? null, null);
  } else {
    const refIdx = allNonPrimary.findIndex((c) => c.id === input.referenceColId);
    const refCol = allNonPrimary[refIdx]!;
    const prev =
      input.placement === 'left'
        ? refIdx > 0
          ? allNonPrimary[refIdx - 1]!
          : null
        : refCol;
    const next =
      input.placement === 'left'
        ? refCol
        : refIdx + 1 < allNonPrimary.length
          ? allNonPrimary[refIdx + 1]!
          : null;

    if (prev !== null && next !== null && prev.position >= next.position) {
      const keys = rebalance(allNonPrimary.length);
      for (let i = 0; i < allNonPrimary.length; i++) {
        const col = allNonPrimary[i]!;
        const key = keys[i]!;
        if (col.position !== key) {
          ops.push({ type: 'column.update', columnId: col.id, patch: { position: key } });
        }
      }
      const prevKey =
        input.placement === 'left' ? (refIdx > 0 ? keys[refIdx - 1]! : null) : keys[refIdx]!;
      const nextKey =
        input.placement === 'left'
          ? keys[refIdx]!
          : refIdx + 1 < allNonPrimary.length
            ? keys[refIdx + 1]!
            : null;
      position = keyBetween(prevKey, nextKey);
    } else {
      position = keyBetween(prev?.position ?? null, next?.position ?? null);
    }
  }

  const columnId = (input.createColumnId ?? (() => crypto.randomUUID()))();
  let config: ColumnConfig = defaultColumnConfig(input.type);
  if (
    input.config !== undefined &&
    (input.type === 'SINGLE_SELECT' || input.type === 'MULTI_SELECT')
  ) {
    if (!('options' in input.config) || !Array.isArray(input.config.options)) {
      return fail(
        'VALIDATION_ERROR',
        `Invalid options config for ${COLUMN_TYPE_LABELS[input.type]} column.`,
      );
    }
    const validated = validateSelectOptions(doc, input.config.options);
    if (!validated.ok) {
      return validated;
    }
    config = { options: validated.value };
  }

  ops.push({
    type: 'column.insert',
    column: {
      id: columnId,
      name: nameOutcome.value,
      type: input.type,
      config,
      position,
      width: clampColumnWidth(input.width ?? DEFAULT_COLUMN_WIDTH),
      hidden: false,
    },
  });

  return { ok: true, value: { columnId, ops } };
}

export function buildRenameColumnOps(
  doc: SheetDocument,
  columnId: Id,
  name: string,
): OpsOutcome<SheetOp[]> {
  const col = doc.columns.find((c) => c.id === columnId);
  if (!col) {
    return fail('NOT_FOUND', `Column "${columnId}" not found.`);
  }
  const nameOutcome = validateColumnNameInput(name, doc.columns, columnId);
  if (!nameOutcome.ok) {
    return nameOutcome;
  }
  if (nameOutcome.value === col.name) {
    return { ok: true, value: [] };
  }
  return {
    ok: true,
    value: [{ type: 'column.update', columnId, patch: { name: nameOutcome.value } }],
  };
}

export function buildResizeColumnOps(
  doc: SheetDocument,
  columnId: Id,
  width: number,
): OpsOutcome<SheetOp[]> {
  const col = doc.columns.find((c) => c.id === columnId);
  if (!col) {
    return fail('NOT_FOUND', `Column "${columnId}" not found.`);
  }
  const clamped = clampColumnWidth(width);
  if (clamped === col.width) {
    return { ok: true, value: [] };
  }
  return {
    ok: true,
    value: [{ type: 'column.update', columnId, patch: { width: clamped } }],
  };
}

export function buildSetColumnHiddenOps(
  doc: SheetDocument,
  columnId: Id,
  hidden: boolean,
): OpsOutcome<SheetOp[]> {
  const col = doc.columns.find((c) => c.id === columnId);
  if (!col) {
    return fail('NOT_FOUND', `Column "${columnId}" not found.`);
  }
  if (hidden && columnId === doc.viewConfig.primaryColId) {
    return fail('PRIMARY_COLUMN_REQUIRED', 'The primary column cannot be hidden.');
  }
  if (col.hidden === hidden) {
    return { ok: true, value: [] };
  }
  return {
    ok: true,
    value: [{ type: 'column.update', columnId, patch: { hidden } }],
  };
}

export function buildShowAllHiddenColumnsOps(doc: SheetDocument): SheetOp[] {
  return getHiddenColumns(doc.columns, doc.viewConfig.primaryColId).map((col) => ({
    type: 'column.update',
    columnId: col.id,
    patch: { hidden: false },
  }));
}

export function buildReorderColumnOps(
  doc: SheetDocument,
  activeColId: Id,
  overColId: Id,
): OpsOutcome<SheetOp[]> {
  const primaryColId = doc.viewConfig.primaryColId;
  if (activeColId === primaryColId || overColId === primaryColId) {
    return fail('PRIMARY_COLUMN_REQUIRED', 'The primary column is pinned first and cannot be reordered.');
  }

  const activeCol = doc.columns.find((c) => c.id === activeColId);
  if (!activeCol) {
    return fail('NOT_FOUND', `Column "${activeColId}" not found.`);
  }
  const overCol = doc.columns.find((c) => c.id === overColId);
  if (!overCol) {
    return fail('NOT_FOUND', `Column "${overColId}" not found.`);
  }

  if (activeColId === overColId) {
    return { ok: true, value: [] };
  }

  const allNonPrimary = getOrderedNonPrimaryColumns(doc.columns, primaryColId);
  const visibleNonPrimary = allNonPrimary.filter((c) => !c.hidden);
  const activeVisIdx = visibleNonPrimary.findIndex((c) => c.id === activeColId);
  const overVisIdx = visibleNonPrimary.findIndex((c) => c.id === overColId);
  if (activeVisIdx === -1 || overVisIdx === -1 || activeVisIdx === overVisIdx) {
    return { ok: true, value: [] };
  }

  const visWithout = visibleNonPrimary.filter((c) => c.id !== activeColId);
  const prevVis = overVisIdx > 0 ? visWithout[overVisIdx - 1]! : null;
  const nextVis = overVisIdx < visWithout.length ? visWithout[overVisIdx]! : null;

  const allWithout = allNonPrimary.filter((c) => c.id !== activeColId);
  let prevAll: Column | null;
  let nextAll: Column | null;
  if (prevVis === null) {
    prevAll = null;
    nextAll = allWithout[0] ?? null;
  } else if (nextVis === null) {
    prevAll = allWithout[allWithout.length - 1] ?? null;
    nextAll = null;
  } else {
    const prevAllIdx = allWithout.findIndex((c) => c.id === prevVis.id);
    prevAll = allWithout[prevAllIdx]!;
    nextAll = allWithout[prevAllIdx + 1] ?? null;
  }

  if (prevAll !== null && nextAll !== null && prevAll.position >= nextAll.position) {
    const insertIdx = allWithout.findIndex((c) => c.id === nextAll.id);
    const reordered = [...allWithout];
    reordered.splice(insertIdx, 0, activeCol);
    const keys = rebalance(reordered.length);
    const ops: SheetOp[] = [];
    for (let i = 0; i < reordered.length; i++) {
      const col = reordered[i]!;
      const key = keys[i]!;
      if (col.position !== key) {
        ops.push({ type: 'column.update', columnId: col.id, patch: { position: key } });
      }
    }
    return { ok: true, value: ops };
  }

  const position = keyBetween(prevAll?.position ?? null, nextAll?.position ?? null);
  if (position === activeCol.position) {
    return { ok: true, value: [] };
  }
  return {
    ok: true,
    value: [{ type: 'column.update', columnId: activeColId, patch: { position } }],
  };
}

export function buildDeleteColumnOps(doc: SheetDocument, columnId: Id): OpsOutcome<SheetOp[]> {
  const col = doc.columns.find((c) => c.id === columnId);
  if (!col) {
    return fail('NOT_FOUND', `Column "${columnId}" not found.`);
  }
  if (columnId === doc.viewConfig.primaryColId) {
    return fail('PRIMARY_COLUMN_REQUIRED', 'The primary column cannot be deleted.');
  }
  return {
    ok: true,
    value: [{ type: 'column.delete', columnId }],
  };
}

export function validateTargetNumberConfig(
  input: UpdateNumberConfigInput,
): OpsOutcome<ColumnConfigMap['NUMBER']> {
  if (!VALID_NUMBER_FORMATS.includes(input.format)) {
    return fail('VALIDATION_ERROR', `Invalid number format "${input.format}".`);
  }
  if (
    !Number.isInteger(input.decimals) ||
    input.decimals < NUMBER_DECIMALS_MIN ||
    input.decimals > NUMBER_DECIMALS_MAX
  ) {
    return fail(
      'VALIDATION_ERROR',
      `Decimals must be an integer between ${NUMBER_DECIMALS_MIN} and ${NUMBER_DECIMALS_MAX}.`,
    );
  }
  const trimmedCurrency = input.currencyCode.trim().toUpperCase();
  const normalizedCurrency = trimmedCurrency === '' ? 'USD' : trimmedCurrency;
  if (!ISO_CURRENCY_CODE_REGEX.test(normalizedCurrency)) {
    return fail(
      'VALIDATION_ERROR',
      'Currency code must be a 3-letter uppercase ISO 4217 code (e.g. USD, EUR).',
    );
  }
  return {
    ok: true,
    value: {
      format: input.format,
      decimals: input.decimals,
      currencyCode: normalizedCurrency,
    },
  };
}

export function buildUpdateNumberConfigOps(
  doc: SheetDocument,
  columnId: Id,
  input: UpdateNumberConfigInput,
): OpsOutcome<SheetOp[]> {
  const col = doc.columns.find((c) => c.id === columnId);
  if (!col) {
    return fail('NOT_FOUND', `Column "${columnId}" not found.`);
  }
  if (col.type !== 'NUMBER') {
    return fail('VALIDATION_ERROR', `Column "${col.name}" is not a NUMBER column.`);
  }
  const configOutcome = validateTargetNumberConfig(input);
  if (!configOutcome.ok) {
    return configOutcome;
  }
  const nextConfig = configOutcome.value;
  if (
    col.config.format === nextConfig.format &&
    col.config.decimals === nextConfig.decimals &&
    col.config.currencyCode === nextConfig.currencyCode
  ) {
    return { ok: true, value: [] };
  }

  return {
    ok: true,
    value: [{ type: 'column.update', columnId, patch: { config: nextConfig } }],
  };
}

export function createSelectOption(
  label: string,
  color: ColorToken,
  createId: () => Id = () => crypto.randomUUID(),
): OpsOutcome<SelectOption> {
  const trimmed = label.trim();
  if (trimmed.length === 0 || trimmed.length > SELECT_OPTION_LABEL_MAX) {
    return fail(
      'VALIDATION_ERROR',
      `Option label must be 1–${SELECT_OPTION_LABEL_MAX} characters.`,
    );
  }
  if (!(COLOR_TOKENS as readonly string[]).includes(color)) {
    return fail('VALIDATION_ERROR', `Invalid color token "${color}".`);
  }
  return {
    ok: true,
    value: { id: createId(), label: trimmed, color },
  };
}

export function nextSelectOptionColor(existing: readonly SelectOption[]): ColorToken {
  return COLOR_TOKENS[existing.length % COLOR_TOKENS.length]!;
}

export function instantiateSelectOptionPreset(
  presetKey: SelectOptionPresetKey,
  createId: () => Id = () => crypto.randomUUID(),
): SelectOption[] {
  const preset = SELECT_OPTION_PRESETS[presetKey];
  return preset.options.map((opt) => ({
    id: createId(),
    label: opt.label,
    color: opt.color,
  }));
}

export function parseQuickSelectOptions(
  raw: string,
  existing: readonly SelectOption[] = [],
  createId: () => Id = () => crypto.randomUUID(),
): SelectOption[] {
  const seen = new Set(existing.map((opt) => opt.label.trim().toLowerCase()));
  const created: SelectOption[] = [];
  const parts = raw.split(/[,\r\n]+/);
  for (const part of parts) {
    const trimmed = part.trim().slice(0, SELECT_OPTION_LABEL_MAX).trim();
    if (trimmed.length === 0) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    created.push({
      id: createId(),
      label: trimmed,
      color: nextSelectOptionColor([...existing, ...created]),
    });
  }
  return created;
}

function validateSelectOptions(
  doc: SheetDocument,
  options: readonly SelectOption[],
  excludeColumnId?: Id,
): OpsOutcome<SelectOption[]> {
  const otherOptionIds = new Set<Id>();
  for (const other of doc.columns) {
    if (
      other.id !== excludeColumnId &&
      (other.type === 'SINGLE_SELECT' || other.type === 'MULTI_SELECT')
    ) {
      for (const opt of other.config.options) {
        otherOptionIds.add(opt.id);
      }
    }
  }

  const seenIds = new Set<Id>();
  const normalized: SelectOption[] = [];
  for (const opt of options) {
    if (opt.id.length === 0) {
      return fail('VALIDATION_ERROR', 'Option ID must be non-empty.');
    }
    const trimmedLabel = opt.label.trim();
    if (trimmedLabel.length === 0 || trimmedLabel.length > SELECT_OPTION_LABEL_MAX) {
      return fail(
        'VALIDATION_ERROR',
        `Option label must be 1–${SELECT_OPTION_LABEL_MAX} characters.`,
      );
    }
    if (!(COLOR_TOKENS as readonly string[]).includes(opt.color)) {
      return fail('VALIDATION_ERROR', `Invalid color token "${opt.color}".`);
    }
    if (seenIds.has(opt.id) || otherOptionIds.has(opt.id)) {
      return fail('VALIDATION_ERROR', `Option ID "${opt.id}" must be unique within the sheet.`);
    }
    seenIds.add(opt.id);
    normalized.push({ id: opt.id, label: trimmedLabel, color: opt.color });
  }
  return { ok: true, value: normalized };
}

export function reorderSelectOptions(
  options: readonly SelectOption[],
  fromIndex: number,
  toIndex: number,
): SelectOption[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= options.length ||
    toIndex >= options.length
  ) {
    return [...options];
  }
  const next = [...options];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) {
    return [...options];
  }
  next.splice(toIndex, 0, moved);
  return next;
}

export function buildUpdateSelectOptionsOps(
  doc: SheetDocument,
  columnId: Id,
  options: readonly SelectOption[],
): OpsOutcome<SheetOp[]> {
  const col = doc.columns.find((c) => c.id === columnId);
  if (!col) {
    return fail('NOT_FOUND', `Column "${columnId}" not found.`);
  }
  if (col.type !== 'SINGLE_SELECT' && col.type !== 'MULTI_SELECT') {
    return fail(
      'VALIDATION_ERROR',
      `Column "${col.name}" is not a SINGLE_SELECT or MULTI_SELECT column.`,
    );
  }

  const validated = validateSelectOptions(doc, options, columnId);
  if (!validated.ok) {
    return validated;
  }
  const normalized = validated.value;

  const currentOptions = col.config.options;
  const unchanged =
    currentOptions.length === normalized.length &&
    currentOptions.every((opt, i) => {
      const next = normalized[i]!;
      return opt.id === next.id && opt.label === next.label && opt.color === next.color;
    });
  if (unchanged) {
    return { ok: true, value: [] };
  }

  return {
    ok: true,
    value: [{ type: 'column.update', columnId, patch: { config: { options: normalized } } }],
  };
}

function buildPredecessorTextByRow(
  dependencies: readonly Dependency[],
  displayNumber: ReadonlyMap<Id, number>,
): Map<Id, string> {
  const specsBySuccessor = new Map<Id, PredecessorSpec[]>();
  for (const dep of dependencies) {
    const spec: PredecessorSpec = { predecessorId: dep.predecessorRowId, lagDays: dep.lagDays };
    const bucket = specsBySuccessor.get(dep.successorRowId);
    if (bucket) {
      bucket.push(spec);
    } else {
      specsBySuccessor.set(dep.successorRowId, [spec]);
    }
  }
  const map = new Map<Id, string>();
  const lookup = (id: Id): number => displayNumber.get(id) ?? 0;
  for (const [succId, specs] of specsBySuccessor) {
    const text = formatPredecessorText(specs, lookup);
    if (text !== '') {
      map.set(succId, text);
    }
  }
  return map;
}

export function previewColumnTypeChangeDetails(
  doc: SheetDocument,
  columnId: Id,
  toType: ColumnType,
  toConfig?: ColumnConfig,
  options?: PlanConversionOptions,
): OpsOutcome<ColumnTypeChangeDetails> {
  const col = doc.columns.find((c) => c.id === columnId);
  if (!col) {
    return fail('NOT_FOUND', `Column "${columnId}" not found.`);
  }
  if (columnId === doc.viewConfig.primaryColId && toType !== 'TEXT') {
    return fail('PRIMARY_COLUMN_REQUIRED', 'The primary column must remain TEXT.');
  }
  if (toType === col.type) {
    return fail('VALIDATION_ERROR', 'Column is already of this type.');
  }
  if (toType === 'PREDECESSOR') {
    if (doc.columns.some((c) => c.type === 'PREDECESSOR' && c.id !== columnId)) {
      return fail('PREDECESSOR_COLUMN_EXISTS', 'Only one PREDECESSOR column is allowed per sheet.');
    }
    if (col.type !== 'TEXT') {
      return fail('VALIDATION_ERROR', 'Only TEXT columns can be converted to PREDECESSOR.');
    }
  }

  let normalizedConfig: ColumnConfig | undefined = toConfig;
  if (toType === 'NUMBER' && toConfig !== undefined) {
    const candidate = toConfig as Partial<UpdateNumberConfigInput>;
    if (
      typeof candidate.format !== 'string' ||
      typeof candidate.decimals !== 'number' ||
      typeof candidate.currencyCode !== 'string'
    ) {
      return fail(
        'VALIDATION_ERROR',
        'NUMBER column config requires format, decimals, and currencyCode.',
      );
    }
    const validated = validateTargetNumberConfig({
      format: candidate.format,
      decimals: candidate.decimals,
      currencyCode: candidate.currencyCode,
    });
    if (!validated.ok) {
      return validated;
    }
    normalizedConfig = validated.value;
  }

  const preservesSelectOptions =
    (col.type === 'SINGLE_SELECT' && toType === 'MULTI_SELECT') ||
    (col.type === 'MULTI_SELECT' && toType === 'SINGLE_SELECT');

  const planOutcome = planColumnTypeConversion(doc, columnId, toType, normalizedConfig, options);
  if (!planOutcome.ok) {
    return fail(planOutcome.code, planOutcome.message);
  }
  const plan = planOutcome.value;

  const candidateCol = { ...col, type: plan.toType, config: plan.toConfig } as Column;
  const candidateColumns = doc.columns.map((c) => (c.id === columnId ? candidateCol : c));
  const reconciled = reconcileColumnMapping(
    doc.viewConfig,
    candidateColumns,
    doc.sheet.autoStatusRollupEnabled,
  );
  const clearedMappingSlots = MAPPING_SLOTS.filter(
    (slot) => doc.viewConfig[slot] === columnId && reconciled.mapping[slot] !== columnId,
  );
  const disablesAutoStatusRollup =
    doc.sheet.autoStatusRollupEnabled && !reconciled.autoStatusRollupEnabled;

  let createdDependencyCount = 0;
  let removedDependencyCount = 0;
  if (plan.dependencies !== undefined) {
    const existingDepIds = new Set(doc.dependencies.map((d) => d.id));
    const finalDepIds = new Set(plan.dependencies.map((d) => d.id));
    createdDependencyCount = plan.dependencies.filter((d) => !existingDepIds.has(d.id)).length;
    removedDependencyCount = doc.dependencies.filter((d) => !finalDepIds.has(d.id)).length;
  }

  const parentIds = new Set<Id>();
  for (const row of doc.rows) {
    if (row.parentId !== null) {
      parentIds.add(row.parentId);
    }
  }
  let skippedParentRowCount = 0;
  if (col.type === 'TEXT' && toType === 'PREDECESSOR') {
    for (const row of doc.rows) {
      if (!parentIds.has(row.id)) continue;
      const raw = row.cells[columnId];
      if (typeof raw === 'string' && raw.trim() !== '') {
        skippedParentRowCount += 1;
      }
    }
  }

  // Build up to 5 representative before -> after samples in tree order.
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
  const rowById = new Map<Id, Row>(doc.rows.map((r) => [r.id, r]));
  const orderedRows: Row[] = treeOutcome.ok
    ? treeOutcome.value.order.map((id) => rowById.get(id)!).filter(Boolean)
    : [...doc.rows];
  const displayNumbers: ReadonlyMap<Id, number> = treeOutcome.ok
    ? treeOutcome.value.displayNumber
    : new Map<Id, number>();

  const beforePredText =
    col.type === 'PREDECESSOR' ? buildPredecessorTextByRow(doc.dependencies, displayNumbers) : null;
  const afterPredText =
    toType === 'PREDECESSOR' && plan.dependencies !== undefined
      ? buildPredecessorTextByRow(plan.dependencies, displayNumbers)
      : null;

  const convertedSamples: TypeConversionSampleRow[] = [];
  const droppedSamples: TypeConversionSampleRow[] = [];
  for (const row of orderedRows) {
    const rawBefore = row.cells[columnId];
    const predBefore = beforePredText?.get(row.id);
    if (col.type === 'PREDECESSOR' ? !predBefore : rawBefore === undefined) {
      continue;
    }
    const beforeText = formatCellValue(
      rawBefore,
      col,
      predBefore !== undefined ? { predecessorText: predBefore } : undefined,
    );

    if (toType === 'PREDECESSOR') {
      const predAfter = afterPredText?.get(row.id);
      if (predAfter && !parentIds.has(row.id)) {
        convertedSamples.push({
          rowId: row.id,
          beforeText,
          afterText: predAfter,
          status: 'converted',
        });
      } else {
        droppedSamples.push({
          rowId: row.id,
          beforeText,
          afterText: null,
          status: 'dropped',
        });
      }
      continue;
    }

    const rawAfter = plan.values[row.id];
    if (rawAfter === undefined) {
      droppedSamples.push({ rowId: row.id, beforeText, afterText: null, status: 'dropped' });
    } else {
      const afterText = formatCellValue(rawAfter, candidateCol);
      convertedSamples.push({ rowId: row.id, beforeText, afterText, status: 'converted' });
    }
  }

  const convertedTake = Math.min(convertedSamples.length, 3);
  const droppedTake = Math.min(droppedSamples.length, MAX_CONVERSION_SAMPLES - convertedTake);
  const extraConverted = Math.min(
    convertedSamples.length - convertedTake,
    MAX_CONVERSION_SAMPLES - convertedTake - droppedTake,
  );
  const sampleRows = [
    ...convertedSamples.slice(0, convertedTake + extraConverted),
    ...droppedSamples.slice(0, droppedTake),
  ];

  return {
    ok: true,
    value: {
      plan,
      convertedCount: plan.preview.convertedCount,
      droppedCount: plan.preview.droppedCount,
      emptyCount: plan.preview.emptyCount,
      droppedRefCount: plan.preview.droppedRefCount,
      newOptionCount: plan.preview.newOptions.length,
      preservesSelectOptions,
      createdDependencyCount,
      removedDependencyCount,
      skippedParentRowCount,
      clearedMappingSlots,
      disablesAutoStatusRollup,
      sampleRows,
    },
  };
}

export function buildChangeColumnTypeOps(
  doc: SheetDocument,
  columnId: Id,
  toType: ColumnType,
  toConfig?: ColumnConfig,
  options?: PlanConversionOptions,
): OpsOutcome<SheetOp[]> {
  const detailsOutcome = previewColumnTypeChangeDetails(doc, columnId, toType, toConfig, options);
  if (!detailsOutcome.ok) {
    return detailsOutcome;
  }
  const { plan } = detailsOutcome.value;
  return {
    ok: true,
    value: [
      {
        type: 'column.changeType',
        columnId,
        toType: plan.toType,
        config: plan.toConfig,
        values: plan.values,
        ...(plan.dependencies !== undefined
          ? {
              dependencies: plan.dependencies.map((dep) => ({
                id: dep.id,
                predecessorRowId: dep.predecessorRowId,
                successorRowId: dep.successorRowId,
                lagDays: dep.lagDays,
              })),
            }
          : {}),
      },
    ],
  };
}
