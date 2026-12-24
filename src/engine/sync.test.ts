import { describe, expect, it } from 'vitest';
import { isScheduleConsistent, syncScheduleFields } from './sync';
import type { ScheduleFields, WorkingCalendar } from './types';

const MON_FRI: WorkingCalendar = { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] };
const DISABLED: WorkingCalendar = { enabled: false, workingWeekdays: [] };
const EMPTY_CAL: WorkingCalendar = { enabled: true, workingWeekdays: [] };

const MON_04 = '2027-01-04';
const TUE_05 = '2027-01-05';
const WED_06 = '2027-01-06';
const FRI_08 = '2027-01-08';
const SAT_09 = '2027-01-09';
const SUN_10 = '2027-01-10';
const MON_11 = '2027-01-11';
const TUE_12 = '2027-01-12';

const EMPTY: ScheduleFields = { start: null, end: null, duration: null };

describe('engine/sync', () => {
  it('S-01 start + duration -> end (Mon 04 + 5 -> Fri 08)', () => {
    const res = syncScheduleFields(
      { start: MON_04, end: null, duration: null },
      { field: 'duration', value: 5 },
      MON_FRI,
    );
    expect(res).toEqual({ ok: true, value: { start: MON_04, end: FRI_08, duration: 5 } });
  });

  it('S-02 start + end -> duration (Mon 04 -> Tue 12 = 7)', () => {
    const res = syncScheduleFields(
      { start: MON_04, end: null, duration: null },
      { field: 'end', value: TUE_12 },
      MON_FRI,
    );
    expect(res).toEqual({ ok: true, value: { start: MON_04, end: TUE_12, duration: 7 } });
  });

  it('S-03 end + duration, no start -> start', () => {
    const res = syncScheduleFields(
      { start: null, end: FRI_08, duration: null },
      { field: 'duration', value: 5 },
      MON_FRI,
    );
    expect(res).toEqual({ ok: true, value: { start: MON_04, end: FRI_08, duration: 5 } });

    const res2 = syncScheduleFields(
      { start: null, end: null, duration: 5 },
      { field: 'end', value: FRI_08 },
      MON_FRI,
    );
    expect(res2).toEqual({ ok: true, value: { start: MON_04, end: FRI_08, duration: 5 } });
  });

  it('S-04 editing start with duration keeps duration and moves end', () => {
    const res = syncScheduleFields(
      { start: MON_04, end: FRI_08, duration: 5 },
      { field: 'start', value: TUE_05 },
      MON_FRI,
    );
    expect(res).toEqual({ ok: true, value: { start: TUE_05, end: MON_11, duration: 5 } });
  });

  it('S-05 editing end with start recomputes duration', () => {
    const res = syncScheduleFields(
      { start: MON_04, end: FRI_08, duration: 5 },
      { field: 'end', value: TUE_12 },
      MON_FRI,
    );
    expect(res).toEqual({ ok: true, value: { start: MON_04, end: TUE_12, duration: 7 } });
  });

  it('S-06 end < start -> END_BEFORE_START', () => {
    const badEnd = syncScheduleFields(
      { start: MON_11, end: null, duration: null },
      { field: 'end', value: FRI_08 },
      MON_FRI,
    );
    expect(badEnd.ok).toBe(false);
    if (!badEnd.ok) {
      expect(badEnd.error.code).toBe('END_BEFORE_START');
    }

    const badStart = syncScheduleFields(
      { start: null, end: FRI_08, duration: null },
      { field: 'start', value: MON_11 },
      MON_FRI,
    );
    expect(badStart.ok).toBe(false);
    if (!badStart.ok) {
      expect(badStart.error.code).toBe('END_BEFORE_START');
    }
  });

  it('S-07 clearing any field leaves the other two untouched', () => {
    const full: ScheduleFields = Object.freeze({ start: MON_04, end: FRI_08, duration: 5 });

    expect(syncScheduleFields(full, { field: 'start', value: null }, MON_FRI)).toEqual({
      ok: true,
      value: { start: null, end: FRI_08, duration: 5 },
    });
    expect(syncScheduleFields(full, { field: 'end', value: null }, MON_FRI)).toEqual({
      ok: true,
      value: { start: MON_04, end: null, duration: 5 },
    });
    expect(syncScheduleFields(full, { field: 'duration', value: null }, MON_FRI)).toEqual({
      ok: true,
      value: { start: MON_04, end: FRI_08, duration: null },
    });
  });

  it('S-08 only one field set -> valid, nothing derived', () => {
    expect(syncScheduleFields(EMPTY, { field: 'duration', value: 5 }, MON_FRI)).toEqual({
      ok: true,
      value: { start: null, end: null, duration: 5 },
    });
    expect(syncScheduleFields(EMPTY, { field: 'start', value: MON_04 }, MON_FRI)).toEqual({
      ok: true,
      value: { start: MON_04, end: null, duration: null },
    });
    expect(syncScheduleFields(EMPTY, { field: 'end', value: FRI_08 }, MON_FRI)).toEqual({
      ok: true,
      value: { start: null, end: FRI_08, duration: null },
    });
  });

  it('S-09 duration 0 -> end = start (milestone)', () => {
    expect(
      syncScheduleFields(
        { start: FRI_08, end: MON_11, duration: 2 },
        { field: 'duration', value: 0 },
        MON_FRI,
      ),
    ).toEqual({ ok: true, value: { start: FRI_08, end: FRI_08, duration: 0 } });

    expect(
      syncScheduleFields(
        { start: null, end: FRI_08, duration: null },
        { field: 'duration', value: 0 },
        MON_FRI,
      ),
    ).toEqual({ ok: true, value: { start: FRI_08, end: FRI_08, duration: 0 } });
  });

  it('S-10 Working Days OFF: Mon 04 + 7 -> Sun 10', () => {
    const res = syncScheduleFields(
      { start: MON_04, end: null, duration: null },
      { field: 'duration', value: 7 },
      DISABLED,
    );
    expect(res).toEqual({ ok: true, value: { start: MON_04, end: SUN_10, duration: 7 } });
  });

  it('S-11 Start on Saturday, duration 1 -> end Mon 11', () => {
    const res = syncScheduleFields(
      { start: null, end: null, duration: 1 },
      { field: 'start', value: SAT_09 },
      MON_FRI,
    );
    expect(res).toEqual({ ok: true, value: { start: SAT_09, end: MON_11, duration: 1 } });
  });

  it('S-12 -1, 1.5, 10000, NaN -> INVALID_DURATION', () => {
    for (const bad of [-1, 1.5, 10000, Number.NaN]) {
      const res = syncScheduleFields(EMPTY, { field: 'duration', value: bad }, MON_FRI);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('INVALID_DURATION');
      }
    }
  });

  it('S-13 isScheduleConsistent truth table incl. nulls, milestones, weekend-only, and invalid values', () => {
    expect(isScheduleConsistent(EMPTY, MON_FRI)).toBe(true);
    expect(isScheduleConsistent({ start: MON_04, end: null, duration: 5 }, MON_FRI)).toBe(true);
    expect(isScheduleConsistent({ start: null, end: FRI_08, duration: 5 }, MON_FRI)).toBe(true);
    expect(isScheduleConsistent({ start: MON_04, end: FRI_08, duration: null }, MON_FRI)).toBe(true);
    expect(isScheduleConsistent({ start: MON_11, end: FRI_08, duration: null }, MON_FRI)).toBe(false);

    expect(isScheduleConsistent({ start: MON_04, end: FRI_08, duration: 5 }, MON_FRI)).toBe(true);
    expect(isScheduleConsistent({ start: MON_04, end: FRI_08, duration: 4 }, MON_FRI)).toBe(false);
    expect(isScheduleConsistent({ start: MON_04, end: MON_04, duration: 0 }, MON_FRI)).toBe(true);
    expect(isScheduleConsistent({ start: MON_04, end: MON_04, duration: 1 }, MON_FRI)).toBe(true);
    expect(isScheduleConsistent({ start: MON_04, end: TUE_05, duration: 0 }, MON_FRI)).toBe(false);

    // Weekend-only range has 0 working days when Working Days ON, 2 when OFF
    expect(isScheduleConsistent({ start: SAT_09, end: SUN_10, duration: 0 }, MON_FRI)).toBe(true);
    expect(isScheduleConsistent({ start: SAT_09, end: SUN_10, duration: 0 }, DISABLED)).toBe(false);
    expect(isScheduleConsistent({ start: SAT_09, end: SUN_10, duration: 2 }, DISABLED)).toBe(true);

    // Invalid calendar / date / duration
    expect(isScheduleConsistent(EMPTY, EMPTY_CAL)).toBe(false);
    expect(isScheduleConsistent({ start: '2027-02-30', end: null, duration: null }, MON_FRI)).toBe(
      false,
    );
    expect(isScheduleConsistent({ start: null, end: '2027-13-01', duration: null }, MON_FRI)).toBe(
      false,
    );
    expect(isScheduleConsistent({ start: null, end: null, duration: 10000 }, MON_FRI)).toBe(false);
  });

  it('S-14 editing end to equal start on a milestone keeps duration 0', () => {
    const kept = syncScheduleFields(
      { start: MON_04, end: MON_04, duration: 0 },
      { field: 'end', value: MON_04 },
      MON_FRI,
    );
    expect(kept).toEqual({ ok: true, value: { start: MON_04, end: MON_04, duration: 0 } });

    const nonMilestone = syncScheduleFields(
      { start: MON_04, end: WED_06, duration: 3 },
      { field: 'end', value: MON_04 },
      MON_FRI,
    );
    expect(nonMilestone).toEqual({ ok: true, value: { start: MON_04, end: MON_04, duration: 1 } });
  });

  it('weekend-only range synced via syncScheduleFields passes isScheduleConsistent', () => {
    const res = syncScheduleFields(
      { start: SAT_09, end: null, duration: null },
      { field: 'end', value: SUN_10 },
      MON_FRI,
    );
    expect(res).toEqual({ ok: true, value: { start: SAT_09, end: SUN_10, duration: 0 } });
    if (res.ok) {
      expect(isScheduleConsistent(res.value, MON_FRI)).toBe(true);
    }
  });

  it('rejects invalid calendar, invalid dates, derived out-of-range dates, and overflowed durations', () => {
    expect(syncScheduleFields(EMPTY, { field: 'start', value: MON_04 }, EMPTY_CAL)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_CALENDAR' },
    });

    expect(syncScheduleFields(EMPTY, { field: 'start', value: '2027-02-30' }, MON_FRI)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_DATE' },
    });
    expect(syncScheduleFields(EMPTY, { field: 'end', value: '2027-02-30' }, MON_FRI)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_DATE' },
    });

    // Derived date outside 1900–2199
    expect(
      syncScheduleFields(
        { start: '2199-12-30', end: null, duration: null },
        { field: 'duration', value: 10 },
        MON_FRI,
      ),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_DATE' } });
    expect(
      syncScheduleFields(
        { start: null, end: '1900-01-02', duration: null },
        { field: 'duration', value: 10 },
        MON_FRI,
      ),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_DATE' } });

    // Derived duration > 9999
    expect(
      syncScheduleFields(
        { start: '1900-01-01', end: null, duration: null },
        { field: 'end', value: '2199-12-31' },
        MON_FRI,
      ),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_DURATION' } });
  });
});
