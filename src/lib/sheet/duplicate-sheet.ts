import { addDays, isValidIsoDate, shiftSchedule } from '@/engine';
import type { Condition, ConditionValue } from './conditions';
import { recalculateDocument, toEngineInput } from './engine-adapter';
import type { OpsOutcome } from './ops';
import type {
  Column,
  ColumnConfig,
  ConditionalRule,
  Dependency,
  Id,
  IsoDate,
  Row,
  RowCells,
  SavedFilter,
  Sheet,
  SheetBundle,
  SheetDocument,
  ViewConfig,
} from './types';

export interface DuplicateSheetOptions {
  name: string;
  folderId: Id | null;
  includeRows: boolean;
  newStartDate: IsoDate | null;
  workspaceId?: Id;
  position?: string;
  now?: number;
  createId?: () => Id;
}

const SHEET_NAME_MAX = 120;

function cloneColumnConfig(
  col: Column,
  createId: () => Id,
  optionIdMap: Map<Id, Id>,
): ColumnConfig {
  switch (col.type) {
    case 'SINGLE_SELECT':
    case 'MULTI_SELECT': {
      const options = col.config.options.map((opt) => {
        const newId = createId();
        optionIdMap.set(opt.id, newId);
        return { id: newId, label: opt.label, color: opt.color };
      });
      return { options };
    }
    case 'NUMBER':
      return { ...col.config };
    case 'TEXT':
    case 'CHECKBOX':
    case 'URL':
    case 'DATE':
    case 'DURATION':
    case 'PREDECESSOR':
    case 'PROGRESS':
      return {};
    default: {
      const _exhaustive: never = col;
      return _exhaustive;
    }
  }
}

function isOptionArrayOperator(col: Column, operator: Condition['operator']): boolean {
  return (
    (col.type === 'SINGLE_SELECT' &&
      (operator === 'IS_ANY_OF' || operator === 'IS_NONE_OF')) ||
    (col.type === 'MULTI_SELECT' &&
      (operator === 'HAS_ANY_OF' || operator === 'HAS_ALL_OF' || operator === 'HAS_NONE_OF'))
  );
}

function remapCondition(
  condition: Condition,
  sourceColByOldId: ReadonlyMap<Id, Column>,
  colIdMap: ReadonlyMap<Id, Id>,
  optionIdMap: ReadonlyMap<Id, Id>,
): Condition | null {
  const newColId = colIdMap.get(condition.columnId);
  const srcCol = sourceColByOldId.get(condition.columnId);
  if (!newColId || !srcCol) {
    return null;
  }

  let value: ConditionValue = condition.value;
  if (Array.isArray(condition.value)) {
    if (isOptionArrayOperator(srcCol, condition.operator)) {
      const remapped: string[] = [];
      for (const oldOptId of condition.value) {
        const nextOptId = optionIdMap.get(oldOptId);
        if (nextOptId !== undefined) {
          remapped.push(nextOptId);
        }
      }
      value = remapped;
    } else {
      value = [...condition.value];
    }
  }

  return { columnId: newColId, operator: condition.operator, value };
}

function remapOptionIds(ids: readonly Id[], optionIdMap: ReadonlyMap<Id, Id>): Id[] {
  const result: Id[] = [];
  for (const oldId of ids) {
    const newId = optionIdMap.get(oldId);
    if (newId !== undefined) {
      result.push(newId);
    }
  }
  return result;
}

function remapColId(colId: Id | null, colIdMap: ReadonlyMap<Id, Id>): Id | null {
  return colId !== null ? (colIdMap.get(colId) ?? null) : null;
}

function remapOptId(optId: Id | null, optionIdMap: ReadonlyMap<Id, Id>): Id | null {
  return optId !== null ? (optionIdMap.get(optId) ?? null) : null;
}

function invalidDateOutcome(message: string): OpsOutcome<never> {
  return { ok: false, error: { code: 'INVALID_DATE', message } };
}

