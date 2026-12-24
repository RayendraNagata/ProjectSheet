import { describe, expect, it } from 'vitest';
import { recalculate } from './recalculate';
import type { EngineDependency, EngineInput, EngineOptions, EngineRow } from './types';

const MON_FRI = { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] as const };
const DISABLED = { enabled: false, workingWeekdays: [] as const };

const MON_04 = '2027-01-04';
const TUE_05 = '2027-01-05';
const FRI_08 = '2027-01-08';
const SAT_09 = '2027-01-09';
const MON_11 = '2027-01-11';
const TUE_12 = '2027-01-12';
const WED_13 = '2027-01-13';
const FRI_15 = '2027-01-15';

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

function makeDep(
  id: string,
  predecessorId: string,
  successorId: string,
  lagDays = 0,
): EngineDependency {
  return { id, predecessorId, successorId, lagDays };
}

function makeOptions(overrides: Partial<EngineOptions> = {}): EngineOptions {
  return {
    calendar: MON_FRI,
    autoSchedule: true,
    percentRollupMode: 'DURATION_WEIGHTED',
    statusRollup: null,
    doneOptionIds: [],
    ...overrides,
  };
}

function run(
  rows: EngineRow[],
  dependencies: EngineDependency[] = [],
  options: Partial<EngineOptions> = {},
) {
  return recalculate({ rows, dependencies, options: makeOptions(options) });
}

