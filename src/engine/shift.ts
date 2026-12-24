import { countWorkingDays, endFromStartDurationNum, snapForwardNum } from './calendar';
import { fromDayNum, toDayNum } from './dates';
import type { DayNum, EngineRow, IsoDate, RowId, ShiftResult, WorkingCalendar } from './types';

export function shiftSchedule(
  rows: readonly EngineRow[],
  newProjectStart: IsoDate,
  calendar: WorkingCalendar,
): ShiftResult {
  const parentIds = new Set<RowId>();
  for (const row of rows) {
    if (row.parentId !== null) {
      parentIds.add(row.parentId);
    }
  }

  let projectStartNum: DayNum | null = null;
  for (const row of rows) {
    if (parentIds.has(row.id) || row.start === null) {
      continue;
    }
    const day = toDayNum(row.start);
    if (projectStartNum === null || day < projectStartNum) {
      projectStartNum = day;
    }
  }

  if (projectStartNum === null) {
    return { rows: rows.map((r) => ({ ...r })), offsetDays: 0 };
  }

  const offsetDays = toDayNum(newProjectStart) - projectStartNum;

  const shifted: EngineRow[] = rows.map((row) => {
    if (parentIds.has(row.id)) {
      return { ...row };
    }

    if (row.start !== null) {
      const rawStartNum = toDayNum(row.start) + offsetDays;
      const shiftedStartNum = calendar.enabled
        ? snapForwardNum(rawStartNum, calendar)
        : rawStartNum;
      const shiftedStart = fromDayNum(shiftedStartNum);

      if (row.end !== null) {
        const duration = row.duration ?? countWorkingDays(row.start, row.end, calendar);
        const shiftedEnd = fromDayNum(endFromStartDurationNum(shiftedStartNum, duration, calendar));
        return { ...row, start: shiftedStart, end: shiftedEnd };
      }

      return { ...row, start: shiftedStart, end: null };
    }

    if (row.end !== null) {
      // End-only leaves shift by the calendar offset without weekend snapping (§11).
      return { ...row, end: fromDayNum(toDayNum(row.end) + offsetDays) };
    }

    return { ...row };
  });

  return { rows: shifted, offsetDays };
}