export function buildDuplicatedSheetBundle(
  source: SheetBundle,
  options: DuplicateSheetOptions,
): OpsOutcome<SheetBundle> {
  const trimmedName = options.name.trim();
  if (trimmedName.length === 0 || trimmedName.length > SHEET_NAME_MAX) {
    return {
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: `Sheet name must be between 1 and ${SHEET_NAME_MAX} characters.`,
      },
    };
  }

  if (options.includeRows && options.newStartDate !== null && !isValidIsoDate(options.newStartDate)) {
    return invalidDateOutcome(
      `Invalid start date "${options.newStartDate}". Expected YYYY-MM-DD between 1900 and 2199.`,
    );
  }

  const createId = options.createId ?? (() => crypto.randomUUID());
  const now = options.now ?? Date.now();
  const newSheetId = createId();
  const workspaceId = options.workspaceId ?? source.sheet.workspaceId;
  const position = options.position ?? source.sheet.position;

  // 1. Remap columns and select options
  const colIdMap = new Map<Id, Id>();
  const optionIdMap = new Map<Id, Id>();
  const sourceColByOldId = new Map<Id, Column>();

  const columns: Column[] = source.columns.map((col) => {
    const newColId = createId();
    colIdMap.set(col.id, newColId);
    sourceColByOldId.set(col.id, col);
    return {
      id: newColId,
      sheetId: newSheetId,
      name: col.name,
      type: col.type,
      config: cloneColumnConfig(col, createId, optionIdMap),
      position: col.position,
      width: col.width,
      hidden: col.hidden,
      createdAt: now,
      updatedAt: now,
    } as Column;
  });

  const newPrimaryColId = colIdMap.get(source.viewConfig.primaryColId);
  if (!newPrimaryColId) {
    return {
      ok: false,
      error: {
        code: 'INVALID_COLUMN_MAPPING',
        message: 'Source sheet is missing a valid primary column.',
      },
    };
  }

  // 2. Remap saved filters
  const filterIdMap = new Map<Id, Id>();
  const savedFilters: SavedFilter[] = source.savedFilters.map((filter) => {
    const newFilterId = createId();
    filterIdMap.set(filter.id, newFilterId);

    const conditions: Condition[] = [];
    for (const cond of filter.definition.conditions) {
      const remapped = remapCondition(cond, sourceColByOldId, colIdMap, optionIdMap);
      if (remapped !== null) {
        conditions.push(remapped);
      }
    }

    const sort = filter.definition.sort.flatMap((s) => {
      const nextColId = colIdMap.get(s.columnId);
      return nextColId ? [{ columnId: nextColId, direction: s.direction }] : [];
    });

    return {
      id: newFilterId,
      sheetId: newSheetId,
      name: filter.name,
      position: filter.position,
      definition: {
        search: filter.definition.search,
        match: filter.definition.match,
        conditions,
        sort,
      },
      createdAt: now,
      updatedAt: now,
    };
  });

  // 3. Remap conditional formatting rules
  const conditionalRules: ConditionalRule[] = [];
  for (const rule of source.conditionalRules) {
    const condition = remapCondition(rule.condition, sourceColByOldId, colIdMap, optionIdMap);
    if (condition === null) {
      continue;
    }
    const targetColumnId = remapColId(rule.targetColumnId, colIdMap);
    if (rule.target === 'CELL' && targetColumnId === null) {
      continue;
    }
    conditionalRules.push({
      id: createId(),
      sheetId: newSheetId,
      position: rule.position,
      enabled: rule.enabled,
      condition,
      target: rule.target,
      targetColumnId,
      style: { ...rule.style },
      createdAt: now,
      updatedAt: now,
    });
  }

  // 4. Clone sheet settings & remap ViewConfig
  const sheet: Sheet = {
    id: newSheetId,
    workspaceId,
    folderId: options.folderId,
    name: trimmedName,
    position,
    version: 0,
    workingDaysEnabled: source.sheet.workingDaysEnabled,
    workingWeekdays: [...source.sheet.workingWeekdays],
    autoScheduleEnabled: source.sheet.autoScheduleEnabled,
    percentRollupMode: source.sheet.percentRollupMode,
    autoStatusRollupEnabled: source.sheet.autoStatusRollupEnabled,
    dueSoonDays: source.sheet.dueSoonDays,
    createdAt: now,
    updatedAt: now,
  };

  const viewConfig: ViewConfig = {
    sheetId: newSheetId,
    primaryColId: newPrimaryColId,
    startDateColId: remapColId(source.viewConfig.startDateColId, colIdMap),
    endDateColId: remapColId(source.viewConfig.endDateColId, colIdMap),
    durationColId: remapColId(source.viewConfig.durationColId, colIdMap),
    percentCompleteColId: remapColId(source.viewConfig.percentCompleteColId, colIdMap),
    predecessorColId: remapColId(source.viewConfig.predecessorColId, colIdMap),
    statusColId: remapColId(source.viewConfig.statusColId, colIdMap),
    kanbanGroupByColId: remapColId(source.viewConfig.kanbanGroupByColId, colIdMap),
    doneOptionIds: remapOptionIds(source.viewConfig.doneOptionIds, optionIdMap),
    statusNotStartedOptionId: remapOptId(source.viewConfig.statusNotStartedOptionId, optionIdMap),
    statusInProgressOptionId: remapOptId(source.viewConfig.statusInProgressOptionId, optionIdMap),
    statusDoneOptionId: remapOptId(source.viewConfig.statusDoneOptionId, optionIdMap),
    activeView: source.viewConfig.activeView,
    ganttZoom: source.viewConfig.ganttZoom,
    showCriticalPath: source.viewConfig.showCriticalPath,
    showAlerts: source.viewConfig.showAlerts,
    kanbanAutoCompleteOnDone: source.viewConfig.kanbanAutoCompleteOnDone,
    kanbanHideParentRows: source.viewConfig.kanbanHideParentRows,
    gridPaneWidth: source.viewConfig.gridPaneWidth,
    activeSavedFilterId:
      source.viewConfig.activeSavedFilterId !== null
        ? (filterIdMap.get(source.viewConfig.activeSavedFilterId) ?? null)
        : null,
    updatedAt: now,
  };

  if (!options.includeRows) {
    return {
      ok: true,
      value: {
        sheet,
        viewConfig,
        columns,
        rows: [],
        dependencies: [],
        savedFilters,
        conditionalRules,
      },
    };
  }

  // 5. Remap rows & dependencies
  const rowIdMap = new Map<Id, Id>();
  for (const row of source.rows) {
    rowIdMap.set(row.id, createId());
  }

  const rows: Row[] = source.rows.map((row) => {
    const newRowId = rowIdMap.get(row.id)!;
    const cells: RowCells = {};

    for (const [oldColId, val] of Object.entries(row.cells)) {
      const newColId = colIdMap.get(oldColId);
      const srcCol = sourceColByOldId.get(oldColId);
      if (!newColId || !srcCol) {
        continue;
      }

      if (srcCol.type === 'SINGLE_SELECT') {
        if (typeof val === 'string') {
          const nextOptId = optionIdMap.get(val);
          if (nextOptId !== undefined) {
            cells[newColId] = nextOptId;
          }
        }
      } else if (srcCol.type === 'MULTI_SELECT') {
        if (Array.isArray(val)) {
          const nextOptIds = remapOptionIds(val, optionIdMap);
          if (nextOptIds.length > 0) {
            cells[newColId] = nextOptIds;
          }
        }
      } else {
        cells[newColId] = Array.isArray(val) ? [...val] : val;
      }
    }

    return {
      id: newRowId,
      sheetId: newSheetId,
      parentId: row.parentId !== null ? (rowIdMap.get(row.parentId) ?? null) : null,
      position: row.position,
      cells,
      notes: row.notes,
      links: row.links.map((link) => ({ id: createId(), url: link.url, label: link.label })),
      collapsed: row.collapsed,
      createdAt: now,
      updatedAt: now,
    };
  });

  const dependencies: Dependency[] = [];
  for (const dep of source.dependencies) {
    const predecessorRowId = rowIdMap.get(dep.predecessorRowId);
    const successorRowId = rowIdMap.get(dep.successorRowId);
    if (!predecessorRowId || !successorRowId) {
      continue;
    }
    dependencies.push({
      id: createId(),
      sheetId: newSheetId,
      predecessorRowId,
      successorRowId,
      type: dep.type,
      lagDays: dep.lagDays,
      createdAt: now,
    });
  }

  // When no new start date is requested, return cloned rows/cells verbatim without shifting.
  if (options.newStartDate === null) {
    return {
      ok: true,
      value: {
        sheet,
        viewConfig,
        columns,
        rows,
        dependencies,
        savedFilters,
        conditionalRules,
      },
    };
  }

  // 6. Shift schedule dates and all other DATE columns by the same calendar offset
  const clonedDoc: SheetDocument = { sheet, viewConfig, columns, rows, dependencies };
  const engineInput = toEngineInput(clonedDoc);

  let shiftResult: ReturnType<typeof shiftSchedule>;
  try {
    shiftResult = shiftSchedule(
      engineInput.rows,
      options.newStartDate,
      engineInput.options.calendar,
    );
  } catch (err) {
    return invalidDateOutcome(
      err instanceof Error
        ? err.message
        : 'Shifted schedule dates fall outside the supported range 1900–2199.',
    );
  }

  const shiftedByRowId = new Map(shiftResult.rows.map((r) => [r.id, r]));
  const parentIds = new Set<Id>();
  for (const row of rows) {
    if (row.parentId !== null) {
      parentIds.add(row.parentId);
    }
  }
  const otherDateColIds = columns
    .filter(
      (col) =>
        col.type === 'DATE' &&
        col.id !== viewConfig.startDateColId &&
        col.id !== viewConfig.endDateColId,
    )
    .map((col) => col.id);

  const shiftedRows: Row[] = [];
  for (const row of rows) {
    const cells: RowCells = { ...row.cells };

    if (!parentIds.has(row.id)) {
      const shifted = shiftedByRowId.get(row.id);
      if (viewConfig.startDateColId !== null) {
        if (shifted?.start !== null && shifted?.start !== undefined) {
          if (!isValidIsoDate(shifted.start)) {
            return invalidDateOutcome(
              `Shifted start date "${shifted.start}" falls outside the supported range 1900–2199.`,
            );
          }
          cells[viewConfig.startDateColId] = shifted.start;
        } else {
          delete cells[viewConfig.startDateColId];
        }
      }
      if (viewConfig.endDateColId !== null) {
        if (shifted?.end !== null && shifted?.end !== undefined) {
          if (!isValidIsoDate(shifted.end)) {
            return invalidDateOutcome(
              `Shifted end date "${shifted.end}" falls outside the supported range 1900–2199.`,
            );
          }
          cells[viewConfig.endDateColId] = shifted.end;
        } else {
          delete cells[viewConfig.endDateColId];
        }
      }
    }

    if (shiftResult.offsetDays !== 0) {
      for (const dateColId of otherDateColIds) {
        const raw = cells[dateColId];
        if (typeof raw === 'string' && isValidIsoDate(raw)) {
          let nextDate: IsoDate;
          try {
            nextDate = addDays(raw, shiftResult.offsetDays);
          } catch (err) {
            return invalidDateOutcome(
              err instanceof Error
                ? err.message
                : 'Shifted date falls outside the supported range 1900–2199.',
            );
          }
          if (!isValidIsoDate(nextDate)) {
            return invalidDateOutcome(
              `Shifted date "${nextDate}" falls outside the supported range 1900–2199.`,
            );
          }
          cells[dateColId] = nextDate;
        }
      }
    }

    shiftedRows.push({ ...row, cells });
  }

  const rec = recalculateDocument({ ...clonedDoc, rows: shiftedRows });
  if (!rec.ok) {
    return {
      ok: false,
      error: {
        code: rec.error.code,
        message: rec.error.message,
        ...(rec.error.rowIds !== undefined ? { details: { rowIds: rec.error.rowIds } } : {}),
      },
    };
  }

  return {
    ok: true,
    value: {
      ...rec.value.doc,
      savedFilters,
      conditionalRules,
    },
  };
}
