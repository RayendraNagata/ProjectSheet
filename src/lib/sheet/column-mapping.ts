import type { EngineResult, StatusRollupConfig } from '@/engine';
import type { Column, ColumnMapping, Id, SheetDocument } from './types';

export type MappingValidationOutcome =
  | { ok: true }
  | {
      ok: false;
      code: 'INVALID_COLUMN_MAPPING';
      message: string;
      field?: keyof ColumnMapping;
    };

export type MappingSlotKey =
  | 'startDateColId'
  | 'endDateColId'
  | 'durationColId'
  | 'percentCompleteColId'
  | 'predecessorColId'
  | 'statusColId'
  | 'kanbanGroupByColId';

export const MAPPING_SLOT_LABELS: Record<MappingSlotKey, string> = {
  startDateColId: 'Start Date',
  endDateColId: 'End Date',
  durationColId: 'Duration',
  percentCompleteColId: '% Complete',
  predecessorColId: 'Predecessors',
  statusColId: 'Status',
  kanbanGroupByColId: 'Kanban Group By',
};

const MAPPING_SLOT_ORDER: readonly MappingSlotKey[] = [
  'startDateColId',
  'endDateColId',
  'durationColId',
  'percentCompleteColId',
  'predecessorColId',
  'statusColId',
  'kanbanGroupByColId',
];

export function getColumnMappedSlots(mapping: ColumnMapping, columnId: Id): MappingSlotKey[] {
  const slots: MappingSlotKey[] = [];
  for (const key of MAPPING_SLOT_ORDER) {
    if (mapping[key] === columnId) {
      slots.push(key);
    }
  }
  return slots;
}

export interface MappingWarning {
  code: 'MAPPING_CLEARED' | 'STATUS_ROLLUP_DISABLED';
  message: string;
  columnId?: Id;
}

export interface ReconcileMappingResult {
  mapping: ColumnMapping;
  autoStatusRollupEnabled: boolean;
  warnings: MappingWarning[];
  changed: boolean;
}

export interface FeatureAvailability {
  gantt: boolean;
  kanban: boolean;
  statusRollup: boolean;
  criticalPath: boolean;
}

export function isValidPercentColumn(col: Column | undefined): boolean {
  return (
    col !== undefined &&
    (col.type === 'PROGRESS' || (col.type === 'NUMBER' && col.config.format === 'PERCENT'))
  );
}

function getSelectOptionIds(col: Column | undefined): Set<Id> {
  if (col?.type !== 'SINGLE_SELECT') {
    return new Set<Id>();
  }
  return new Set(col.config.options.map((opt) => opt.id));
}

function fail(field: keyof ColumnMapping, message: string): MappingValidationOutcome {
  return { ok: false, code: 'INVALID_COLUMN_MAPPING', message, field };
}

function canEnableStatusRollup(mapping: ColumnMapping, columns: readonly Column[]): boolean {
  if (
    mapping.statusColId === null ||
    mapping.statusNotStartedOptionId === null ||
    mapping.statusInProgressOptionId === null ||
    mapping.statusDoneOptionId === null
  ) {
    return false;
  }
  const statusCol = columns.find((col) => col.id === mapping.statusColId);
  if (statusCol?.type !== 'SINGLE_SELECT') {
    return false;
  }
  const validIds = getSelectOptionIds(statusCol);
  return (
    validIds.has(mapping.statusNotStartedOptionId) &&
    validIds.has(mapping.statusInProgressOptionId) &&
    validIds.has(mapping.statusDoneOptionId) &&
    mapping.doneOptionIds.includes(mapping.statusDoneOptionId)
  );
}

