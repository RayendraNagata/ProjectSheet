import { compareByPosition } from '@/lib/fractional-index';
import {
  getFeatureAvailability,
  isValidPercentColumn,
  validateColumnMapping,
  type MappingSlotKey,
} from './column-mapping';
import type { SheetOp } from './ops';
import type {
  ActiveView,
  Column,
  ColumnMapping,
  GanttZoom,
  Id,
  PercentRollupMode,
  SelectOption,
  SheetDocument,
  SheetSettings,
  ViewState,
  Weekday,
} from './types';

export type SheetSettingsTab = 'scheduling' | 'mapping' | 'kanban';

export const DUE_SOON_MIN = 0;
export const DUE_SOON_MAX = 365;

export const WEEKDAY_OPTIONS: readonly {
  day: Weekday;
  shortLabel: string;
  fullLabel: string;
}[] = [
  { day: 0, shortLabel: 'Sun', fullLabel: 'Sunday' },
  { day: 1, shortLabel: 'Mon', fullLabel: 'Monday' },
  { day: 2, shortLabel: 'Tue', fullLabel: 'Tuesday' },
  { day: 3, shortLabel: 'Wed', fullLabel: 'Wednesday' },
  { day: 4, shortLabel: 'Thu', fullLabel: 'Thursday' },
  { day: 5, shortLabel: 'Fri', fullLabel: 'Friday' },
  { day: 6, shortLabel: 'Sat', fullLabel: 'Saturday' },
];

export interface SheetSettingsDraft {
  workingDaysEnabled: boolean;
  workingWeekdays: Weekday[];
  autoScheduleEnabled: boolean;
  percentRollupMode: PercentRollupMode;
  autoStatusRollupEnabled: boolean;
  dueSoonDaysInput: string;
  startDateColId: Id | null;
  endDateColId: Id | null;
  durationColId: Id | null;
  percentCompleteColId: Id | null;
  statusColId: Id | null;
  kanbanGroupByColId: Id | null;
  doneOptionIds: Id[];
  statusNotStartedOptionId: Id | null;
  statusInProgressOptionId: Id | null;
  statusDoneOptionId: Id | null;
  kanbanAutoCompleteOnDone: boolean;
  kanbanHideParentRows: boolean;
}

export interface SettingsValidationError {
  tab: SheetSettingsTab;
  field: string;
  message: string;
}

export interface DoneOptionGroup {
  columnId: Id;
  columnName: string;
  roleLabel: string;
  options: readonly SelectOption[];
}

export type ViewGatingState =
  | { gated: false; activeView: ActiveView }
  | { gated: true; activeView: 'GANTT' | 'KANBAN'; missingSlots: readonly MappingSlotKey[] };

export type BuildSheetSettingsOpsResult =
  | { ok: true; value: { ops: SheetOp[]; label: string; recordUndo: boolean } }
  | { ok: false; errors: SettingsValidationError[] };

const STRICT_NON_NEGATIVE_INT_REGEX = /^\d+$/;

function normalizeWeekdays(days: readonly Weekday[]): Weekday[] {
  const unique = new Set<Weekday>();
  for (const day of days) {
    unique.add(day);
  }
  return Array.from(unique).sort((a, b) => a - b);
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, idx) => item === b[idx]);
}

