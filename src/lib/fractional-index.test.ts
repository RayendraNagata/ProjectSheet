import { describe, expect, it } from 'vitest';
import {
  MAX_POSITION_KEY_LENGTH,
  compareByPosition,
  comparePositions,
  keyBetween,
  nKeysBetween,
  needsRebalance,
  rebalance,
} from './fractional-index';

function assertStrictlySorted(keys: string[]): void {
  for (let i = 1; i < keys.length; i++) {
    const prev = keys[i - 1];
    const curr = keys[i];
    expect(prev).toBeDefined();
    expect(curr).toBeDefined();
    expect(comparePositions(prev!, curr!)).toBe(-1);
  }
}

describe('fractional-index', () => {
  describe('keyBetween', () => {
    it('generates initial, prepended, appended, and middle keys in order', () => {
      const first = keyBetween(null, null);
      const before = keyBetween(null, first);
      const after = keyBetween(first, null);
      const midBefore = keyBetween(before, first);
      const midAfter = keyBetween(first, after);

      assertStrictlySorted([before, midBefore, first, midAfter, after]);
    });

    it('rejects equal or inverted bounds', () => {
      const a = keyBetween(null, null);
      const b = keyBetween(a, null);

      expect(() => keyBetween(a, a)).toThrow(RangeError);
      expect(() => keyBetween(b, a)).toThrow(RangeError);
    });
  });

  describe('nKeysBetween', () => {
    it('returns an empty array when count is 0', () => {
      expect(nKeysBetween(null, null, 0)).toEqual([]);
      expect(nKeysBetween('a0', 'a2', 0)).toEqual([]);
    });

    it('generates strictly sorted bulk keys for all bound combinations', () => {
      const initial = nKeysBetween(null, null, 10);
      expect(initial).toHaveLength(10);
      assertStrictlySorted(initial);

      const first = initial[0]!;
      const last = initial[initial.length - 1]!;

      const prepended = nKeysBetween(null, first, 5);
      expect(prepended).toHaveLength(5);
      assertStrictlySorted([...prepended, first]);

      const appended = nKeysBetween(last, null, 5);
      expect(appended).toHaveLength(5);
      assertStrictlySorted([last, ...appended]);

      const between = nKeysBetween(initial[2]!, initial[3]!, 8);
      expect(between).toHaveLength(8);
      assertStrictlySorted([initial[2]!, ...between, initial[3]!]);
    });

    it('rejects negative and non-integer counts', () => {
      expect(() => nKeysBetween(null, null, -1)).toThrow(RangeError);
      expect(() => nKeysBetween(null, null, 1.5)).toThrow(RangeError);
      expect(() => nKeysBetween(null, null, Number.NaN)).toThrow(RangeError);
      expect(() => nKeysBetween(null, null, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    });

    it('rejects equal or inverted bounds', () => {
      expect(() => nKeysBetween('a1', 'a1', 3)).toThrow(RangeError);
      expect(() => nKeysBetween('a2', 'a1', 3)).toThrow(RangeError);
      expect(() => nKeysBetween('a2', 'a1', 0)).toThrow(RangeError);
    });
  });

  describe('repeated mid-insertions and needsRebalance', () => {
    it('preserves strict ordering across 400 repeated mid-insertions and trips needsRebalance', () => {
      const start = keyBetween(null, null);
      const end = keyBetween(start, null);
      let left = start;
      const inserted: string[] = [start];

      for (let i = 0; i < 400; i++) {
        const next = keyBetween(left, end);
        inserted.push(next);
        left = next;
      }
      inserted.push(end);

      assertStrictlySorted(inserted);
      expect(inserted.some((k) => needsRebalance(k))).toBe(true);

      const rebalanced = rebalance(inserted.length);
      expect(rebalanced).toHaveLength(inserted.length);
      assertStrictlySorted(rebalanced);
      expect(rebalanced.every((k) => !needsRebalance(k))).toBe(true);
    });

    it('checks exact MAX_POSITION_KEY_LENGTH boundary', () => {
      expect(needsRebalance('a'.repeat(MAX_POSITION_KEY_LENGTH))).toBe(false);
      expect(needsRebalance('a'.repeat(MAX_POSITION_KEY_LENGTH + 1))).toBe(true);
    });
  });

  describe('rebalance', () => {
    it('returns empty array for 0 and sorted short keys for large sibling groups', () => {
      expect(rebalance(0)).toEqual([]);

      const keys = rebalance(500);
      expect(keys).toHaveLength(500);
      assertStrictlySorted(keys);
      expect(keys.every((k) => !needsRebalance(k))).toBe(true);
    });

    it('rejects negative and non-integer counts consistently with nKeysBetween', () => {
      expect(() => rebalance(-1)).toThrow(RangeError);
      expect(() => rebalance(2.5)).toThrow(RangeError);
      expect(() => rebalance(Number.NaN)).toThrow(RangeError);
    });
  });

  describe('comparePositions and compareByPosition', () => {
    it('uses ASCII code-point order rather than locale order', () => {
      expect(comparePositions('0', 'A')).toBe(-1);
      expect(comparePositions('A', 'Z')).toBe(-1);
      expect(comparePositions('Z', 'a')).toBe(-1);
      expect(comparePositions('a', 'z')).toBe(-1);
      expect(comparePositions('a0', 'a0')).toBe(0);
      expect(comparePositions('z', 'a')).toBe(1);
    });

    it('breaks position ties with deterministic ASCII id comparison', () => {
      const items = [
        { id: 'a', position: 'a0' },
        { id: 'B', position: 'a0' },
        { id: '1', position: 'a0' },
        { id: 'z', position: 'Z9' },
      ];

      items.sort(compareByPosition);
      expect(items.map((item) => `${item.position}:${item.id}`)).toEqual([
        'Z9:z',
        'a0:1',
        'a0:B',
        'a0:a',
      ]);
    });
  });
});
