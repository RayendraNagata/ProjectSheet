import { describe, expect, it } from 'vitest';
import { buildScheduleGraph, validateDependencySet } from './graph';
import { buildTree } from './tree';
import type { EngineDependency, EngineInput, EngineRow } from './types';

function makeRow(id: string, parentId: string | null = null, position = 'a0'): EngineRow {
  return {
    id,
    parentId,
    position,
    start: null,
    end: null,
    duration: null,
    percentComplete: null,
    statusOptionId: null,
  };
}

function makeDep(id: string, predecessorId: string, successorId: string, lagDays = 0): EngineDependency {
  return { id, predecessorId, successorId, lagDays };
}

function makeInput(rows: EngineRow[], dependencies: EngineDependency[] = []): EngineInput {
  return {
    rows,
    dependencies,
    options: {
      calendar: { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] },
      autoSchedule: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      statusRollup: null,
      doneOptionIds: [],
    },
  };
}

describe('engine/graph', () => {
  it('G-01 SELF_DEPENDENCY', () => {
    const input = makeInput([makeRow('A', null, 'a0')]);
    const res = validateDependencySet(input, 'A', [{ predecessorId: 'A', lagDays: 0 }]);
    expect(res).toMatchObject({ ok: false, error: { code: 'SELF_DEPENDENCY', rowIds: ['A'] } });
  });

  it('G-02 DUPLICATE_DEPENDENCY', () => {
    const input = makeInput([makeRow('A', null, 'a0'), makeRow('B', null, 'a1')]);
    const res = validateDependencySet(input, 'B', [
      { predecessorId: 'A', lagDays: 0 },
      { predecessorId: 'A', lagDays: 2 },
    ]);
    expect(res).toMatchObject({
      ok: false,
      error: { code: 'DUPLICATE_DEPENDENCY', rowIds: ['A', 'B'] },
    });
  });

  it('G-03 direct cycle A -> B -> A', () => {
    const input = makeInput(
      [makeRow('A', null, 'a0'), makeRow('B', null, 'a1')],
      [makeDep('d1', 'A', 'B')],
    );
    const res = validateDependencySet(input, 'A', [{ predecessorId: 'B', lagDays: 0 }]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('CYCLE_DEPENDENCY');
      expect(res.error.rowIds).toEqual(['A', 'B', 'A']);
    }
  });

  it('G-04 long cycle A -> B -> C -> D -> A', () => {
    const input = makeInput(
      [
        makeRow('A', null, 'a0'),
        makeRow('B', null, 'a1'),
        makeRow('C', null, 'a2'),
        makeRow('D', null, 'a3'),
      ],
      [makeDep('d1', 'A', 'B'), makeDep('d2', 'B', 'C'), makeDep('d3', 'C', 'D')],
    );
    const res = validateDependencySet(input, 'A', [{ predecessorId: 'D', lagDays: 0 }]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('CYCLE_DEPENDENCY');
      expect(res.error.rowIds).toEqual(['A', 'B', 'C', 'D', 'A']);
    }
  });

  it('G-05 indirect cycle via parent-as-predecessor (A child of P, P -> B, B -> A)', () => {
    const input = makeInput(
      [makeRow('P', null, 'a0'), makeRow('A', 'P', 'a0'), makeRow('B', null, 'a1')],
      [makeDep('d1', 'P', 'B')],
    );
    const res = validateDependencySet(input, 'A', [{ predecessorId: 'B', lagDays: 0 }]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('CYCLE_DEPENDENCY');
      expect(res.error.rowIds).toEqual(['P', 'B', 'A', 'P']);
    }
  });

  it('G-06 DEPENDENCY_ANCESTOR_DESCENDANT', () => {
    const input = makeInput([
      makeRow('P', null, 'a0'),
      makeRow('A', 'P', 'a0'),
      makeRow('G', 'A', 'a0'),
    ]);
    expect(validateDependencySet(input, 'G', [{ predecessorId: 'P', lagDays: 0 }])).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_ANCESTOR_DESCENDANT' },
    });
    expect(validateDependencySet(input, 'G', [{ predecessorId: 'A', lagDays: 0 }])).toMatchObject({
      ok: false,
      error: { code: 'DEPENDENCY_ANCESTOR_DESCENDANT' },
    });
  });

  it('G-07 PARENT_CANNOT_BE_SUCCESSOR (clearing with [] remains allowed)', () => {
    const input = makeInput([
      makeRow('P', null, 'a0'),
      makeRow('C', 'P', 'a0'),
      makeRow('X', null, 'a1'),
    ]);
    expect(validateDependencySet(input, 'P', [{ predecessorId: 'X', lagDays: 0 }])).toMatchObject({
      ok: false,
      error: { code: 'PARENT_CANNOT_BE_SUCCESSOR', rowIds: ['P'] },
    });
    expect(validateDependencySet(input, 'P', [])).toEqual({ ok: true, value: undefined });
  });

  it('G-08 cycle error returns clean closed cycle path in rowIds without lead-in nodes', () => {
    const rows = [
      makeRow('Lead', null, 'a0'),
      makeRow('X', null, 'a1'),
      makeRow('Y', null, 'a2'),
      makeRow('Z', null, 'a3'),
    ];
    const treeOutcome = buildTree(rows);
    expect(treeOutcome.ok).toBe(true);
    if (!treeOutcome.ok) return;

    const graphOutcome = buildScheduleGraph(treeOutcome.value, [
      makeDep('d0', 'Lead', 'X'),
      makeDep('d1', 'X', 'Y'),
      makeDep('d2', 'Y', 'Z'),
      makeDep('d3', 'Z', 'X'),
    ]);
    expect(graphOutcome.ok).toBe(false);
    if (!graphOutcome.ok) {
      expect(graphOutcome.error.code).toBe('CYCLE_DEPENDENCY');
      expect(graphOutcome.error.rowIds).toEqual(['X', 'Y', 'Z', 'X']);
    }
  });

  it('G-09 topological order is deterministic with display-order tie-break', () => {
    const rows = [
      makeRow('r1', null, 'a0'),
      makeRow('r2', null, 'a1'),
      makeRow('r3', null, 'a2'),
      makeRow('r4', null, 'a3'),
    ];
    const treeOutcome = buildTree(rows);
    expect(treeOutcome.ok).toBe(true);
    if (!treeOutcome.ok) return;

    // r3 depends on r4 so r4 must come before r3, while r1 and r2 tie-break first by display order.
    const g1 = buildScheduleGraph(treeOutcome.value, [
      makeDep('d1', 'r4', 'r3'),
      makeDep('d2', 'r1', 'r3'),
    ]);
    const g2 = buildScheduleGraph(treeOutcome.value, [
      makeDep('d2', 'r1', 'r3'),
      makeDep('d1', 'r4', 'r3'),
    ]);

    expect(g1.ok).toBe(true);
    expect(g2.ok).toBe(true);
    if (!g1.ok || !g2.ok) return;

    expect(g1.value.topoOrder).toEqual(['r1', 'r2', 'r4', 'r3']);
    expect(g2.value.topoOrder).toEqual(g1.value.topoOrder);
    expect(g2.value.activeDependencies).toEqual(g1.value.activeDependencies);
  });

  it('G-10 successor that becomes a parent is dormant with DEPENDENCY_ON_PARENT_IGNORED', () => {
    const rows = [
      makeRow('P', null, 'a0'),
      makeRow('C', 'P', 'a0'),
      makeRow('X', null, 'a1'),
    ];
    const treeOutcome = buildTree(rows);
    expect(treeOutcome.ok).toBe(true);
    if (!treeOutcome.ok) return;

    const graphOutcome = buildScheduleGraph(treeOutcome.value, [makeDep('d1', 'X', 'P')]);
    expect(graphOutcome.ok).toBe(true);
    if (!graphOutcome.ok) return;

    expect(graphOutcome.value.activeDependencies).toEqual([]);
    expect(graphOutcome.value.dormantDependencies).toEqual([makeDep('d1', 'X', 'P')]);
    expect(graphOutcome.value.warnings).toEqual([
      { code: 'DEPENDENCY_ON_PARENT_IGNORED', rowId: 'P', dependencyId: 'd1' },
    ]);
  });

  it('handles UNKNOWN_ROW in both buildScheduleGraph and validateDependencySet', () => {
    const rows = [makeRow('A', null, 'a0'), makeRow('B', null, 'a1')];
    const treeOutcome = buildTree(rows);
    expect(treeOutcome.ok).toBe(true);
    if (!treeOutcome.ok) return;

    expect(buildScheduleGraph(treeOutcome.value, [makeDep('d1', 'missing', 'A')])).toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_ROW', rowIds: ['missing'] },
    });
    expect(buildScheduleGraph(treeOutcome.value, [makeDep('d1', 'A', 'missing')])).toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_ROW', rowIds: ['missing'] },
    });

    const input = makeInput(rows);
    expect(validateDependencySet(input, 'missing', [])).toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_ROW', rowIds: ['missing'] },
    });
    expect(
      validateDependencySet(input, 'B', [{ predecessorId: 'missing', lagDays: 0 }]),
    ).toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_ROW', rowIds: ['missing'] },
    });

    // Propagates hierarchy error from buildTree
    const badInput = makeInput([makeRow('orphan', 'nope', 'a0')]);
    expect(validateDependencySet(badInput, 'orphan', [])).toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_ROW' },
    });
  });

  it('accepts valid multi-predecessor dependency sets', () => {
    const input = makeInput([
      makeRow('A', null, 'a0'),
      makeRow('B', null, 'a1'),
      makeRow('C', null, 'a2'),
    ]);
    expect(
      validateDependencySet(input, 'C', [
        { predecessorId: 'A', lagDays: 0 },
        { predecessorId: 'B', lagDays: 2 },
      ]),
    ).toEqual({ ok: true, value: undefined });
  });
});
