import { describe, expect, it } from 'vitest';
import { recalculate } from './recalculate';
import type { EngineOptions, EngineRow } from './types';

const STATUS_CFG = {
  notStartedOptionId: 'not-started',
  inProgressOptionId: 'in-progress',
  doneOptionId: 'done',
};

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

function run(rows: EngineRow[], options: Partial<EngineOptions> = {}) {
  return recalculate({
    rows,
    dependencies: [],
    options: {
      calendar: { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] },
      autoSchedule: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      statusRollup: null,
      doneOptionIds: ['done'],
      ...options,
    },
  });
}

describe('engine/rollup', () => {
  it('R-01 parent start = MIN, end = MAX', () => {
    const res = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0', start: '2027-01-05', end: '2027-01-08', duration: 4 }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', start: '2027-01-04', end: '2027-01-12', duration: 7 }),
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('P')).toMatchObject({ start: '2027-01-04', end: '2027-01-12' });
  });

  it('R-02 three-level nested rollup', () => {
    const res = run([
      makeRow({ id: 'root' }),
      makeRow({ id: 'mid', parentId: 'root', position: 'a0' }),
      makeRow({ id: 'l1', parentId: 'mid', position: 'a0', start: '2027-01-04', end: '2027-01-06', duration: 3, percentComplete: 100 }),
      makeRow({ id: 'l2', parentId: 'mid', position: 'a1', start: '2027-01-07', end: '2027-01-08', duration: 2, percentComplete: 0 }),
      makeRow({ id: 'l3', parentId: 'root', position: 'a1', start: '2027-01-11', end: '2027-01-15', duration: 5, percentComplete: 100 }),
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('mid')).toMatchObject({
      start: '2027-01-04',
      end: '2027-01-08',
      duration: 5,
      percentComplete: 60,
    });
    expect(res.value.rows.get('root')).toMatchObject({
      start: '2027-01-04',
      end: '2027-01-15',
      duration: 10,
      percentComplete: 80,
    });
  });

  it('R-03 parent duration = working-day span of rolled dates', () => {
    const res = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0', start: '2027-01-04', end: '2027-01-05', duration: 2 }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', start: '2027-01-11', end: '2027-01-12', duration: 2 }),
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // Mon 04 -> Tue 12 is 7 working days (not 2 + 2 = 4)
    expect(res.value.rows.get('P')?.duration).toBe(7);
  });

  it('R-04 undated children ignored; all undated -> null dates', () => {
    const mixed = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0' }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
    ]);
    expect(mixed.ok).toBe(true);
    if (mixed.ok) {
      expect(mixed.value.rows.get('P')).toMatchObject({
        start: '2027-01-04',
        end: '2027-01-08',
        duration: 5,
      });
    }

    const allUndated = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0' }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1' }),
    ]);
    expect(allUndated.ok).toBe(true);
    if (allUndated.ok) {
      expect(allUndated.value.rows.get('P')).toMatchObject({
        start: null,
        end: null,
        duration: null,
      });
    }
  });

  it('R-05 SIMPLE: 0, 50, 100 -> 50', () => {
    const res = run(
      [
        makeRow({ id: 'P' }),
        makeRow({ id: 'A', parentId: 'P', position: 'a0', duration: 1, percentComplete: 0 }),
        makeRow({ id: 'B', parentId: 'P', position: 'a1', duration: 5, percentComplete: 50 }),
        makeRow({ id: 'C', parentId: 'P', position: 'a2', duration: 10, percentComplete: 100 }),
      ],
      { percentRollupMode: 'SIMPLE' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('P')?.percentComplete).toBe(50);
  });

  it('R-06 DURATION_WEIGHTED: (1d, 0%), (3d, 100%) -> 75', () => {
    const res = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0', duration: 1, percentComplete: 0 }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', duration: 3, percentComplete: 100 }),
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('P')?.percentComplete).toBe(75);
  });

  it('R-07 weighted with all-zero durations falls back to SIMPLE', () => {
    const res = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0', duration: 0, percentComplete: 0 }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', duration: 0, percentComplete: 100 }),
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('P')?.percentComplete).toBe(50);
  });

  it('R-08 null percent counts as 0 unless all null -> null', () => {
    const allNull = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0', duration: 2, percentComplete: null }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', duration: 2, percentComplete: null }),
    ]);
    expect(allNull.ok).toBe(true);
    if (allNull.ok) {
      expect(allNull.value.rows.get('P')?.percentComplete).toBeNull();
    }

    const partial = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0', duration: 2, percentComplete: null }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', duration: 2, percentComplete: 100 }),
    ]);
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.value.rows.get('P')?.percentComplete).toBe(50);
    }
  });

  it('R-09 rounding only at output (nested thirds)', () => {
    // sub1 and sub2 each average (100, 100, 0) = 66.666...% (rounds to 67%).
    // Unrounded root = (66.666... + 66.666... + 0) / 3 = 44.444... -> 44 (not 45 from 67+67).
    const res = run(
      [
        makeRow({ id: 'root' }),
        makeRow({ id: 'sub1', parentId: 'root', position: 'a0' }),
        makeRow({ id: 'a1', parentId: 'sub1', position: 'a0', percentComplete: 100 }),
        makeRow({ id: 'a2', parentId: 'sub1', position: 'a1', percentComplete: 100 }),
        makeRow({ id: 'a3', parentId: 'sub1', position: 'a2', percentComplete: 0 }),
        makeRow({ id: 'sub2', parentId: 'root', position: 'a1' }),
        makeRow({ id: 'b1', parentId: 'sub2', position: 'a0', percentComplete: 100 }),
        makeRow({ id: 'b2', parentId: 'sub2', position: 'a1', percentComplete: 100 }),
        makeRow({ id: 'b3', parentId: 'sub2', position: 'a2', percentComplete: 0 }),
        makeRow({ id: 'c1', parentId: 'root', position: 'a2', percentComplete: 0 }),
      ],
      { percentRollupMode: 'SIMPLE' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('sub1')?.percentComplete).toBe(67);
    expect(res.value.rows.get('sub2')?.percentComplete).toBe(67);
    expect(res.value.rows.get('root')?.percentComplete).toBe(44);
  });

  it('R-10 Auto-Status: all done -> done', () => {
    const res = run(
      [
        makeRow({ id: 'P' }),
        makeRow({ id: 'A', parentId: 'P', position: 'a0', statusOptionId: 'done' }),
        makeRow({ id: 'B', parentId: 'P', position: 'a1', statusOptionId: 'done' }),
      ],
      { statusRollup: STATUS_CFG },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('P')?.statusOptionId).toBe('done');
  });

  it('R-11 Auto-Status: one started -> in progress', () => {
    const byStatus = run(
      [
        makeRow({ id: 'P' }),
        makeRow({ id: 'A', parentId: 'P', position: 'a0', statusOptionId: 'not-started' }),
        makeRow({ id: 'B', parentId: 'P', position: 'a1', statusOptionId: 'in-progress' }),
      ],
      { statusRollup: STATUS_CFG },
    );
    expect(byStatus.ok).toBe(true);
    if (byStatus.ok) {
      expect(byStatus.value.rows.get('P')?.statusOptionId).toBe('in-progress');
    }

    const byPercent = run(
      [
        makeRow({ id: 'P' }),
        makeRow({ id: 'A', parentId: 'P', position: 'a0', statusOptionId: 'not-started', percentComplete: 25 }),
        makeRow({ id: 'B', parentId: 'P', position: 'a1', statusOptionId: 'not-started' }),
      ],
      { statusRollup: STATUS_CFG },
    );
    expect(byPercent.ok).toBe(true);
    if (byPercent.ok) {
      expect(byPercent.value.rows.get('P')?.statusOptionId).toBe('in-progress');
    }
  });

  it('R-12 Auto-Status: none started -> not started', () => {
    const res = run(
      [
        makeRow({ id: 'P' }),
        makeRow({ id: 'A', parentId: 'P', position: 'a0', statusOptionId: 'not-started', percentComplete: 0 }),
        makeRow({ id: 'B', parentId: 'P', position: 'a1', statusOptionId: null, percentComplete: null }),
      ],
      { statusRollup: STATUS_CFG },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('P')?.statusOptionId).toBe('not-started');
  });

  it('R-13 statusRollup = null -> parent status untouched', () => {
    const res = run(
      [
        makeRow({ id: 'P', statusOptionId: 'custom-status' }),
        makeRow({ id: 'A', parentId: 'P', position: 'a0', statusOptionId: 'done' }),
      ],
      { statusRollup: null },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('P')?.statusOptionId).toBe('custom-status');
  });

  it('R-14 parent of same-day milestones -> duration 0, isMilestone = false', () => {
    const res = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'M1', parentId: 'P', position: 'a0', start: '2027-01-08', end: '2027-01-08', duration: 0 }),
      makeRow({ id: 'M2', parentId: 'P', position: 'a1', start: '2027-01-08', end: '2027-01-08', duration: 0 }),
    ]);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('P')).toMatchObject({
      start: '2027-01-08',
      end: '2027-01-08',
      duration: 0,
      isParent: true,
      isMilestone: false,
    });
  });

  it('handles partial-date children cleanly without invalid durations', () => {
    const partial = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0', start: '2027-01-04', end: null }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', start: null, end: '2027-01-08' }),
    ]);
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.value.rows.get('P')).toMatchObject({
        start: '2027-01-04',
        end: '2027-01-08',
        duration: 5,
      });
    }

    // Start-only child later than end-only child clamps end = start with END_ADJUSTED.
    const inverted = run([
      makeRow({ id: 'P' }),
      makeRow({ id: 'A', parentId: 'P', position: 'a0', start: '2027-01-11', end: null }),
      makeRow({ id: 'B', parentId: 'P', position: 'a1', start: null, end: '2027-01-08' }),
    ]);
    expect(inverted.ok).toBe(true);
    if (inverted.ok) {
      expect(inverted.value.rows.get('P')).toMatchObject({
        start: '2027-01-11',
        end: '2027-01-11',
        duration: 1,
      });
      expect(inverted.value.warnings).toEqual([{ code: 'END_ADJUSTED', rowId: 'P' }]);
    }
  });
});
