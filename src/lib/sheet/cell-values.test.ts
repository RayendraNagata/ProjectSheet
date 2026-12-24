import { describe, expect, it } from 'vitest';
import { COLUMN_TYPES, type Column, type SelectOption } from './types';
import {
  DURATION_MAX,
  TEXT_MAX_LENGTH,
  defaultColumnConfig,
  formatCellValue,
  isValidCellUrl,
  normalizeCellValue,
} from './cell-values';

const NOW = 1_700_000_000_000;

function makeCol<T extends Column['type']>(
  type: T,
  config?: Extract<Column, { type: T }>['config'],
): Extract<Column, { type: T }> {
  return {
    id: `col-${type.toLowerCase()}`,
    sheetId: 'sheet-1',
    name: type,
    type,
    config: config ?? defaultColumnConfig(type),
    position: 'a0',
    width: 160,
    hidden: false,
    createdAt: NOW,
    updatedAt: NOW,
  } as Extract<Column, { type: T }>;
}

const SELECT_OPTIONS: SelectOption[] = [
  { id: 'opt-low', label: 'Low', color: 'gray' },
  { id: 'opt-med', label: 'Medium', color: 'amber' },
  { id: 'opt-high', label: 'High', color: 'red' },
];

describe('defaultColumnConfig', () => {
  it('returns the canonical default config for every column type', () => {
    for (const type of COLUMN_TYPES) {
      const config = defaultColumnConfig(type);
      if (type === 'NUMBER') {
        expect(config).toEqual({ format: 'PLAIN', decimals: 0, currencyCode: 'USD' });
      } else if (type === 'SINGLE_SELECT' || type === 'MULTI_SELECT') {
        expect(config).toEqual({ options: [] });
      } else {
        expect(config).toEqual({});
      }
    }
  });

  it('returns fresh objects so callers cannot mutate shared defaults', () => {
    const a = defaultColumnConfig('MULTI_SELECT');
    const b = defaultColumnConfig('MULTI_SELECT');
    a.options.push({ id: 'x', label: 'X', color: 'blue' });
    expect(b.options).toEqual([]);
  });
});

describe('isValidCellUrl', () => {
  it.each([
    'http://example.com',
    'https://github.com/org/repo?tab=readme#top',
    'mailto:user@example.com',
    'mailto:ops@example.com?subject=Help',
  ])('accepts valid URL %s', (url) => {
    expect(isValidCellUrl(url)).toBe(true);
  });

  it.each([
    '',
    '   ',
    ' https://example.com',
    'https://example.com ',
    'example.com',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'ftp://files.example.com/a',
    'mailto:',
    'mailto:   ',
    'not a url',
  ])('rejects invalid or disallowed URL %j', (url) => {
    expect(isValidCellUrl(url)).toBe(false);
  });
});

