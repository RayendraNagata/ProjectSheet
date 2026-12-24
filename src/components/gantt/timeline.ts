import {
  fromDayNum,
  isValidIsoDate,
  toDayNum,
  type DayNum,
  type IsoDate,
  type Weekday,
  type WorkingCalendar,
} from '@/engine';
import type { GanttZoom } from '@/lib/sheet/types';
import {
  MIN_GANTT_PANE_WIDTH,
  MIN_GRID_PANE_WIDTH,
  SPLITTER_WIDTH,
} from '../sheet/layout-constants';

export const PX_PER_DAY: Record<GanttZoom, number> = {
  DAY: 36,
  WEEK: 14,
  MONTH: 4,
  QUARTER: 1.5,
};

export interface TimelineRange {
  zoom: GanttZoom;
  pxPerDay: number;
  startDay: DayNum;
  endDayExclusive: DayNum;
  totalDays: number;
  totalWidth: number;
}

export interface TimescaleCell {
  key: string;
  label: string;
  title: string;
  startDay: DayNum;
  endDayExclusive: DayNum;
  x: number;
  width: number;
  isToday: boolean;
}

export interface TimescaleTiers {
  top: TimescaleCell[];
  bottom: TimescaleCell[];
}

export interface NonWorkingDayBand {
  key: string;
  startDay: DayNum;
  endDayExclusive: DayNum;
  x: number;
  width: number;
}

const MIN_ENGINE_DAY = toDayNum('1900-01-01');
const MAX_ENGINE_DAY = toDayNum('2199-12-31');
const MAX_END_EXCLUSIVE = MAX_ENGINE_DAY + 1;
const DEFAULT_ANCHOR_DAY = toDayNum('2026-01-05'); // Monday fallback when both today & dates are absent
const NEAR_TODAY_THRESHOLD_DAYS = 90;

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_INITIAL = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

interface ZoomRangeConfig {
  padBeforeDays: number;
  padAfterDays: number;
  minSpanDays: number;
}

const ZOOM_RANGE_CONFIG: Record<GanttZoom, ZoomRangeConfig> = {
  DAY: { padBeforeDays: 7, padAfterDays: 14, minSpanDays: 42 },
  WEEK: { padBeforeDays: 14, padAfterDays: 28, minSpanDays: 98 },
  MONTH: { padBeforeDays: 31, padAfterDays: 62, minSpanDays: 365 },
  QUARTER: { padBeforeDays: 90, padAfterDays: 180, minSpanDays: 730 },
};

interface DateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

function getDateParts(dayNum: DayNum): DateParts {
  const iso = fromDayNum(dayNum);
  return {
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
    day: Number(iso.slice(8, 10)),
  };
}

function makeDayNum(year: number, month: number, day: number): DayNum {
  const mm = month < 10 ? `0${month}` : String(month);
  const dd = day < 10 ? `0${day}` : String(day);
  return toDayNum(`${String(year).padStart(4, '0')}-${mm}-${dd}`);
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

// 1970-01-01 (day 0) was Thursday (4).
export function weekdayOfDayNum(dayNum: DayNum): Weekday {
  return ((((dayNum + 4) % 7) + 7) % 7) as Weekday;
}

function parseValidDayNum(date: IsoDate | null | undefined): DayNum | null {
  if (typeof date !== 'string' || !isValidIsoDate(date)) {
    return null;
  }
  return toDayNum(date);
}

function alignStartToMonday(dayNum: DayNum): DayNum {
  const weekday = weekdayOfDayNum(dayNum);
  const offset = (weekday + 6) % 7; // Mon=0, Tue=1, ..., Sun=6
  return dayNum - offset;
}

function alignEndExclusiveToMonday(dayNum: DayNum): DayNum {
  const weekday = weekdayOfDayNum(dayNum);
  if (weekday === 1) {
    return dayNum;
  }
  const daysToNextMonday = (8 - weekday) % 7;
  return dayNum + daysToNextMonday;
}

function startOfMonth(year: number, month: number): DayNum {
  return makeDayNum(year, month, 1);
}

function nextMonthStart(year: number, month: number): { year: number; month: number; dayNum: DayNum } {
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    year: nextYear,
    month: nextMonth,
    dayNum: nextYear > 2199 ? MAX_END_EXCLUSIVE : makeDayNum(nextYear, nextMonth, 1),
  };
}

