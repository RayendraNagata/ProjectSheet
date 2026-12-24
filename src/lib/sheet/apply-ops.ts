import {
  buildTree,
  computeLagAdjustment,
  isScheduleConsistent,
  isValidIsoDate,
  recalculate,
  syncScheduleFields,
  validateDependencySet,
  validateHierarchyMove,
  type EngineResult,
  type EngineRow,
  type EngineWarning,
  type IsoDate,
  type PredecessorSpec,
  type ScheduleEdit,
  type ScheduleFields,
  type WorkingCalendar,
} from '@/engine';
import { compareByPosition, needsRebalance, rebalance } from '@/lib/fractional-index';
import { isValidCellUrl, normalizeCellValue } from './cell-values';
import {
  reconcileColumnMapping,
  resolveStatusRollupConfig,
  validateColumnMapping,
} from './column-mapping';
import { recalculateDocument, toEngineInput } from './engine-adapter';
import type {
  DomainErrorCode,
  OpsOutcome,
  SheetOp,
  SheetWarning,
} from './ops';
import { planColumnTypeConversion } from './type-conversion';
import {
  COLOR_TOKENS,
  type CellValue,
  type Column,
  type ColumnConfig,
  type ColumnType,
  type Dependency,
  type Id,
  type Row,
  type RowCells,
  type RowLink,
  type Sheet,
  type SheetDocument,
  type ViewConfig,
  type Weekday,
} from './types';

export interface ApplyOpsOptions {
  now?: number;
  createOptionId?: () => Id;
  createDependencyId?: () => Id;
}

const COLUMN_NAME_MIN = 1;
const COLUMN_NAME_MAX = 100;
const COLUMN_WIDTH_MIN = 48;
const COLUMN_WIDTH_MAX = 1200;
const ROW_NOTES_MAX = 100_000;
const ROW_LINKS_MAX = 50;
const ROW_LINK_LABEL_MAX = 200;
const DUE_SOON_MIN = 0;
const DUE_SOON_MAX = 365;
const LAG_MIN = -3650;
const LAG_MAX = 3650;
const DURATION_MAX = 9999;

function validateWorkingCalendar(calendar: WorkingCalendar): OpsOutcome<void> {
  if (!calendar.enabled) {
    return { ok: true, value: undefined };
  }
  if (calendar.workingWeekdays.length === 0) {
    return fail('INVALID_CALENDAR', 'Select at least one working weekday when Working Days is enabled.');
  }
  const seen = new Set<number>();
  for (const day of calendar.workingWeekdays) {
    if (!Number.isInteger(day) || day < 0 || day > 6 || seen.has(day)) {
      return fail('INVALID_CALENDAR', 'Working weekdays must be unique days from Sunday (0) to Saturday (6).');
    }
    seen.add(day);
  }
  return { ok: true, value: undefined };
}

function fail(code: DomainErrorCode, message: string, details?: unknown): OpsOutcome<never> {
  return { ok: false, error: details === undefined ? { code, message } : { code, message, details } };
}

function isParentInDoc(rows: readonly Row[], rowId: Id): boolean {
  return rows.some((row) => row.parentId === rowId);
}

function isReadOnlyParentCell(doc: SheetDocument, rowId: Id, columnId: Id): boolean {
  if (!isParentInDoc(doc.rows, rowId)) {
    return false;
  }
  const vc = doc.viewConfig;
  if (
    columnId === vc.startDateColId ||
    columnId === vc.endDateColId ||
    columnId === vc.durationColId ||
    columnId === vc.percentCompleteColId ||
    columnId === vc.predecessorColId
  ) {
    return true;
  }
  return columnId === vc.statusColId && resolveStatusRollupConfig(doc) !== null;
}

function validateNotes(notes: string): OpsOutcome<void> {
  if (notes.length > ROW_NOTES_MAX) {
    return fail('VALIDATION_ERROR', `Row notes must be at most ${ROW_NOTES_MAX} characters.`);
  }
  return { ok: true, value: undefined };
}

function validateLinks(links: readonly RowLink[]): OpsOutcome<void> {
  if (links.length > ROW_LINKS_MAX) {
    return fail('VALIDATION_ERROR', `A row can have at most ${ROW_LINKS_MAX} reference links.`);
  }
  for (const link of links) {
    if (link.id.length === 0) {
      return fail('VALIDATION_ERROR', 'Link id must be non-empty.');
    }
    if (!isValidCellUrl(link.url)) {
      return fail(
        'VALIDATION_ERROR',
        `Invalid link URL "${link.url}". Only http:, https:, and mailto: are allowed.`,
      );
    }
    if (link.label.length > ROW_LINK_LABEL_MAX) {
      return fail('VALIDATION_ERROR', `Link label must be at most ${ROW_LINK_LABEL_MAX} characters.`);
    }
  }
  return { ok: true, value: undefined };
}

function validateColumnName(
  name: string,
  columns: readonly Column[],
  excludeColId?: Id,
): OpsOutcome<void> {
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
  return { ok: true, value: undefined };
}

function validateColumnWidth(width: number): OpsOutcome<void> {
  if (!Number.isInteger(width) || width < COLUMN_WIDTH_MIN || width > COLUMN_WIDTH_MAX) {
    return fail(
      'VALIDATION_ERROR',
      `Column width must be an integer between ${COLUMN_WIDTH_MIN} and ${COLUMN_WIDTH_MAX} px.`,
    );
  }
  return { ok: true, value: undefined };
}

