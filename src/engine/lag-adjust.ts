import { workingDayDiff } from './calendar';
import type { EngineDependency, EngineInput, EngineResult, IsoDate, RowId } from './types';

const MIN_LAG = -3650;
const MAX_LAG = 3650;

export function computeLagAdjustment(
  input: EngineInput,
  result: EngineResult,
  rowId: RowId,
  newStart: IsoDate,
): EngineDependency[] {
  const row = result.rows.get(rowId);
  if (!input.options.autoSchedule || !row || row.isParent || !row.autoScheduled || row.start === null) {
    return [...input.dependencies];
  }

  const delta = workingDayDiff(row.start, newStart, input.options.calendar);
  if (delta === 0) {
    return [...input.dependencies];
  }

  return input.dependencies.map((dep) =>
    dep.successorId === rowId
      ? { ...dep, lagDays: Math.min(MAX_LAG, Math.max(MIN_LAG, dep.lagDays + delta)) }
      : dep,
  );
}
