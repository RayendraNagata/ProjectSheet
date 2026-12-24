import { describe, expect, it } from 'vitest';
import { buildTree, getDescendants, isAncestorOf, isParentRow, validateHierarchyMove } from './tree';
import type { EngineRow } from './types';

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

describe('engine/tree', () => {
  it('T-01 pre-order display numbers for a 3-level tree', () => {
    const rows = [
      makeRow('p1', null, 'a0'),
      makeRow('c1', 'p1', 'a0'),
      makeRow('g1', 'c1', 'a0'),
      makeRow('g2', 'c1', 'a1'),
      makeRow('c2', 'p1', 'a1'),
      makeRow('p2', null, 'a1'),
    ];
    const outcome = buildTree(rows);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.value.order).toEqual(['p1', 'c1', 'g1', 'g2', 'c2', 'p2']);
    expect(Object.fromEntries(outcome.value.displayNumber)).toEqual({
      p1: 1,
      c1: 2,
      g1: 3,
      g2: 4,
      c2: 5,
      p2: 6,
    });
  });

  it('T-02 siblings ordered by fractional position with ASCII id tie-break', () => {
    const rows = [
      makeRow('b', null, 'a1'),
      makeRow('z', null, 'a0'),
      makeRow('B', null, 'a0'),
      makeRow('1', null, 'a0'),
      makeRow('a', null, 'Z9'),
    ];
    const outcome = buildTree(rows);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.value.order).toEqual(['a', '1', 'B', 'z', 'b']);
  });

  it('T-03 depth values', () => {
    const rows = [
      makeRow('root', null, 'a0'),
      makeRow('child', 'root', 'a0'),
      makeRow('grandchild', 'child', 'a0'),
      makeRow('great', 'grandchild', 'a0'),
    ];
    const outcome = buildTree(rows);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(Object.fromEntries(outcome.value.depth)).toEqual({
      root: 0,
      child: 1,
      grandchild: 2,
      great: 3,
    });
  });

  it('T-04 descendant collection and parent/ancestor helpers', () => {
    const rows = [
      makeRow('p1', null, 'a0'),
      makeRow('c1', 'p1', 'a0'),
      makeRow('g1', 'c1', 'a0'),
      makeRow('g2', 'c1', 'a1'),
      makeRow('c2', 'p1', 'a1'),
      makeRow('leaf', null, 'a1'),
    ];
    const outcome = buildTree(rows);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const tree = outcome.value;

    expect(getDescendants(tree, 'p1')).toEqual(['c1', 'g1', 'g2', 'c2']);
    expect(getDescendants(tree, 'c1')).toEqual(['g1', 'g2']);
    expect(getDescendants(tree, 'leaf')).toEqual([]);
    expect(isParentRow(tree, 'p1')).toBe(true);
    expect(isParentRow(tree, 'leaf')).toBe(false);
    expect(isAncestorOf(tree, 'p1', 'g2')).toBe(true);
    expect(isAncestorOf(tree, 'p1', 'p1')).toBe(false);
    expect(isAncestorOf(tree, 'g2', 'p1')).toBe(false);
  });

  it('T-05 unknown parent -> UNKNOWN_ROW', () => {
    const outcome = buildTree([makeRow('orphan', 'missing-parent', 'a0')]);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('UNKNOWN_ROW');
      expect(outcome.error.rowIds).toEqual(['orphan', 'missing-parent']);
    }
  });

  it('T-06 parent chain loop in data -> CYCLE_HIERARCHY with lead-in trimmed', () => {
    // '0_lead' sorts first by ASCII id and points into A -> B -> A; rowIds must exclude '0_lead'.
    const outcome = buildTree([
      makeRow('0_lead', 'A', 'a0'),
      makeRow('A', 'B', 'a1'),
      makeRow('B', 'A', 'a2'),
      makeRow('ok', null, 'a3'),
    ]);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('CYCLE_HIERARCHY');
      expect(outcome.error.rowIds).toEqual(['A', 'B', 'A']);
    }

    const selfLoop = buildTree([makeRow('self', 'self', 'a0')]);
    expect(selfLoop.ok).toBe(false);
    if (!selfLoop.ok) {
      expect(selfLoop.error.code).toBe('CYCLE_HIERARCHY');
      expect(selfLoop.error.rowIds).toEqual(['self', 'self']);
    }
  });

  it('T-07 validateHierarchyMove rejects self/descendant/unknown and accepts valid moves', () => {
    const rows = [
      makeRow('p1', null, 'a0'),
      makeRow('c1', 'p1', 'a0'),
      makeRow('g1', 'c1', 'a0'),
      makeRow('p2', null, 'a1'),
    ];
    const outcome = buildTree(rows);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const tree = outcome.value;

    expect(validateHierarchyMove(tree, 'p1', 'p1')).toMatchObject({
      ok: false,
      error: { code: 'CYCLE_HIERARCHY', rowIds: ['p1', 'p1'] },
    });
    expect(validateHierarchyMove(tree, 'p1', 'g1')).toMatchObject({
      ok: false,
      error: { code: 'CYCLE_HIERARCHY' },
    });
    expect(validateHierarchyMove(tree, 'missing', 'p1')).toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_ROW' },
    });
    expect(validateHierarchyMove(tree, 'c1', 'missing')).toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_ROW' },
    });

    expect(validateHierarchyMove(tree, 'c1', 'p2')).toEqual({ ok: true, value: undefined });
    expect(validateHierarchyMove(tree, 'g1', null)).toEqual({ ok: true, value: undefined });
  });

  it('handles empty row list', () => {
    const outcome = buildTree([]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.order).toEqual([]);
    expect(outcome.value.children.get(null)).toEqual([]);
  });
});
