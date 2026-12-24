import type { DayNum, EngineOutcome, IsoDate, Weekday } from './types';

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MIN_YEAR = 1900;
const MAX_YEAR = 2199;

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function parseParts(value: string): DateParts | null {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < MIN_YEAR || year > MAX_YEAR) {
    return null;
  }
  if (month < 1 || month > 12) {
    return null;
  }
  if (day < 1 || day > daysInMonth(year, month)) {
    return null;
  }

  return { year, month, day };
}

// Howard Hinnant civil-to-days algorithm (UTC, timezone-free, exact for negative DayNum).
function civilToDays(year: number, month: number, day: number): DayNum {
  const adjustedYear = month <= 2 ? year - 1 : year;
  const era = Math.floor(adjustedYear / 400);
  const yearOfEra = adjustedYear - era * 400;
  const monthPrime = month > 2 ? month - 3 : month + 9;
  const dayOfYear = Math.floor((153 * monthPrime + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

function daysToCivil(dayNum: DayNum): DateParts {
  const shifted = dayNum + 719468;
  const era = Math.floor(shifted / 146097);
  const dayOfEra = shifted - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36524) -
      Math.floor(dayOfEra / 146096)) /
      365,
  );
  const yearBase = yearOfEra + era * 400;
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const monthPrime = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * monthPrime + 2) / 5) + 1;
  const month = monthPrime < 10 ? monthPrime + 3 : monthPrime - 9;
  const year = month <= 2 ? yearBase + 1 : yearBase;
  return { year, month, day };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

export function isValidIsoDate(value: string): boolean {
  return parseParts(value) !== null;
}

export function parseIsoDate(value: string): EngineOutcome<DayNum> {
  const parts = parseParts(value);
  if (!parts) {
    return {
      ok: false,
      error: {
        code: 'INVALID_DATE',
        message: `Invalid ISO date "${value}". Expected YYYY-MM-DD in years ${MIN_YEAR}–${MAX_YEAR}.`,
      },
    };
  }
  return { ok: true, value: civilToDays(parts.year, parts.month, parts.day) };
}

export function toDayNum(date: IsoDate): DayNum {
  const parsed = parseIsoDate(date);
  if (!parsed.ok) {
    throw new RangeError(parsed.error.message);
  }
  return parsed.value;
}

export function fromDayNum(day: DayNum): IsoDate {
  if (!Number.isInteger(day)) {
    throw new RangeError(`Expected an integer DayNum, received ${day}.`);
  }
  const { year, month, day: dayOfMonth } = daysToCivil(day);
  return `${pad4(year)}-${pad2(month)}-${pad2(dayOfMonth)}`;
}

// 1970-01-01 (day 0) was Thursday (4).
export function weekdayOf(day: DayNum): Weekday {
  return (((day + 4) % 7) + 7) % 7 as Weekday;
}

export function addDays(date: IsoDate, deltaDays: number): IsoDate {
  if (!Number.isInteger(deltaDays)) {
    throw new RangeError(`Expected an integer deltaDays, received ${deltaDays}.`);
  }
  return fromDayNum(toDayNum(date) + deltaDays);
}

export function compareDates(a: IsoDate, b: IsoDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
