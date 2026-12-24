import { describe, expect, it } from 'vitest';
import {
  addWorkingDays,
  countWorkingDays,
  endFromStartDuration,
  isWorkingDay,
  snapBackward,
  snapForward,
  startFromEndDuration,
  validateCalendar,
  workingDayDiff,
} from './calendar';
import { fromDayNum, toDayNum, weekdayOf } from './dates';
import type { WorkingCalendar } from './types';

const MON_FRI: WorkingCalendar = { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] };
const DISABLED: WorkingCalendar = { enabled: false, workingWeekdays: [] };
const SUN_THU: WorkingCalendar = { enabled: true, workingWeekdays: [0, 1, 2, 3, 4] };
const MON_WED_FRI: WorkingCalendar = { enabled: true, workingWeekdays: [1, 3, 5] };

// Reference week: 2027-01-04 Mon … 10 Sun, 11 Mon
const MON_04 = '2027-01-04';
const FRI_08 = '2027-01-08';
const SAT_09 = '2027-01-09';
const SUN_10 = '2027-01-10';
const MON_11 = '2027-01-11';

function naiveAddWorkingDays(date: string, n: number, calendar: WorkingCalendar): string {
  if (n === 0) {
    return date;
  }
  const working = new Set<number>(calendar.workingWeekdays);
  const step = n > 0 ? 1 : -1;
  let remaining = Math.abs(n);
  let cursor = toDayNum(date);
  while (remaining > 0) {
    cursor += step;
    if (!calendar.enabled || working.has(weekdayOf(cursor))) {
      remaining--;
    }
  }
  return fromDayNum(cursor);
}