function quarterStartMonth(month: number): number {
  return Math.floor((month - 1) / 3) * 3 + 1;
}

function startOfQuarter(year: number, month: number): DayNum {
  return makeDayNum(year, quarterStartMonth(month), 1);
}

function nextQuarterStart(year: number, month: number): { year: number; month: number; dayNum: DayNum } {
  const qStart = quarterStartMonth(month);
  const rawMonth = qStart + 3;
  const nextYear = rawMonth > 12 ? year + 1 : year;
  const nextMonth = rawMonth > 12 ? 1 : rawMonth;
  return {
    year: nextYear,
    month: nextMonth,
    dayNum: nextYear > 2199 ? MAX_END_EXCLUSIVE : makeDayNum(nextYear, nextMonth, 1),
  };
}

function alignStartDay(rawStart: DayNum, zoom: GanttZoom): DayNum {
  const clamped = Math.max(MIN_ENGINE_DAY, Math.min(MAX_ENGINE_DAY, rawStart));
  switch (zoom) {
    case 'DAY':
      return clamped;
    case 'WEEK':
      return Math.max(MIN_ENGINE_DAY, alignStartToMonday(clamped));
    case 'MONTH': {
      const parts = getDateParts(clamped);
      return Math.max(MIN_ENGINE_DAY, startOfMonth(parts.year, parts.month));
    }
    case 'QUARTER': {
      const parts = getDateParts(clamped);
      return Math.max(MIN_ENGINE_DAY, startOfQuarter(parts.year, parts.month));
    }
    default: {
      const _exhaustive: never = zoom;
      return _exhaustive;
    }
  }
}

function alignEndExclusiveDay(rawEndExclusive: DayNum, zoom: GanttZoom): DayNum {
  const clamped = Math.max(MIN_ENGINE_DAY + 1, Math.min(MAX_END_EXCLUSIVE, rawEndExclusive));
  if (clamped >= MAX_END_EXCLUSIVE) {
    return MAX_END_EXCLUSIVE;
  }
  switch (zoom) {
    case 'DAY':
      return clamped;
    case 'WEEK':
      return Math.min(MAX_END_EXCLUSIVE, alignEndExclusiveToMonday(clamped));
    case 'MONTH': {
      const parts = getDateParts(clamped);
      if (parts.day === 1) {
        return clamped;
      }
      return Math.min(MAX_END_EXCLUSIVE, nextMonthStart(parts.year, parts.month).dayNum);
    }
    case 'QUARTER': {
      const parts = getDateParts(clamped);
      if (parts.day === 1 && (parts.month === 1 || parts.month === 4 || parts.month === 7 || parts.month === 10)) {
        return clamped;
      }
      return Math.min(MAX_END_EXCLUSIVE, nextQuarterStart(parts.year, parts.month).dayNum);
    }
    default: {
      const _exhaustive: never = zoom;
      return _exhaustive;
    }
  }
}

