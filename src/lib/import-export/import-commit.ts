import 'server-only';
import {
  parsePredecessorText,
  validateDependencySet,
  type EngineDependency,
  type EngineOptions,
  type EngineRow,
  type PredecessorSpec,
} from '@/engine';
import { AppError } from '@/lib/api/errors';
import { getDb, type AppDb } from '@/lib/db/client';
import { insertSheetInWorkspace } from '@/lib/db/repositories/sheet-repo';
import { nKeysBetween } from '@/lib/fractional-index';
import { formatEngineWarning } from '@/lib/sheet/apply-ops';
import { defaultColumnConfig, isValidCellUrl, normalizeCellValue } from '@/lib/sheet/cell-values';
import { validateColumnMapping } from '@/lib/sheet/column-mapping';
import { recalculateDocument } from '@/lib/sheet/engine-adapter';
import {
  IMPORT_MAX_LINKS_PER_ROW,
  IMPORT_MAX_NOTES_LENGTH,
  IMPORT_PREDECESSOR_LAG_MAX,
  IMPORT_PREDECESSOR_LAG_MIN,
  buildImportHierarchy,
  isRowFieldRole,
  validateImportSpec,
  type ImportColumnSpec,
  type ImportCommitRequest,
  type ImportCommitResponse,
} from '@/lib/sheet/import-helpers';
import type { SheetWarning } from '@/lib/sheet/ops';
import { convertCellValue, type ConversionContext } from '@/lib/sheet/type-conversion';
import type {
  Column,
  ColumnConfig,
  ColumnType,
  Dependency,
  Id,
  Row,
  RowCells,
  RowLink,
  SelectOption,
  SheetDocument,
  ViewConfig,
} from '@/lib/sheet/types';

const DONE_OPTION_LABELS = new Set(['done', 'complete', 'completed']);

const MINIMAL_ENGINE_OPTIONS: EngineOptions = {
  calendar: { enabled: false, workingWeekdays: [1, 2, 3, 4, 5] },
  autoSchedule: false,
  percentRollupMode: 'SIMPLE',
  statusRollup: null,
  doneOptionIds: [],
};

function defaultWidthForColumn(type: ColumnType, isPrimary: boolean): number {
  if (isPrimary) {
    return 240;
  }
  switch (type) {
    case 'DATE':
    case 'DURATION':
    case 'PROGRESS':
    case 'NUMBER':
    case 'CHECKBOX':
      return 120;
    case 'TEXT':
    case 'URL':
    case 'SINGLE_SELECT':
    case 'MULTI_SELECT':
    case 'PREDECESSOR':
      return 160;
    default: {
      const _exhaustive: never = type;
      return _exhaustive;
    }
  }
}

function makeSyntheticTextColumn(sheetId: Id, now: number): Column {
  return {
    id: '__import_source__',
    sheetId,
    name: 'source',
    type: 'TEXT',
    config: {},
    position: 'a0',
    width: 160,
    hidden: false,
    createdAt: now,
    updatedAt: now,
  };
}

function toColumnWithConfig(col: Column, config: ColumnConfig): Column {
  return { ...col, config } as Column;
}