function sameIdSet(a: readonly Id[], b: readonly Id[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const setA = new Set(a);
  if (setA.size !== b.length) {
    return false;
  }
  return b.every((id) => setA.has(id));
}

function getSingleSelectOptionIds(columns: readonly Column[], columnId: Id | null): Set<Id> {
  if (columnId === null) {
    return new Set<Id>();
  }
  const col = columns.find((c) => c.id === columnId);
  if (col?.type !== 'SINGLE_SELECT') {
    return new Set<Id>();
  }
  return new Set(col.config.options.map((opt) => opt.id));
}

export function createSheetSettingsDraft(doc: SheetDocument): SheetSettingsDraft {
  const vc = doc.viewConfig;
  return {
    workingDaysEnabled: doc.sheet.workingDaysEnabled,
    workingWeekdays: normalizeWeekdays(doc.sheet.workingWeekdays),
    autoScheduleEnabled: doc.sheet.autoScheduleEnabled,
    percentRollupMode: doc.sheet.percentRollupMode,
    autoStatusRollupEnabled: doc.sheet.autoStatusRollupEnabled,
    dueSoonDaysInput: String(doc.sheet.dueSoonDays),
    startDateColId: vc.startDateColId,
    endDateColId: vc.endDateColId,
    durationColId: vc.durationColId,
    percentCompleteColId: vc.percentCompleteColId,
    statusColId: vc.statusColId,
    kanbanGroupByColId: vc.kanbanGroupByColId,
    doneOptionIds: [...vc.doneOptionIds],
    statusNotStartedOptionId: vc.statusNotStartedOptionId,
    statusInProgressOptionId: vc.statusInProgressOptionId,
    statusDoneOptionId: vc.statusDoneOptionId,
    kanbanAutoCompleteOnDone: vc.kanbanAutoCompleteOnDone,
    kanbanHideParentRows: vc.kanbanHideParentRows,
  };
}

export function parseDueSoonDays(input: string): number | null {
  const trimmed = input.trim();
  if (!STRICT_NON_NEGATIVE_INT_REGEX.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < DUE_SOON_MIN || value > DUE_SOON_MAX) {
    return null;
  }
  return value;
}

export function getEligibleColumnsForSlot(
  columns: readonly Column[],
  slot: MappingSlotKey,
  currentMapping?: Pick<ColumnMapping, 'startDateColId' | 'endDateColId'>,
): Column[] {
  const sorted = [...columns].sort(compareByPosition);
  switch (slot) {
    case 'startDateColId':
      return sorted.filter(
        (col) => col.type === 'DATE' && col.id !== currentMapping?.endDateColId,
      );
    case 'endDateColId':
      return sorted.filter(
        (col) => col.type === 'DATE' && col.id !== currentMapping?.startDateColId,
      );
    case 'durationColId':
      return sorted.filter((col) => col.type === 'DURATION');
    case 'percentCompleteColId':
      return sorted.filter((col) => isValidPercentColumn(col));
    case 'predecessorColId':
      return sorted.filter((col) => col.type === 'PREDECESSOR');
    case 'statusColId':
    case 'kanbanGroupByColId':
      return sorted.filter((col) => col.type === 'SINGLE_SELECT');
    default: {
      const _exhaustive: never = slot;
      return _exhaustive;
    }
  }
}

export function getDoneOptionGroups(
  columns: readonly Column[],
  statusColId: Id | null,
  kanbanGroupByColId: Id | null,
): DoneOptionGroup[] {
  const statusCol =
    statusColId !== null ? columns.find((col) => col.id === statusColId) : undefined;
  const kanbanCol =
    kanbanGroupByColId !== null ? columns.find((col) => col.id === kanbanGroupByColId) : undefined;

  const validStatusCol = statusCol?.type === 'SINGLE_SELECT' ? statusCol : undefined;
  const validKanbanCol = kanbanCol?.type === 'SINGLE_SELECT' ? kanbanCol : undefined;

  if (validStatusCol && validKanbanCol && validStatusCol.id === validKanbanCol.id) {
    return [
      {
        columnId: validStatusCol.id,
        columnName: validStatusCol.name,
        roleLabel: 'Status & Kanban',
        options: validStatusCol.config.options,
      },
    ];
  }

  const groups: DoneOptionGroup[] = [];
  if (validKanbanCol) {
    groups.push({
      columnId: validKanbanCol.id,
      columnName: validKanbanCol.name,
      roleLabel: 'Kanban Group By',
      options: validKanbanCol.config.options,
    });
  }
  if (validStatusCol) {
    groups.push({
      columnId: validStatusCol.id,
      columnName: validStatusCol.name,
      roleLabel: 'Status',
      options: validStatusCol.config.options,
    });
  }
  return groups;
}

export function toggleDraftWorkingWeekday(
  draft: SheetSettingsDraft,
  day: Weekday,
): SheetSettingsDraft {
  const exists = draft.workingWeekdays.includes(day);
  const nextDays = exists
    ? draft.workingWeekdays.filter((d) => d !== day)
    : normalizeWeekdays([...draft.workingWeekdays, day]);
  return { ...draft, workingWeekdays: nextDays };
}

export function updateDraftStatusColumn(
  draft: SheetSettingsDraft,
  nextStatusColId: Id | null,
  columns: readonly Column[],
): SheetSettingsDraft {
  const statusOptionIds = getSingleSelectOptionIds(columns, nextStatusColId);
  const kanbanOptionIds = getSingleSelectOptionIds(columns, draft.kanbanGroupByColId);
  const allowedDoneIds = new Set([...statusOptionIds, ...kanbanOptionIds]);

  return {
    ...draft,
    statusColId: nextStatusColId,
    statusNotStartedOptionId:
      draft.statusNotStartedOptionId !== null && statusOptionIds.has(draft.statusNotStartedOptionId)
        ? draft.statusNotStartedOptionId
        : null,
    statusInProgressOptionId:
      draft.statusInProgressOptionId !== null && statusOptionIds.has(draft.statusInProgressOptionId)
        ? draft.statusInProgressOptionId
        : null,
    statusDoneOptionId:
      draft.statusDoneOptionId !== null && statusOptionIds.has(draft.statusDoneOptionId)
        ? draft.statusDoneOptionId
        : null,
    doneOptionIds: draft.doneOptionIds.filter((id) => allowedDoneIds.has(id)),
  };
}

export function updateDraftKanbanColumn(
  draft: SheetSettingsDraft,
  nextKanbanColId: Id | null,
  columns: readonly Column[],
): SheetSettingsDraft {
  const statusOptionIds = getSingleSelectOptionIds(columns, draft.statusColId);
  const kanbanOptionIds = getSingleSelectOptionIds(columns, nextKanbanColId);
  const allowedDoneIds = new Set([...statusOptionIds, ...kanbanOptionIds]);

  return {
    ...draft,
    kanbanGroupByColId: nextKanbanColId,
    doneOptionIds: draft.doneOptionIds.filter((id) => allowedDoneIds.has(id)),
  };
}

export function updateDraftStatusDoneOption(
  draft: SheetSettingsDraft,
  nextDoneOptionId: Id | null,
): SheetSettingsDraft {
  const nextDoneOptionIds =
    nextDoneOptionId !== null && !draft.doneOptionIds.includes(nextDoneOptionId)
      ? [...draft.doneOptionIds, nextDoneOptionId]
      : draft.doneOptionIds;
  return {
    ...draft,
    statusDoneOptionId: nextDoneOptionId,
    doneOptionIds: nextDoneOptionIds,
  };
}

export function toggleDraftDoneOption(
  draft: SheetSettingsDraft,
  optionId: Id,
): SheetSettingsDraft {
  const exists = draft.doneOptionIds.includes(optionId);
  const nextDoneOptionIds = exists
    ? draft.doneOptionIds.filter((id) => id !== optionId)
    : [...draft.doneOptionIds, optionId];
  return { ...draft, doneOptionIds: nextDoneOptionIds };
}

function buildCandidateMapping(doc: SheetDocument, draft: SheetSettingsDraft): ColumnMapping {
  return {
    primaryColId: doc.viewConfig.primaryColId,
    startDateColId: draft.startDateColId,
    endDateColId: draft.endDateColId,
    durationColId: draft.durationColId,
    percentCompleteColId: draft.percentCompleteColId,
    predecessorColId: doc.viewConfig.predecessorColId,
    statusColId: draft.statusColId,
    kanbanGroupByColId: draft.kanbanGroupByColId,
    doneOptionIds: [...draft.doneOptionIds],
    statusNotStartedOptionId: draft.statusNotStartedOptionId,
    statusInProgressOptionId: draft.statusInProgressOptionId,
    statusDoneOptionId: draft.statusDoneOptionId,
  };
}

export function validateSheetSettingsDraft(
  doc: SheetDocument,
  draft: SheetSettingsDraft,
): { ok: true; dueSoonDays: number } | { ok: false; errors: SettingsValidationError[] } {
  const errors: SettingsValidationError[] = [];

  if (draft.workingDaysEnabled && draft.workingWeekdays.length === 0) {
    errors.push({
      tab: 'scheduling',
      field: 'workingWeekdays',
      message: 'Select at least one working day when Working Days is enabled.',
    });
  }

  const parsedDueSoon = parseDueSoonDays(draft.dueSoonDaysInput);
  if (parsedDueSoon === null) {
    errors.push({
      tab: 'scheduling',
      field: 'dueSoonDays',
      message: `Enter a whole number between ${DUE_SOON_MIN} and ${DUE_SOON_MAX}.`,
    });
  }

  if (draft.startDateColId !== null && draft.startDateColId === draft.endDateColId) {
    errors.push({
      tab: 'mapping',
      field: 'endDateColId',
      message: 'End Date must be a different column from Start Date.',
    });
  }

  const statusOptionIds = getSingleSelectOptionIds(doc.columns, draft.statusColId);
  const statusCol =
    draft.statusColId !== null ? doc.columns.find((col) => col.id === draft.statusColId) : undefined;
  const hasValidStatusCol = statusCol?.type === 'SINGLE_SELECT';

  const statusDoneMissingFromDoneList =
    draft.statusDoneOptionId !== null && !draft.doneOptionIds.includes(draft.statusDoneOptionId);
  if (statusDoneMissingFromDoneList) {
    errors.push({
      tab: 'kanban',
      field: 'doneOptionIds',
      message: 'The Status Rollup Done option must remain selected in Done options.',
    });
  }

  if (draft.autoStatusRollupEnabled) {
    const missingParts: string[] = [];

    if (!hasValidStatusCol) {
      missingParts.push('a Status column');
      errors.push({
        tab: 'mapping',
        field: 'statusColId',
        message: 'Map a Single Select Status column to enable Auto-Status Rollup.',
      });
    } else {
      if (
        draft.statusNotStartedOptionId === null ||
        !statusOptionIds.has(draft.statusNotStartedOptionId)
      ) {
        missingParts.push('Not Started option');
        errors.push({
          tab: 'mapping',
          field: 'statusNotStartedOptionId',
          message: 'Choose a valid Not Started option for Auto-Status Rollup.',
        });
      }
      if (
        draft.statusInProgressOptionId === null ||
        !statusOptionIds.has(draft.statusInProgressOptionId)
      ) {
        missingParts.push('In Progress option');
        errors.push({
          tab: 'mapping',
          field: 'statusInProgressOptionId',
          message: 'Choose a valid In Progress option for Auto-Status Rollup.',
        });
      }
      if (draft.statusDoneOptionId === null || !statusOptionIds.has(draft.statusDoneOptionId)) {
        missingParts.push('Done option');
        errors.push({
          tab: 'mapping',
          field: 'statusDoneOptionId',
          message: 'Choose a valid Done option for Auto-Status Rollup.',
        });
      } else if (statusDoneMissingFromDoneList) {
        missingParts.push('Done option marked in Kanban Done options');
      }
    }

    if (missingParts.length > 0) {
      errors.push({
        tab: 'scheduling',
        field: 'autoStatusRollupEnabled',
        message: `Auto-Status Rollup requires ${missingParts.join(', ')}.`,
      });
    }
  }

  // Final cross-check against canonical mapping validator so dispatch cannot hit INVALID_COLUMN_MAPPING.
  const candidateMapping = buildCandidateMapping(doc, draft);
  const mappingOutcome = validateColumnMapping(candidateMapping, doc.columns, {
    autoStatusRollupEnabled: draft.autoStatusRollupEnabled,
  });
  if (!mappingOutcome.ok) {
    const field = mappingOutcome.field ?? 'mapping';
    const tab: SheetSettingsTab = field === 'doneOptionIds' ? 'kanban' : 'mapping';
    const alreadyReported = errors.some((err) => err.field === field && err.tab === tab);
    if (!alreadyReported) {
      errors.push({ tab, field, message: mappingOutcome.message });
    }
  }

  if (errors.length > 0 || parsedDueSoon === null) {
    return { ok: false, errors };
  }

  return { ok: true, dueSoonDays: parsedDueSoon };
}

export function isSheetSettingsDraftDirty(doc: SheetDocument, draft: SheetSettingsDraft): boolean {
  const sheet = doc.sheet;
  const vc = doc.viewConfig;
  const savedWeekdays = normalizeWeekdays(sheet.workingWeekdays);
  const draftWeekdays = normalizeWeekdays(draft.workingWeekdays);
  const parsedDueSoon = parseDueSoonDays(draft.dueSoonDaysInput);
  const dueSoonChanged =
    parsedDueSoon === null ? draft.dueSoonDaysInput.trim() !== String(sheet.dueSoonDays) : parsedDueSoon !== sheet.dueSoonDays;

  return (
    draft.workingDaysEnabled !== sheet.workingDaysEnabled ||
    !sameStringArray(draftWeekdays.map(String), savedWeekdays.map(String)) ||
    draft.autoScheduleEnabled !== sheet.autoScheduleEnabled ||
    draft.percentRollupMode !== sheet.percentRollupMode ||
    draft.autoStatusRollupEnabled !== sheet.autoStatusRollupEnabled ||
    dueSoonChanged ||
    draft.startDateColId !== vc.startDateColId ||
    draft.endDateColId !== vc.endDateColId ||
    draft.durationColId !== vc.durationColId ||
    draft.percentCompleteColId !== vc.percentCompleteColId ||
    draft.statusColId !== vc.statusColId ||
    draft.kanbanGroupByColId !== vc.kanbanGroupByColId ||
    !sameIdSet(draft.doneOptionIds, vc.doneOptionIds) ||
    draft.statusNotStartedOptionId !== vc.statusNotStartedOptionId ||
    draft.statusInProgressOptionId !== vc.statusInProgressOptionId ||
    draft.statusDoneOptionId !== vc.statusDoneOptionId ||
    draft.kanbanAutoCompleteOnDone !== vc.kanbanAutoCompleteOnDone ||
    draft.kanbanHideParentRows !== vc.kanbanHideParentRows
  );
}

export function buildSheetSettingsOps(
  doc: SheetDocument,
  draft: SheetSettingsDraft,
): BuildSheetSettingsOpsResult {
  const validation = validateSheetSettingsDraft(doc, draft);
  if (!validation.ok) {
    return validation;
  }

  const sheet = doc.sheet;
  const vc = doc.viewConfig;

  const settingsPatch: Partial<SheetSettings> = {};
  if (draft.workingDaysEnabled !== sheet.workingDaysEnabled) {
    settingsPatch.workingDaysEnabled = draft.workingDaysEnabled;
  }
  const savedWeekdays = normalizeWeekdays(sheet.workingWeekdays);
  const draftWeekdays = normalizeWeekdays(draft.workingWeekdays);
  if (!sameStringArray(draftWeekdays.map(String), savedWeekdays.map(String))) {
    settingsPatch.workingWeekdays = draftWeekdays;
  }
  if (draft.autoScheduleEnabled !== sheet.autoScheduleEnabled) {
    settingsPatch.autoScheduleEnabled = draft.autoScheduleEnabled;
  }
  if (draft.percentRollupMode !== sheet.percentRollupMode) {
    settingsPatch.percentRollupMode = draft.percentRollupMode;
  }
  if (draft.autoStatusRollupEnabled !== sheet.autoStatusRollupEnabled) {
    settingsPatch.autoStatusRollupEnabled = draft.autoStatusRollupEnabled;
  }
  if (validation.dueSoonDays !== sheet.dueSoonDays) {
    settingsPatch.dueSoonDays = validation.dueSoonDays;
  }

  const mappingPatch: Partial<ColumnMapping> = {};
  if (draft.startDateColId !== vc.startDateColId) {
    mappingPatch.startDateColId = draft.startDateColId;
  }
  if (draft.endDateColId !== vc.endDateColId) {
    mappingPatch.endDateColId = draft.endDateColId;
  }
  if (draft.durationColId !== vc.durationColId) {
    mappingPatch.durationColId = draft.durationColId;
  }
  if (draft.percentCompleteColId !== vc.percentCompleteColId) {
    mappingPatch.percentCompleteColId = draft.percentCompleteColId;
  }
  if (draft.statusColId !== vc.statusColId) {
    mappingPatch.statusColId = draft.statusColId;
  }
  if (draft.kanbanGroupByColId !== vc.kanbanGroupByColId) {
    mappingPatch.kanbanGroupByColId = draft.kanbanGroupByColId;
  }
  if (!sameIdSet(draft.doneOptionIds, vc.doneOptionIds)) {
    mappingPatch.doneOptionIds = [...draft.doneOptionIds];
  }
  if (draft.statusNotStartedOptionId !== vc.statusNotStartedOptionId) {
    mappingPatch.statusNotStartedOptionId = draft.statusNotStartedOptionId;
  }
  if (draft.statusInProgressOptionId !== vc.statusInProgressOptionId) {
    mappingPatch.statusInProgressOptionId = draft.statusInProgressOptionId;
  }
  if (draft.statusDoneOptionId !== vc.statusDoneOptionId) {
    mappingPatch.statusDoneOptionId = draft.statusDoneOptionId;
  }

  const viewStatePatch: Partial<
    Pick<ViewState, 'kanbanAutoCompleteOnDone' | 'kanbanHideParentRows'>
  > = {};
  if (draft.kanbanAutoCompleteOnDone !== vc.kanbanAutoCompleteOnDone) {
    viewStatePatch.kanbanAutoCompleteOnDone = draft.kanbanAutoCompleteOnDone;
  }
  if (draft.kanbanHideParentRows !== vc.kanbanHideParentRows) {
    viewStatePatch.kanbanHideParentRows = draft.kanbanHideParentRows;
  }

  const hasSettings = Object.keys(settingsPatch).length > 0;
  const hasMapping = Object.keys(mappingPatch).length > 0;
  const hasViewState = Object.keys(viewStatePatch).length > 0;

  if (!hasSettings && !hasMapping && !hasViewState) {
    return {
      ok: true,
      value: { ops: [], label: 'Update sheet settings', recordUndo: false },
    };
  }

  const ops: SheetOp[] = [];
  const disablingStatusRollup =
    sheet.autoStatusRollupEnabled && !draft.autoStatusRollupEnabled;

  // Order ops so intermediate validation in applyOps always sees a coherent
  // (autoStatusRollupEnabled, status mapping) state on both apply and inverse replay.
  if (disablingStatusRollup) {
    if (hasSettings) {
      ops.push({ type: 'sheet.updateSettings', patch: settingsPatch });
    }
    if (hasMapping) {
      ops.push({ type: 'viewConfig.update', patch: mappingPatch });
    }
  } else {
    if (hasMapping) {
      ops.push({ type: 'viewConfig.update', patch: mappingPatch });
    }
    if (hasSettings) {
      ops.push({ type: 'sheet.updateSettings', patch: settingsPatch });
    }
  }

  // Emit ViewState preferences separately from ColumnMapping so undo separation stays strict.
  if (hasViewState) {
    ops.push({ type: 'viewConfig.update', patch: viewStatePatch });
  }

  const label =
    hasSettings && hasMapping
      ? 'Update sheet settings & mapping'
      : hasMapping
        ? 'Update column mapping'
        : hasSettings
          ? 'Update sheet settings'
          : 'Update Kanban preferences';

  return {
    ok: true,
    value: {
      ops,
      label,
      recordUndo: hasSettings || hasMapping,
    },
  };
}

export function buildSetActiveViewOps(doc: SheetDocument, nextView: ActiveView): SheetOp[] {
  if (doc.viewConfig.activeView === nextView) {
    return [];
  }
  return [{ type: 'viewConfig.update', patch: { activeView: nextView } }];
}

export function buildSetGanttZoomOps(doc: SheetDocument, nextZoom: GanttZoom): SheetOp[] {
  if (doc.viewConfig.ganttZoom === nextZoom) {
    return [];
  }
  return [{ type: 'viewConfig.update', patch: { ganttZoom: nextZoom } }];
}

export function buildSetGridPaneWidthOps(doc: SheetDocument, nextWidth: number): SheetOp[] {
  const rounded = Math.round(nextWidth);
  if (!Number.isFinite(rounded) || rounded < 1 || doc.viewConfig.gridPaneWidth === rounded) {
    return [];
  }
  return [{ type: 'viewConfig.update', patch: { gridPaneWidth: rounded } }];
}

export function buildToggleAutoScheduleOps(doc: SheetDocument, enabled: boolean): SheetOp[] {
  if (doc.sheet.autoScheduleEnabled === enabled) {
    return [];
  }
  return [{ type: 'sheet.updateSettings', patch: { autoScheduleEnabled: enabled } }];
}

export function getAutoScheduleToggleLabel(enabled: boolean): string {
  return enabled ? 'Enable Auto-Schedule' : 'Disable Auto-Schedule';
}

export function buildSetShowCriticalPathOps(
  doc: SheetDocument,
  showCriticalPath: boolean,
): SheetOp[] {
  if (doc.viewConfig.showCriticalPath === showCriticalPath) {
    return [];
  }
  return [{ type: 'viewConfig.update', patch: { showCriticalPath } }];
}

export function buildSetShowAlertsOps(doc: SheetDocument, showAlerts: boolean): SheetOp[] {
  if (doc.viewConfig.showAlerts === showAlerts) {
    return [];
  }
  return [{ type: 'viewConfig.update', patch: { showAlerts } }];
}

export function countRescheduledLeafRows(before: SheetDocument, after: SheetDocument): number {
  const startColId = after.viewConfig.startDateColId;
  const endColId = after.viewConfig.endDateColId;
  if (startColId === null && endColId === null) {
    return 0;
  }

  const parentIds = new Set<Id>();
  for (const row of after.rows) {
    if (row.parentId !== null) {
      parentIds.add(row.parentId);
    }
  }

  const beforeById = new Map(before.rows.map((row) => [row.id, row]));
  let count = 0;

  for (const row of after.rows) {
    if (parentIds.has(row.id)) {
      continue;
    }
    const prev = beforeById.get(row.id);
    if (!prev) {
      continue;
    }
    const startChanged = startColId !== null && prev.cells[startColId] !== row.cells[startColId];
    const endChanged = endColId !== null && prev.cells[endColId] !== row.cells[endColId];
    if (startChanged || endChanged) {
      count += 1;
    }
  }

  return count;
}

export function getViewGatingState(doc: SheetDocument): ViewGatingState {
  const activeView = doc.viewConfig.activeView;
  if (activeView === 'GRID') {
    return { gated: false, activeView: 'GRID' };
  }

  const availability = getFeatureAvailability(doc);
  if (activeView === 'GANTT' && !availability.gantt) {
    const byId = new Map(doc.columns.map((col) => [col.id, col]));
    const startCol =
      doc.viewConfig.startDateColId !== null ? byId.get(doc.viewConfig.startDateColId) : undefined;
    const endCol =
      doc.viewConfig.endDateColId !== null ? byId.get(doc.viewConfig.endDateColId) : undefined;
    const missingSlots: MappingSlotKey[] = [];
    if (startCol?.type !== 'DATE') {
      missingSlots.push('startDateColId');
    }
    if (
      endCol?.type !== 'DATE' ||
      (startCol?.type === 'DATE' && endCol.id === startCol.id)
    ) {
      missingSlots.push('endDateColId');
    }
    return {
      gated: true,
      activeView: 'GANTT',
      missingSlots: missingSlots.length > 0 ? missingSlots : ['startDateColId', 'endDateColId'],
    };
  }

  if (activeView === 'KANBAN' && !availability.kanban) {
    return {
      gated: true,
      activeView: 'KANBAN',
      missingSlots: ['kanbanGroupByColId'],
    };
  }

  return { gated: false, activeView };
}