export function computeTimelineRange(
  dates: readonly (IsoDate | null | undefined)[],
  today: IsoDate | null | undefined,
  zoom: GanttZoom,
): TimelineRange {
  let minDay: DayNum | null = null;
  let maxDay: DayNum | null = null;

  const include = (dayNum: DayNum | null): void => {
    if (dayNum === null) {
      return;
    }
    if (minDay === null || dayNum < minDay) {
      minDay = dayNum;
    }
    if (maxDay === null || dayNum > maxDay) {
      maxDay = dayNum;
    }
  };

  include(parseValidDayNum(today));
  for (const date of dates) {
    include(parseValidDayNum(date));
  }

  if (minDay === null || maxDay === null) {
    minDay = DEFAULT_ANCHOR_DAY;
    maxDay = DEFAULT_ANCHOR_DAY;
  }

  const cfg = ZOOM_RANGE_CONFIG[zoom];
  let startDay = alignStartDay(minDay - cfg.padBeforeDays, zoom);
  let endDayExclusive = alignEndExclusiveDay(maxDay + 1 + cfg.padAfterDays, zoom);

  if (endDayExclusive - startDay < cfg.minSpanDays) {
    endDayExclusive = alignEndExclusiveDay(startDay + cfg.minSpanDays, zoom);
  }
  if (endDayExclusive - startDay < cfg.minSpanDays && startDay > MIN_ENGINE_DAY) {
    startDay = alignStartDay(endDayExclusive - cfg.minSpanDays, zoom);
  }
  if (endDayExclusive <= startDay) {
    endDayExclusive = Math.min(MAX_END_EXCLUSIVE, startDay + 1);
  }

  const pxPerDay = PX_PER_DAY[zoom];
  const totalDays = endDayExclusive - startDay;
  return {
    zoom,
    pxPerDay,
    startDay,
    endDayExclusive,
    totalDays,
    totalWidth: totalDays * pxPerDay,
  };
}

export function dayNumToX(dayNum: DayNum, range: TimelineRange): number {
  return (dayNum - range.startDay) * range.pxPerDay;
}

export function dateToX(date: IsoDate, range: TimelineRange): number {
  return dayNumToX(toDayNum(date), range);
}

export function xToDayNum(x: number, range: TimelineRange): DayNum {
  return range.startDay + Math.floor(x / range.pxPerDay);
}

export function getTodayCenterX(
  today: IsoDate | null | undefined,
  range: TimelineRange,
): number | null {
  const todayDay = parseValidDayNum(today);
  if (todayDay === null || todayDay < range.startDay || todayDay >= range.endDayExclusive) {
    return null;
  }
  return dayNumToX(todayDay, range) + range.pxPerDay / 2;
}

function buildMonthCells(
  range: TimelineRange,
  todayDay: DayNum | null,
  labelStyle: 'shortWithYear' | 'shortOnly',
): TimescaleCell[] {
  const cells: TimescaleCell[] = [];
  let cursor = range.startDay;

  while (cursor < range.endDayExclusive) {
    const { year, month } = getDateParts(cursor);
    const next = nextMonthStart(year, month);
    const endDayExclusive = Math.min(range.endDayExclusive, next.dayNum);
    const x = dayNumToX(cursor, range);
    const width = dayNumToX(endDayExclusive, range) - x;
    const monthName = MONTH_SHORT[month - 1]!;
    const label = labelStyle === 'shortWithYear' ? `${monthName} ${year}` : monthName;

    cells.push({
      key: `m-${year}-${pad2(month)}-${cursor}`,
      label,
      title: `${monthName} ${year}`,
      startDay: cursor,
      endDayExclusive,
      x,
      width,
      isToday: todayDay !== null && todayDay >= cursor && todayDay < endDayExclusive,
    });

    cursor = endDayExclusive;
  }

  return cells;
}

function buildYearCells(range: TimelineRange, todayDay: DayNum | null): TimescaleCell[] {
  const cells: TimescaleCell[] = [];
  let cursor = range.startDay;

  while (cursor < range.endDayExclusive) {
    const { year } = getDateParts(cursor);
    const nextYearDay = year >= 2199 ? MAX_END_EXCLUSIVE : makeDayNum(year + 1, 1, 1);
    const endDayExclusive = Math.min(range.endDayExclusive, nextYearDay);
    const x = dayNumToX(cursor, range);
    const width = dayNumToX(endDayExclusive, range) - x;
    const label = String(year);

    cells.push({
      key: `y-${year}-${cursor}`,
      label,
      title: label,
      startDay: cursor,
      endDayExclusive,
      x,
      width,
      isToday: todayDay !== null && todayDay >= cursor && todayDay < endDayExclusive,
    });

    cursor = endDayExclusive;
  }

  return cells;
}

