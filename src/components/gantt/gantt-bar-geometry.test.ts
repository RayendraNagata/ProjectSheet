import { describe, expect, it } from 'vitest';
import type { ComputedRow, EngineResult } from '@/engine';
import { COLOR_TOKENS, type ColorToken, type Column, type GanttZoom, type Row } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import {
  DEFAULT_GANTT_COLOR_TOKEN,
  GANTT_ALERT_STROKE_CLASSES,
  GANTT_PARENT_CLASSES,
  getGanttColorClasses,
} from '../sheet/color-tokens';
import { ROW_HEIGHT } from '../sheet/layout-constants';
import {
  BAR_LABEL_GAP,
  buildGanttBarAriaLabel,
  buildGanttBarTooltip,
  buildMilestoneDiamondPoints,
  buildStatusOptionColorMap,
  buildSummaryBracketPath,
  clampPercentComplete,
  computeRowBarGeometry,
  countScheduledVisibleRows,
  getRowBarAnchor,
  hasRowScheduleBar,
  LEAF_BAR_HEIGHT,
  MILESTONE_SIZE,
  MIN_BAR_LABEL_SPACE,
  MIN_BAR_WIDTH,
  MIN_SUMMARY_WIDTH,
  resolveBarColorToken,
  resolveBarLabel,
  resolveGanttBarKeyAction,
  SUMMARY_BAR_HEIGHT,
  truncateBarLabel,
} from './gantt-bar-geometry';
import { computeTimelineRange, dateToX } from './timeline';

const ALL_ZOOMS: readonly GanttZoom[] = ['DAY', 'WEEK', 'MONTH', 'QUARTER'];

function makeComputed(overrides: Partial<ComputedRow> = {}): ComputedRow {
  return {
    id: 'row-1',
    start: '2027-01-04',
    end: '2027-01-08',
    duration: 5,
    percentComplete: 40,
    statusOptionId: null,
    isParent: false,
    isMilestone: false,
    depth: 0,
    displayNumber: 1,
    autoScheduled: false,
    ...overrides,
  };
}

