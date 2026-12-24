import { fromDayNum, toDayNum, weekdayOf } from './dates';
import type { DayNum, EngineOutcome, IsoDate, WorkingCalendar } from './types';

interface CompiledCalendar {
  allWorking: boolean;
  mask: readonly boolean[];
  workingPerWeek: number;
}

function isValidWeekday(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 6;
}

export function validateCalendar(calendar: WorkingCalendar): EngineOutcome<void> {
  if (!calendar.enabled) {
    return { ok: true, value: undefined };
  }

  let count = 0;
  const seen = [false, false, false, false, false, false, false];
  for (const weekday of calendar.workingWeekdays) {
    if (!isValidWeekday(weekday)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_CALENDAR',
          message: `Invalid weekday value "${weekday}". Expected an integer from 0 (Sunday) to 6 (Saturday).`,
        },
      };
    }
    if (!seen[weekday]) {
      seen[weekday] = true;
      count++;
    }
  }

  if (count === 0) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CALENDAR',
        message: 'Working calendar is enabled but has no working weekdays configured.',
      },
    };
  }

  return { ok: true, value: undefined };
}

function buildCalendarMask(calendar: WorkingCalendar): CompiledCalendar {
  if (!calendar.enabled) {
    return { allWorking: true, mask: [true, true, true, true, true, true, true], workingPerWeek: 7 };
  }

  const mask = [false, false, false, false, false, false, false];
  let workingPerWeek = 0;
  for (const weekday of calendar.workingWeekdays) {
    if (!isValidWeekday(weekday)) {
      throw new RangeError(
        `Invalid weekday value "${weekday}". Expected an integer from 0 (Sunday) to 6 (Saturday).`,
      );
    }
    if (!mask[weekday]) {
      mask[weekday] = true;
      workingPerWeek++;
    }
  }

  if (workingPerWeek === 0) {
    throw new RangeError('Working calendar is enabled but has no working weekdays configured.');
  }

  return { allWorking: workingPerWeek === 7, mask, workingPerWeek };
}

function assertNonNegativeIntDuration(duration: number): void {
  if (!Number.isInteger(duration) || duration < 0) {
    throw new RangeError(`Expected a non-negative integer duration, received ${duration}.`);
  }
}

export function isWorkingDayNum(day: DayNum, calendar: WorkingCalendar): boolean {
  const compiled = buildCalendarMask(calendar);
  if (compiled.allWorking) {
    return true;
  }
  return Boolean(compiled.mask[weekdayOf(day)]);
}

export function snapForwardNum(day: DayNum, calendar: WorkingCalendar): DayNum {
  const compiled = buildCalendarMask(calendar);
  if (compiled.allWorking) {
    return day;
  }
  let cursor = day;
  while (!compiled.mask[weekdayOf(cursor)]) {
    cursor++;
  }
  return cursor;
}

export function snapBackwardNum(day: DayNum, calendar: WorkingCalendar): DayNum {
  const compiled = buildCalendarMask(calendar);
  if (compiled.allWorking) {
    return day;
  }
  let cursor = day;
  while (!compiled.mask[weekdayOf(cursor)]) {
    cursor--;
  }
  return cursor;
}

export function addWorkingDayNums(day: DayNum, n: number, calendar: WorkingCalendar): DayNum {
  if (!Number.isInteger(n)) {
    throw new RangeError(`Expected an integer working-day delta, received ${n}.`);
  }
  if (n === 0) {
    return day;
  }

  const compiled = buildCalendarMask(calendar);
  if (compiled.allWorking) {
    return day + n;
  }

  const step = n > 0 ? 1 : -1;
  const absN = Math.abs(n);
  // Every 7-day window has exactly workingPerWeek working days, so leave 1..workingPerWeek remaining.
  const fullWeeks = Math.floor((absN - 1) / compiled.workingPerWeek);
  let cursor = day + step * fullWeeks * 7;
  let remaining = absN - fullWeeks * compiled.workingPerWeek;

  while (remaining > 0) {
    cursor += step;
    if (compiled.mask[weekdayOf(cursor)]) {
      remaining--;
    }
  }

  return cursor;
}

export function countWorkingDayNums(
  start: DayNum,
  end: DayNum,
  calendar: WorkingCalendar,
): number {
  if (start > end) {
    return 0;
  }

  const compiled = buildCalendarMask(calendar);
  const totalDays = end - start + 1;
  if (compiled.allWorking) {
    return totalDays;
  }

  const fullWeeks = Math.floor(totalDays / 7);
  const remDays = totalDays - fullWeeks * 7;
  let count = fullWeeks * compiled.workingPerWeek;
  const tailStart = start + fullWeeks * 7;

  for (let i = 0; i < remDays; i++) {
    if (compiled.mask[weekdayOf(tailStart + i)]) {
      count++;
    }
  }

  return count;
}

export function workingDayDiffNums(a: DayNum, b: DayNum, calendar: WorkingCalendar): number {
  if (b > a) {
    return countWorkingDayNums(a + 1, b, calendar);
  }
  if (b < a) {
    return -countWorkingDayNums(b + 1, a, calendar);
  }
  return 0;
}

export function endFromStartDurationNum(
  start: DayNum,
  duration: number,
  calendar: WorkingCalendar,
): DayNum {
  assertNonNegativeIntDuration(duration);
  if (duration === 0) {
    return start;
  }
  return addWorkingDayNums(snapForwardNum(start, calendar), duration - 1, calendar);
}

export function startFromEndDurationNum(
  end: DayNum,
  duration: number,
  calendar: WorkingCalendar,
): DayNum {
  assertNonNegativeIntDuration(duration);
  if (duration === 0) {
    return end;
  }
  return addWorkingDayNums(snapBackwardNum(end, calendar), -(duration - 1), calendar);
}

export function isWorkingDay(date: IsoDate, calendar: WorkingCalendar): boolean {
  return isWorkingDayNum(toDayNum(date), calendar);
}

export function snapForward(date: IsoDate, calendar: WorkingCalendar): IsoDate {
  return fromDayNum(snapForwardNum(toDayNum(date), calendar));
}

export function snapBackward(date: IsoDate, calendar: WorkingCalendar): IsoDate {
  return fromDayNum(snapBackwardNum(toDayNum(date), calendar));
}

export function addWorkingDays(date: IsoDate, n: number, calendar: WorkingCalendar): IsoDate {
  return fromDayNum(addWorkingDayNums(toDayNum(date), n, calendar));
}

export function countWorkingDays(
  start: IsoDate,
  end: IsoDate,
  calendar: WorkingCalendar,
): number {
  return countWorkingDayNums(toDayNum(start), toDayNum(end), calendar);
}

export function workingDayDiff(a: IsoDate, b: IsoDate, calendar: WorkingCalendar): number {
  return workingDayDiffNums(toDayNum(a), toDayNum(b), calendar);
}

export function endFromStartDuration(
  start: IsoDate,
  duration: number,
  calendar: WorkingCalendar,
): IsoDate {
  return fromDayNum(endFromStartDurationNum(toDayNum(start), duration, calendar));
}

export function startFromEndDuration(
  end: IsoDate,
  duration: number,
  calendar: WorkingCalendar,
): IsoDate {
  return fromDayNum(startFromEndDurationNum(toDayNum(end), duration, calendar));
}