export function validateColumnMapping(
  mapping: ColumnMapping,
  columns: readonly Column[],
  options?: { autoStatusRollupEnabled?: boolean },
): MappingValidationOutcome {
  const byId = new Map(columns.map((col) => [col.id, col]));

  const primaryCol = byId.get(mapping.primaryColId);
  if (primaryCol?.type !== 'TEXT') {
    return fail('primaryColId', 'primaryColId must reference an existing TEXT column.');
  }

  if (mapping.startDateColId !== null && byId.get(mapping.startDateColId)?.type !== 'DATE') {
    return fail('startDateColId', 'startDateColId must reference a DATE column.');
  }

  if (mapping.endDateColId !== null) {
    if (byId.get(mapping.endDateColId)?.type !== 'DATE') {
      return fail('endDateColId', 'endDateColId must reference a DATE column.');
    }
    if (mapping.startDateColId !== null && mapping.endDateColId === mapping.startDateColId) {
      return fail('endDateColId', 'endDateColId must be different from startDateColId.');
    }
  }

  if (mapping.durationColId !== null && byId.get(mapping.durationColId)?.type !== 'DURATION') {
    return fail('durationColId', 'durationColId must reference a DURATION column.');
  }

  if (
    mapping.percentCompleteColId !== null &&
    !isValidPercentColumn(byId.get(mapping.percentCompleteColId))
  ) {
    return fail(
      'percentCompleteColId',
      'percentCompleteColId must reference a PROGRESS column or a NUMBER column with PERCENT format.',
    );
  }

  const predCols = columns.filter((col) => col.type === 'PREDECESSOR');
  if (predCols.length > 1) {
    return fail('predecessorColId', 'At most one PREDECESSOR column is allowed per sheet.');
  }
  if (
    mapping.predecessorColId !== null &&
    byId.get(mapping.predecessorColId)?.type !== 'PREDECESSOR'
  ) {
    return fail('predecessorColId', 'predecessorColId must reference a PREDECESSOR column.');
  }
  if (predCols.length === 1 && mapping.predecessorColId !== predCols[0]!.id) {
    return fail(
      'predecessorColId',
      'predecessorColId must reference the sheet PREDECESSOR column.',
    );
  }

  const statusCol = mapping.statusColId !== null ? byId.get(mapping.statusColId) : undefined;
  if (mapping.statusColId !== null && statusCol?.type !== 'SINGLE_SELECT') {
    return fail('statusColId', 'statusColId must reference a SINGLE_SELECT column.');
  }

  const kanbanCol =
    mapping.kanbanGroupByColId !== null ? byId.get(mapping.kanbanGroupByColId) : undefined;
  if (mapping.kanbanGroupByColId !== null && kanbanCol?.type !== 'SINGLE_SELECT') {
    return fail('kanbanGroupByColId', 'kanbanGroupByColId must reference a SINGLE_SELECT column.');
  }

  const statusOptionIds = getSelectOptionIds(statusCol);
  const kanbanOptionIds = getSelectOptionIds(kanbanCol);
  const allowedDoneIds = new Set([...statusOptionIds, ...kanbanOptionIds]);
  for (const id of mapping.doneOptionIds) {
    if (!allowedDoneIds.has(id)) {
      return fail(
        'doneOptionIds',
        `Option "${id}" in doneOptionIds does not exist in status or kanban columns.`,
      );
    }
  }

  const statusFields: Array<
    readonly [
      'statusNotStartedOptionId' | 'statusInProgressOptionId' | 'statusDoneOptionId',
      Id | null,
    ]
  > = [
    ['statusNotStartedOptionId', mapping.statusNotStartedOptionId],
    ['statusInProgressOptionId', mapping.statusInProgressOptionId],
    ['statusDoneOptionId', mapping.statusDoneOptionId],
  ];

  for (const [field, optionId] of statusFields) {
    if (optionId !== null) {
      if (mapping.statusColId === null) {
        return fail(field, `${field} requires statusColId to be mapped.`);
      }
      if (!statusOptionIds.has(optionId)) {
        return fail(field, `Option "${optionId}" does not exist in the mapped status column.`);
      }
    }
  }

  if (
    mapping.statusDoneOptionId !== null &&
    !mapping.doneOptionIds.includes(mapping.statusDoneOptionId)
  ) {
    return fail('statusDoneOptionId', 'statusDoneOptionId must also be listed in doneOptionIds.');
  }

  if (options?.autoStatusRollupEnabled === true) {
    if (mapping.statusColId === null) {
      return fail('statusColId', 'Auto-Status Rollup requires statusColId to be mapped.');
    }
    if (mapping.statusNotStartedOptionId === null) {
      return fail(
        'statusNotStartedOptionId',
        'Auto-Status Rollup requires statusNotStartedOptionId.',
      );
    }
    if (mapping.statusInProgressOptionId === null) {
      return fail(
        'statusInProgressOptionId',
        'Auto-Status Rollup requires statusInProgressOptionId.',
      );
    }
    if (mapping.statusDoneOptionId === null) {
      return fail('statusDoneOptionId', 'Auto-Status Rollup requires statusDoneOptionId.');
    }
  }

  return { ok: true };
}