export function buildTimescaleTiers(
  range: TimelineRange,
  today?: IsoDate | null,
): TimescaleTiers {
  const todayDay = parseValidDayNum(today);

  switch (range.zoom) {
    case 'DAY': {
      const top = buildMonthCells(range, todayDay, 'shortWithYear');
      const bottom: TimescaleCell[] = [];
      for (let day = range.startDay; day < range.endDayExclusive; day++) {
        const endDayExclusive = day + 1;
        const x = dayNumToX(day, range);
        const width = dayNumToX(endDayExclusive, range) - x;
        const weekday = weekdayOfDayNum(day);
        const parts = getDateParts(day);
        const monthName = MONTH_SHORT[parts.month - 1]!;
        const weekdayName = WEEKDAY_SHORT[weekday]!;
        bottom.push({
          key: `d-${day}`,
          label: `${WEEKDAY_INITIAL[weekday]!} ${parts.day}`,
          title: `${weekdayName}, ${monthName} ${parts.day}, ${parts.year}`,
          startDay: day,
          endDayExclusive,
          x,
          width,
          isToday: todayDay === day,
        });
      }
      return { top, bottom };
    }

    case 'WEEK': {
      const top = buildMonthCells(range, todayDay, 'shortWithYear');
      const bottom: TimescaleCell[] = [];
      let cursor = range.startDay;
      while (cursor < range.endDayExclusive) {
        const alignedNextMonday = alignStartToMonday(cursor) + 7;
        const endDayExclusive = Math.min(range.endDayExclusive, alignedNextMonday);
        const x = dayNumToX(cursor, range);
        const width = dayNumToX(endDayExclusive, range) - x;
        const parts = getDateParts(cursor);
        const monthName = MONTH_SHORT[parts.month - 1]!;
        bottom.push({
          key: `w-${cursor}`,
          label: `${monthName} ${parts.day}`,
          title: `Week of ${monthName} ${parts.day}, ${parts.year}`,
          startDay: cursor,
          endDayExclusive,
          x,
          width,
          isToday: todayDay !== null && todayDay >= cursor && todayDay < endDayExclusive,
        });
        cursor = endDayExclusive;
      }
      return { top, bottom };
    }

    case 'MONTH': {
      return {
        top: buildYearCells(range, todayDay),
        bottom: buildMonthCells(range, todayDay, 'shortOnly'),
      };
    }

    case 'QUARTER': {
      const top = buildYearCells(range, todayDay);
      const bottom: TimescaleCell[] = [];
      let cursor = range.startDay;
      while (cursor < range.endDayExclusive) {
        const { year, month } = getDateParts(cursor);
        const quarter = Math.floor((month - 1) / 3) + 1;
        const next = nextQuarterStart(year, month);
        const endDayExclusive = Math.min(range.endDayExclusive, next.dayNum);
        const x = dayNumToX(cursor, range);
        const width = dayNumToX(endDayExclusive, range) - x;
        bottom.push({
          key: `q-${year}-${quarter}-${cursor}`,
          label: `Q${quarter}`,
          title: `Q${quarter} ${year}`,
          startDay: cursor,
          endDayExclusive,
          x,
          width,
          isToday: todayDay !== null && todayDay >= cursor && todayDay < endDayExclusive,
        });
        cursor = endDayExclusive;
      }
      return { top, bottom };
    }

    default: {
      const _exhaustive: never = range.zoom;
      return _exhaustive;
    }
  }
}

export function getNonWorkingDayBands(
  range: TimelineRange,
  calendar: WorkingCalendar,
  zoom: GanttZoom,
): NonWorkingDayBand[] {
  if (!calendar.enabled || (zoom !== 'DAY' && zoom !== 'WEEK')) {
    return [];
  }

  const workingMask = [false, false, false, false, false, false, false];
  let workingCount = 0;
  for (const weekday of calendar.workingWeekdays) {
    if (weekday >= 0 && weekday <= 6 && !workingMask[weekday]) {
      workingMask[weekday] = true;
      workingCount += 1;
    }
  }
  if (workingCount === 0 || workingCount === 7) {
    return [];
  }

  const bands: NonWorkingDayBand[] = [];
  let bandStart: DayNum | null = null;

  for (let day = range.startDay; day < range.endDayExclusive; day++) {
    const isWorking = Boolean(workingMask[weekdayOfDayNum(day)]);
    if (!isWorking && bandStart === null) {
      bandStart = day;
    } else if (isWorking && bandStart !== null) {
      const x = dayNumToX(bandStart, range);
      bands.push({
        key: `nw-${bandStart}`,
        startDay: bandStart,
        endDayExclusive: day,
        x,
        width: dayNumToX(day, range) - x,
      });
      bandStart = null;
    }
  }

  if (bandStart !== null) {
    const x = dayNumToX(bandStart, range);
    bands.push({
      key: `nw-${bandStart}`,
      startDay: bandStart,
      endDayExclusive: range.endDayExclusive,
      x,
      width: dayNumToX(range.endDayExclusive, range) - x,
    });
  }

  return bands;
}

