import { describe, expect, it } from 'vitest';
import {
  addDays,
  compareDates,
  fromDayNum,
  isValidIsoDate,
  parseIsoDate,
  toDayNum,
  weekdayOf,
} from './dates';

describe('engine/dates', () => {
  it('D-01 parses valid IsoDates incl. 2028-02-29', () => {
    const valid = [
      '2028-02-29',
      '2000-02-29',
      '1900-01-01',
      '1969-12-31',
      '1970-01-01',
      '2027-01-04',
      '2199-12-31',
    ];

    for (const date of valid) {
      expect(isValidIsoDate(date)).toBe(true);
      const parsed = parseIsoDate(date);
      expect(parsed.ok).toBe(true);
    }
  });

  it('D-02 rejects 2027-02-30, 2027-1-5, empty string, 2027-13-01, non-leap centuries, and out-of-range years', () => {
    const invalid = [
      '2027-02-30',
      '2027-02-29',
      '2100-02-29',
      '2027-1-5',
      '2027-01-5',
      '',
      '2027-13-01',
      '2027-00-10',
      '2027-04-31',
      '2027-01-00',
      '1899-12-31',
      '2200-01-01',
      '2027-01-04T00:00:00Z',
    ];

    for (const value of invalid) {
      expect(isValidIsoDate(value)).toBe(false);
      const parsed = parseIsoDate(value);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error.code).toBe('INVALID_DATE');
      }
    }
  });

  it('D-03 toDayNum/fromDayNum round-trip across years 1970–2199 and explicit pre-1970 dates', () => {
    expect(toDayNum('1970-01-01')).toBe(0);
    expect(fromDayNum(0)).toBe('1970-01-01');

    // Explicit pre-1970 negative DayNum checks
    expect(toDayNum('1969-12-31')).toBe(-1);
    expect(fromDayNum(-1)).toBe('1969-12-31');
    expect(toDayNum('1900-01-01')).toBe(-25567);
    expect(fromDayNum(-25567)).toBe('1900-01-01');

    for (let year = 1900; year <= 2199; year++) {
      const jan1 = `${year}-01-01`;
      const feb28 = `${year}-02-28`;
      const jun15 = `${year}-06-15`;
      const dec31 = `${year}-12-31`;
      const samples = [jan1, feb28, jun15, dec31];
      const leap = `${year}-02-29`;
      if (isValidIsoDate(leap)) {
        samples.push(leap);
      }

      for (const iso of samples) {
        const day = toDayNum(iso);
        expect(fromDayNum(day)).toBe(iso);
      }

      // Consecutive year boundary must advance by exactly 1 day
      if (year < 2199) {
        expect(toDayNum(`${year + 1}-01-01`) - toDayNum(dec31)).toBe(1);
      }
    }
  });

  it('D-04 weekdayOf 2027-01-04 is Monday (1) and handles pre-1970 negative DayNums', () => {
    expect(weekdayOf(toDayNum('2027-01-04'))).toBe(1);
    expect(weekdayOf(toDayNum('2027-01-09'))).toBe(6);
    expect(weekdayOf(toDayNum('2027-01-10'))).toBe(0);

    // Pre-1970 and epoch checks
    expect(weekdayOf(toDayNum('1900-01-01'))).toBe(1); // Monday
    expect(weekdayOf(toDayNum('1969-12-31'))).toBe(3); // Wednesday
    expect(weekdayOf(toDayNum('1970-01-01'))).toBe(4); // Thursday
  });

  it('addDays, compareDates, and input validation guards', () => {
    expect(addDays('2027-01-08', 3)).toBe('2027-01-11');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('1970-01-01', -1)).toBe('1969-12-31');

    expect(compareDates('2027-01-04', '2027-01-05')).toBe(-1);
    expect(compareDates('2027-01-04', '2027-01-04')).toBe(0);
    expect(compareDates('2027-01-05', '2027-01-04')).toBe(1);

    expect(() => toDayNum('2027-02-30')).toThrow(RangeError);
    expect(() => fromDayNum(1.5)).toThrow(RangeError);
    expect(() => addDays('2027-01-04', 0.5)).toThrow(RangeError);
  });
});
