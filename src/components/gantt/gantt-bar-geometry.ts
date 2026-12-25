import {
  isValidIsoDate,
  toDayNum,
  type ComputedRow,
  type EngineResult,
  type IsoDate,
  type ScheduleFields,
} from '@/engine';
import type { ColorToken, Column, Id, Row } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import { DEFAULT_GANTT_COLOR_TOKEN, type GanttRowAlert } from '../sheet/color-tokens';
import { ROW_HEIGHT } from '../sheet/layout-constants';
import { dateToX, type TimelineRange } from './timeline';

export type { GanttRowAlert };

export const LEAF_BAR_HEIGHT = 20;
export const LEAF_BAR_RADIUS = 4;
export const MIN_BAR_WIDTH = 4;

export const SUMMARY_BAR_HEIGHT = 8;
export const SUMMARY_SPINE_HEIGHT = 5;
export const MIN_SUMMARY_WIDTH = 6;

export const MILESTONE_SIZE = 14;

export const BAR_LABEL_GAP = 8;
export const MIN_BAR_LABEL_SPACE = 40;
export const MAX_BAR_LABEL_CHARS = 36;

export type GanttBarKind = 'leaf' | 'parent' | 'milestone';
export type GanttScheduleOverride = Pick<ScheduleFields, 'start' | 'end' | 'duration'>;

export interface GanttBarAnchor {
  kind: GanttBarKind;
  leftX: number;
  rightX: number;
  centerY: number;
}

export interface GanttLeafBarGeometry extends GanttBarAnchor {
  kind: 'leaf';
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
  percentComplete: number;
  progressWidth: number;
  start: IsoDate;
  end: IsoDate;
  duration: number | null;
}

export interface GanttParentBarGeometry extends GanttBarAnchor {
  kind: 'parent';
  x: number;
  y: number;
  width: number;
  height: number;
  path: string;
  start: IsoDate;
  end: IsoDate;
  duration: number | null;
}

export interface GanttMilestoneGeometry extends GanttBarAnchor {
  kind: 'milestone';
  cx: number;
  cy: number;
  size: number;
  points: string;
  date: IsoDate;
}

export type GanttRowBarGeometry =
  | GanttLeafBarGeometry
  | GanttParentBarGeometry
  | GanttMilestoneGeometry;

export interface ComputeRowBarGeometryOptions {
  hasPercentMapping?: boolean;
  scheduleOverride?: GanttScheduleOverride;
}

export interface GanttBarLabelLayout {
  x: number;
  y: number;
  text: string;
}

export function clampPercentComplete(
  percent: number | null | undefined,
  hasPercentMapping: boolean,
): number {
  if (!hasPercentMapping || typeof percent !== 'number' || !Number.isFinite(percent)) {
    return 0;
  }
  return Math.min(100, Math.max(0, percent));
}

export function buildSummaryBracketPath(
  x: number,
  y: number,
  width: number,
  height = SUMMARY_BAR_HEIGHT,
): string {
  const spine = Math.min(SUMMARY_SPINE_HEIGHT, height);
  const capWidth = Math.min(4, width / 2);
  const right = x + width;
  const bottom = y + height;
  const spineY = y + spine;
  return `M ${x} ${y} H ${right} V ${bottom} L ${right - capWidth} ${spineY} H ${x + capWidth} L ${x} ${bottom} Z`;
}

export function buildMilestoneDiamondPoints(
  cx: number,
  cy: number,
  size = MILESTONE_SIZE,
): string {
  const half = size / 2;
  return `${cx},${cy - half} ${cx + half},${cy} ${cx},${cy + half} ${cx - half},${cy}`;
}

function toValidIsoDate(value: IsoDate | null | undefined): IsoDate | null {
  if (typeof value !== 'string' || !isValidIsoDate(value)) {
    return null;
  }
  return value;
}