export function computeCenteredScrollLeft(
  targetX: number,
  viewportWidth: number,
  totalWidth: number,
): number {
  const maxScrollLeft = Math.max(0, totalWidth - Math.max(0, viewportWidth));
  const raw = targetX - Math.max(0, viewportWidth) / 2;
  return Math.round(Math.min(maxScrollLeft, Math.max(0, raw)));
}

export function computeInitialGanttScrollLeft({
  range,
  today,
  earliestTaskDate,
  viewportWidth,
}: {
  range: TimelineRange;
  today: IsoDate | null | undefined;
  earliestTaskDate: IsoDate | null | undefined;
  viewportWidth: number;
}): number {
  const todayDay = parseValidDayNum(today);
  const earliestDay = parseValidDayNum(earliestTaskDate);
  const maxScrollLeft = Math.max(0, range.totalWidth - Math.max(0, viewportWidth));

  if (
    todayDay !== null &&
    (earliestDay === null || Math.abs(todayDay - earliestDay) <= NEAR_TODAY_THRESHOLD_DAYS)
  ) {
    const todayCenterX = getTodayCenterX(today, range);
    if (todayCenterX !== null) {
      return computeCenteredScrollLeft(todayCenterX, viewportWidth, range.totalWidth);
    }
  }

  if (earliestDay !== null) {
    const earliestX = dayNumToX(earliestDay, range);
    const raw = earliestX - Math.max(0, viewportWidth) * 0.15;
    return Math.round(Math.min(maxScrollLeft, Math.max(0, raw)));
  }

  return 0;
}

export function computeZoomAnchoredScrollLeft({
  prevRange,
  nextRange,
  prevScrollLeft,
  viewportWidth,
}: {
  prevRange: TimelineRange;
  nextRange: TimelineRange;
  prevScrollLeft: number;
  viewportWidth: number;
}): number {
  const safeViewport = Math.max(0, viewportWidth);
  const centerDay = prevRange.startDay + (prevScrollLeft + safeViewport / 2) / prevRange.pxPerDay;
  const nextCenterX = (centerDay - nextRange.startDay) * nextRange.pxPerDay;
  return computeCenteredScrollLeft(nextCenterX, safeViewport, nextRange.totalWidth);
}

export function clampGridPaneWidth(requestedWidth: number, containerWidth: number): number {
  const safeRequested =
    Number.isFinite(requestedWidth) && requestedWidth > 0 ? Math.round(requestedWidth) : MIN_GRID_PANE_WIDTH;

  if (!Number.isFinite(containerWidth) || containerWidth <= SPLITTER_WIDTH + 1) {
    return Math.max(1, safeRequested);
  }

  const available = containerWidth - SPLITTER_WIDTH;
  if (available >= MIN_GRID_PANE_WIDTH + MIN_GANTT_PANE_WIDTH) {
    const maxWidth = Math.floor(available - MIN_GANTT_PANE_WIDTH);
    return Math.min(maxWidth, Math.max(MIN_GRID_PANE_WIDTH, safeRequested));
  }

  const minNarrow = Math.max(1, Math.floor(available * 0.25));
  const maxNarrow = Math.max(minNarrow, Math.ceil(available * 0.75));
  return Math.min(maxNarrow, Math.max(minNarrow, safeRequested));
}
