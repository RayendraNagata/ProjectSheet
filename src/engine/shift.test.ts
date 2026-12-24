import { describe, expect, it } from 'vitest';
import { recalculate } from './recalculate';
import { shiftSchedule } from './shift';
import type { EngineDependency, EngineRow } from './types';

const MON_FRI = { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] as const };
const DISABLED = { enabled: false, workingWeekdays: [] as const };

function makeRow(overrides: Partial<EngineRow> & { id: string }): EngineRow {
  return {
    parentId: null,
    position: 'a0',
    start: null,
    end: null,
    duration: null,
    percentComplete: null,
    statusOptionId: null,
    ...overrides,
  };
}

describe('engine/shift', () => {
  it('SH-01 whole-week offset preserves weekday pattern', () => {
    const rows = [
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', start: '2027-01-11', end: '2027-01-13', duration: 3 }),
    ];
    const shifted = shiftSchedule(rows, '2027-01-18', MON_FRI);

    expect(shifted.offsetDays).toBe(14);
    expect(shifted.rows.find((r) => r.id === 'A')).toMatchObject({
      start: '2027-01-18',
      end: '2027-01-22',
    });
    expect(shifted.rows.find((r) => r.id === 'B')).toMatchObject({
      start: '2027-01-25',
      end: '2027-01-27',
    });
    // Parent left untouched for subsequent recalculate.
    expect(shifted.rows.find((r) => r.id === 'P')).toMatchObject({ start: null, end: null });
  });

  it('SH-02 shifted start on Saturday snaps to Monday and recomputes end from duration', () => {
    const rows = [
      makeRow({ id: 'A', start: '2027-01-04', end: '2027-01-06', duration: 3 }),
      makeRow({ id: 'M', start: '2027-01-04', end: '2027-01-04', duration: 0 }),
    ];
    // 2027-01-09 is Saturday
    const shifted = shiftSchedule(rows, '2027-01-09', MON_FRI);
    expect(shifted.rows.find((r) => r.id === 'A')).toMatchObject({
      start: '2027-01-11',
      end: '2027-01-13',
    });
    expect(shifted.rows.find((r) => r.id === 'M')).toMatchObject({
      start: '2027-01-11',
      end: '2027-01-11',
    });

    // Working Days OFF does not snap Saturday.
    const calShifted = shiftSchedule(rows, '2027-01-09', DISABLED);
    expect(calShifted.rows.find((r) => r.id === 'A')).toMatchObject({
      start: '2027-01-09',
      end: '2027-01-11',
    });
  });

  it('SH-03 undated rows unchanged and partial-date leaves shift cleanly', () => {
    const rows = [
      makeRow({ id: 'A', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
      makeRow({ id: 'U' }),
      makeRow({ id: 'SOnly', start: '2027-01-05', end: null }),
      makeRow({ id: 'EOnly', start: null, end: '2027-01-08' }), // Fri -> +1d = Sat (no snap)
    ];
    const shifted = shiftSchedule(rows, '2027-01-05', MON_FRI);

    expect(shifted.offsetDays).toBe(1);
    expect(shifted.rows.find((r) => r.id === 'U')).toMatchObject({ start: null, end: null });
    expect(shifted.rows.find((r) => r.id === 'SOnly')).toMatchObject({
      start: '2027-01-06',
      end: null,
    });
    expect(shifted.rows.find((r) => r.id === 'EOnly')).toMatchObject({
      start: null,
      end: '2027-01-09',
    });
  });

  it('SH-04 returns offsetDays (and 0 when no leaf has a start date)', () => {
    expect(shiftSchedule([makeRow({ id: 'U' })], '2027-02-01', MON_FRI).offsetDays).toBe(0);
    expect(
      shiftSchedule(
        [makeRow({ id: 'A', start: '2027-01-11', end: '2027-01-15', duration: 5 })],
        '2027-01-04',
        MON_FRI,
      ).offsetDays,
    ).toBe(-7);
  });

  it('SH-05 dependencies still satisfied after recalculate', () => {
    const rows = [
      makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
      makeRow({ id: 'B', position: 'a1', start: '2027-01-11', end: '2027-01-13', duration: 3 }),
    ];
    const dependencies: EngineDependency[] = [
      { id: 'd1', predecessorId: 'A', successorId: 'B', lagDays: 0 },
    ];
    const shifted = shiftSchedule(rows, '2027-01-25', MON_FRI);
    const recalculated = recalculate({
      rows: shifted.rows,
      dependencies,
      options: {
        calendar: MON_FRI,
        autoSchedule: true,
        percentRollupMode: 'DURATION_WEIGHTED',
        statusRollup: null,
        doneOptionIds: [],
      },
    });
    expect(recalculated.ok).toBe(true);
    if (!recalculated.ok) return;

    expect(recalculated.value.changedRowIds).toEqual([]);
    expect(recalculated.value.rows.get('A')).toMatchObject({
      start: '2027-01-25',
      end: '2027-01-29',
    });
    expect(recalculated.value.rows.get('B')).toMatchObject({
      start: '2027-02-01',
      end: '2027-02-03',
    });
  });
});
