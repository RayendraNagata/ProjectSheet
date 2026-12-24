import { describe, expect, it } from 'vitest';
import { addWorkingDays, endFromStartDuration } from './calendar';
import { recalculate } from './recalculate';
import type { EngineDependency, EngineInput, EngineRow, WorkingCalendar } from './types';

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function makeFixture(): EngineInput {
  const rows: EngineRow[] = [
    {
      id: 'P1',
      parentId: null,
      position: 'a0',
      start: null,
      end: null,
      duration: null,
      percentComplete: null,
      statusOptionId: null,
    },
    {
      id: 'A',
      parentId: 'P1',
      position: 'a0',
      start: '2027-01-04',
      end: '2027-01-08',
      duration: 5,
      percentComplete: 100,
      statusOptionId: 'done',
    },
    {
      id: 'B',
      parentId: 'P1',
      position: 'a1',
      start: null,
      end: null,
      duration: 3,
      percentComplete: 50,
      statusOptionId: 'in-progress',
    },
    {
      id: 'C',
      parentId: null,
      position: 'a1',
      start: null,
      end: null,
      duration: 2,
      percentComplete: 0,
      statusOptionId: 'not-started',
    },
  ];
  const dependencies: EngineDependency[] = [
    { id: 'd1', predecessorId: 'A', successorId: 'B', lagDays: 0 },
    { id: 'd2', predecessorId: 'P1', successorId: 'C', lagDays: 1 },
  ];
  return {
    rows,
    dependencies,
    options: {
      calendar: { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] },
      autoSchedule: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      statusRollup: {
        notStartedOptionId: 'not-started',
        inProgressOptionId: 'in-progress',
        doneOptionId: 'done',
      },
      doneOptionIds: ['done'],
    },
  };
}