describe('normalizeCellValue', () => {
  describe('TEXT', () => {
    const col = makeCol('TEXT');

    it('normalizes empty and nullish values to undefined', () => {
      expect(normalizeCellValue(null, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue(undefined, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('', col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('\r\n\n', col)).toEqual({ ok: true, value: undefined });
    });

    it('strips trailing newlines while preserving internal newlines and spaces', () => {
      expect(normalizeCellValue('  Line 1\nLine 2\r\n\n', col)).toEqual({
        ok: true,
        value: '  Line 1\nLine 2',
      });
    });

    it('enforces max length 10,000', () => {
      const exact = 'a'.repeat(TEXT_MAX_LENGTH);
      expect(normalizeCellValue(exact, col)).toEqual({ ok: true, value: exact });
      const over = 'a'.repeat(TEXT_MAX_LENGTH + 1);
      expect(normalizeCellValue(over, col)).toMatchObject({
        ok: false,
        code: 'INVALID_CELL_VALUE',
      });
    });

    it('rejects non-string values', () => {
      expect(normalizeCellValue(42, col)).toMatchObject({
        ok: false,
        code: 'INVALID_CELL_VALUE',
      });
      expect(normalizeCellValue(true, col)).toMatchObject({
        ok: false,
        code: 'INVALID_CELL_VALUE',
      });
    });
  });

  describe('NUMBER', () => {
    const col = makeCol('NUMBER', { format: 'PERCENT', decimals: 1, currencyCode: 'USD' });

    it('normalizes empty values to undefined and preserves finite numbers', () => {
      expect(normalizeCellValue(null, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue(undefined, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('', col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue(1250.567, col)).toEqual({ ok: true, value: 1250.567 });
      expect(normalizeCellValue(-42.5, col)).toEqual({ ok: true, value: -42.5 });
      expect(normalizeCellValue(50, col)).toEqual({ ok: true, value: 50 });
    });

    it('normalizes -0 to 0', () => {
      const result = normalizeCellValue(-0, col);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(Object.is(result.value, 0)).toBe(true);
      }
    });

    it('rejects non-finite and non-number values', () => {
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '50', true]) {
        expect(normalizeCellValue(bad, col)).toMatchObject({
          ok: false,
          code: 'INVALID_CELL_VALUE',
        });
      }
    });
  });

  describe('CHECKBOX', () => {
    const col = makeCol('CHECKBOX');

    it('stores true and normalizes false/nullish to undefined', () => {
      expect(normalizeCellValue(true, col)).toEqual({ ok: true, value: true });
      expect(normalizeCellValue(false, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue(null, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue(undefined, col)).toEqual({ ok: true, value: undefined });
    });

    it('rejects non-boolean values', () => {
      for (const bad of [1, 0, 'true', '']) {
        expect(normalizeCellValue(bad, col)).toMatchObject({
          ok: false,
          code: 'INVALID_CELL_VALUE',
        });
      }
    });
  });

  describe('URL', () => {
    const col = makeCol('URL');

    it('trims valid URLs and maps blank/nullish to undefined', () => {
      expect(normalizeCellValue(null, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('   ', col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('  https://example.com/docs  ', col)).toEqual({
        ok: true,
        value: 'https://example.com/docs',
      });
      expect(normalizeCellValue('mailto:team@example.com', col)).toEqual({
        ok: true,
        value: 'mailto:team@example.com',
      });
    });

    it('rejects invalid protocols and non-strings', () => {
      for (const bad of ['javascript:alert(1)', 'ftp://host/file', 'example.com', 123]) {
        expect(normalizeCellValue(bad, col)).toMatchObject({
          ok: false,
          code: 'INVALID_CELL_VALUE',
        });
      }
    });
  });

  describe('SINGLE_SELECT', () => {
    const col = makeCol('SINGLE_SELECT', { options: SELECT_OPTIONS });

    it('accepts valid option IDs and normalizes empty/nullish to undefined', () => {
      expect(normalizeCellValue(null, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('', col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('opt-med', col)).toEqual({ ok: true, value: 'opt-med' });
    });

    it('rejects unknown option IDs and non-strings', () => {
      for (const bad of ['unknown-id', 'Low', 1, ['opt-low']]) {
        expect(normalizeCellValue(bad, col)).toMatchObject({
          ok: false,
          code: 'INVALID_CELL_VALUE',
        });
      }
    });
  });

  describe('MULTI_SELECT', () => {
    const col = makeCol('MULTI_SELECT', { options: SELECT_OPTIONS });

    it('normalizes empty arrays and nullish to undefined', () => {
      expect(normalizeCellValue(null, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue([], col)).toEqual({ ok: true, value: undefined });
    });

    it('deduplicates and stores IDs in option order', () => {
      expect(normalizeCellValue(['opt-high', 'opt-low', 'opt-high'], col)).toEqual({
        ok: true,
        value: ['opt-low', 'opt-high'],
      });
    });

    it('rejects unknown IDs and non-string-array inputs', () => {
      for (const bad of [['opt-low', 'nope'], [1], 'opt-low', true]) {
        expect(normalizeCellValue(bad, col)).toMatchObject({
          ok: false,
          code: 'INVALID_CELL_VALUE',
        });
      }
    });
  });

  describe('DATE', () => {
    const col = makeCol('DATE');

    it('accepts valid ISO dates including leap years and boundaries', () => {
      expect(normalizeCellValue(null, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('', col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('1900-01-01', col)).toEqual({ ok: true, value: '1900-01-01' });
      expect(normalizeCellValue('2028-02-29', col)).toEqual({ ok: true, value: '2028-02-29' });
      expect(normalizeCellValue('2199-12-31', col)).toEqual({ ok: true, value: '2199-12-31' });
    });

    it('rejects invalid dates, out-of-range years, ambiguous formats, and non-strings', () => {
      for (const bad of [
        '2027-02-29',
        '1899-12-31',
        '2200-01-01',
        '03/04/2027',
        '2027-1-5',
        20270105,
      ]) {
        expect(normalizeCellValue(bad, col)).toMatchObject({
          ok: false,
          code: 'INVALID_CELL_VALUE',
        });
      }
    });
  });

  describe('DURATION', () => {
    const col = makeCol('DURATION');

    it('accepts integers from 0 to 9999 and normalizes -0/empty', () => {
      expect(normalizeCellValue(null, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('', col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue(0, col)).toEqual({ ok: true, value: 0 });
      expect(normalizeCellValue(5, col)).toEqual({ ok: true, value: 5 });
      expect(normalizeCellValue(DURATION_MAX, col)).toEqual({ ok: true, value: DURATION_MAX });
      const negZero = normalizeCellValue(-0, col);
      expect(negZero.ok && Object.is(negZero.value, 0)).toBe(true);
    });

    it('rejects negative, > 9999, fractional, non-finite, and non-number values', () => {
      for (const bad of [-1, DURATION_MAX + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '5']) {
        expect(normalizeCellValue(bad, col)).toMatchObject({
          ok: false,
          code: 'INVALID_CELL_VALUE',
        });
      }
    });
  });

  describe('PREDECESSOR', () => {
    const col = makeCol('PREDECESSOR');

    it('always rejects cell writes including null and empty string', () => {
      for (const raw of [null, undefined, '', '3FS']) {
        expect(normalizeCellValue(raw, col)).toMatchObject({
          ok: false,
          code: 'INVALID_CELL_VALUE',
        });
      }
    });
  });

  describe('PROGRESS', () => {
    const col = makeCol('PROGRESS');

    it('normalizes empty/nullish to undefined, clamps [0, 100], and rounds to integer', () => {
      expect(normalizeCellValue(null, col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue('', col)).toEqual({ ok: true, value: undefined });
      expect(normalizeCellValue(0, col)).toEqual({ ok: true, value: 0 });
      expect(normalizeCellValue(40, col)).toEqual({ ok: true, value: 40 });
      expect(normalizeCellValue(100, col)).toEqual({ ok: true, value: 100 });
      expect(normalizeCellValue(-15, col)).toEqual({ ok: true, value: 0 });
      expect(normalizeCellValue(150, col)).toEqual({ ok: true, value: 100 });
      expect(normalizeCellValue(40.6, col)).toEqual({ ok: true, value: 41 });
      const negTiny = normalizeCellValue(-0.1, col);
      expect(negTiny.ok && Object.is(negTiny.value, 0)).toBe(true);
    });

    it('rejects non-finite and non-number values', () => {
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, '40', true]) {
        expect(normalizeCellValue(bad, col)).toMatchObject({
          ok: false,
          code: 'INVALID_CELL_VALUE',
        });
      }
    });
  });
});

describe('formatCellValue', () => {
  it('formats every column type cleanly', () => {
    expect(formatCellValue(undefined, makeCol('TEXT'))).toBe('');
    expect(formatCellValue('Hello', makeCol('TEXT'))).toBe('Hello');
    expect(formatCellValue('https://example.com', makeCol('URL'))).toBe('https://example.com');
    expect(formatCellValue('2027-01-11', makeCol('DATE'))).toBe('2027-01-11');
    expect(formatCellValue(true, makeCol('CHECKBOX'))).toBe('true');
    expect(formatCellValue(5, makeCol('DURATION'))).toBe('5d');
    expect(formatCellValue(40, makeCol('PROGRESS'))).toBe('40%');
    expect(formatCellValue(undefined, makeCol('PREDECESSOR'))).toBe('');
    expect(
      formatCellValue(undefined, makeCol('PREDECESSOR'), { predecessorText: '3FS, 5FS+2d' }),
    ).toBe('3FS, 5FS+2d');
  });

  it('formats NUMBER PLAIN, PERCENT (without x100), CURRENCY, and invalid currency fallback', () => {
    expect(
      formatCellValue(
        1250.5,
        makeCol('NUMBER', { format: 'PLAIN', decimals: 2, currencyCode: 'USD' }),
        { locale: 'en-US' },
      ),
    ).toBe('1,250.50');

    expect(
      formatCellValue(
        50,
        makeCol('NUMBER', { format: 'PERCENT', decimals: 0, currencyCode: 'USD' }),
        { locale: 'en-US' },
      ),
    ).toBe('50%');

    expect(
      formatCellValue(
        1250.5,
        makeCol('NUMBER', { format: 'CURRENCY', decimals: 2, currencyCode: 'USD' }),
        { locale: 'en-US' },
      ),
    ).toBe('$1,250.50');

    expect(
      formatCellValue(
        10,
        makeCol('NUMBER', { format: 'CURRENCY', decimals: 1, currencyCode: 'NOT_A_CODE' }),
        { locale: 'en-US' },
      ),
    ).toBe('NOT_A_CODE 10.0');
  });

  it('formats SINGLE_SELECT and MULTI_SELECT labels in option order', () => {
    const single = makeCol('SINGLE_SELECT', { options: SELECT_OPTIONS });
    expect(formatCellValue('opt-med', single)).toBe('Medium');
    expect(formatCellValue('missing', single)).toBe('');

    const multi = makeCol('MULTI_SELECT', { options: SELECT_OPTIONS });
    expect(formatCellValue(['opt-high', 'opt-low'], multi)).toBe('Low, High');
  });

  it('returns empty string for mismatched runtime value types', () => {
    expect(formatCellValue('bad', makeCol('NUMBER'))).toBe('');
    expect(formatCellValue('bad', makeCol('DURATION'))).toBe('');
    expect(formatCellValue('bad', makeCol('PROGRESS'))).toBe('');
    expect(formatCellValue(123, makeCol('TEXT'))).toBe('');
    expect(formatCellValue(false, makeCol('CHECKBOX'))).toBe('');
    expect(formatCellValue('bad', makeCol('MULTI_SELECT', { options: SELECT_OPTIONS }))).toBe('');
  });
});
