import {
  computeCriticalPath,
  formatPredecessorText,
  parsePredecessorText,
  recalculate,
  type CriticalPathResult,
  type EngineDependency,
  type EngineInput,
  type EngineOutcome,
  type EngineResult,
  type EngineRow,
  type EngineWarning,
  type PredecessorSpec,
} from '@/engine';
import {
  getFeatureAvailability,
  isValidPercentColumn,
  resolveStatusRollupConfig,
} from './column-mapping';
import type { CellValue, Id, Row, RowCells, SheetDocument } from './types';

interface ActiveScheduleColumns {
  startColId: Id | null;
  endColId: Id | null;
  durationColId: Id | null;
  percentColId: Id | null;
  statusColId: Id | null;
}

function resolveActiveColumns(doc: SheetDocument): ActiveScheduleColumns {
  const byId = new Map(doc.columns.map((col) => [col.id, col]));
  const vc = doc.viewConfig;

  const startColId =
    vc.startDateColId !== null && byId.get(vc.startDateColId)?.type === 'DATE'
      ? vc.startDateColId
      : null;
  const endColId =
    vc.endDateColId !== null &&
    vc.endDateColId !== startColId &&
    byId.get(vc.endDateColId)?.type === 'DATE'
      ? vc.endDateColId
      : null;
  const durationColId =
    vc.durationColId !== null && byId.get(vc.durationColId)?.type === 'DURATION'
      ? vc.durationColId
      : null;
  const percentColId =
    vc.percentCompleteColId !== null && isValidPercentColumn(byId.get(vc.percentCompleteColId))
      ? vc.percentCompleteColId
      : null;
  const statusColId =
    vc.statusColId !== null && byId.get(vc.statusColId)?.type === 'SINGLE_SELECT'
      ? vc.statusColId
      : null;

  return { startColId, endColId, durationColId, percentColId, statusColId };
}

function writeCell(
  current: RowCells,
  columnId: Id,
  value: CellValue | null,
  alreadyCloned: boolean,
): { cells: RowCells; changed: boolean } {
  if (value === null) {
    if (!(columnId in current)) {
      return { cells: current, changed: false };
    }
    const next = alreadyCloned ? current : { ...current };
    delete next[columnId];
    return { cells: next, changed: true };
  }

  if (current[columnId] === value) {
    return { cells: current, changed: false };
  }
  const next = alreadyCloned ? current : { ...current };
  next[columnId] = value;
  return { cells: next, changed: true };
}

export function toEngineInput(doc: SheetDocument): EngineInput {
  const active = resolveActiveColumns(doc);

  const rows: EngineRow[] = doc.rows.map((row) => {
    const rawStart = active.startColId !== null ? row.cells[active.startColId] : undefined;
    const rawEnd = active.endColId !== null ? row.cells[active.endColId] : undefined;
    const rawDuration = active.durationColId !== null ? row.cells[active.durationColId] : undefined;
    const rawPercent = active.percentColId !== null ? row.cells[active.percentColId] : undefined;
    const rawStatus = active.statusColId !== null ? row.cells[active.statusColId] : undefined;

    return {
      id: row.id,
      parentId: row.parentId,
      position: row.position,
      start: typeof rawStart === 'string' ? rawStart : null,
      end: typeof rawEnd === 'string' ? rawEnd : null,
      duration: typeof rawDuration === 'number' ? rawDuration : null,
      percentComplete:
        typeof rawPercent === 'number' && Number.isFinite(rawPercent)
          ? Math.min(100, Math.max(0, rawPercent))
          : null,
      statusOptionId: typeof rawStatus === 'string' ? rawStatus : null,
    };
  });

  const dependencies: EngineDependency[] = doc.dependencies.map((dep) => ({
    id: dep.id,
    predecessorId: dep.predecessorRowId,
    successorId: dep.successorRowId,
    lagDays: dep.lagDays,
  }));

  return {
    rows,
    dependencies,
    options: {
      calendar: {
        enabled: doc.sheet.workingDaysEnabled,
        workingWeekdays: [...doc.sheet.workingWeekdays],
      },
      autoSchedule:
        doc.sheet.autoScheduleEnabled && active.startColId !== null && active.endColId !== null,
      percentRollupMode: doc.sheet.percentRollupMode,
      statusRollup: resolveStatusRollupConfig(doc),
      doneOptionIds: [...doc.viewConfig.doneOptionIds],
    },
  };
}

export function recalculateDocument(
  doc: SheetDocument,
): EngineOutcome<{ doc: SheetDocument; result: EngineResult; warnings: readonly EngineWarning[] }> {
  const input = toEngineInput(doc);
  const outcome = recalculate(input);
  if (!outcome.ok) {
    return outcome;
  }

  const result = outcome.value;
  const active = resolveActiveColumns(doc);
  const changedSet = new Set(result.changedRowIds);
  const statusRollupActive = input.options.statusRollup !== null;

  let anyRowChanged = false;
  const nextRows: Row[] = doc.rows.map((row) => {
    if (!changedSet.has(row.id)) {
      return row;
    }
    const computed = result.rows.get(row.id);
    if (!computed) {
      return row;
    }

    let cells = row.cells;
    let cloned = false;

    const apply = (colId: Id | null, value: CellValue | null): void => {
      if (colId === null) {
        return;
      }
      const res = writeCell(cells, colId, value, cloned);
      if (res.changed) {
        cells = res.cells;
        cloned = true;
      }
    };

    apply(active.startColId, computed.start);
    apply(active.endColId, computed.end);
    apply(active.durationColId, computed.duration);

    // Never overwrite leaf user-input % complete or status values during auto-schedule.
    if (computed.isParent) {
      apply(active.percentColId, computed.percentComplete);
      if (statusRollupActive) {
        apply(active.statusColId, computed.statusOptionId);
      }
    }

    if (!cloned) {
      return row;
    }
    anyRowChanged = true;
    return { ...row, cells };
  });

  const nextDoc = anyRowChanged ? { ...doc, rows: nextRows } : doc;
  return {
    ok: true,
    value: { doc: nextDoc, result, warnings: result.warnings },
  };
}

export function computeDocumentCriticalPath(
  doc: SheetDocument,
  result: EngineResult,
): CriticalPathResult {
  if (!getFeatureAvailability(doc).gantt) {
    return {
      criticalRowIds: new Set(),
      criticalDependencyIds: new Set(),
      totalFloat: new Map(),
    };
  }
  return computeCriticalPath(toEngineInput(doc), result);
}

export function computeSheetCriticalPath(
  doc: SheetDocument,
  result: EngineResult | null,
): CriticalPathResult | null {
  if (!doc.viewConfig.showCriticalPath || result === null || !getFeatureAvailability(doc).criticalPath) {
    return null;
  }
  return computeCriticalPath(toEngineInput(doc), result);
}

export function getRowPredecessorText(
  rowId: Id,
  doc: SheetDocument,
  result: EngineResult,
): string {
  const specs: PredecessorSpec[] = [];
  for (const dep of doc.dependencies) {
    if (dep.successorRowId === rowId && result.rows.has(dep.predecessorRowId)) {
      specs.push({ predecessorId: dep.predecessorRowId, lagDays: dep.lagDays });
    }
  }
  if (specs.length === 0) {
    return '';
  }
  return formatPredecessorText(specs, (id) => result.rows.get(id)!.displayNumber);
}

export function parseRowPredecessorText(
  text: string,
  result: EngineResult,
): EngineOutcome<PredecessorSpec[]> {
  return parsePredecessorText(text, (n) => result.order[n - 1]);
}