export function reconcileColumnMapping(
  mapping: ColumnMapping,
  columns: readonly Column[],
  autoStatusRollupEnabled: boolean,
): ReconcileMappingResult {
  const byId = new Map(columns.map((col) => [col.id, col]));
  const next: ColumnMapping = { ...mapping, doneOptionIds: [...mapping.doneOptionIds] };
  const warnings: MappingWarning[] = [];
  let changed = false;

  const clearSlot = (field: MappingSlotKey, columnId: Id): void => {
    next[field] = null;
    changed = true;
    warnings.push({
      code: 'MAPPING_CLEARED',
      message: `${MAPPING_SLOT_LABELS[field]} mapping was cleared because the column was removed or changed type.`,
      columnId,
    });
  };

  if (next.startDateColId !== null && byId.get(next.startDateColId)?.type !== 'DATE') {
    clearSlot('startDateColId', next.startDateColId);
  }
  if (
    next.endDateColId !== null &&
    (byId.get(next.endDateColId)?.type !== 'DATE' || next.endDateColId === next.startDateColId)
  ) {
    clearSlot('endDateColId', next.endDateColId);
  }
  if (next.durationColId !== null && byId.get(next.durationColId)?.type !== 'DURATION') {
    clearSlot('durationColId', next.durationColId);
  }
  if (
    next.percentCompleteColId !== null &&
    !isValidPercentColumn(byId.get(next.percentCompleteColId))
  ) {
    clearSlot('percentCompleteColId', next.percentCompleteColId);
  }
  if (
    next.predecessorColId !== null &&
    byId.get(next.predecessorColId)?.type !== 'PREDECESSOR'
  ) {
    clearSlot('predecessorColId', next.predecessorColId);
  }
  // Enforce DATA_MODEL §4.2 #3: an existing PREDECESSOR column must be mapped.
  const predCol = columns.find((col) => col.type === 'PREDECESSOR');
  if (predCol && next.predecessorColId !== predCol.id) {
    next.predecessorColId = predCol.id;
    changed = true;
  }
  if (next.statusColId !== null && byId.get(next.statusColId)?.type !== 'SINGLE_SELECT') {
    clearSlot('statusColId', next.statusColId);
  }
  if (
    next.kanbanGroupByColId !== null &&
    byId.get(next.kanbanGroupByColId)?.type !== 'SINGLE_SELECT'
  ) {
    clearSlot('kanbanGroupByColId', next.kanbanGroupByColId);
  }

  const statusOptionIds = getSelectOptionIds(
    next.statusColId !== null ? byId.get(next.statusColId) : undefined,
  );
  const kanbanOptionIds = getSelectOptionIds(
    next.kanbanGroupByColId !== null ? byId.get(next.kanbanGroupByColId) : undefined,
  );
  const allowedDoneIds = new Set([...statusOptionIds, ...kanbanOptionIds]);

  const seenDone = new Set<Id>();
  const filteredDone: Id[] = [];
  for (const id of next.doneOptionIds) {
    if (allowedDoneIds.has(id) && !seenDone.has(id)) {
      seenDone.add(id);
      filteredDone.push(id);
    }
  }
  if (
    filteredDone.length !== next.doneOptionIds.length ||
    filteredDone.some((id, idx) => id !== next.doneOptionIds[idx])
  ) {
    next.doneOptionIds = filteredDone;
    changed = true;
  }

  if (next.statusNotStartedOptionId !== null && !statusOptionIds.has(next.statusNotStartedOptionId)) {
    next.statusNotStartedOptionId = null;
    changed = true;
  }
  if (next.statusInProgressOptionId !== null && !statusOptionIds.has(next.statusInProgressOptionId)) {
    next.statusInProgressOptionId = null;
    changed = true;
  }
  if (next.statusDoneOptionId !== null && !statusOptionIds.has(next.statusDoneOptionId)) {
    next.statusDoneOptionId = null;
    changed = true;
  }
  if (
    next.statusDoneOptionId !== null &&
    !next.doneOptionIds.includes(next.statusDoneOptionId)
  ) {
    next.statusDoneOptionId = null;
    changed = true;
  }

  let nextAutoStatus = autoStatusRollupEnabled;
  if (nextAutoStatus && !canEnableStatusRollup(next, columns)) {
    nextAutoStatus = false;
    changed = true;
    warnings.push({
      code: 'STATUS_ROLLUP_DISABLED',
      message:
        'Auto-Status Rollup was disabled because required status column or options are no longer mapped.',
    });
  }

  return {
    mapping: changed ? next : mapping,
    autoStatusRollupEnabled: nextAutoStatus,
    warnings,
    changed,
  };
}

