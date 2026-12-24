import { describe, expect, it } from 'vitest';
import { computeLagAdjustment } from './lag-adjust';
import { recalculate } from './recalculate';
import type { EngineDependency, EngineInput, EngineOptions, EngineRow } from './types';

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

function makeInput(
  rows: EngineRow[],
  dependencies: EngineDependency[],
  options: Partial<EngineOptions> = {},
): EngineInput {
  return {
    rows,
    dependencies,
    options: {
      calendar: MON_FRI,
      autoSchedule: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      statusRollup: null,
      doneOptionIds: [],
      ...options,
    },
  };
}

describe('engine/lag-adjust', () => {
  it('L-01 move later by 2 working days -> lag +2, recalculated start = target', () => {
    const input = makeInput(
      [
        makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
        makeRow({ id: 'B', position: 'a1', duration: 3 }),
      ],
      [{ id: 'd1', predecessorId: 'A', successorId: 'B', lagDays: 0 }],
    );
    const first = recalculate(input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const adjustedDeps = computeLagAdjustment(input, first.value, 'B', '2027-01-13');
    expect(adjustedDeps[0]?.lagDays).toBe(2);

    const second = recalculate({ ...input, dependencies: adjustedDeps });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.rows.get('B')?.start).toBe('2027-01-13');
  });

  it('L-02 move earlier -> negative lag, recalculated start = target', () => {
    const input = makeInput(
      [
        makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
        makeRow({ id: 'B', position: 'a1', duration: 3 }),
      ],
      [{ id: 'd1', predecessorId: 'A', successorId: 'B', lagDays: 0 }],
    );
    const first = recalculate(input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const adjustedDeps = computeLagAdjustment(input, first.value, 'B', '2027-01-07');
    expect(adjustedDeps[0]?.lagDays).toBe(-2);

    const second = recalculate({ ...input, dependencies: adjustedDeps });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.rows.get('B')?.start).toBe('2027-01-07');
  });

  it('L-03 two predecessors -> both lags shifted, start = target', () => {
    const input = makeInput(
      [
        makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-06', duration: 3 }),
        makeRow({ id: 'B', position: 'a1', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
        makeRow({ id: 'C', position: 'a2', duration: 2 }),
      ],
      [
        { id: 'd1', predecessorId: 'A', successorId: 'C', lagDays: 1 },
        { id: 'd2', predecessorId: 'B', successorId: 'C', lagDays: 0 },
      ],
    );
    const first = recalculate(input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const adjustedDeps = computeLagAdjustment(input, first.value, 'C', '2027-01-13');
    expect(adjustedDeps.map((d) => d.lagDays)).toEqual([3, 2]);

    const second = recalculate({ ...input, dependencies: adjustedDeps });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.rows.get('C')?.start).toBe('2027-01-13');
  });

  it('L-04 Working Days OFF variant', () => {
    const input = makeInput(
      [
        makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
        makeRow({ id: 'B', position: 'a1', duration: 2 }),
      ],
      [{ id: 'd1', predecessorId: 'A', successorId: 'B', lagDays: 0 }],
      { calendar: DISABLED },
    );
    const first = recalculate(input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Auto-scheduled B starts Sat 09; moving to Mon 11 shifts lag by +2 calendar days.
    const adjustedDeps = computeLagAdjustment(input, first.value, 'B', '2027-01-11');
    expect(adjustedDeps[0]?.lagDays).toBe(2);

    const second = recalculate({ ...input, dependencies: adjustedDeps });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.rows.get('B')?.start).toBe('2027-01-11');
  });

  it('handles weekend target, lag clamping, unchanged start, and non-auto-scheduled no-op', () => {
    const input = makeInput(
      [
        makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
        makeRow({ id: 'B', position: 'a1', duration: 2 }),
      ],
      [{ id: 'd1', predecessorId: 'A', successorId: 'B', lagDays: 0 }],
    );
    const first = recalculate(input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Weekend target Sat 09 from Mon 11 has workingDayDiff = -1 (lands on Fri 08 under ASAP Working Days ON).
    expect(computeLagAdjustment(input, first.value, 'B', '2027-01-09')[0]?.lagDays).toBe(-1);

    // Same start -> unchanged
    expect(computeLagAdjustment(input, first.value, 'B', '2027-01-11')[0]?.lagDays).toBe(0);

    // Auto-schedule OFF -> no-op
    const offInput = { ...input, options: { ...input.options, autoSchedule: false } };
    expect(computeLagAdjustment(offInput, first.value, 'B', '2027-01-15')[0]?.lagDays).toBe(0);

    // Unscheduled leaf A -> no-op
    expect(computeLagAdjustment(input, first.value, 'A', '2027-01-15')[0]?.lagDays).toBe(0);

    // Clamp to [-3650, 3650]
    expect(computeLagAdjustment(input, first.value, 'B', '2050-01-03')[0]?.lagDays).toBe(3650);
    expect(computeLagAdjustment(input, first.value, 'B', '2000-01-03')[0]?.lagDays).toBe(-3650);
  });
});