export function commitImport(req: ImportCommitRequest, db: AppDb = getDb()): ImportCommitResponse {
  const validation = validateImportSpec(req);
  if (!validation.ok) {
    throw new AppError(validation.code, validation.message, { issues: validation.issues });
  }

  const sheetId = crypto.randomUUID();
  const now = Date.now();
  const syntheticTextCol = makeSyntheticTextColumn(sheetId, now);

  const includedSpecs = req.columns.filter((spec) => spec.include);
  const dataSpecs = includedSpecs.filter((spec) => !isRowFieldRole(spec.role));
  const notesSpec = includedSpecs.find((spec) => spec.role === 'NOTES') ?? null;
  const linksSpec = includedSpecs.find((spec) => spec.role === 'LINKS') ?? null;
  const predSpec = dataSpecs.find((spec) => spec.type === 'PREDECESSOR') ?? null;

  const colPositions = nKeysBetween(null, null, dataSpecs.length);
  const columns: Column[] = [];
  const columnBySourceIndex = new Map<number, { spec: ImportColumnSpec; column: Column }>();
  const selectContexts = new Map<Id, ConversionContext>();
  const droppedCountsByColId = new Map<Id, number>();

  let primaryColId = '';
  let startDateColId: Id | null = null;
  let endDateColId: Id | null = null;
  let durationColId: Id | null = null;
  let percentCompleteColId: Id | null = null;
  let predecessorColId: Id | null = null;
  let statusColId: Id | null = null;
  let kanbanGroupByColId: Id | null = null;

  for (let i = 0; i < dataSpecs.length; i++) {
    const spec = dataSpecs[i]!;
    const colId = crypto.randomUUID();
    const isPrimary = spec.role === 'PRIMARY';
    const column = {
      id: colId,
      sheetId,
      name: spec.name.trim(),
      type: spec.type,
      config: defaultColumnConfig(spec.type),
      position: colPositions[i]!,
      width: defaultWidthForColumn(spec.type, isPrimary),
      hidden: false,
      createdAt: now,
      updatedAt: now,
    } as Column;

    columns.push(column);
    columnBySourceIndex.set(spec.sourceIndex, { spec, column });

    if (column.type === 'SINGLE_SELECT' || column.type === 'MULTI_SELECT') {
      selectContexts.set(colId, { options: [] as SelectOption[] });
    }

    switch (spec.role) {
      case 'PRIMARY':
        primaryColId = colId;
        break;
      case 'START_DATE':
        startDateColId = colId;
        break;
      case 'END_DATE':
        endDateColId = colId;
        break;
      case 'DURATION':
        durationColId = colId;
        break;
      case 'PERCENT_COMPLETE':
        percentCompleteColId = colId;
        break;
      case 'PREDECESSOR':
        predecessorColId = colId;
        break;
      case 'STATUS':
        statusColId = colId;
        break;
      case 'KANBAN_GROUP_BY':
        kanbanGroupByColId = colId;
        break;
      case 'NONE':
      case 'NOTES':
      case 'LINKS':
        break;
      default: {
        const _exhaustive: never = spec.role;
        return _exhaustive;
      }
    }

    if (column.type === 'PREDECESSOR') {
      predecessorColId = colId;
    }
  }

  const incrementDropped = (colId: Id, delta = 1): void => {
    droppedCountsByColId.set(colId, (droppedCountsByColId.get(colId) ?? 0) + delta);
  };

  // Build rows and hierarchy preserving 1-based source row order.
  const rowIds = req.rows.map(() => crypto.randomUUID());
  const { parentIds, positions } = buildImportHierarchy(rowIds, req.hierarchy, req.rows);

  const parentRowIdSet = new Set<Id>();
  for (const pid of parentIds) {
    if (pid !== null) {
      parentRowIdSet.add(pid);
    }
  }

  let droppedNotesCount = 0;
  let droppedLinksCount = 0;
  const rows: Row[] = [];

  for (let r = 0; r < req.rows.length; r++) {
    const sourceRow = req.rows[r]!;
    const rowId = rowIds[r]!;
    const cells: RowCells = {};

    for (const { spec, column } of columnBySourceIndex.values()) {
      if (column.type === 'PREDECESSOR') {
        continue;
      }
      const raw = sourceRow[spec.sourceIndex] ?? '';

      if (column.type === 'TEXT') {
        const trimmedNewlines = raw.replace(/[\r\n]+$/, '');
        if (trimmedNewlines === '') {
          continue;
        }
        const normalized = normalizeCellValue(raw, column);
        if (normalized.ok && normalized.value !== undefined) {
          cells[column.id] = normalized.value;
        } else if (!normalized.ok) {
          incrementDropped(column.id);
        }
        continue;
      }

      if (raw.trim() === '') {
        continue;
      }

      const ctx: ConversionContext = selectContexts.get(column.id) ?? {};
      const converted = convertCellValue(raw, syntheticTextCol, column.type, column.config, ctx);
      if (converted === undefined) {
        incrementDropped(column.id);
        continue;
      }

      const validationColumn =
        (column.type === 'SINGLE_SELECT' || column.type === 'MULTI_SELECT') && ctx.options
          ? toColumnWithConfig(column, { options: ctx.options })
          : column;
      const normalized = normalizeCellValue(converted, validationColumn);
      if (normalized.ok && normalized.value !== undefined) {
        cells[column.id] = normalized.value;
      } else if (!normalized.ok) {
        incrementDropped(column.id);
      }
    }

    let notes = '';
    if (notesSpec !== null) {
      const rawNotes = (sourceRow[notesSpec.sourceIndex] ?? '').replace(/[\r\n]+$/, '');
      if (rawNotes.length > IMPORT_MAX_NOTES_LENGTH) {
        notes = rawNotes.slice(0, IMPORT_MAX_NOTES_LENGTH);
        droppedNotesCount += 1;
      } else {
        notes = rawNotes;
      }
    }

    const links: RowLink[] = [];
    if (linksSpec !== null) {
      const rawLinks = sourceRow[linksSpec.sourceIndex] ?? '';
      const lines = rawLinks
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      for (const line of lines) {
        if (links.length >= IMPORT_MAX_LINKS_PER_ROW) {
          droppedLinksCount += 1;
          continue;
        }
        let validUrl: string | undefined;
        if (isValidCellUrl(line)) {
          validUrl = line;
        } else {
          const maybeUrl = convertCellValue(line, syntheticTextCol, 'URL', {}, {});
          if (typeof maybeUrl === 'string') {
            validUrl = maybeUrl;
          }
        }
        if (validUrl !== undefined) {
          links.push({ id: crypto.randomUUID(), url: validUrl, label: '' });
        } else {
          droppedLinksCount += 1;
        }
      }
    }

    rows.push({
      id: rowId,
      sheetId,
      parentId: parentIds[r]!,
      position: positions[r]!,
      cells,
      notes,
      links,
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    });
  }

  // Finalize accumulated select options onto column definitions.
  const finalColumns: Column[] = columns.map((col) => {
    const ctx = selectContexts.get(col.id);
    if ((col.type === 'SINGLE_SELECT' || col.type === 'MULTI_SELECT') && ctx?.options) {
      return toColumnWithConfig(col, { options: ctx.options });
    }
    return col;
  });

  // Drop inverted leaf end < start dates cleanly rather than aborting the import.
  if (startDateColId !== null && endDateColId !== null) {
    for (const row of rows) {
      if (parentRowIdSet.has(row.id)) {
        continue;
      }
      const start = row.cells[startDateColId];
      const end = row.cells[endDateColId];
      if (typeof start === 'string' && typeof end === 'string' && end < start) {
        delete row.cells[endDateColId];
        incrementDropped(endDateColId);
      }
    }
  }

  // Resolve PREDECESSOR text AFTER all rows exist using 1-based source row order.
  const dependencies: Dependency[] = [];
  if (predSpec !== null && predecessorColId !== null) {
    const engineRows: EngineRow[] = rows.map((row) => ({
      id: row.id,
      parentId: row.parentId,
      position: row.position,
      start: null,
      end: null,
      duration: null,
      percentComplete: null,
      statusOptionId: null,
    }));
    const rowIdByDisplayNumber = (n: number): Id | undefined => rowIds[n - 1];
    const acceptedEngineDeps: EngineDependency[] = [];
    let droppedPredRefs = 0;

    for (let r = 0; r < req.rows.length; r++) {
      const raw = req.rows[r]![predSpec.sourceIndex] ?? '';
      if (raw.trim() === '') {
        continue;
      }
      const successorRowId = rowIds[r]!;
      const parts = raw
        .split(/[,;]/)
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      const rowAcceptedSpecs: PredecessorSpec[] = [];

      for (const part of parts) {
        const parsed = parsePredecessorText(part, rowIdByDisplayNumber);
        if (!parsed.ok || parsed.value.length !== 1) {
          droppedPredRefs += 1;
          continue;
        }
        const spec = parsed.value[0]!;
        if (
          spec.lagDays < IMPORT_PREDECESSOR_LAG_MIN ||
          spec.lagDays > IMPORT_PREDECESSOR_LAG_MAX
        ) {
          droppedPredRefs += 1;
          continue;
        }
        if (rowAcceptedSpecs.some((existing) => existing.predecessorId === spec.predecessorId)) {
          droppedPredRefs += 1;
          continue;
        }
        const check = validateDependencySet(
          { rows: engineRows, dependencies: acceptedEngineDeps, options: MINIMAL_ENGINE_OPTIONS },
          successorRowId,
          [...rowAcceptedSpecs, spec],
        );
        if (!check.ok) {
          droppedPredRefs += 1;
          continue;
        }
        rowAcceptedSpecs.push(spec);
      }

      for (const spec of rowAcceptedSpecs) {
        const depId = crypto.randomUUID();
        dependencies.push({
          id: depId,
          sheetId,
          predecessorRowId: spec.predecessorId,
          successorRowId,
          type: 'FS',
          lagDays: spec.lagDays,
          createdAt: now,
        });
        acceptedEngineDeps.push({
          id: depId,
          predecessorId: spec.predecessorId,
          successorId: successorRowId,
          lagDays: spec.lagDays,
        });
      }
    }

    if (droppedPredRefs > 0) {
      incrementDropped(predecessorColId, droppedPredRefs);
    }
  }

  const effectiveKanbanColId = kanbanGroupByColId ?? statusColId;
  const doneOptionIds: Id[] = [];
  const seenDoneIds = new Set<Id>();
  for (const candidateId of [statusColId, effectiveKanbanColId]) {
    if (candidateId === null) {
      continue;
    }
    const col = finalColumns.find((c) => c.id === candidateId);
    if (col?.type !== 'SINGLE_SELECT') {
      continue;
    }
    for (const opt of col.config.options) {
      if (DONE_OPTION_LABELS.has(opt.label.trim().toLowerCase()) && !seenDoneIds.has(opt.id)) {
        seenDoneIds.add(opt.id);
        doneOptionIds.push(opt.id);
      }
    }
  }

  const viewConfig: ViewConfig = {
    sheetId,
    primaryColId,
    startDateColId,
    endDateColId,
    durationColId,
    percentCompleteColId,
    predecessorColId,
    statusColId,
    kanbanGroupByColId: effectiveKanbanColId,
    doneOptionIds,
    statusNotStartedOptionId: null,
    statusInProgressOptionId: null,
    statusDoneOptionId: null,
    activeView: startDateColId !== null && endDateColId !== null ? 'GANTT' : 'GRID',
    ganttZoom: 'WEEK',
    showCriticalPath: false,
    showAlerts: true,
    kanbanAutoCompleteOnDone: true,
    kanbanHideParentRows: true,
    gridPaneWidth: 640,
    activeSavedFilterId: null,
    updatedAt: now,
  };

  const mappingCheck = validateColumnMapping(viewConfig, finalColumns, {
    autoStatusRollupEnabled: false,
  });
  if (!mappingCheck.ok) {
    throw new AppError('INVALID_COLUMN_MAPPING', mappingCheck.message);
  }

  const draftDoc: SheetDocument = {
    sheet: {
      id: sheetId,
      workspaceId: '',
      folderId: req.folderId,
      name: req.name.trim(),
      position: 'a0',
      version: 0,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: 2,
      createdAt: now,
      updatedAt: now,
    },
    viewConfig,
    columns: finalColumns,
    rows,
    dependencies,
  };

  const rec = recalculateDocument(draftDoc);
  if (!rec.ok) {
    throw AppError.fromDomainError(rec.error);
  }

  const warnings: SheetWarning[] = rec.value.warnings.map(formatEngineWarning);
  const colNameById = new Map(finalColumns.map((col) => [col.id, col.name]));
  for (const [colId, count] of droppedCountsByColId) {
    if (count > 0) {
      const colName = colNameById.get(colId) ?? 'column';
      warnings.push({
        code: 'VALUES_DROPPED',
        columnId: colId,
        count,
        message: `${count} value(s) in "${colName}" could not be converted and were skipped.`,
      });
    }
  }
  if (droppedLinksCount > 0) {
    warnings.push({
      code: 'VALUES_DROPPED',
      count: droppedLinksCount,
      message: `${droppedLinksCount} invalid or excess link(s) were skipped.`,
    });
  }
  if (droppedNotesCount > 0) {
    warnings.push({
      code: 'VALUES_DROPPED',
      count: droppedNotesCount,
      message: `${droppedNotesCount} note(s) exceeded the maximum length and were truncated.`,
    });
  }

  const persistedSheetId = insertSheetInWorkspace(
    {
      folderId: req.folderId,
      buildBundle: ({ workspaceId, position, now: txNow }) => ({
        ...rec.value.doc,
        sheet: {
          ...rec.value.doc.sheet,
          workspaceId,
          folderId: req.folderId,
          position,
          createdAt: txNow,
          updatedAt: txNow,
        },
        savedFilters: [],
        conditionalRules: [],
      }),
    },
    db,
  );

  return { sheetId: persistedSheetId, warnings };
}