export function computeRowBarGeometry(
  computed: ComputedRow | undefined,
  rowIndex: number,
  range: TimelineRange,
  options?: ComputeRowBarGeometryOptions,
): GanttRowBarGeometry | null {
  if (!computed) {
    return null;
  }

  const rowTop = rowIndex * ROW_HEIGHT;
  const centerY = rowTop + ROW_HEIGHT / 2;
  const override = !computed.isParent ? options?.scheduleOverride : undefined;
  const validStart = toValidIsoDate(override ? override.start : computed.start);
  const validEnd = toValidIsoDate(override ? override.end : computed.end);
  const duration = override ? override.duration : computed.duration;

  // Parent rows always render summary brackets, never milestones (SCHEDULING_ENGINE §9.3).
  if (computed.isParent) {
    if (validStart === null || validEnd === null) {
      return null;
    }
    if (toDayNum(validStart) > toDayNum(validEnd)) {
      return null;
    }
    const x = dateToX(validStart, range);
    const rawRight = dateToX(validEnd, range) + range.pxPerDay;
    const width = Math.max(MIN_SUMMARY_WIDTH, rawRight - x);
    const y = rowTop + (ROW_HEIGHT - SUMMARY_BAR_HEIGHT) / 2;

    return {
      kind: 'parent',
      leftX: x,
      rightX: x + width,
      centerY,
      x,
      y,
      width,
      height: SUMMARY_BAR_HEIGHT,
      path: buildSummaryBracketPath(x, y, width, SUMMARY_BAR_HEIGHT),
      start: validStart,
      end: validEnd,
      duration,
    };
  }

  const milestoneDate = validStart ?? validEnd;
  if (duration === 0 && milestoneDate !== null) {
    const cx = dateToX(milestoneDate, range) + range.pxPerDay / 2;
    const half = MILESTONE_SIZE / 2;

    return {
      kind: 'milestone',
      leftX: cx - half,
      rightX: cx + half,
      centerY,
      cx,
      cy: centerY,
      size: MILESTONE_SIZE,
      points: buildMilestoneDiamondPoints(cx, centerY, MILESTONE_SIZE),
      date: milestoneDate,
    };
  }

  if (validStart === null || validEnd === null) {
    return null;
  }
  if (toDayNum(validStart) > toDayNum(validEnd)) {
    return null;
  }

  const x = dateToX(validStart, range);
  const rawRight = dateToX(validEnd, range) + range.pxPerDay;
  const width = Math.max(MIN_BAR_WIDTH, rawRight - x);
  const y = rowTop + (ROW_HEIGHT - LEAF_BAR_HEIGHT) / 2;
  const percentComplete = clampPercentComplete(
    computed.percentComplete,
    options?.hasPercentMapping ?? false,
  );
  const progressWidth = (percentComplete / 100) * width;

  return {
    kind: 'leaf',
    leftX: x,
    rightX: x + width,
    centerY,
    x,
    y,
    width,
    height: LEAF_BAR_HEIGHT,
    rx: LEAF_BAR_RADIUS,
    percentComplete,
    progressWidth,
    start: validStart,
    end: validEnd,
    duration,
  };
}

export function getRowBarAnchor(
  computed: ComputedRow | undefined,
  rowIndex: number,
  range: TimelineRange,
  scheduleOverride?: GanttScheduleOverride,
): GanttBarAnchor | null {
  const geometry = computeRowBarGeometry(
    computed,
    rowIndex,
    range,
    scheduleOverride ? { scheduleOverride } : undefined,
  );
  if (!geometry) {
    return null;
  }
  return {
    kind: geometry.kind,
    leftX: geometry.leftX,
    rightX: geometry.rightX,
    centerY: geometry.centerY,
  };
}

export function buildStatusOptionColorMap(
  columns: readonly Column[],
  statusColId: Id | null,
): ReadonlyMap<Id, ColorToken> {
  const map = new Map<Id, ColorToken>();
  if (statusColId === null) {
    return map;
  }
  const statusCol = columns.find((col) => col.id === statusColId);
  if (!statusCol || statusCol.type !== 'SINGLE_SELECT') {
    return map;
  }
  for (const option of statusCol.config.options) {
    map.set(option.id, option.color);
  }
  return map;
}

export function resolveBarColorToken(
  row: Row,
  statusColId: Id | null,
  statusOptionColorById: ReadonlyMap<Id, ColorToken>,
): ColorToken {
  if (statusColId === null) {
    return DEFAULT_GANTT_COLOR_TOKEN;
  }
  const raw = row.cells[statusColId];
  if (typeof raw !== 'string') {
    return DEFAULT_GANTT_COLOR_TOKEN;
  }
  return statusOptionColorById.get(raw) ?? DEFAULT_GANTT_COLOR_TOKEN;
}

