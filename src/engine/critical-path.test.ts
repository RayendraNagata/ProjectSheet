import { describe, expect, it } from 'vitest';
import { computeCriticalPath } from './critical-path';
import { recalculate } from './recalculate';
import type { EngineDependency, EngineInput, EngineOptions, EngineRow } from './types';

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
  dependencies: EngineDependency[] = [],
  options: Partial<EngineOptions> = {},
): EngineInput {
  return {
    rows,
    dependencies,
    options: {
      calendar: { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] },
      autoSchedule: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      statusRollup: null,
      doneOptionIds: [],
      ...options,
    },
  };
}

function compute(input: EngineInput) {
  const res = recalculate(input);
  expect(res.ok).toBe(true);
  if (!res.ok) throw new Error(res.error.message);
  return computeCriticalPath(input, res.value);
}

describe('engine/critical-path', () => {
  it('CP-01 single chain -> all critical', () => {
    const cp = compute(
      makeInput(
        [
          makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-06', duration: 3 }),
          makeRow({ id: 'B', position: 'a1', duration: 2 }),
          makeRow({ id: 'C', position: 'a2', duration: 1 }),
        ],
        [
          { id: 'd1', predecessorId: 'A', successorId: 'B', lagDays: 0 },
          { id: 'd2', predecessorId: 'B', successorId: 'C', lagDays: 0 },
        ],
      ),
    );
    expect([...cp.criticalRowIds].sort()).toEqual(['A', 'B', 'C']);
    expect([...cp.criticalDependencyIds].sort()).toEqual(['d1', 'd2']);
    expect(cp.totalFloat.get('A')).toBe(0);
    expect(cp.totalFloat.get('B')).toBe(0);
    expect(cp.totalFloat.get('C')).toBe(0);
  });

  it('CP-02 parallel branch with 2 days slack -> not critical, float 2', () => {
    const cp = compute(
      makeInput([
        makeRow({ id: 'Long', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
        makeRow({ id: 'Short', position: 'a1', start: '2027-01-04', end: '2027-01-06', duration: 3 }),
      ]),
    );
    expect([...cp.criticalRowIds]).toEqual(['Long']);
    expect(cp.totalFloat.get('Long')).toBe(0);
    expect(cp.totalFloat.get('Short')).toBe(2);
  });

  it('CP-03 lag affects float (and negative lag backward pass)', () => {
    const positiveLag = compute(
      makeInput(
        [
          makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-06', duration: 3 }),
          makeRow({ id: 'B', position: 'a1', duration: 2 }),
          makeRow({ id: 'C', position: 'a2', start: '2027-01-04', end: '2027-01-13', duration: 8 }),
        ],
        [{ id: 'd1', predecessorId: 'A', successorId: 'B', lagDays: 2 }],
      ),
    );
    // A (Mon–Wed) +2d lag -> B (Mon 11–Tue 12); C ends Wed 13 -> float 1 for A & B.
    expect(positiveLag.totalFloat.get('A')).toBe(1);
    expect(positiveLag.totalFloat.get('B')).toBe(1);
    expect([...positiveLag.criticalRowIds]).toEqual(['C']);

    // Lead -1d through a milestone keeps the whole chain critical.
    const withMilestoneLead = compute(
      makeInput(
        [
          makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
          makeRow({ id: 'M', position: 'a1', duration: 0 }),
          makeRow({ id: 'B', position: 'a2', duration: 2 }),
        ],
        [
          { id: 'd1', predecessorId: 'A', successorId: 'M', lagDays: -1 },
          { id: 'd2', predecessorId: 'M', successorId: 'B', lagDays: 0 },
        ],
      ),
    );
    expect([...withMilestoneLead.criticalRowIds].sort()).toEqual(['A', 'B', 'M']);
    expect([...withMilestoneLead.criticalDependencyIds].sort()).toEqual(['d1', 'd2']);
  });

  it('CP-04 parent critical when a descendant is critical', () => {
    const cp = compute(
      makeInput([
        makeRow({ id: 'Root', position: 'a0' }),
        makeRow({ id: 'SubCrit', parentId: 'Root', position: 'a0' }),
        makeRow({ id: 'CritLeaf', parentId: 'SubCrit', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
        makeRow({ id: 'SubSlack', parentId: 'Root', position: 'a1' }),
        makeRow({ id: 'SlackLeaf', parentId: 'SubSlack', position: 'a0', start: '2027-01-04', end: '2027-01-05', duration: 2 }),
      ]),
    );
    expect([...cp.criticalRowIds].sort()).toEqual(['CritLeaf', 'Root', 'SubCrit']);
    expect(cp.criticalRowIds.has('SubSlack')).toBe(false);
  });

  it('CP-05 parent-as-predecessor expanded to leaf descendants', () => {
    const cp = compute(
      makeInput(
        [
          makeRow({ id: 'P', position: 'a0' }),
          makeRow({ id: 'A', parentId: 'P', position: 'a0', start: '2027-01-04', end: '2027-01-05', duration: 2 }),
          makeRow({ id: 'B', parentId: 'P', position: 'a1', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
          makeRow({ id: 'C', position: 'a1', duration: 2 }),
        ],
        [{ id: 'd_p_c', predecessorId: 'P', successorId: 'C', lagDays: 0 }],
      ),
    );
    expect(cp.totalFloat.get('B')).toBe(0);
    expect(cp.totalFloat.get('A')).toBe(3);
    expect([...cp.criticalRowIds].sort()).toEqual(['B', 'C', 'P']);
    expect([...cp.criticalDependencyIds]).toEqual(['d_p_c']);
  });

  it('CP-06 undated rows excluded', () => {
    const cp = compute(
      makeInput([
        makeRow({ id: 'A', position: 'a0', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
        makeRow({ id: 'StartOnly', position: 'a1', start: '2027-01-04' }),
        makeRow({ id: 'Empty', position: 'a2' }),
      ]),
    );
    expect(cp.totalFloat.has('StartOnly')).toBe(false);
    expect(cp.totalFloat.has('Empty')).toBe(false);
    expect([...cp.criticalRowIds]).toEqual(['A']);
  });

  it('CP-07 only driving dependencies marked critical (and negative float with Auto-Schedule OFF)', () => {
    const cp = compute(
      makeInput(
        [
          makeRow({ id: 'ShortPred', position: 'a0', start: '2027-01-04', end: '2027-01-05', duration: 2 }),
          makeRow({ id: 'DrivePred', position: 'a1', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
          makeRow({ id: 'Succ', position: 'a2', duration: 2 }),
          makeRow({ id: 'ShortCritBridge', position: 'a3', start: '2027-01-04', end: '2027-01-08', duration: 5 }),
        ],
        [
          { id: 'd_non_drive', predecessorId: 'ShortPred', successorId: 'Succ', lagDays: 0 },
          { id: 'd_drive', predecessorId: 'DrivePred', successorId: 'Succ', lagDays: 0 },
          { id: 'd_slack_to_crit', predecessorId: 'ShortCritBridge', successorId: 'Succ', lagDays: -1 },
        ],
      ),
    );
    expect(cp.criticalDependencyIds.has('d_drive')).toBe(true);
    expect(cp.criticalDependencyIds.has('d_non_drive')).toBe(false);
    expect(cp.criticalDependencyIds.has('d_slack_to_crit')).toBe(false);

    // Negative float when Auto-Schedule OFF
    const manual = compute(
      makeInput(
        [
          makeRow({ id: 'A', position: 'a0', start: '2027-01-06', end: '2027-01-08', duration: 3 }),
          makeRow({ id: 'B', position: 'a1', start: '2027-01-06', end: '2027-01-07', duration: 2 }),
        ],
        [{ id: 'd1', predecessorId: 'A', successorId: 'B', lagDays: 0 }],
        { autoSchedule: false },
      ),
    );
    expect(manual.totalFloat.get('A')).toBeLessThan(0);
    expect(manual.criticalRowIds.has('A')).toBe(true);
  });

  it('CP-08 empty sheet -> empty result', () => {
    const cp = compute(makeInput([]));
    expect(cp.criticalRowIds.size).toBe(0);
    expect(cp.criticalDependencyIds.size).toBe(0);
    expect(cp.totalFloat.size).toBe(0);
  });
});
