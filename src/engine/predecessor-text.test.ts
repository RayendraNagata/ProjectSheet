import { describe, expect, it } from 'vitest';
import { formatPredecessorText, parsePredecessorText } from './predecessor-text';
import type { PredecessorSpec, RowId } from './types';

const ID_BY_NUM = new Map<number, RowId>([
  [1, 'r1'],
  [3, 'r3'],
  [5, 'r5'],
  [8, 'r8'],
]);
const NUM_BY_ID = new Map<RowId, number>([
  ['r1', 1],
  ['r3', 3],
  ['r5', 5],
  ['r8', 8],
]);

const byNum = (n: number) => ID_BY_NUM.get(n);
const byId = (id: RowId) => NUM_BY_ID.get(id)!;

describe('engine/predecessor-text', () => {
  it('P-01 parses plain row number as FS lag 0', () => {
    expect(parsePredecessorText('3', byNum)).toEqual({
      ok: true,
      value: [{ predecessorId: 'r3', lagDays: 0 }],
    });
  });

  it('P-02 parses 3FS and 3 fs', () => {
    expect(parsePredecessorText('3FS', byNum)).toEqual({
      ok: true,
      value: [{ predecessorId: 'r3', lagDays: 0 }],
    });
    expect(parsePredecessorText('3 fs', byNum)).toEqual({
      ok: true,
      value: [{ predecessorId: 'r3', lagDays: 0 }],
    });
  });

  it('P-03 parses positive lags (3FS+2d, 3+2, 3fs + 2 d)', () => {
    const expected = { ok: true, value: [{ predecessorId: 'r3', lagDays: 2 }] };
    expect(parsePredecessorText('3FS+2d', byNum)).toEqual(expected);
    expect(parsePredecessorText('3+2', byNum)).toEqual(expected);
    expect(parsePredecessorText('3fs + 2 d', byNum)).toEqual(expected);
  });

  it('P-04 parses negative lag / lead (3FS-1d)', () => {
    expect(parsePredecessorText('3FS-1d', byNum)).toEqual({
      ok: true,
      value: [{ predecessorId: 'r3', lagDays: -1 }],
    });
    expect(parsePredecessorText('3FS-0d', byNum)).toEqual({
      ok: true,
      value: [{ predecessorId: 'r3', lagDays: 0 }],
    });
  });

  it('P-05 parses comma and semicolon lists', () => {
    const expected = {
      ok: true,
      value: [
        { predecessorId: 'r3', lagDays: 0 },
        { predecessorId: 'r5', lagDays: 1 },
      ],
    };
    expect(parsePredecessorText('3, 5FS+1d', byNum)).toEqual(expected);
    expect(parsePredecessorText('3; 5FS+1d', byNum)).toEqual(expected);
  });

  it('P-06 rejects unsupported dependency types (3SS, 3FF, 3SF)', () => {
    for (const token of ['3SS', '3FF', '3SF']) {
      expect(parsePredecessorText(token, byNum)).toMatchObject({
        ok: false,
        error: { code: 'UNSUPPORTED_DEPENDENCY_TYPE' },
      });
    }
  });

  it('P-07 rejects unknown display row number (99)', () => {
    expect(parsePredecessorText('99', byNum)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PREDECESSOR_REF' },
    });
  });

  it('P-08 rejects malformed refs (abc, 3FS+, trailing comma, 0, lag out of range)', () => {
    for (const bad of ['abc', '3FS+', '3,', '0', '3FS+4000d', '3FS-4000d']) {
      expect(parsePredecessorText(bad, byNum)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_PREDECESSOR_REF' },
      });
    }
  });

  it('P-09 empty or whitespace string yields []', () => {
    expect(parsePredecessorText('', byNum)).toEqual({ ok: true, value: [] });
    expect(parsePredecessorText('   ', byNum)).toEqual({ ok: true, value: [] });
  });

  it('P-10 canonical formatting and ascending display-number sort', () => {
    const specs: PredecessorSpec[] = [
      { predecessorId: 'r8', lagDays: -2 },
      { predecessorId: 'r1', lagDays: 0 },
      { predecessorId: 'r5', lagDays: 3 },
    ];
    expect(formatPredecessorText(specs, byId)).toBe('1FS, 5FS+3d, 8FS-2d');
  });

  it('P-11 round-trip parse(format(x)) equals sorted x', () => {
    const specs: PredecessorSpec[] = [
      { predecessorId: 'r3', lagDays: 0 },
      { predecessorId: 'r5', lagDays: 2 },
      { predecessorId: 'r8', lagDays: -1 },
    ];
    const text = formatPredecessorText(specs, byId);
    expect(parsePredecessorText(text, byNum)).toEqual({ ok: true, value: specs });
  });

  it('P-12 rejects duplicate predecessor rows (3, 3FS+1d)', () => {
    expect(parsePredecessorText('3, 3FS+1d', byNum)).toMatchObject({
      ok: false,
      error: { code: 'DUPLICATE_DEPENDENCY', rowIds: ['r3'] },
    });
  });
});