export function resolveStatusRollupConfig(doc: SheetDocument): StatusRollupConfig | null {
  if (!doc.sheet.autoStatusRollupEnabled || !canEnableStatusRollup(doc.viewConfig, doc.columns)) {
    return null;
  }
  return {
    notStartedOptionId: doc.viewConfig.statusNotStartedOptionId!,
    inProgressOptionId: doc.viewConfig.statusInProgressOptionId!,
    doneOptionId: doc.viewConfig.statusDoneOptionId!,
  };
}

export function getFeatureAvailability(doc: SheetDocument): FeatureAvailability {
  const byId = new Map(doc.columns.map((col) => [col.id, col]));
  const startCol =
    doc.viewConfig.startDateColId !== null ? byId.get(doc.viewConfig.startDateColId) : undefined;
  const endCol =
    doc.viewConfig.endDateColId !== null ? byId.get(doc.viewConfig.endDateColId) : undefined;
  const gantt = startCol?.type === 'DATE' && endCol?.type === 'DATE' && startCol.id !== endCol.id;

  const kanbanCol =
    doc.viewConfig.kanbanGroupByColId !== null
      ? byId.get(doc.viewConfig.kanbanGroupByColId)
      : undefined;
  const kanban = kanbanCol?.type === 'SINGLE_SELECT';

  return {
    gantt,
    kanban,
    statusRollup: canEnableStatusRollup(doc.viewConfig, doc.columns),
    criticalPath: gantt,
  };
}

export function getReadOnlyColumnIds(
  rowId: Id,
  doc: SheetDocument,
  result: EngineResult,
): ReadonlySet<Id> {
  const computed = result.rows.get(rowId);
  if (!computed?.isParent) {
    return new Set<Id>();
  }

  const readOnly = new Set<Id>();
  const vc = doc.viewConfig;
  if (vc.startDateColId !== null) readOnly.add(vc.startDateColId);
  if (vc.endDateColId !== null) readOnly.add(vc.endDateColId);
  if (vc.durationColId !== null) readOnly.add(vc.durationColId);
  if (vc.percentCompleteColId !== null) readOnly.add(vc.percentCompleteColId);
  if (vc.predecessorColId !== null) readOnly.add(vc.predecessorColId);
  if (vc.statusColId !== null && resolveStatusRollupConfig(doc) !== null) {
    readOnly.add(vc.statusColId);
  }
  return readOnly;
}