function validateColumnConfig(
  type: ColumnType,
  config: ColumnConfig,
  columns: readonly Column[],
  excludeColId?: Id,
): OpsOutcome<void> {
  if (type === 'NUMBER') {
    if (!('format' in config) || !('decimals' in config) || !('currencyCode' in config)) {
      return fail('VALIDATION_ERROR', 'NUMBER column config requires format, decimals, and currencyCode.');
    }
    if (!Number.isInteger(config.decimals) || config.decimals < 0 || config.decimals > 6) {
      return fail('VALIDATION_ERROR', 'NUMBER decimals must be an integer between 0 and 6.');
    }
    return { ok: true, value: undefined };
  }

  if (type === 'SINGLE_SELECT' || type === 'MULTI_SELECT') {
    if (!('options' in config) || !Array.isArray(config.options)) {
      return fail('VALIDATION_ERROR', `${type} column config requires an options array.`);
    }
    const otherIds = new Set<Id>();
    for (const col of columns) {
      if (col.id !== excludeColId && (col.type === 'SINGLE_SELECT' || col.type === 'MULTI_SELECT')) {
        for (const opt of col.config.options) {
          otherIds.add(opt.id);
        }
      }
    }
    const localIds = new Set<Id>();
    for (const opt of config.options) {
      if (opt.id.length === 0 || opt.label.trim().length === 0) {
        return fail('VALIDATION_ERROR', 'Select options must have non-empty id and label.');
      }
      if (!(COLOR_TOKENS as readonly string[]).includes(opt.color)) {
        return fail('VALIDATION_ERROR', `Invalid color token "${opt.color}".`);
      }
      if (localIds.has(opt.id) || otherIds.has(opt.id)) {
        return fail('VALIDATION_ERROR', `Select option ID "${opt.id}" must be unique within the sheet.`);
      }
      localIds.add(opt.id);
    }
  }

  return { ok: true, value: undefined };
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

function rebalanceRowGroup(rows: readonly Row[], parentId: Id | null, now: number): Row[] {
  const siblings = rows.filter((row) => row.parentId === parentId).sort(compareByPosition);
  if (siblings.length === 0) {
    return rows as Row[];
  }
  const keys = rebalance(siblings.length);
  const newPosById = new Map<Id, string>();
  for (let i = 0; i < siblings.length; i++) {
    const sib = siblings[i]!;
    const key = keys[i]!;
    if (sib.position !== key) {
      newPosById.set(sib.id, key);
    }
  }
  if (newPosById.size === 0) {
    return rows as Row[];
  }
  return rows.map((row) => {
    const pos = newPosById.get(row.id);
    return pos !== undefined ? { ...row, position: pos, updatedAt: now } : row;
  });
}

function rebalanceColumns(columns: readonly Column[], now: number): Column[] {
  const sorted = [...columns].sort(compareByPosition);
  const keys = rebalance(sorted.length);
  const newPosById = new Map<Id, string>();
  for (let i = 0; i < sorted.length; i++) {
    const col = sorted[i]!;
    const key = keys[i]!;
    if (col.position !== key) {
      newPosById.set(col.id, key);
    }
  }
  if (newPosById.size === 0) {
    return columns as Column[];
  }
  return columns.map((col) => {
    const pos = newPosById.get(col.id);
    return pos !== undefined ? { ...col, position: pos, updatedAt: now } : col;
  });
}

function readScheduleFromCells(cells: RowCells, vc: ViewConfig): ScheduleFields {
  const rawStart = vc.startDateColId !== null ? cells[vc.startDateColId] : undefined;
  const rawEnd = vc.endDateColId !== null ? cells[vc.endDateColId] : undefined;
  const rawDur = vc.durationColId !== null ? cells[vc.durationColId] : undefined;
  return {
    start: typeof rawStart === 'string' ? rawStart : null,
    end: typeof rawEnd === 'string' ? rawEnd : null,
    duration: typeof rawDur === 'number' ? rawDur : null,
  };
}

function writeScheduleToCells(
  current: RowCells,
  vc: ViewConfig,
  schedule: ScheduleFields,
): RowCells {
  let cells = current;
  let cloned = false;

  const setOrDelete = (colId: Id | null, value: CellValue | null): void => {
    if (colId === null) {
      return;
    }
    if (value === null) {
      if (colId in cells) {
        if (!cloned) {
          cells = { ...cells };
          cloned = true;
        }
        delete cells[colId];
      }
      return;
    }
    if (cells[colId] !== value) {
      if (!cloned) {
        cells = { ...cells };
        cloned = true;
      }
      cells[colId] = value;
    }
  };

  setOrDelete(vc.startDateColId, schedule.start);
  setOrDelete(vc.endDateColId, schedule.end);
  setOrDelete(vc.durationColId, schedule.duration);
  return cells;
}

function applyLagAdjustmentIfNeeded(
  doc: SheetDocument,
  rowId: Id,
  newStart: IsoDate | null,
  prevStart: IsoDate | null,
): Dependency[] {
  if (newStart === null || newStart === prevStart || !doc.sheet.autoScheduleEnabled) {
    return doc.dependencies;
  }
  if (!doc.dependencies.some((dep) => dep.successorRowId === rowId)) {
    return doc.dependencies;
  }
  const preInput = toEngineInput(doc);
  const preRec = recalculate(preInput);
  if (!preRec.ok) {
    return doc.dependencies;
  }
  const adjusted = computeLagAdjustment(preInput, preRec.value, rowId, newStart);
  const lagById = new Map(adjusted.map((dep) => [dep.id, dep.lagDays]));
  let changed = false;
  const nextDeps = doc.dependencies.map((dep) => {
    const nextLag = lagById.get(dep.id);
    if (nextLag !== undefined && nextLag !== dep.lagDays) {
      changed = true;
      return { ...dep, lagDays: nextLag };
    }
    return dep;
  });
  return changed ? nextDeps : doc.dependencies;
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

function reconcileAndApply(
  doc: SheetDocument,
  nextColumns: Column[],
  nextViewConfig: ViewConfig,
  nextSheet: Sheet,
  now: number,
  warnings: SheetWarning[],
): { sheet: Sheet; viewConfig: ViewConfig } {
  const rec = reconcileColumnMapping(nextViewConfig, nextColumns, nextSheet.autoStatusRollupEnabled);
  for (const w of rec.warnings) {
    warnings.push({
      code: w.code,
      message: w.message,
      ...(w.columnId !== undefined ? { columnId: w.columnId } : {}),
    });
  }
  if (!rec.changed) {
    return { sheet: nextSheet, viewConfig: nextViewConfig };
  }
  return {
    sheet:
      rec.autoStatusRollupEnabled !== nextSheet.autoStatusRollupEnabled
        ? { ...nextSheet, autoStatusRollupEnabled: rec.autoStatusRollupEnabled, updatedAt: now }
        : nextSheet,
    viewConfig: { ...nextViewConfig, ...rec.mapping, updatedAt: now },
  };
}

export function formatEngineWarning(warning: EngineWarning): SheetWarning {
  switch (warning.code) {
    case 'DEPENDENCY_ON_PARENT_IGNORED':
      return {
        code: warning.code,
        rowId: warning.rowId,
        message: 'Dependency on a parent row was ignored while it has child rows.',
      };
    case 'PREDECESSOR_WITHOUT_END':
      return {
        code: warning.code,
        rowId: warning.rowId,
        message: 'Predecessor has no end date; scheduling constraint was skipped.',
      };
    case 'END_ADJUSTED':
      return {
        code: warning.code,
        rowId: warning.rowId,
        message: 'End date was adjusted to stay on or after start date.',
      };
    default: {
      const _exhaustive: never = warning.code;
      return _exhaustive;
    }
  }
}

function applySingleOp(
  doc: SheetDocument,
  op: SheetOp,
  now: number,
  createOptionId: () => Id,
  createDependencyId: () => Id,
  warnings: SheetWarning[],
): OpsOutcome<SheetDocument> {
  switch (op.type) {
    case 'cell.set': {
      const rowIdx = doc.rows.findIndex((r) => r.id === op.rowId);
      if (rowIdx === -1) {
        return fail('NOT_FOUND', `Row "${op.rowId}" not found.`);
      }
      const row = doc.rows[rowIdx]!;
      const col = doc.columns.find((c) => c.id === op.columnId);
      if (!col) {
        return fail('NOT_FOUND', `Column "${op.columnId}" not found.`);
      }
      if (col.type === 'PREDECESSOR') {
        return fail(
          'INVALID_CELL_VALUE',
          'Edit predecessors using the Predecessors cell editor, Gantt connectors, or Row Detail Drawer.',
        );
      }
      if (isReadOnlyParentCell(doc, op.rowId, op.columnId)) {
        return fail('READ_ONLY_CELL', 'Derived cells on parent rows cannot be edited directly.');
      }

      const normalized = normalizeCellValue(op.value, col);
      if (!normalized.ok) {
        return fail(normalized.code, normalized.message);
      }

      const vc = doc.viewConfig;
      const scheduleField: ScheduleEdit['field'] | null =
        op.columnId === vc.startDateColId
          ? 'start'
          : op.columnId === vc.endDateColId
            ? 'end'
            : op.columnId === vc.durationColId
              ? 'duration'
              : null;

      if (scheduleField !== null) {
        const calendar = {
          enabled: doc.sheet.workingDaysEnabled,
          workingWeekdays: doc.sheet.workingWeekdays,
        };
        const current = readScheduleFromCells(row.cells, vc);
        const edit: ScheduleEdit =
          scheduleField === 'duration'
            ? {
                field: 'duration',
                value: typeof normalized.value === 'number' ? normalized.value : null,
              }
            : {
                field: scheduleField,
                value: typeof normalized.value === 'string' ? normalized.value : null,
              };
        const synced = syncScheduleFields(current, edit, calendar);
        if (!synced.ok) {
          return fail(synced.error.code, synced.error.message, synced.error.rowIds);
        }

        const nextDeps = applyLagAdjustmentIfNeeded(doc, op.rowId, synced.value.start, current.start);
        const nextCells = writeScheduleToCells(row.cells, vc, synced.value);
        const nextRows = [...doc.rows];
        nextRows[rowIdx] = { ...row, cells: nextCells, updatedAt: now };
        return {
          ok: true,
          value: { ...doc, rows: nextRows, dependencies: nextDeps },
        };
      }

      const nextCells = { ...row.cells };
      if (normalized.value === undefined) {
        delete nextCells[op.columnId];
      } else {
        nextCells[op.columnId] = normalized.value;
      }
      const nextRows = [...doc.rows];
      nextRows[rowIdx] = { ...row, cells: nextCells, updatedAt: now };
      return { ok: true, value: { ...doc, rows: nextRows } };
    }

    case 'row.setSchedule': {
      const rowIdx = doc.rows.findIndex((r) => r.id === op.rowId);
      if (rowIdx === -1) {
        return fail('NOT_FOUND', `Row "${op.rowId}" not found.`);
      }
      if (isParentInDoc(doc.rows, op.rowId)) {
        return fail('READ_ONLY_CELL', 'Schedule of parent rows is rolled up and read-only.');
      }

      const calendar = {
        enabled: doc.sheet.workingDaysEnabled,
        workingWeekdays: doc.sheet.workingWeekdays,
      };
      const calCheck = validateWorkingCalendar(calendar);
      if (!calCheck.ok) {
        return calCheck;
      }
      if (op.start !== null && !isValidIsoDate(op.start)) {
        return fail('INVALID_DATE', `Invalid start date "${op.start}".`);
      }
      if (op.end !== null && !isValidIsoDate(op.end)) {
        return fail('INVALID_DATE', `Invalid end date "${op.end}".`);
      }
      if (
        op.duration !== null &&
        (!Number.isInteger(op.duration) || op.duration < 0 || op.duration > DURATION_MAX)
      ) {
        return fail('INVALID_DURATION', `Duration must be an integer 0–${DURATION_MAX}.`);
      }
      if (op.start !== null && op.end !== null && op.end < op.start) {
        return fail('END_BEFORE_START', `End date "${op.end}" cannot be before "${op.start}".`);
      }
      const triple: ScheduleFields = { start: op.start, end: op.end, duration: op.duration };
      if (!isScheduleConsistent(triple, calendar)) {
        return fail('VALIDATION_ERROR', 'Schedule fields (start, end, duration) are inconsistent.');
      }

      const row = doc.rows[rowIdx]!;
      const prev = readScheduleFromCells(row.cells, doc.viewConfig);
      const nextDeps = applyLagAdjustmentIfNeeded(doc, op.rowId, op.start, prev.start);
      const nextCells = writeScheduleToCells(row.cells, doc.viewConfig, triple);
      const nextRows = [...doc.rows];
      nextRows[rowIdx] = { ...row, cells: nextCells, updatedAt: now };
      return {
        ok: true,
        value: { ...doc, rows: nextRows, dependencies: nextDeps },
      };
    }

    case 'rows.insert': {
      const existingIds = new Set(doc.rows.map((r) => r.id));
      const colById = new Map(doc.columns.map((c) => [c.id, c]));
      const rebalanceParents = new Set<Id | null>();
      const insertedRows: Row[] = [];

      for (const snap of op.rows) {
        if (existingIds.has(snap.id)) {
          return fail('VALIDATION_ERROR', `Row ID "${snap.id}" already exists.`);
        }
        if (snap.parentId !== null && !existingIds.has(snap.parentId)) {
          return fail('UNKNOWN_ROW', `Parent row "${snap.parentId}" does not exist.`);
        }
        const notesCheck = validateNotes(snap.notes);
        if (!notesCheck.ok) return notesCheck;
        const linksCheck = validateLinks(snap.links);
        if (!linksCheck.ok) return linksCheck;

        const cleanCells: RowCells = {};
        for (const [colId, rawVal] of Object.entries(snap.cells)) {
          const col = colById.get(colId);
          if (!col) {
            return fail('INVALID_CELL_VALUE', `Unknown column ID "${colId}" in row cells.`);
          }
          const normalized = normalizeCellValue(rawVal, col);
          if (!normalized.ok) {
            return fail(normalized.code, normalized.message);
          }
          if (normalized.value !== undefined) {
            cleanCells[colId] = normalized.value;
          }
        }

        existingIds.add(snap.id);
        if (needsRebalance(snap.position)) {
          rebalanceParents.add(snap.parentId);
        }
        insertedRows.push({
          id: snap.id,
          sheetId: doc.sheet.id,
          parentId: snap.parentId,
          position: snap.position,
          cells: cleanCells,
          notes: snap.notes,
          links: snap.links.map((l) => ({ ...l })),
          collapsed: snap.collapsed,
          createdAt: now,
          updatedAt: now,
        });
      }

      let nextRows = [...doc.rows, ...insertedRows];
      for (const pid of rebalanceParents) {
        nextRows = rebalanceRowGroup(nextRows, pid, now);
      }

      const existingDepIds = new Set(doc.dependencies.map((d) => d.id));
      const existingPairs = new Set(
        doc.dependencies.map((d) => `${d.predecessorRowId}\0${d.successorRowId}`),
      );
      const insertedDeps: Dependency[] = [];
      const affectedSuccessors = new Set<Id>();

      for (const snap of op.dependencies) {
        if (existingDepIds.has(snap.id)) {
          return fail('VALIDATION_ERROR', `Dependency ID "${snap.id}" already exists.`);
        }
        if (!existingIds.has(snap.predecessorRowId) || !existingIds.has(snap.successorRowId)) {
          return fail('UNKNOWN_ROW', 'Dependency references an unknown row.');
        }
        if (snap.predecessorRowId === snap.successorRowId) {
          return fail('SELF_DEPENDENCY', `Row "${snap.successorRowId}" cannot depend on itself.`);
        }
        if (!Number.isInteger(snap.lagDays) || snap.lagDays < LAG_MIN || snap.lagDays > LAG_MAX) {
          return fail('VALIDATION_ERROR', `Lag must be an integer between ${LAG_MIN} and ${LAG_MAX}.`);
        }
        const pairKey = `${snap.predecessorRowId}\0${snap.successorRowId}`;
        if (existingPairs.has(pairKey)) {
          return fail('DUPLICATE_DEPENDENCY', 'Duplicate dependency between the same rows.');
        }
        existingDepIds.add(snap.id);
        existingPairs.add(pairKey);
        affectedSuccessors.add(snap.successorRowId);
        insertedDeps.push({
          id: snap.id,
          sheetId: doc.sheet.id,
          predecessorRowId: snap.predecessorRowId,
          successorRowId: snap.successorRowId,
          type: 'FS',
          lagDays: snap.lagDays,
          createdAt: now,
        });
      }

      const nextDeps = insertedDeps.length > 0 ? [...doc.dependencies, ...insertedDeps] : doc.dependencies;
      if (affectedSuccessors.size > 0) {
        const candidateDoc: SheetDocument = { ...doc, rows: nextRows, dependencies: nextDeps };
        const engineInput = toEngineInput(candidateDoc);
        for (const succId of affectedSuccessors) {
          const specs: PredecessorSpec[] = nextDeps
            .filter((d) => d.successorRowId === succId)
            .map((d) => ({ predecessorId: d.predecessorRowId, lagDays: d.lagDays }));
          const val = validateDependencySet(engineInput, succId, specs);
          if (!val.ok) {
            return fail(val.error.code, val.error.message, val.error.rowIds);
          }
        }
      }

      return { ok: true, value: { ...doc, rows: nextRows, dependencies: nextDeps } };
    }

    case 'rows.delete': {
      const existingIds = new Set(doc.rows.map((r) => r.id));
      for (const id of op.rowIds) {
        if (!existingIds.has(id)) {
          return fail('NOT_FOUND', `Row "${id}" not found.`);
        }
      }
      const childrenByParent = new Map<Id, Id[]>();
      for (const row of doc.rows) {
        if (row.parentId !== null) {
          const bucket = childrenByParent.get(row.parentId);
          if (bucket) {
            bucket.push(row.id);
          } else {
            childrenByParent.set(row.parentId, [row.id]);
          }
        }
      }
      const toDelete = new Set<Id>(op.rowIds);
      const queue = [...op.rowIds];
      while (queue.length > 0) {
        const current = queue.pop()!;
        const kids = childrenByParent.get(current);
        if (kids) {
          for (const kid of kids) {
            if (!toDelete.has(kid)) {
              toDelete.add(kid);
              queue.push(kid);
            }
          }
        }
      }
      const nextRows = doc.rows.filter((r) => !toDelete.has(r.id));
      const nextDeps = doc.dependencies.filter(
        (d) => !toDelete.has(d.predecessorRowId) && !toDelete.has(d.successorRowId),
      );
      return { ok: true, value: { ...doc, rows: nextRows, dependencies: nextDeps } };
    }

    case 'rows.move': {
      let nextRows = [...doc.rows];
      const treeOutcome = buildTree(toMinimalEngineRows(nextRows));
      if (!treeOutcome.ok) {
        return fail(treeOutcome.error.code, treeOutcome.error.message, treeOutcome.error.rowIds);
      }
      const tree = treeOutcome.value;
      const rowIndexById = new Map<Id, number>();
      for (let i = 0; i < nextRows.length; i++) {
        rowIndexById.set(nextRows[i]!.id, i);
      }
      const rebalanceParents = new Set<Id | null>();

      for (const move of op.moves) {
        const check = validateHierarchyMove(tree, move.rowId, move.parentId);
        if (!check.ok) {
          return fail(check.error.code, check.error.message, check.error.rowIds);
        }
        const idx = rowIndexById.get(move.rowId)!;
        const row = nextRows[idx]!;
        // Keep tree.parent in sync so sequential multi-move cycles within one batch are caught.
        tree.parent.set(move.rowId, move.parentId);
        nextRows[idx] = { ...row, parentId: move.parentId, position: move.position, updatedAt: now };
        if (needsRebalance(move.position)) {
          rebalanceParents.add(move.parentId);
        }
      }

      for (const pid of rebalanceParents) {
        nextRows = rebalanceRowGroup(nextRows, pid, now);
      }

      return { ok: true, value: { ...doc, rows: nextRows } };
    }

    case 'row.update': {
      const idx = doc.rows.findIndex((r) => r.id === op.rowId);
      if (idx === -1) {
        return fail('NOT_FOUND', `Row "${op.rowId}" not found.`);
      }
      if (op.patch.notes !== undefined) {
        const check = validateNotes(op.patch.notes);
        if (!check.ok) return check;
      }
      if (op.patch.links !== undefined) {
        const check = validateLinks(op.patch.links);
        if (!check.ok) return check;
      }
      const row = doc.rows[idx]!;
      const nextRows = [...doc.rows];
      nextRows[idx] = {
        ...row,
        ...(op.patch.notes !== undefined ? { notes: op.patch.notes } : {}),
        ...(op.patch.links !== undefined ? { links: op.patch.links.map((l) => ({ ...l })) } : {}),
        ...(op.patch.collapsed !== undefined ? { collapsed: op.patch.collapsed } : {}),
        updatedAt: now,
      };
      return { ok: true, value: { ...doc, rows: nextRows } };
    }

    case 'column.insert': {
      if (doc.columns.some((c) => c.id === op.column.id)) {
        return fail('VALIDATION_ERROR', `Column ID "${op.column.id}" already exists.`);
      }
      const nameCheck = validateColumnName(op.column.name, doc.columns);
      if (!nameCheck.ok) return nameCheck;
      const widthCheck = validateColumnWidth(op.column.width);
      if (!widthCheck.ok) return widthCheck;
      const cfgCheck = validateColumnConfig(op.column.type, op.column.config, doc.columns);
      if (!cfgCheck.ok) return cfgCheck;

      if (op.column.type === 'PREDECESSOR' && doc.columns.some((c) => c.type === 'PREDECESSOR')) {
        return fail('PREDECESSOR_COLUMN_EXISTS', 'Only one PREDECESSOR column is allowed per sheet.');
      }

      const newCol = {
        ...op.column,
        sheetId: doc.sheet.id,
        name: op.column.name.trim(),
        config: cloneConfig(op.column.type, op.column.config),
        createdAt: now,
        updatedAt: now,
      } as Column;

      let nextColumns: Column[] = [...doc.columns, newCol];
      if (needsRebalance(newCol.position)) {
        nextColumns = rebalanceColumns(nextColumns, now);
      }

      let nextViewConfig = doc.viewConfig;
      if (newCol.type === 'PREDECESSOR') {
        nextViewConfig = { ...nextViewConfig, predecessorColId: newCol.id, updatedAt: now };
      }

      let nextRows = doc.rows;
      if (op.values !== undefined) {
        const rowById = new Map(doc.rows.map((r) => [r.id, r]));
        const writes = new Map<Id, CellValue>();
        for (const [rowId, rawVal] of Object.entries(op.values)) {
          if (!rowById.has(rowId)) {
            return fail('NOT_FOUND', `Row "${rowId}" not found for column.insert values.`);
          }
          const normalized = normalizeCellValue(rawVal, newCol);
          if (!normalized.ok) {
            return fail(normalized.code, normalized.message);
          }
          if (normalized.value !== undefined) {
            writes.set(rowId, normalized.value);
          }
        }
        if (writes.size > 0) {
          nextRows = doc.rows.map((row) => {
            const val = writes.get(row.id);
            return val !== undefined
              ? { ...row, cells: { ...row.cells, [newCol.id]: val }, updatedAt: now }
              : row;
          });
        }
      }

      return {
        ok: true,
        value: { ...doc, columns: nextColumns, rows: nextRows, viewConfig: nextViewConfig },
      };
    }

    case 'column.update': {
      const idx = doc.columns.findIndex((c) => c.id === op.columnId);
      if (idx === -1) {
        return fail('NOT_FOUND', `Column "${op.columnId}" not found.`);
      }
      const col = doc.columns[idx]!;
      if (col.id === doc.viewConfig.primaryColId && op.patch.hidden === true) {
        return fail('PRIMARY_COLUMN_REQUIRED', 'The primary column cannot be hidden.');
      }
      if (op.patch.name !== undefined) {
        const nameCheck = validateColumnName(op.patch.name, doc.columns, col.id);
        if (!nameCheck.ok) return nameCheck;
      }
      if (op.patch.width !== undefined) {
        const widthCheck = validateColumnWidth(op.patch.width);
        if (!widthCheck.ok) return widthCheck;
      }
      if (op.patch.config !== undefined) {
        const cfgCheck = validateColumnConfig(col.type, op.patch.config, doc.columns, col.id);
        if (!cfgCheck.ok) return cfgCheck;
      }

      const updatedCol = {
        ...col,
        ...(op.patch.name !== undefined ? { name: op.patch.name.trim() } : {}),
        ...(op.patch.position !== undefined ? { position: op.patch.position } : {}),
        ...(op.patch.width !== undefined ? { width: op.patch.width } : {}),
        ...(op.patch.hidden !== undefined ? { hidden: op.patch.hidden } : {}),
        ...(op.patch.config !== undefined ? { config: cloneConfig(col.type, op.patch.config) } : {}),
        updatedAt: now,
      } as Column;

      let nextColumns = [...doc.columns];
      nextColumns[idx] = updatedCol;
      if (op.patch.position !== undefined && needsRebalance(op.patch.position)) {
        nextColumns = rebalanceColumns(nextColumns, now);
      }

      // Prune deleted select options from existing row cells and preserve option order.
      let nextRows = doc.rows;
      if (
        (updatedCol.type === 'SINGLE_SELECT' || updatedCol.type === 'MULTI_SELECT') &&
        op.patch.config !== undefined
      ) {
        const validIds = new Set(updatedCol.config.options.map((o) => o.id));
        const optionOrder = updatedCol.config.options;
        let rowsChanged = false;
        nextRows = doc.rows.map((row) => {
          const raw = row.cells[col.id];
          if (raw === undefined) {
            return row;
          }
          if (updatedCol.type === 'SINGLE_SELECT' && typeof raw === 'string') {
            if (validIds.has(raw)) {
              return row;
            }
            const nextCells = { ...row.cells };
            delete nextCells[col.id];
            rowsChanged = true;
            return { ...row, cells: nextCells, updatedAt: now };
          }
          if (updatedCol.type === 'MULTI_SELECT' && Array.isArray(raw)) {
            const keptSet = new Set(raw.filter((id) => validIds.has(id)));
            const ordered = optionOrder.filter((o) => keptSet.has(o.id)).map((o) => o.id);
            const same =
              ordered.length === raw.length && ordered.every((id, i) => id === raw[i]);
            if (same) {
              return row;
            }
            const nextCells = { ...row.cells };
            if (ordered.length === 0) {
              delete nextCells[col.id];
            } else {
              nextCells[col.id] = ordered;
            }
            rowsChanged = true;
            return { ...row, cells: nextCells, updatedAt: now };
          }
          return row;
        });
        if (!rowsChanged) {
          nextRows = doc.rows;
        }
      }

      const reconciled = reconcileAndApply(
        doc,
        nextColumns,
        doc.viewConfig,
        doc.sheet,
        now,
        warnings,
      );
      return {
        ok: true,
        value: {
          ...doc,
          columns: nextColumns,
          rows: nextRows,
          sheet: reconciled.sheet,
          viewConfig: reconciled.viewConfig,
        },
      };
    }

    case 'column.changeType': {
      const idx = doc.columns.findIndex((c) => c.id === op.columnId);
      if (idx === -1) {
        return fail('NOT_FOUND', `Column "${op.columnId}" not found.`);
      }
      const col = doc.columns[idx]!;
      if (col.id === doc.viewConfig.primaryColId && op.toType !== 'TEXT') {
        return fail('PRIMARY_COLUMN_REQUIRED', 'The primary column must remain TEXT.');
      }
      if (
        op.toType === 'PREDECESSOR' &&
        col.type !== 'PREDECESSOR' &&
        doc.columns.some((c) => c.type === 'PREDECESSOR' && c.id !== col.id)
      ) {
        return fail('PREDECESSOR_COLUMN_EXISTS', 'Only one PREDECESSOR column is allowed per sheet.');
      }
      const cfgCheck = validateColumnConfig(op.toType, op.config, doc.columns, col.id);
      if (!cfgCheck.ok) return cfgCheck;

      let targetConfig: ColumnConfig;
      let values: Record<Id, CellValue>;
      let nextDeps = doc.dependencies;

      if (op.values !== undefined) {
        targetConfig = cloneConfig(op.toType, op.config);
        const tempCol = { ...col, type: op.toType, config: targetConfig } as Column;
        values = {};
        if (op.toType !== 'PREDECESSOR') {
          for (const [rowId, rawVal] of Object.entries(op.values)) {
            const normalized = normalizeCellValue(rawVal, tempCol);
            if (!normalized.ok) {
              return fail(normalized.code, normalized.message);
            }
            if (normalized.value !== undefined) {
              values[rowId] = normalized.value;
            }
          }
        }
        if (op.dependencies !== undefined) {
          nextDeps = op.dependencies.map((snap) => ({
            id: snap.id,
            sheetId: doc.sheet.id,
            predecessorRowId: snap.predecessorRowId,
            successorRowId: snap.successorRowId,
            type: 'FS',
            lagDays: snap.lagDays,
            createdAt: now,
          }));
        }
      } else {
        const plan = planColumnTypeConversion(doc, op.columnId, op.toType, op.config, {
          createOptionId,
          createDependencyId,
          now,
        });
        if (!plan.ok) {
          return fail(plan.code, plan.message);
        }
        targetConfig = plan.value.toConfig;
        values = plan.value.values;
        if (plan.value.dependencies !== undefined) {
          nextDeps = plan.value.dependencies;
        }
        if (plan.value.preview.droppedCount > 0) {
          warnings.push({
            code: 'VALUES_DROPPED',
            columnId: col.id,
            count: plan.value.preview.droppedCount,
            message: `${plan.value.preview.droppedCount} cell value(s) could not be converted and were cleared.`,
          });
        }
      }

      const updatedCol = {
        ...col,
        type: op.toType,
        config: targetConfig,
        updatedAt: now,
      } as Column;
      const nextColumns = [...doc.columns];
      nextColumns[idx] = updatedCol;

      let rowsChanged = false;
      const nextRows = doc.rows.map((row) => {
        const hadOld = col.id in row.cells;
        const hasNew = op.toType !== 'PREDECESSOR' && row.id in values;
        if (!hadOld && !hasNew) {
          return row;
        }
        const nextCells = { ...row.cells };
        if (hasNew) {
          nextCells[col.id] = values[row.id]!;
        } else {
          delete nextCells[col.id];
        }
        rowsChanged = true;
        return { ...row, cells: nextCells, updatedAt: now };
      });

      const reconciled = reconcileAndApply(
        doc,
        nextColumns,
        doc.viewConfig,
        doc.sheet,
        now,
        warnings,
      );
      return {
        ok: true,
        value: {
          ...doc,
          columns: nextColumns,
          rows: rowsChanged ? nextRows : doc.rows,
          dependencies: nextDeps,
          sheet: reconciled.sheet,
          viewConfig: reconciled.viewConfig,
        },
      };
    }

    case 'column.delete': {
      const col = doc.columns.find((c) => c.id === op.columnId);
      if (!col) {
        return fail('NOT_FOUND', `Column "${op.columnId}" not found.`);
      }
      if (col.id === doc.viewConfig.primaryColId) {
        return fail('PRIMARY_COLUMN_REQUIRED', 'The primary column cannot be deleted.');
      }

      const nextColumns = doc.columns.filter((c) => c.id !== op.columnId);
      let rowsChanged = false;
      const nextRows = doc.rows.map((row) => {
        if (!(op.columnId in row.cells)) {
          return row;
        }
        const nextCells = { ...row.cells };
        delete nextCells[op.columnId];
        rowsChanged = true;
        return { ...row, cells: nextCells, updatedAt: now };
      });

      // Deleting the PREDECESSOR column keeps sheet dependencies intact (ARCHITECTURE §7.3).
      const reconciled = reconcileAndApply(
        doc,
        nextColumns,
        doc.viewConfig,
        doc.sheet,
        now,
        warnings,
      );
      return {
        ok: true,
        value: {
          ...doc,
          columns: nextColumns,
          rows: rowsChanged ? nextRows : doc.rows,
          sheet: reconciled.sheet,
          viewConfig: reconciled.viewConfig,
        },
      };
    }

    case 'dependencies.set': {
      for (const pred of op.predecessors) {
        if (!Number.isInteger(pred.lagDays) || pred.lagDays < LAG_MIN || pred.lagDays > LAG_MAX) {
          return fail(
            'VALIDATION_ERROR',
            `Lag must be an integer between ${LAG_MIN} and ${LAG_MAX} days.`,
          );
        }
      }
      const specs: PredecessorSpec[] = op.predecessors.map((p) => ({
        predecessorId: p.predecessorRowId,
        lagDays: p.lagDays,
      }));
      const val = validateDependencySet(toEngineInput(doc), op.successorRowId, specs);
      if (!val.ok) {
        return fail(val.error.code, val.error.message, val.error.rowIds);
      }

      const existingByPred = new Map<Id, Dependency>();
      const keptDeps: Dependency[] = [];
      for (const dep of doc.dependencies) {
        if (dep.successorRowId === op.successorRowId) {
          existingByPred.set(dep.predecessorRowId, dep);
        } else {
          keptDeps.push(dep);
        }
      }

      const nextForSucc: Dependency[] = op.predecessors.map((p) => {
        const existing = existingByPred.get(p.predecessorRowId);
        if (existing) {
          return existing.lagDays === p.lagDays ? existing : { ...existing, lagDays: p.lagDays };
        }
        return {
          id: createDependencyId(),
          sheetId: doc.sheet.id,
          predecessorRowId: p.predecessorRowId,
          successorRowId: op.successorRowId,
          type: 'FS',
          lagDays: p.lagDays,
          createdAt: now,
        };
      });

      return {
        ok: true,
        value: { ...doc, dependencies: [...keptDeps, ...nextForSucc] },
      };
    }

    case 'sheet.updateSettings': {
      const nextSheet: Sheet = {
        ...doc.sheet,
        ...op.patch,
        ...(op.patch.workingWeekdays !== undefined
          ? { workingWeekdays: [...op.patch.workingWeekdays] as Weekday[] }
          : {}),
        updatedAt: now,
      };
      if (
        !Number.isInteger(nextSheet.dueSoonDays) ||
        nextSheet.dueSoonDays < DUE_SOON_MIN ||
        nextSheet.dueSoonDays > DUE_SOON_MAX
      ) {
        return fail(
          'VALIDATION_ERROR',
          `Due-soon threshold must be a whole number between ${DUE_SOON_MIN} and ${DUE_SOON_MAX} days.`,
        );
      }
      const calCheck = validateWorkingCalendar({
        enabled: nextSheet.workingDaysEnabled,
        workingWeekdays: nextSheet.workingWeekdays,
      });
      if (!calCheck.ok) {
        return calCheck;
      }
      if (nextSheet.autoStatusRollupEnabled) {
        const mapCheck = validateColumnMapping(doc.viewConfig, doc.columns, {
          autoStatusRollupEnabled: true,
        });
        if (!mapCheck.ok) {
          return fail(mapCheck.code, mapCheck.message, mapCheck.field);
        }
      }
      return { ok: true, value: { ...doc, sheet: nextSheet } };
    }

    case 'viewConfig.update': {
      const nextViewConfig: ViewConfig = {
        ...doc.viewConfig,
        ...op.patch,
        ...(op.patch.doneOptionIds !== undefined
          ? { doneOptionIds: [...op.patch.doneOptionIds] }
          : {}),
        updatedAt: now,
      };
      if (
        op.patch.gridPaneWidth !== undefined &&
        (!Number.isFinite(op.patch.gridPaneWidth) || op.patch.gridPaneWidth <= 0)
      ) {
        return fail('VALIDATION_ERROR', 'Grid pane width must be a positive number.');
      }
      const mapCheck = validateColumnMapping(nextViewConfig, doc.columns, {
        autoStatusRollupEnabled: doc.sheet.autoStatusRollupEnabled,
      });
      if (!mapCheck.ok) {
        return fail(mapCheck.code, mapCheck.message, mapCheck.field);
      }
      return { ok: true, value: { ...doc, viewConfig: nextViewConfig } };
    }

    default: {
      const _exhaustive: never = op;
      return _exhaustive;
    }
  }
}

export function applyOps(
  doc: SheetDocument,
  ops: readonly SheetOp[],
  options?: ApplyOpsOptions,
): OpsOutcome<{ doc: SheetDocument; warnings: SheetWarning[] }> {
  const now = options?.now ?? Date.now();
  const createOptionId = options?.createOptionId ?? (() => crypto.randomUUID());
  const createDependencyId = options?.createDependencyId ?? (() => crypto.randomUUID());

  const warnings: SheetWarning[] = [];
  let current = doc;

  for (const op of ops) {
    const res = applySingleOp(current, op, now, createOptionId, createDependencyId, warnings);
    if (!res.ok) {
      return res;
    }
    current = res.value;
  }

  return { ok: true, value: { doc: current, warnings } };
}

export function applyOpsAndRecalculate(
  doc: SheetDocument,
  ops: readonly SheetOp[],
  options?: ApplyOpsOptions,
): OpsOutcome<{ doc: SheetDocument; result: EngineResult; warnings: SheetWarning[] }> {
  const applied = applyOps(doc, ops, options);
  if (!applied.ok) {
    return applied;
  }
  const rec = recalculateDocument(applied.value.doc);
  if (!rec.ok) {
    return fail(rec.error.code, rec.error.message, rec.error.rowIds);
  }
  const warnings: SheetWarning[] = [
    ...applied.value.warnings,
    ...rec.value.warnings.map(formatEngineWarning),
  ];
  return {
    ok: true,
    value: { doc: rec.value.doc, result: rec.value.result, warnings },
  };
}