describe('engine/calendar', () => {
  it('C-01 default Mon–Fri isWorkingDay', () => {
    expect(isWorkingDay('2027-01-04', MON_FRI)).toBe(true); // Mon
    expect(isWorkingDay('2027-01-05', MON_FRI)).toBe(true); // Tue
    expect(isWorkingDay('2027-01-06', MON_FRI)).toBe(true); // Wed
    expect(isWorkingDay('2027-01-07', MON_FRI)).toBe(true); // Thu
    expect(isWorkingDay('2027-01-08', MON_FRI)).toBe(true); // Fri
    expect(isWorkingDay('2027-01-09', MON_FRI)).toBe(false); // Sat
    expect(isWorkingDay('2027-01-10', MON_FRI)).toBe(false); // Sun
  });

  it('C-02 disabled calendar treats every day as working', () => {
    for (let day = toDayNum(MON_04); day <= toDayNum(MON_11); day++) {
      expect(isWorkingDay(fromDayNum(day), DISABLED)).toBe(true);
    }
    expect(addWorkingDays(FRI_08, 1, DISABLED)).toBe(SAT_09);
    expect(snapForward(SAT_09, DISABLED)).toBe(SAT_09);
    expect(snapBackward(SUN_10, DISABLED)).toBe(SUN_10);
  });

  it('C-03 custom weekdays Sun–Thu [0,1,2,3,4]', () => {
    expect(isWorkingDay(SUN_10, SUN_THU)).toBe(true);
    expect(isWorkingDay(MON_04, SUN_THU)).toBe(true);
    expect(isWorkingDay('2027-01-07', SUN_THU)).toBe(true); // Thu
    expect(isWorkingDay(FRI_08, SUN_THU)).toBe(false);
    expect(isWorkingDay(SAT_09, SUN_THU)).toBe(false);
    expect(addWorkingDays('2027-01-07', 1, SUN_THU)).toBe(SUN_10);
  });

  it('C-04 addWorkingDays(Fri 08, 1) = Mon 11', () => {
    expect(addWorkingDays(FRI_08, 1, MON_FRI)).toBe(MON_11);
  });

  it('C-05 addWorkingDays(Mon 11, -1) = Fri 08', () => {
    expect(addWorkingDays(MON_11, -1, MON_FRI)).toBe(FRI_08);
  });

  it('C-06 addWorkingDays(Sat 09, 0) = Sat 09', () => {
    expect(addWorkingDays(SAT_09, 0, MON_FRI)).toBe(SAT_09);
  });

  it('C-07 countWorkingDays inclusive ranges', () => {
    expect(countWorkingDays(MON_04, FRI_08, MON_FRI)).toBe(5);
    expect(countWorkingDays(MON_04, MON_11, MON_FRI)).toBe(6);
    expect(countWorkingDays(SAT_09, SUN_10, MON_FRI)).toBe(0);
    expect(countWorkingDays(MON_04, MON_11, DISABLED)).toBe(8);
    expect(countWorkingDays(MON_11, MON_04, MON_FRI)).toBe(0);
  });

  it('C-08 endFromStartDuration incl. weekend snap and milestone 0', () => {
    expect(endFromStartDuration(MON_04, 5, MON_FRI)).toBe(FRI_08);
    expect(endFromStartDuration(SAT_09, 1, MON_FRI)).toBe(MON_11);
    expect(endFromStartDuration(SAT_09, 0, MON_FRI)).toBe(SAT_09);
    expect(endFromStartDuration(MON_04, 0, MON_FRI)).toBe(MON_04);
    expect(endFromStartDuration(MON_04, 7, DISABLED)).toBe(SUN_10);
  });

  it('C-09 startFromEndDuration incl. weekend snap and milestone 0', () => {
    expect(startFromEndDuration(FRI_08, 5, MON_FRI)).toBe(MON_04);
    expect(startFromEndDuration(SUN_10, 1, MON_FRI)).toBe(FRI_08);
    expect(startFromEndDuration(SUN_10, 0, MON_FRI)).toBe(SUN_10);
    expect(startFromEndDuration(SUN_10, 7, DISABLED)).toBe(MON_04);
  });

  it('C-10 workingDayDiff signed results', () => {
    expect(workingDayDiff(FRI_08, MON_11, MON_FRI)).toBe(1);
    expect(workingDayDiff(MON_11, FRI_08, MON_FRI)).toBe(-1);
    expect(workingDayDiff(MON_04, MON_04, MON_FRI)).toBe(0);
    expect(workingDayDiff(FRI_08, MON_11, DISABLED)).toBe(3);
  });

  it('C-11 validateCalendar rejects enabled calendar with no weekdays or invalid weekday', () => {
    const empty = validateCalendar({ enabled: true, workingWeekdays: [] });
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.error.code).toBe('INVALID_CALENDAR');
    }

    const badWeekday = validateCalendar({
      enabled: true,
      workingWeekdays: [1, 7 as 0],
    });
    expect(badWeekday.ok).toBe(false);
    if (!badWeekday.ok) {
      expect(badWeekday.error.code).toBe('INVALID_CALENDAR');
    }

    expect(validateCalendar(DISABLED).ok).toBe(true);
    expect(validateCalendar({ enabled: true, workingWeekdays: [1, 1, 2] }).ok).toBe(true);
  });

  it('C-12 week-skipping addWorkingDays matches naive loop for n in [-1000, 1000]', () => {
    const cases: { start: string; calendar: WorkingCalendar }[] = [
      { start: MON_04, calendar: MON_FRI },
      { start: SAT_09, calendar: MON_FRI },
      { start: MON_04, calendar: MON_WED_FRI },
    ];

    for (const { start, calendar } of cases) {
      for (let n = -1000; n <= 1000; n++) {
        expect(addWorkingDays(start, n, calendar)).toBe(naiveAddWorkingDays(start, n, calendar));
      }
    }
  });

  it('snapForward, snapBackward, and input guards', () => {
    expect(snapForward(MON_04, MON_FRI)).toBe(MON_04);
    expect(snapForward(SAT_09, MON_FRI)).toBe(MON_11);
    expect(snapBackward(FRI_08, MON_FRI)).toBe(FRI_08);
    expect(snapBackward(SUN_10, MON_FRI)).toBe(FRI_08);

    expect(() => addWorkingDays(MON_04, 1.5, MON_FRI)).toThrow(RangeError);
    expect(() => endFromStartDuration(MON_04, -1, MON_FRI)).toThrow(RangeError);
    expect(() => startFromEndDuration(FRI_08, 1.5, MON_FRI)).toThrow(RangeError);
    expect(() => isWorkingDay(MON_04, { enabled: true, workingWeekdays: [] })).toThrow(RangeError);
    expect(() => isWorkingDay(MON_04, { enabled: true, workingWeekdays: [9 as 0] })).toThrow(
      RangeError,
    );
  });
});