export function truncateBarLabel(label: string, maxChars = MAX_BAR_LABEL_CHARS): string {
  const trimmed = label.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(1, maxChars - 1))}…`;
}

export function resolveBarLabel(
  rawName: unknown,
  geometry: GanttRowBarGeometry,
  range: TimelineRange,
): GanttBarLabelLayout | null {
  if (typeof rawName !== 'string') {
    return null;
  }
  const trimmed = rawName.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const x = geometry.rightX + BAR_LABEL_GAP;
  const availableRight = range.totalWidth - x;
  if (availableRight < MIN_BAR_LABEL_SPACE) {
    return null;
  }
  const maxChars = Math.min(MAX_BAR_LABEL_CHARS, Math.max(4, Math.floor(availableRight / 6.5)));
  return {
    x,
    y: geometry.centerY,
    text: truncateBarLabel(trimmed, maxChars),
  };
}

function formatAlertLabel(alert: GanttRowAlert): string {
  switch (alert) {
    case 'OVERDUE':
      return 'Overdue';
    case 'DUE_SOON':
      return 'Due soon';
    case 'COMPLETE':
      return 'Complete';
    default: {
      const _exhaustive: never = alert;
      return _exhaustive;
    }
  }
}

export function buildGanttBarTooltip(params: {
  name: string;
  displayNumber: number;
  geometry: GanttRowBarGeometry;
  hasPercentMapping: boolean;
  percentComplete: number | null;
  alert?: GanttRowAlert | null;
  isCritical?: boolean;
  totalFloatDays?: number | null;
}): string {
  const title = params.name.trim() || `Row #${params.displayNumber}`;
  const { geometry, hasPercentMapping, percentComplete, alert, isCritical, totalFloatDays } =
    params;
  const parts: string[] = [];

  if (geometry.kind === 'milestone') {
    parts.push(`Milestone · ${geometry.date}`);
  } else {
    const prefix = geometry.kind === 'parent' ? 'Summary · ' : '';
    const durationSuffix = geometry.duration !== null ? ` (${geometry.duration}d)` : '';
    parts.push(`${prefix}${geometry.start} → ${geometry.end}${durationSuffix}`);
  }

  if (hasPercentMapping && percentComplete !== null && Number.isFinite(percentComplete)) {
    parts.push(`${Math.round(Math.min(100, Math.max(0, percentComplete)))}% complete`);
  }

  if (geometry.kind === 'parent') {
    if (isCritical === true) {
      parts.push('Contains critical path');
    }
  } else if (typeof totalFloatDays === 'number' && Number.isFinite(totalFloatDays)) {
    parts.push(
      isCritical === true ? `Critical (${totalFloatDays}d float)` : `Float: ${totalFloatDays}d`,
    );
  }

  if (alert) {
    parts.push(formatAlertLabel(alert));
  }

  return `${title}\n${parts.join(' · ')}`;
}

export function hasRowScheduleBar(
  computed: ComputedRow | undefined,
  scheduleOverride?: GanttScheduleOverride,
): boolean {
  if (!computed) {
    return false;
  }
  const override = !computed.isParent ? scheduleOverride : undefined;
  const validStart = toValidIsoDate(override ? override.start : computed.start);
  const validEnd = toValidIsoDate(override ? override.end : computed.end);
  const duration = override ? override.duration : computed.duration;

  if (computed.isParent) {
    return validStart !== null && validEnd !== null && toDayNum(validStart) <= toDayNum(validEnd);
  }
  if (duration === 0 && (validStart !== null || validEnd !== null)) {
    return true;
  }
  return validStart !== null && validEnd !== null && toDayNum(validStart) <= toDayNum(validEnd);
}

export function countScheduledVisibleRows(
  visibleRows: readonly VisibleRow[],
  result: EngineResult | null,
  previewScheduleByRowId?: ReadonlyMap<Id, GanttScheduleOverride>,
): number {
  if (!result || visibleRows.length === 0) {
    return 0;
  }
  let count = 0;
  for (const visibleRow of visibleRows) {
    if (
      hasRowScheduleBar(
        result.rows.get(visibleRow.rowId),
        previewScheduleByRowId?.get(visibleRow.rowId),
      )
    ) {
      count += 1;
    }
  }
  return count;
}

export function buildGanttBarAriaLabel(
  params: Parameters<typeof buildGanttBarTooltip>[0],
): string {
  const [title = '', details = ''] = buildGanttBarTooltip(params).split('\n');
  const flatDetails = details.replace(/\s*·\s*/g, ', ');
  return flatDetails.length > 0 ? `${title}, ${flatDetails}` : title;
}

export type GanttBarKeyAction = 'select' | 'open_details' | 'blur' | null;

export function resolveGanttBarKeyAction(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}): GanttBarKeyAction {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  if (event.key === 'Enter') {
    return 'open_details';
  }
  if (event.key === ' ') {
    return 'select';
  }
  if (event.key === 'Escape') {
    return 'blur';
  }
  return null;
}
