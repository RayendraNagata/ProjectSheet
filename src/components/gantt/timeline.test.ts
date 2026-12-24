import { describe, expect, it } from 'vitest';
import { fromDayNum, toDayNum } from '@/engine';
import type { GanttZoom } from '@/lib/sheet/types';
import {
  buildTimescaleTiers,
  clampGridPaneWidth,
  computeCenteredScrollLeft,
  computeInitialGanttScrollLeft,
  computeTimelineRange,
  computeZoomAnchoredScrollLeft,
  dateToX,
  dayNumToX,
  getNonWorkingDayBands,
  getTodayCenterX,
  PX_PER_DAY,
  weekdayOfDayNum,
  xToDayNum,
} from './timeline';

const ALL_ZOOMS: readonly GanttZoom[] = ['DAY', 'WEEK', 'MONTH', 'QUARTER'];

describe('gantt/timeline', () => {
  it('defines exact PX_PER_DAY values from ARCHITECTURE §11', () => {
    expect(PX_PER_DAY).toEqual({
      DAY: 36,
      WEEK: 14,
      MONTH: 4,
      QUARTER: 1.5,
    });
  });

  it('computes padded and unit-aligned ranges for all 4 zoom levels', () => {
    // 2027-01-06 is Wednesday
    const dates = ['2027-01-06', '2027-01-20'];
    const today = '2027-01-11';

    const dayRange = computeTimelineRange(dates, today, 'DAY');
    expect(dayRange.pxPerDay).toBe(36);
    expect(fromDayNum(dayRange.startDay)).toBe('2026-12-30');
    expect(dayRange.totalDays).toBeGreaterThanOrEqual(42);
    expect(dayRange.totalWidth).toBe(dayRange.totalDays * 36);

    const weekRange = computeTimelineRange(dates, today, 'WEEK');
    expect(weekdayOfDayNum(weekRange.startDay)).toBe(1); // Monday
    expect(weekdayOfDayNum(weekRange.endDayExclusive)).toBe(1); // Monday
    expect(weekRange.totalDays).toBeGreaterThanOrEqual(98);

    const monthRange = computeTimelineRange(dates, today, 'MONTH');
    expect(fromDayNum(monthRange.startDay).endsWith('-01')).toBe(true);
    expect(fromDayNum(monthRange.endDayExclusive).endsWith('-01')).toBe(true);
    expect(monthRange.totalDays).toBeGreaterThanOrEqual(365);

    const quarterRange = computeTimelineRange(dates, today, 'QUARTER');
    expect(fromDayNum(quarterRange.startDay)).toMatch(/-(01|04|07|10)-01$/);
    expect(fromDayNum(quarterRange.endDayExclusive)).toMatch(/-(01|04|07|10)-01$/);
    expect(quarterRange.totalDays).toBeGreaterThanOrEqual(730);
  });

  it('handles empty dates and empty/invalid today safely', () => {
    const withToday = computeTimelineRange([], '2027-03-15', 'WEEK');
    expect(withToday.startDay).toBeLessThanOrEqual(toDayNum('2027-03-15'));
    expect(withToday.endDayExclusive).toBeGreaterThan(toDayNum('2027-03-15'));
    expect(withToday.totalDays).toBeGreaterThanOrEqual(98);

    const withoutToday = computeTimelineRange(['2027-06-10', null, 'not-a-date'], '', 'DAY');
    expect(withoutToday.startDay).toBeLessThanOrEqual(toDayNum('2027-06-10'));
    expect(withoutToday.endDayExclusive).toBeGreaterThan(toDayNum('2027-06-10'));
    expect(getTodayCenterX('', withoutToday)).toBeNull();
    expect(getTodayCenterX(null, withoutToday)).toBeNull();

    const bothEmpty = computeTimelineRange([], null, 'MONTH');
    expect(bothEmpty.totalDays).toBeGreaterThanOrEqual(365);
  });

  it('clamps extreme boundary dates inside 1900–2199 without throwing', () => {
    const minRange = computeTimelineRange(['1900-01-01'], '1900-01-02', 'QUARTER');
    expect(fromDayNum(minRange.startDay)).toBe('1900-01-01');

    const maxRange = computeTimelineRange(['2199-12-30'], '2199-12-31', 'QUARTER');
    expect(fromDayNum(maxRange.endDayExclusive - 1)).toBe('2199-12-31');
  });

  it('round-trips dateToX / dayNumToX / xToDayNum across all zoom levels', () => {
    const sampleDate = '2027-02-15';
    const sampleDay = toDayNum(sampleDate);

    for (const zoom of ALL_ZOOMS) {
      const range = computeTimelineRange(['2027-02-01', '2027-03-01'], '2027-02-15', zoom);
      const startX = dateToX(sampleDate, range);
      expect(startX).toBe(dayNumToX(sampleDay, range));
      expect(xToDayNum(startX, range)).toBe(sampleDay);
      expect(xToDayNum(startX + range.pxPerDay * 0.5, range)).toBe(sampleDay);
      expect(xToDayNum(startX + range.pxPerDay - 0.001, range)).toBe(sampleDay);
      expect(xToDayNum(startX + range.pxPerDay, range)).toBe(sampleDay + 1);
      expect(getTodayCenterX(sampleDate, range)).toBe(startX + range.pxPerDay / 2);
    }

    const narrow = computeTimelineRange(['2027-01-04'], '2027-01-04', 'DAY');
    expect(getTodayCenterX('2028-01-01', narrow)).toBeNull();
  });

  it('builds contiguous two-tier timescales whose widths sum exactly to totalWidth', () => {
    for (const zoom of ALL_ZOOMS) {
      const range = computeTimelineRange(['2026-12-15', '2027-04-20'], '2027-01-11', zoom);
      const tiers = buildTimescaleTiers(range, '2027-01-11');

      const sumTop = tiers.top.reduce((acc, cell) => acc + cell.width, 0);
      const sumBottom = tiers.bottom.reduce((acc, cell) => acc + cell.width, 0);
      expect(sumTop).toBeCloseTo(range.totalWidth, 6);
      expect(sumBottom).toBeCloseTo(range.totalWidth, 6);

      // Verify exact continuity without gaps or overlaps.
      for (let i = 1; i < tiers.top.length; i++) {
        expect(tiers.top[i]!.startDay).toBe(tiers.top[i - 1]!.endDayExclusive);
        expect(tiers.top[i]!.x).toBeCloseTo(tiers.top[i - 1]!.x + tiers.top[i - 1]!.width, 6);
      }
      for (let i = 1; i < tiers.bottom.length; i++) {
        expect(tiers.bottom[i]!.startDay).toBe(tiers.bottom[i - 1]!.endDayExclusive);
        expect(tiers.bottom[i]!.x).toBeCloseTo(
          tiers.bottom[i - 1]!.x + tiers.bottom[i - 1]!.width,
          6,
        );
      }

      expect(tiers.top.some((cell) => cell.isToday)).toBe(true);
      expect(tiers.bottom.some((cell) => cell.isToday)).toBe(true);
    }

    // Check zoom-specific label formats
    const weekRange = computeTimelineRange(['2027-01-04', '2027-01-18'], '2027-01-11', 'WEEK');
    const weekTiers = buildTimescaleTiers(weekRange, '2027-01-11');
    expect(weekTiers.bottom.every((cell) => weekdayOfDayNum(cell.startDay) === 1)).toBe(true);
    expect(weekTiers.bottom.find((cell) => cell.isToday)?.label).toBe('Jan 11');

    const quarterRange = computeTimelineRange(['2027-01-01', '2027-12-31'], '2027-05-01', 'QUARTER');
    const quarterTiers = buildTimescaleTiers(quarterRange, '2027-05-01');
    const qLabels = new Set(quarterTiers.bottom.map((cell) => cell.label));
    expect(qLabels).toEqual(new Set(['Q1', 'Q2', 'Q3', 'Q4']));
    expect(quarterTiers.bottom.find((cell) => cell.isToday)?.label).toBe('Q2');
    expect(quarterTiers.top.find((cell) => cell.isToday)?.label).toBe('2027');
  });

  it('coalesces non-working day bands respecting custom workingWeekdays and zoom', () => {
    // Mon 2027-01-04 .. Sun 2027-01-10 (exact 1 week)
    const range = {
      zoom: 'DAY' as const,
      pxPerDay: 36,
      startDay: toDayNum('2027-01-04'),
      endDayExclusive: toDayNum('2027-01-11'),
      totalDays: 7,
      totalWidth: 7 * 36,
    };

    // Standard Mon–Fri -> Sat 09 + Sun 10 coalesced into 1 band
    const monFriBands = getNonWorkingDayBands(
      range,
      { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] },
      'DAY',
    );
    expect(monFriBands).toHaveLength(1);
    expect(fromDayNum(monFriBands[0]!.startDay)).toBe('2027-01-09');
    expect(fromDayNum(monFriBands[0]!.endDayExclusive)).toBe('2027-01-11');
    expect(monFriBands[0]!.width).toBe(72);

    // Sun–Thu -> Fri 08 + Sat 09 coalesced into 1 band
    const sunThuBands = getNonWorkingDayBands(
      range,
      { enabled: true, workingWeekdays: [0, 1, 2, 3, 4] },
      'WEEK',
    );
    expect(sunThuBands).toHaveLength(1);
    expect(fromDayNum(sunThuBands[0]!.startDay)).toBe('2027-01-08');
    expect(fromDayNum(sunThuBands[0]!.endDayExclusive)).toBe('2027-01-10');

    // Disabled calendar, all 7 days, or MONTH/QUARTER -> empty
    expect(
      getNonWorkingDayBands(range, { enabled: false, workingWeekdays: [1, 2, 3, 4, 5] }, 'DAY'),
    ).toEqual([]);
    expect(
      getNonWorkingDayBands(
        range,
        { enabled: true, workingWeekdays: [0, 1, 2, 3, 4, 5, 6] },
        'DAY',
      ),
    ).toEqual([]);
    expect(
      getNonWorkingDayBands(range, { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] }, 'MONTH'),
    ).toEqual([]);
    expect(
      getNonWorkingDayBands(range, { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] }, 'QUARTER'),
    ).toEqual([]);
  });

  it('computes centered, initial, and zoom-anchored scroll positions', () => {
    expect(computeCenteredScrollLeft(500, 400, 1000)).toBe(300);
    expect(computeCenteredScrollLeft(50, 400, 1000)).toBe(0);
    expect(computeCenteredScrollLeft(990, 400, 1000)).toBe(600);
    expect(computeCenteredScrollLeft(500, 1200, 1000)).toBe(0);

    // Near today -> centers today
    const nearRange = computeTimelineRange(['2027-01-04', '2027-01-20'], '2027-01-11', 'DAY');
    const nearInitial = computeInitialGanttScrollLeft({
      range: nearRange,
      today: '2027-01-11',
      earliestTaskDate: '2027-01-04',
      viewportWidth: 600,
    });
    expect(nearInitial).toBe(
      computeCenteredScrollLeft(getTodayCenterX('2027-01-11', nearRange)!, 600, nearRange.totalWidth),
    );

    // Distant project (> 90 days away) -> positions earliest task ~15% from left
    const farRange = computeTimelineRange(['2028-06-01', '2028-06-20'], '2027-01-11', 'WEEK');
    const farInitial = computeInitialGanttScrollLeft({
      range: farRange,
      today: '2027-01-11',
      earliestTaskDate: '2028-06-01',
      viewportWidth: 600,
    });
    expect(farInitial).toBe(Math.round(dateToX('2028-06-01', farRange) - 600 * 0.15));

    // Zoom anchor keeps center day aligned across zoom transitions
    const prevRange = computeTimelineRange(['2027-01-04', '2027-03-01'], '2027-01-15', 'DAY');
    const nextRange = computeTimelineRange(['2027-01-04', '2027-03-01'], '2027-01-15', 'WEEK');
    const prevScrollLeft = 400;
    const viewportWidth = 600;
    const prevCenterDay = prevRange.startDay + (prevScrollLeft + viewportWidth / 2) / prevRange.pxPerDay;
    const nextScrollLeft = computeZoomAnchoredScrollLeft({
      prevRange,
      nextRange,
      prevScrollLeft,
      viewportWidth,
    });
    const nextCenterDay = nextRange.startDay + (nextScrollLeft + viewportWidth / 2) / nextRange.pxPerDay;
    expect(Math.abs(nextCenterDay - prevCenterDay)).toBeLessThan(1);
  });

  it('clamps gridPaneWidth to rounded positive integers respecting min/max and narrow containers', () => {
    // Wide container (1200px; available = 1194px; valid [260, 934])
    expect(clampGridPaneWidth(500.6, 1200)).toBe(501);
    expect(clampGridPaneWidth(100, 1200)).toBe(260);
    expect(clampGridPaneWidth(1100, 1200)).toBe(934);

    // Narrow container (400px; available = 394px; [98, 296])
    expect(clampGridPaneWidth(50, 400)).toBe(98);
    expect(clampGridPaneWidth(350, 400)).toBe(296);

    // Unmeasured container (0px) returns rounded positive fallback
    expect(clampGridPaneWidth(640.4, 0)).toBe(640);
    expect(clampGridPaneWidth(Number.NaN, 0)).toBe(260);
    expect(clampGridPaneWidth(-50, 0)).toBe(260);
  });
});