describe('engine/forward-pass', () => {
  it('F-01 A Mon 04–Fri 08, B (3d) -> Mon 11–Wed 13', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04, end: FRI_08, duration: 5 }),
        makeRow({ id: 'B', position: 'a1', duration: 3 }),
      ],
      [makeDep('d1', 'A', 'B')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({
      start: MON_11,
      end: WED_13,
      duration: 3,
      autoScheduled: true,
    });
  });

  it('F-02 lag +2d -> B Wed 13–Fri 15', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04, end: FRI_08, duration: 5 }),
        makeRow({ id: 'B', position: 'a1', duration: 3 }),
      ],
      [makeDep('d1', 'A', 'B', 2)],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({ start: WED_13, end: FRI_15, duration: 3 });
  });

  it('F-03 lead -1d -> B Fri 08–Tue 12', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04, end: FRI_08, duration: 5 }),
        makeRow({ id: 'B', position: 'a1', duration: 3 }),
      ],
      [makeDep('d1', 'A', 'B', -1)],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({ start: FRI_08, end: TUE_12, duration: 3 });
  });

  it('F-04 multiple predecessors -> max constraint wins', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04, end: TUE_05, duration: 2 }),
        makeRow({ id: 'B', position: 'a1', start: MON_04, end: FRI_08, duration: 5 }),
        makeRow({ id: 'C', position: 'a2', duration: 2 }),
      ],
      [makeDep('d1', 'A', 'C'), makeDep('d2', 'B', 'C')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('C')).toMatchObject({ start: MON_11, end: TUE_12, duration: 2 });
  });

  it('F-05 predecessor moved earlier pulls successor earlier (ASAP strict)', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04, end: TUE_05, duration: 2 }),
        makeRow({ id: 'B', position: 'a1', start: MON_11, end: WED_13, duration: 3 }),
      ],
      [makeDep('d1', 'A', 'B')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({ start: '2027-01-06', end: FRI_08, duration: 3 });
  });

  it('F-06 chain A -> B -> C propagates', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04, end: MON_04, duration: 1 }),
        makeRow({ id: 'B', position: 'a1', duration: 2 }),
        makeRow({ id: 'C', position: 'a2', duration: 2 }),
      ],
      [makeDep('d1', 'A', 'B'), makeDep('d2', 'B', 'C')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({ start: TUE_05, end: '2027-01-06', duration: 2 });
    expect(res.value.rows.get('C')).toMatchObject({ start: '2027-01-07', end: FRI_08, duration: 2 });
  });

  it('F-07 Auto-Schedule OFF leaves leaf dates untouched while rollups still run', () => {
    const res = run(
      [
        makeRow({ id: 'P', position: 'a0' }),
        makeRow({ id: 'A', parentId: 'P', position: 'a0', start: MON_04, end: FRI_08, duration: 5 }),
        makeRow({ id: 'B', parentId: 'P', position: 'a1', start: TUE_05, end: TUE_05, duration: 1 }),
      ],
      [makeDep('d1', 'A', 'B')],
      { autoSchedule: false },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({
      start: TUE_05,
      end: TUE_05,
      duration: 1,
      autoScheduled: false,
    });
    expect(res.value.rows.get('P')).toMatchObject({ start: MON_04, end: FRI_08, duration: 5 });
  });

  it('F-08 predecessor without end skipped with PREDECESSOR_WITHOUT_END', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04 }),
        makeRow({ id: 'B', position: 'a1', start: TUE_05, end: FRI_08, duration: 4 }),
      ],
      [makeDep('d1', 'A', 'B')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({
      start: TUE_05,
      end: FRI_08,
      duration: 4,
      autoScheduled: false,
    });
    expect(res.value.warnings).toEqual([
      { code: 'PREDECESSOR_WITHOUT_END', rowId: 'B', dependencyId: 'd1' },
    ]);
  });

  it('F-09 successor without dates/duration gets start = es, end stays null', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04, end: FRI_08, duration: 5 }),
        makeRow({ id: 'B', position: 'a1' }),
      ],
      [makeDep('d1', 'A', 'B')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({
      start: MON_11,
      end: null,
      duration: null,
      autoScheduled: true,
    });
  });

  it('F-10 Working Days OFF: B starts Sat 09', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04, end: FRI_08, duration: 5 }),
        makeRow({ id: 'B', position: 'a1', duration: 2 }),
      ],
      [makeDep('d1', 'A', 'B')],
      { calendar: DISABLED },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({
      start: SAT_09,
      end: '2027-01-10',
      duration: 2,
    });
  });

  it('F-11 milestone predecessor on Fri 08 -> successor Mon 11', () => {
    const res = run(
      [
        makeRow({ id: 'M', position: 'a0', start: FRI_08, end: FRI_08, duration: 0 }),
        makeRow({ id: 'B', position: 'a1', duration: 2 }),
      ],
      [makeDep('d1', 'M', 'B')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('M')?.isMilestone).toBe(true);
    expect(res.value.rows.get('B')).toMatchObject({ start: MON_11, end: TUE_12, duration: 2 });
  });

  it('F-12 parent as predecessor uses rolled-up end', () => {
    const res = run(
      [
        makeRow({ id: 'P', position: 'a0' }),
        makeRow({ id: 'A', parentId: 'P', position: 'a0', start: MON_04, end: TUE_05, duration: 2 }),
        makeRow({ id: 'B', parentId: 'P', position: 'a1', start: '2027-01-06', end: FRI_08, duration: 3 }),
        makeRow({ id: 'C', position: 'a1', duration: 2 }),
      ],
      [makeDep('d1', 'P', 'C')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('C')).toMatchObject({ start: MON_11, end: TUE_12, duration: 2 });
  });

  it('F-13 successor with only end earlier than es -> END_ADJUSTED', () => {
    const res = run(
      [
        makeRow({ id: 'A', position: 'a0', start: MON_04, end: FRI_08, duration: 5 }),
        makeRow({ id: 'B', position: 'a1', end: TUE_05 }),
      ],
      [makeDep('d1', 'A', 'B')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('B')).toMatchObject({ start: MON_11, end: MON_11, duration: 1 });
    expect(res.value.warnings).toEqual([{ code: 'END_ADJUSTED', rowId: 'B' }]);
  });

  it('F-14 changedRowIds lists only changed rows (rounded percent comparison)', () => {
    const res = run(
      [
        makeRow({
          id: 'A',
          position: 'a0',
          start: MON_04,
          end: FRI_08,
          duration: 5,
          percentComplete: 33.4,
        }),
        makeRow({ id: 'B', position: 'a1', duration: 2 }),
      ],
      [makeDep('d1', 'A', 'B')],
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.changedRowIds).toEqual(['B']);
  });

  it('F-15 idempotence', () => {
    const input: EngineInput = {
      rows: [
        makeRow({ id: 'P', position: 'a0' }),
        makeRow({ id: 'A', parentId: 'P', position: 'a0', start: MON_04, end: FRI_08, duration: 5, percentComplete: 50 }),
        makeRow({ id: 'B', parentId: 'P', position: 'a1', duration: 3, percentComplete: 100 }),
      ],
      dependencies: [makeDep('d1', 'A', 'B')],
      options: makeOptions(),
    };
    const first = recalculate(input);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const appliedRows: EngineRow[] = input.rows.map((r) => {
      const c = first.value.rows.get(r.id)!;
      return {
        ...r,
        start: c.start,
        end: c.end,
        duration: c.duration,
        percentComplete: c.percentComplete,
        statusOptionId: c.statusOptionId,
      };
    });

    const second = recalculate({ ...input, rows: appliedRows });
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    expect(second.value.changedRowIds).toEqual([]);
    expect(Array.from(second.value.rows.entries())).toEqual(Array.from(first.value.rows.entries()));
  });

  it('C-11 enabled calendar with no weekdays -> INVALID_CALENDAR via recalculate', () => {
    const res = run([makeRow({ id: 'A' })], [], {
      calendar: { enabled: true, workingWeekdays: [] },
    });
    expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_CALENDAR' } });
  });

  it('validates leaf inputs (END_BEFORE_START, INVALID_DATE, INVALID_DURATION) and out-of-range scheduled dates', () => {
    expect(
      run([makeRow({ id: 'A', start: MON_11, end: FRI_08 })], [], { autoSchedule: false }),
    ).toMatchObject({ ok: false, error: { code: 'END_BEFORE_START', rowIds: ['A'] } });

    expect(run([makeRow({ id: 'A', start: '2027-02-30' })])).toMatchObject({
      ok: false,
      error: { code: 'INVALID_DATE', rowIds: ['A'] },
    });
    expect(run([makeRow({ id: 'A', end: '2027-13-01' })])).toMatchObject({
      ok: false,
      error: { code: 'INVALID_DATE', rowIds: ['A'] },
    });
    expect(run([makeRow({ id: 'A', duration: -1 })])).toMatchObject({
      ok: false,
      error: { code: 'INVALID_DURATION', rowIds: ['A'] },
    });

    // Scheduled start / end overflowing year 2199
    expect(
      run(
        [
          makeRow({ id: 'A', position: 'a0', start: '2199-12-31', end: '2199-12-31', duration: 1 }),
          makeRow({ id: 'B', position: 'a1', duration: 1 }),
        ],
        [makeDep('d1', 'A', 'B')],
      ),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_DATE', rowIds: ['B'] } });
    expect(
      run(
        [
          makeRow({ id: 'A', position: 'a0', start: '2199-12-29', end: '2199-12-29', duration: 1 }),
          makeRow({ id: 'B', position: 'a1', duration: 5 }),
        ],
        [makeDep('d1', 'A', 'B')],
      ),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_DATE', rowIds: ['B'] } });
  });
});