describe('engine/recalculate', () => {
  it('I-03 inputs are not mutated (deep-frozen fixtures)', () => {
    const frozen = deepFreeze(makeFixture());
    const res = recalculate(frozen);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows.get('P1')).toMatchObject({
      start: '2027-01-04',
      end: '2027-01-13',
      duration: 8,
      percentComplete: 81,
      statusOptionId: 'in-progress',
    });
    expect(res.value.rows.get('C')).toMatchObject({
      start: '2027-01-15',
      end: '2027-01-18',
      duration: 2,
    });
  });

  it('I-04 shuffled input order yields identical output', () => {
    const base = makeFixture();
    const baseWithWarning: EngineInput = {
      ...base,
      rows: [
        ...base.rows,
        {
          id: 'U',
          parentId: null,
          position: 'a2',
          start: '2027-01-04',
          end: null,
          duration: null,
          percentComplete: null,
          statusOptionId: null,
        },
        {
          id: 'D',
          parentId: null,
          position: 'a3',
          start: null,
          end: null,
          duration: 1,
          percentComplete: null,
          statusOptionId: null,
        },
      ],
      dependencies: [
        ...base.dependencies,
        { id: 'd_u_d', predecessorId: 'U', successorId: 'D', lagDays: 0 },
        { id: 'd_a_d', predecessorId: 'A', successorId: 'D', lagDays: 0 },
      ],
    };

    const expected = recalculate(baseWithWarning);
    expect(expected.ok).toBe(true);
    if (!expected.ok) return;

    const permutations = [
      { rows: [...baseWithWarning.rows].reverse(), dependencies: [...baseWithWarning.dependencies].reverse() },
      {
        rows: [
          baseWithWarning.rows[4]!,
          baseWithWarning.rows[1]!,
          baseWithWarning.rows[5]!,
          baseWithWarning.rows[0]!,
          baseWithWarning.rows[3]!,
          baseWithWarning.rows[2]!,
        ],
        dependencies: [
          baseWithWarning.dependencies[2]!,
          baseWithWarning.dependencies[0]!,
          baseWithWarning.dependencies[3]!,
          baseWithWarning.dependencies[1]!,
        ],
      },
    ];

    for (const perm of permutations) {
      const actual = recalculate({ ...baseWithWarning, ...perm });
      expect(actual.ok).toBe(true);
      if (!actual.ok) continue;

      expect(actual.value.order).toEqual(expected.value.order);
      expect(Array.from(actual.value.rows.entries())).toEqual(
        Array.from(expected.value.rows.entries()),
      );
      expect(actual.value.changedRowIds).toEqual(expected.value.changedRowIds);
      expect(actual.value.warnings).toEqual(expected.value.warnings);
    }
  });

  it('I-02 500 rows / 600 deps completes < 50 ms locally (CI threshold 250 ms)', () => {
    const calendar: WorkingCalendar = { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] };
    const startBase = '2027-01-04';
    const rows: EngineRow[] = [];
    const dependencies: EngineDependency[] = [];
    const wpSubtasks: string[][][] = []; // [phase][wsIdx * 3 + wpIdx][tIdx]
    const wsDirect0: string[][] = [];
    const wsDirect1: string[][] = [];
    const phaseMilestones: string[] = [];

    const makePos = (idx: number): string => `a${String(idx).padStart(3, '0')}`;
    let depIdx = 0;
    const addDep = (predecessorId: string, successorId: string, lagDays = 0): void => {
      dependencies.push({
        id: `d-${++depIdx}`,
        predecessorId,
        successorId,
        lagDays,
      });
    };

    const statusOptions = ['not-started', 'in-progress', 'done'] as const;
    let wpGlobal = 0;

    for (let p = 0; p < 5; p++) {
      const phaseId = `phase-${p}`;
      rows.push({
        id: phaseId,
        parentId: null,
        position: makePos(p),
        start: null,
        end: null,
        duration: null,
        percentComplete: null,
        statusOptionId: null,
      });

      const phaseWps: string[][] = [];
      const phaseDirect0: string[] = [];
      const phaseDirect1: string[] = [];

      for (let w = 0; w < 4; w++) {
        const wsId = `ws-${p}-${w}`;
        rows.push({
          id: wsId,
          parentId: phaseId,
          position: makePos(w),
          start: null,
          end: null,
          duration: null,
          percentComplete: null,
          statusOptionId: null,
        });

        for (let k = 0; k < 3; k++) {
          const wpId = `wp-${p}-${w}-${k}`;
          rows.push({
            id: wpId,
            parentId: wsId,
            position: makePos(k),
            start: null,
            end: null,
            duration: null,
            percentComplete: null,
            statusOptionId: null,
          });

          const taskCount = wpGlobal < 10 ? 7 : 6;
          wpGlobal += 1;
          const subtasks: string[] = [];

          for (let t = 0; t < taskCount; t++) {
            const taskId = `task-${p}-${w}-${k}-${t}`;
            const duration = 2 + ((p + w + k + t) % 4);
            const isSeededStart = p === 0 && t === 0;
            const start = isSeededStart ? addWorkingDays(startBase, w + k, calendar) : null;
            const end = start !== null ? endFromStartDuration(start, duration, calendar) : null;
            const status = statusOptions[(p + t) % statusOptions.length]!;
            const percentComplete = status === 'done' ? 100 : status === 'in-progress' ? 50 : 0;

            rows.push({
              id: taskId,
              parentId: wpId,
              position: makePos(t),
              start,
              end,
              duration,
              percentComplete,
              statusOptionId: status,
            });
            subtasks.push(taskId);

            if (t > 0) {
              const lag = t % 5 === 0 ? 2 : t % 7 === 0 ? -1 : 0;
              addDep(subtasks[t - 1]!, taskId, lag);
            }
          }
          phaseWps.push(subtasks);
        }

        const d0Id = `direct-${p}-${w}-0`;
        const d1Id = `direct-${p}-${w}-1`;
        rows.push({
          id: d0Id,
          parentId: wsId,
          position: makePos(3),
          start: null,
          end: null,
          duration: 3,
          percentComplete: p === 0 ? 100 : 0,
          statusOptionId: p === 0 ? 'done' : 'not-started',
        });
        rows.push({
          id: d1Id,
          parentId: wsId,
          position: makePos(4),
          start: null,
          end: null,
          duration: w % 2 === 1 ? 0 : 2,
          percentComplete: p === 0 ? 100 : 0,
          statusOptionId: p === 0 ? 'done' : 'not-started',
        });
        phaseDirect0.push(d0Id);
        phaseDirect1.push(d1Id);
      }

      const milestoneId = `ms-${p}`;
      rows.push({
        id: milestoneId,
        parentId: phaseId,
        position: makePos(4),
        start: null,
        end: null,
        duration: 0,
        percentComplete: p === 0 ? 100 : 0,
        statusOptionId: p === 0 ? 'done' : 'not-started',
      });

      wpSubtasks.push(phaseWps);
      wsDirect0.push(phaseDirect0);
      wsDirect1.push(phaseDirect1);
      phaseMilestones.push(milestoneId);
    }

    // Intra-workstream convergence (80 deps)
    for (let p = 0; p < 5; p++) {
      for (let w = 0; w < 4; w++) {
        const wp0 = wpSubtasks[p]![w * 3]!;
        const wp1 = wpSubtasks[p]![w * 3 + 1]!;
        const wp2 = wpSubtasks[p]![w * 3 + 2]!;
        const d0 = wsDirect0[p]![w]!;
        const d1 = wsDirect1[p]![w]!;
        addDep(wp0[wp0.length - 1]!, d0);
        addDep(wp1[wp1.length - 1]!, d0, 1);
        addDep(wp2[wp2.length - 1]!, d1);
        addDep(d0, d1);
      }
    }

    // Phase sign-off fan-in (20 deps)
    for (let p = 0; p < 5; p++) {
      for (let w = 0; w < 4; w++) {
        addDep(wsDirect1[p]![w]!, phaseMilestones[p]!);
      }
    }

    // Phase handoffs (48 deps)
    for (let p = 1; p < 5; p++) {
      const prevMs = phaseMilestones[p - 1]!;
      for (let wp = 0; wp < 12; wp++) {
        addDep(prevMs, wpSubtasks[p]![wp]![0]!, wp % 4 === 0 ? 1 : 0);
      }
    }

    // Forward cross-package links within each phase (142 deps -> total 600)
    const seenPairs = new Set(dependencies.map((d) => `${d.predecessorId}\0${d.successorId}`));
    for (let p = 0; p < 5 && dependencies.length < 600; p++) {
      const phaseWps = wpSubtasks[p]!;
      for (let t = 0; t < 5 && dependencies.length < 600; t++) {
        for (let wp = 0; wp < 12 && dependencies.length < 600; wp++) {
          const pred = phaseWps[wp]![t];
          const targetWp = (wp + 1 + (t % 3)) % 12;
          const succ = phaseWps[targetWp]![t + 1];
          if (!pred || !succ) continue;
          const key = `${pred}\0${succ}`;
          if (seenPairs.has(key)) continue;
          seenPairs.add(key);
          addDep(pred, succ, t === 2 ? 1 : 0);
        }
      }
    }

    expect(rows).toHaveLength(500);
    expect(dependencies).toHaveLength(600);

    const input: EngineInput = {
      rows,
      dependencies,
      options: {
        calendar,
        autoSchedule: true,
        percentRollupMode: 'DURATION_WEIGHTED',
        statusRollup: {
          notStartedOptionId: 'not-started',
          inProgressOptionId: 'in-progress',
          doneOptionId: 'done',
        },
        doneOptionIds: ['done'],
      },
    };

    // Warm up JIT, then take best of 3 runs to filter parallel-worker scheduling spikes.
    const warmup = recalculate(input);
    expect(warmup.ok).toBe(true);
    if (!warmup.ok) return;

    let res = warmup;
    let bestElapsedMs = Infinity;
    for (let run = 0; run < 3; run++) {
      const t0 = performance.now();
      const attempt = recalculate(input);
      const elapsed = performance.now() - t0;
      expect(attempt.ok).toBe(true);
      if (!attempt.ok) return;
      res = attempt;
      if (elapsed < bestElapsedMs) {
        bestElapsedMs = elapsed;
      }
    }

    expect(res.value.order).toHaveLength(500);
    expect(res.value.warnings).toEqual([]);

    const thresholdMs = typeof process !== 'undefined' && process.env.CI ? 250 : 50;
    expect(bestElapsedMs).toBeLessThan(thresholdMs);

    // Idempotence check: feeding computed values back yields zero changes.
    const secondInput: EngineInput = {
      ...input,
      rows: rows.map((row) => {
        const computed = res.value.rows.get(row.id)!;
        return {
          ...row,
          start: computed.start,
          end: computed.end,
          duration: computed.duration,
          percentComplete: computed.percentComplete,
          statusOptionId: computed.statusOptionId,
        };
      }),
    };
    const second = recalculate(secondInput);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.changedRowIds).toEqual([]);
  });
});