function makeRow(cells: Row['cells'] = {}): Row {
  return {
    id: 'row-1',
    sheetId: 'sheet-1',
    parentId: null,
    position: 'a0',
    cells,
    notes: '',
    links: [],
    collapsed: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

describe('gantt/gantt-bar-geometry', () => {
  it('computes inclusive leaf bar widths and vertical centering across all 4 zoom levels', () => {
    for (const zoom of ALL_ZOOMS) {
      const range = computeTimelineRange(['2027-01-01', '2027-02-01'], '2027-01-10', zoom);
      const oneDay = makeComputed({ start: '2027-01-04', end: '2027-01-04', duration: 1 });
      const oneDayGeom = computeRowBarGeometry(oneDay, 2, range, { hasPercentMapping: true });

      expect(oneDayGeom).not.toBeNull();
      expect(oneDayGeom?.kind).toBe('leaf');
      if (oneDayGeom?.kind === 'leaf') {
        expect(oneDayGeom.x).toBe(dateToX('2027-01-04', range));
        expect(oneDayGeom.y).toBe(2 * ROW_HEIGHT + (ROW_HEIGHT - LEAF_BAR_HEIGHT) / 2);
        expect(oneDayGeom.width).toBe(
          zoom === 'QUARTER' ? MIN_BAR_WIDTH : range.pxPerDay,
        );
        expect(oneDayGeom.centerY).toBe(2 * ROW_HEIGHT + ROW_HEIGHT / 2);
      }

      const fiveDay = makeComputed({ start: '2027-01-04', end: '2027-01-08', duration: 5 });
      const fiveDayGeom = computeRowBarGeometry(fiveDay, 0, range, { hasPercentMapping: true });
      expect(fiveDayGeom?.kind).toBe('leaf');
      if (fiveDayGeom?.kind === 'leaf') {
        expect(fiveDayGeom.width).toBeCloseTo(5 * range.pxPerDay, 6);
        expect(fiveDayGeom.progressWidth).toBeCloseTo(fiveDayGeom.width * 0.4, 6);
      }
    }
  });

  it('centers milestone diamonds (AC-HIER-07) for start-only, end-only, and both dates', () => {
    const range = computeTimelineRange(['2027-01-01', '2027-02-01'], '2027-01-10', 'WEEK');
    const date = '2027-01-08';
    const expectedCx = dateToX(date, range) + range.pxPerDay / 2;
    const expectedCy = 3 * ROW_HEIGHT + ROW_HEIGHT / 2;

    const variants: ComputedRow[] = [
      makeComputed({ start: date, end: null, duration: 0, isMilestone: true }),
      makeComputed({ start: null, end: date, duration: 0, isMilestone: true }),
      makeComputed({ start: date, end: date, duration: 0, isMilestone: true }),
    ];

    for (const computed of variants) {
      const geom = computeRowBarGeometry(computed, 3, range);
      expect(geom).not.toBeNull();
      expect(geom?.kind).toBe('milestone');
      if (geom?.kind === 'milestone') {
        expect(geom.cx).toBe(expectedCx);
        expect(geom.cy).toBe(expectedCy);
        expect(geom.size).toBe(MILESTONE_SIZE);
        expect(geom.leftX).toBe(expectedCx - MILESTONE_SIZE / 2);
        expect(geom.rightX).toBe(expectedCx + MILESTONE_SIZE / 2);
        expect(geom.points).toBe(buildMilestoneDiamondPoints(expectedCx, expectedCy, MILESTONE_SIZE));
        expect(geom.date).toBe(date);
      }
    }
  });

  it('renders parent summary brackets even when duration is 0 and clamps narrow widths', () => {
    const quarterRange = computeTimelineRange(['2027-01-01', '2027-03-01'], '2027-01-10', 'QUARTER');
    const parentZero = makeComputed({
      start: '2027-01-08',
      end: '2027-01-08',
      duration: 0,
      isParent: true,
      isMilestone: false,
    });
    const geom = computeRowBarGeometry(parentZero, 1, quarterRange);
    expect(geom).not.toBeNull();
    expect(geom?.kind).toBe('parent');
    if (geom?.kind === 'parent') {
      expect(geom.width).toBe(MIN_SUMMARY_WIDTH);
      expect(geom.y).toBe(ROW_HEIGHT + (ROW_HEIGHT - SUMMARY_BAR_HEIGHT) / 2);
      expect(geom.path).toBe(buildSummaryBracketPath(geom.x, geom.y, geom.width, SUMMARY_BAR_HEIGHT));
      expect(geom.path.startsWith('M ')).toBe(true);
      expect(geom.path.endsWith('Z')).toBe(true);
    }

    const dayRange = computeTimelineRange(['2027-01-01', '2027-02-01'], '2027-01-10', 'DAY');
    const wideParent = makeComputed({
      start: '2027-01-04',
      end: '2027-01-08',
      duration: 5,
      isParent: true,
    });
    const wideGeom = computeRowBarGeometry(wideParent, 0, dayRange);
    expect(wideGeom?.kind).toBe('parent');
    if (wideGeom?.kind === 'parent') {
      expect(wideGeom.width).toBe(5 * dayRange.pxPerDay);
      expect(wideGeom.rightX).toBe(dateToX('2027-01-08', dayRange) + dayRange.pxPerDay);
    }
  });

  it('returns null for undated, partial, inverted, or invalid-date rows (AC-DATE-02)', () => {
    const range = computeTimelineRange(['2027-01-01', '2027-02-01'], '2027-01-10', 'WEEK');
    expect(computeRowBarGeometry(undefined, 0, range)).toBeNull();
    expect(computeRowBarGeometry(makeComputed({ start: null, end: null, duration: null }), 0, range)).toBeNull();
    expect(computeRowBarGeometry(makeComputed({ start: '2027-01-04', end: null, duration: null }), 0, range)).toBeNull();
    expect(computeRowBarGeometry(makeComputed({ start: null, end: '2027-01-08', duration: null }), 0, range)).toBeNull();
    expect(computeRowBarGeometry(makeComputed({ start: '2027-01-10', end: '2027-01-04', duration: 1 }), 0, range)).toBeNull();
    expect(computeRowBarGeometry(makeComputed({ start: 'bad-date', end: '2027-01-08', duration: 1 }), 0, range)).toBeNull();
    expect(computeRowBarGeometry(makeComputed({ start: null, end: null, duration: 0, isMilestone: true }), 0, range)).toBeNull();
    expect(computeRowBarGeometry(makeComputed({ isParent: true, start: '2027-01-04', end: null }), 0, range)).toBeNull();
    expect(computeRowBarGeometry(makeComputed({ isParent: true, start: '2027-01-10', end: '2027-01-04' }), 0, range)).toBeNull();
  });

  it('clamps percentComplete and forces 0 when percentCompleteColId is unmapped', () => {
    expect(clampPercentComplete(null, true)).toBe(0);
    expect(clampPercentComplete(undefined, true)).toBe(0);
    expect(clampPercentComplete(Number.NaN, true)).toBe(0);
    expect(clampPercentComplete(-15, true)).toBe(0);
    expect(clampPercentComplete(0, true)).toBe(0);
    expect(clampPercentComplete(55, true)).toBe(55);
    expect(clampPercentComplete(100, true)).toBe(100);
    expect(clampPercentComplete(140, true)).toBe(100);
    expect(clampPercentComplete(80, false)).toBe(0);

    const range = computeTimelineRange(['2027-01-01', '2027-02-01'], '2027-01-10', 'WEEK');
    const unmapped = computeRowBarGeometry(makeComputed({ percentComplete: 80 }), 0, range, {
      hasPercentMapping: false,
    });
    expect(unmapped?.kind).toBe('leaf');
    if (unmapped?.kind === 'leaf') {
      expect(unmapped.percentComplete).toBe(0);
      expect(unmapped.progressWidth).toBe(0);
    }
  });

  it('resolves all 10 ColorTokens and falls back to DEFAULT_GANTT_COLOR_TOKEN', () => {
    const statusCol: Column = {
      id: 'status-col',
      sheetId: 'sheet-1',
      name: 'Status',
      type: 'SINGLE_SELECT',
      config: {
        options: COLOR_TOKENS.map((token, idx) => ({
          id: `opt-${idx}`,
          label: token,
          color: token,
        })),
      },
      position: 'a0',
      width: 140,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    };

    const colorMap = buildStatusOptionColorMap([statusCol], 'status-col');
    expect(colorMap.size).toBe(COLOR_TOKENS.length);
    expect(buildStatusOptionColorMap([statusCol], null).size).toBe(0);
    expect(buildStatusOptionColorMap([statusCol], 'missing').size).toBe(0);

    COLOR_TOKENS.forEach((token: ColorToken, idx) => {
      expect(resolveBarColorToken(makeRow({ 'status-col': `opt-${idx}` }), 'status-col', colorMap)).toBe(token);
      const classes = getGanttColorClasses(token);
      expect(classes.barFill.length).toBeGreaterThan(0);
      expect(classes.progressFill.length).toBeGreaterThan(0);
      expect(classes.barStroke.length).toBeGreaterThan(0);
      expect(classes.milestoneFill.length).toBeGreaterThan(0);
      expect(classes.milestoneStroke.length).toBeGreaterThan(0);
    });

    expect(resolveBarColorToken(makeRow({ 'status-col': 'opt-0' }), null, colorMap)).toBe(
      DEFAULT_GANTT_COLOR_TOKEN,
    );
    expect(resolveBarColorToken(makeRow({}), 'status-col', colorMap)).toBe(
      DEFAULT_GANTT_COLOR_TOKEN,
    );
    expect(resolveBarColorToken(makeRow({ 'status-col': 'deleted-opt' }), 'status-col', colorMap)).toBe(
      DEFAULT_GANTT_COLOR_TOKEN,
    );

    expect(GANTT_PARENT_CLASSES.default.fill).toBeTruthy();
    expect(GANTT_PARENT_CLASSES.critical.fill).toBeTruthy();
    expect(GANTT_ALERT_STROKE_CLASSES.OVERDUE).toBeTruthy();
    expect(GANTT_ALERT_STROKE_CLASSES.DUE_SOON).toBeTruthy();
    expect(GANTT_ALERT_STROKE_CLASSES.COMPLETE).toBeTruthy();
  });

  it('keeps getRowBarAnchor aligned with computeRowBarGeometry and preview overrides', () => {
    const range = computeTimelineRange(['2027-01-01', '2027-02-01'], '2027-01-10', 'DAY');
    const leaf = makeComputed({ start: '2027-01-04', end: '2027-01-06', duration: 3 });
    const leafGeom = computeRowBarGeometry(leaf, 4, range);
    expect(getRowBarAnchor(leaf, 4, range)).toEqual(
      leafGeom
        ? {
            kind: leafGeom.kind,
            leftX: leafGeom.leftX,
            rightX: leafGeom.rightX,
            centerY: leafGeom.centerY,
          }
        : null,
    );

    // Override switches leaf -> milestone
    const overrideMilestone = { start: '2027-01-09', end: '2027-01-09', duration: 0 };
    const milestoneAnchor = getRowBarAnchor(leaf, 4, range, overrideMilestone);
    expect(milestoneAnchor?.kind).toBe('milestone');
    expect(milestoneAnchor?.leftX).toBe(dateToX('2027-01-09', range) + range.pxPerDay / 2 - MILESTONE_SIZE / 2);

    // Override on parent is ignored
    const parent = makeComputed({ start: '2027-01-04', end: '2027-01-08', duration: 5, isParent: true });
    const parentAnchor = getRowBarAnchor(parent, 1, range, overrideMilestone);
    expect(parentAnchor?.kind).toBe('parent');
    expect(parentAnchor?.leftX).toBe(dateToX('2027-01-04', range));

    // Undated row returns null anchor
    expect(getRowBarAnchor(makeComputed({ start: null, end: null, duration: null }), 0, range)).toBeNull();
  });

  it('omits or tightens right-side labels near the timeline edge and formats tooltips', () => {
    const range = computeTimelineRange(['2027-01-01', '2027-02-01'], '2027-01-10', 'DAY');
    const normalGeom = computeRowBarGeometry(
      makeComputed({ start: '2027-01-04', end: '2027-01-06', duration: 3 }),
      0,
      range,
    )!;
    const label = resolveBarLabel('  Design wireframes and review layout specifications  ', normalGeom, range);
    expect(label).not.toBeNull();
    expect(label?.x).toBe(normalGeom.rightX + BAR_LABEL_GAP);
    expect(label?.text.endsWith('…')).toBe(true);

    // Right edge where remaining space < MIN_BAR_LABEL_SPACE (40px)
    const tightRange = { ...range, totalWidth: normalGeom.rightX + BAR_LABEL_GAP + MIN_BAR_LABEL_SPACE - 1 };
    expect(resolveBarLabel('Task near edge', normalGeom, tightRange)).toBeNull();

    // Exact tight space truncates cleanly
    const exactRange = { ...range, totalWidth: normalGeom.rightX + BAR_LABEL_GAP + MIN_BAR_LABEL_SPACE };
    const tightLabel = resolveBarLabel('Long task title here', normalGeom, exactRange);
    expect(tightLabel).not.toBeNull();
    expect(tightLabel!.text.length).toBeLessThanOrEqual(6);

    expect(resolveBarLabel('', normalGeom, range)).toBeNull();
    expect(resolveBarLabel(null, normalGeom, range)).toBeNull();
    expect(truncateBarLabel('Short')).toBe('Short');

    const leafTooltip = buildGanttBarTooltip({
      name: 'Build API',
      displayNumber: 4,
      geometry: normalGeom,
      hasPercentMapping: true,
      percentComplete: 60,
      alert: 'OVERDUE',
    });
    expect(leafTooltip).toContain('Build API');
    expect(leafTooltip).toContain('2027-01-04 → 2027-01-06 (3d)');
    expect(leafTooltip).toContain('60% complete');
    expect(leafTooltip).toContain('Overdue');

    const milestoneGeom = computeRowBarGeometry(
      makeComputed({ start: '2027-01-08', end: '2027-01-08', duration: 0, isMilestone: true }),
      1,
      range,
    )!;
    const milestoneTooltip = buildGanttBarTooltip({
      name: '',
      displayNumber: 7,
      geometry: milestoneGeom,
      hasPercentMapping: false,
      percentComplete: 100,
      alert: 'DUE_SOON',
    });
    expect(milestoneTooltip).toContain('Row #7');
    expect(milestoneTooltip).toContain('Milestone · 2027-01-08');
    expect(milestoneTooltip).not.toContain('% complete');
    expect(milestoneTooltip).toContain('Due soon');

    const parentGeom = computeRowBarGeometry(
      makeComputed({ start: '2027-01-04', end: '2027-01-08', duration: 5, isParent: true }),
      0,
      range,
    )!;
    const parentTooltip = buildGanttBarTooltip({
      name: '1. Analysis',
      displayNumber: 1,
      geometry: parentGeom,
      hasPercentMapping: true,
      percentComplete: 100,
      alert: 'COMPLETE',
    });
    expect(parentTooltip).toContain('Summary · 2027-01-04 → 2027-01-08 (5d)');
    expect(parentTooltip).toContain('Complete');
    expect(parentTooltip).not.toContain('Contains critical path');

    // Critical Path tooltip details (zero float, negative float, positive float, parent)
    expect(
      buildGanttBarTooltip({
        name: 'Zero Float',
        displayNumber: 2,
        geometry: normalGeom,
        hasPercentMapping: false,
        percentComplete: null,
        isCritical: true,
        totalFloatDays: 0,
      }),
    ).toContain('Critical (0d float)');
    expect(
      buildGanttBarTooltip({
        name: 'Late Task',
        displayNumber: 3,
        geometry: normalGeom,
        hasPercentMapping: false,
        percentComplete: null,
        isCritical: true,
        totalFloatDays: -2,
      }),
    ).toContain('Critical (-2d float)');
    expect(
      buildGanttBarTooltip({
        name: 'Slack Task',
        displayNumber: 4,
        geometry: normalGeom,
        hasPercentMapping: false,
        percentComplete: null,
        isCritical: false,
        totalFloatDays: 2,
      }),
    ).toContain('Float: 2d');
    expect(
      buildGanttBarTooltip({
        name: '1. Analysis',
        displayNumber: 1,
        geometry: parentGeom,
        hasPercentMapping: false,
        percentComplete: null,
        isCritical: true,
        totalFloatDays: null,
      }),
    ).toContain('Contains critical path');
  });

  it('detects scheduled visible rows across leaves, milestones, parents, invalid dates, and preview overrides', () => {
    const datedLeaf = makeComputed({ id: 'leaf-dated', start: '2027-01-04', end: '2027-01-06', duration: 3 });
    const undatedLeaf = makeComputed({ id: 'leaf-empty', start: null, end: null, duration: null });
    const partialLeaf = makeComputed({ id: 'leaf-partial', start: '2027-01-04', end: null, duration: null });
    const invertedLeaf = makeComputed({ id: 'leaf-inverted', start: '2027-01-10', end: '2027-01-04', duration: 2 });
    const milestoneStartOnly = makeComputed({
      id: 'ms-start',
      start: '2027-01-08',
      end: null,
      duration: 0,
      isMilestone: true,
    });
    const parentValid = makeComputed({
      id: 'parent-valid',
      start: '2027-01-04',
      end: '2027-01-08',
      duration: 5,
      isParent: true,
    });
    const parentZeroPartial = makeComputed({
      id: 'parent-partial',
      start: '2027-01-04',
      end: null,
      duration: 0,
      isParent: true,
    });

    expect(hasRowScheduleBar(undefined)).toBe(false);
    expect(hasRowScheduleBar(datedLeaf)).toBe(true);
    expect(hasRowScheduleBar(undatedLeaf)).toBe(false);
    expect(hasRowScheduleBar(partialLeaf)).toBe(false);
    expect(hasRowScheduleBar(invertedLeaf)).toBe(false);
    expect(hasRowScheduleBar(milestoneStartOnly)).toBe(true);
    expect(hasRowScheduleBar(parentValid)).toBe(true);
    expect(hasRowScheduleBar(parentZeroPartial)).toBe(false);
    // Preview overrides count for leaves but are ignored for parents.
    expect(
      hasRowScheduleBar(undatedLeaf, { start: '2027-01-04', end: '2027-01-05', duration: 2 }),
    ).toBe(true);
    expect(
      hasRowScheduleBar(parentZeroPartial, { start: '2027-01-04', end: '2027-01-05', duration: 2 }),
    ).toBe(false);

    const visibleRows: VisibleRow[] = [
      { rowId: 'leaf-empty', depth: 0, isParent: false, isContext: false, displayNumber: 1 },
      { rowId: 'leaf-partial', depth: 0, isParent: false, isContext: false, displayNumber: 2 },
      { rowId: 'leaf-inverted', depth: 0, isParent: false, isContext: false, displayNumber: 3 },
      { rowId: 'parent-partial', depth: 0, isParent: true, isContext: false, displayNumber: 4 },
    ];
    const result: EngineResult = {
      rows: new Map([
        ['leaf-empty', undatedLeaf],
        ['leaf-partial', partialLeaf],
        ['leaf-inverted', invertedLeaf],
        ['parent-partial', parentZeroPartial],
        ['leaf-dated', datedLeaf],
        ['ms-start', milestoneStartOnly],
        ['parent-valid', parentValid],
      ]),
      order: [],
      changedRowIds: [],
      warnings: [],
    };

    expect(countScheduledVisibleRows([], result)).toBe(0);
    expect(countScheduledVisibleRows(visibleRows, null)).toBe(0);
    expect(countScheduledVisibleRows(visibleRows, result)).toBe(0);
    expect(
      countScheduledVisibleRows(
        visibleRows,
        result,
        new Map([['leaf-empty', { start: '2027-01-04', end: '2027-01-05', duration: 2 }]]),
      ),
    ).toBe(1);

    // Off-viewport dated rows still count across all visibleRows.
    const withOffscreenDated: VisibleRow[] = [
      ...visibleRows,
      { rowId: 'leaf-dated', depth: 0, isParent: false, isContext: false, displayNumber: 5 },
      { rowId: 'ms-start', depth: 0, isParent: false, isContext: false, displayNumber: 6 },
      { rowId: 'parent-valid', depth: 0, isParent: true, isContext: false, displayNumber: 7 },
    ];
    expect(countScheduledVisibleRows(withOffscreenDated, result)).toBe(3);
  });

  it('builds single-line aria labels and resolves keyboard actions for Gantt bars', () => {
    const range = computeTimelineRange(['2027-01-01', '2027-02-01'], '2027-01-10', 'DAY');
    const geom = computeRowBarGeometry(
      makeComputed({ start: '2027-01-04', end: '2027-01-06', duration: 3 }),
      0,
      range,
    )!;
    expect(
      buildGanttBarAriaLabel({
        name: 'Build API',
        displayNumber: 4,
        geometry: geom,
        hasPercentMapping: true,
        percentComplete: 60,
        alert: 'OVERDUE',
      }),
    ).toBe('Build API, 2027-01-04 → 2027-01-06 (3d), 60% complete, Overdue');

    const base = { ctrlKey: false, metaKey: false, altKey: false };
    expect(resolveGanttBarKeyAction({ ...base, key: 'Enter' })).toBe('open_details');
    expect(resolveGanttBarKeyAction({ ...base, key: ' ' })).toBe('select');
    expect(resolveGanttBarKeyAction({ ...base, key: 'Escape' })).toBe('blur');
    expect(resolveGanttBarKeyAction({ ...base, key: 'ArrowDown' })).toBeNull();
    expect(resolveGanttBarKeyAction({ ...base, key: 'Enter', ctrlKey: true })).toBeNull();
    expect(resolveGanttBarKeyAction({ ...base, key: ' ', metaKey: true })).toBeNull();
    expect(resolveGanttBarKeyAction({ ...base, key: 'Enter', altKey: true })).toBeNull();
    expect(resolveGanttBarKeyAction({ ...base, key: 'Enter', isComposing: true })).toBeNull();
  });
});
