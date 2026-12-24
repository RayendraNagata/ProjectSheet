import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

export const MAX_POSITION_KEY_LENGTH = 64;

// fractional-indexing v4 silently swaps inverted bounds; fail fast instead.
function assertOrderedBounds(prev: string | null, next: string | null): void {
  if (prev !== null && next !== null && prev >= next) {
    throw new RangeError(`Expected prev < next, received "${prev}" >= "${next}"`);
  }
}

export function keyBetween(prev: string | null, next: string | null): string {
  assertOrderedBounds(prev, next);
  return generateKeyBetween(prev, next);
}

export function nKeysBetween(prev: string | null, next: string | null, count: number): string[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`Expected a non-negative integer count, received ${count}`);
  }
  assertOrderedBounds(prev, next);
  if (count === 0) {
    return [];
  }
  return generateNKeysBetween(prev, next, count);
}

export function needsRebalance(key: string): boolean {
  return key.length > MAX_POSITION_KEY_LENGTH;
}

export function rebalance(count: number): string[] {
  return nKeysBetween(null, null, count);
}

// Plain code-point order matches SQLite BINARY collation (unlike localeCompare).
export function comparePositions(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareByPosition<T extends { position: string; id: string }>(a: T, b: T): number {
  const cmp = comparePositions(a.position, b.position);
  return cmp !== 0 ? cmp : comparePositions(a.id, b.id);
}
