import {
  countWorkingDays,
  endFromStartDuration,
  fromDayNum,
  isValidIsoDate,
  snapBackward,
  snapForward,
  startFromEndDuration,
  toDayNum,
  type DayNum,
  type IsoDate,
  type WorkingCalendar,
} from '@/engine';
import type { SheetOp } from '@/lib/sheet/ops';
import type { Id } from '@/lib/sheet/types';
import type { GanttLeafBarGeometry } from './gantt-bar-geometry';

export const RESIZE_HANDLE_WIDTH = 6;
export const COMPACT_RESIZE_HANDLE_WIDTH = 4;
export const FULL_RESIZE_MIN_BAR_WIDTH = 20;
export const COMPACT_RESIZE_MIN_BAR_WIDTH = 12;

const MIN_DAY_NUM = toDayNum('1900-01-01');
const MAX_DAY_NUM = toDayNum('2199-12-31');
const MAX_DURATION = 9999;

export type GanttDragMode = 'MOVE' | 'RESIZE_START' | 'RESIZE_END' | 'CONNECT';
export type GanttScheduleDragMode = Exclude<GanttDragMode, 'CONNECT'>;

export interface GanttInitialSchedule {
  start: IsoDate | null;
  end: IsoDate | null;
  duration: number | null;
  isMilestone: boolean;
}

export interface GanttDragPreview {
  start: IsoDate;
  end: IsoDate;
  duration: number;
}

export interface GanttResizeHandlesGeometry {
  left: { x: number; width: number };
  right: { x: number; width: number };
}

function clampDayNum(day: DayNum): DayNum {
  return Math.min(MAX_DAY_NUM, Math.max(MIN_DAY_NUM, day));
}

function normalizeCalendar(calendar: WorkingCalendar): WorkingCalendar {
  if (calendar.enabled && calendar.workingWeekdays.length === 0) {
    return { enabled: false, workingWeekdays: [] };
  }
  return calendar;
}

function safeSnapForward(day: DayNum, calendar: WorkingCalendar): IsoDate {
  const snapped = snapForward(fromDayNum(clampDayNum(day)), calendar);
  if (isValidIsoDate(snapped)) {
    return snapped;
  }
  return snapBackward('2199-12-31', calendar);
}

function safeSnapBackward(day: DayNum, calendar: WorkingCalendar): IsoDate {
  const snapped = snapBackward(fromDayNum(clampDayNum(day)), calendar);
  if (isValidIsoDate(snapped)) {
    return snapped;
  }
  return snapForward('1900-01-01', calendar);
}

function toValidDate(value: IsoDate | null): IsoDate | null {
  if (typeof value !== 'string' || !isValidIsoDate(value)) {
    return null;
  }
  return value;
}

export function computeGanttDragPreview(params: {
  initial: GanttInitialSchedule;
  mode: GanttScheduleDragMode;
  deltaX: number;
  pxPerDay: number;
  calendar: WorkingCalendar;
}): GanttDragPreview | null {
  const { initial, mode, deltaX, pxPerDay, calendar } = params;
  if (!Number.isFinite(pxPerDay) || pxPerDay <= 0 || !Number.isFinite(deltaX)) {
    return null;
  }

  const cal = normalizeCalendar(calendar);
  const validStart = toValidDate(initial.start);
  const validEnd = toValidDate(initial.end);
  const dayDelta = Math.round(deltaX / pxPerDay);

  if (initial.isMilestone) {
    if (mode !== 'MOVE') {
      return null;
    }
    const anchor = validStart ?? validEnd;
    if (anchor === null) {
      return null;
    }
    if (dayDelta === 0) {
      return { start: anchor, end: anchor, duration: 0 };
    }
    const rawDay = clampDayNum(toDayNum(anchor) + dayDelta);
    // Directional snapping lets leftward drags cross weekends cleanly to Friday (and rightward to Monday).
    const nextDate = !cal.enabled
      ? fromDayNum(rawDay)
      : dayDelta < 0
        ? safeSnapBackward(rawDay, cal)
        : safeSnapForward(rawDay, cal);
    return { start: nextDate, end: nextDate, duration: 0 };
  }

  if (validStart === null || validEnd === null) {
    return null;
  }
  if (toDayNum(validStart) > toDayNum(validEnd)) {
    return null;
  }

  const effectiveDuration =
    initial.duration !== null && Number.isInteger(initial.duration) && initial.duration >= 1
      ? Math.min(MAX_DURATION, initial.duration)
      : Math.min(MAX_DURATION, Math.max(1, countWorkingDays(validStart, validEnd, cal)));

  if (dayDelta === 0) {
    return {
      start: validStart,
      end: validEnd,
      duration:
        initial.duration !== null ? initial.duration : countWorkingDays(validStart, validEnd, cal),
    };
  }

  switch (mode) {
    case 'MOVE': {
      const rawStartDay = clampDayNum(toDayNum(validStart) + dayDelta);
      let nextStart = !cal.enabled
        ? fromDayNum(rawStartDay)
        : dayDelta < 0
          ? safeSnapBackward(rawStartDay, cal)
          : safeSnapForward(rawStartDay, cal);
      let nextEnd = endFromStartDuration(nextStart, effectiveDuration, cal);
      if (!isValidIsoDate(nextEnd)) {
        nextEnd = cal.enabled ? safeSnapBackward(MAX_DAY_NUM, cal) : '2199-12-31';
        const clampedStart = startFromEndDuration(nextEnd, effectiveDuration, cal);
        if (!isValidIsoDate(clampedStart)) {
          return {
            start: validStart,
            end: validEnd,
            duration: countWorkingDays(validStart, validEnd, cal),
          };
        }
        nextStart = clampedStart;
      }
      return {
        start: nextStart,
        end: nextEnd,
        duration: countWorkingDays(nextStart, nextEnd, cal),
      };
    }

    case 'RESIZE_END': {
      const startDay = toDayNum(validStart);
      const minEndDay = cal.enabled ? toDayNum(safeSnapForward(startDay, cal)) : startDay;
      const rawEndDay = Math.max(minEndDay, clampDayNum(toDayNum(validEnd) + dayDelta));
      let nextEnd = !cal.enabled
        ? fromDayNum(rawEndDay)
        : dayDelta < 0
          ? fromDayNum(Math.max(minEndDay, toDayNum(safeSnapBackward(rawEndDay, cal))))
          : fromDayNum(Math.max(minEndDay, toDayNum(safeSnapForward(rawEndDay, cal))));
      if (countWorkingDays(validStart, nextEnd, cal) > MAX_DURATION) {
        nextEnd = endFromStartDuration(validStart, MAX_DURATION, cal);
      }
      return {
        start: validStart,
        end: nextEnd,
        duration: countWorkingDays(validStart, nextEnd, cal),
      };
    }

    case 'RESIZE_START': {
      const endDay = toDayNum(validEnd);
      const maxStartDay = cal.enabled ? toDayNum(safeSnapBackward(endDay, cal)) : endDay;
      const rawStartDay = Math.min(maxStartDay, clampDayNum(toDayNum(validStart) + dayDelta));
      let nextStart = !cal.enabled
        ? fromDayNum(rawStartDay)
        : dayDelta < 0
          ? fromDayNum(Math.min(maxStartDay, toDayNum(safeSnapBackward(rawStartDay, cal))))
          : fromDayNum(Math.min(maxStartDay, toDayNum(safeSnapForward(rawStartDay, cal))));
      if (countWorkingDays(nextStart, validEnd, cal) > MAX_DURATION) {
        nextStart = startFromEndDuration(validEnd, MAX_DURATION, cal);
      }
      return {
        start: nextStart,
        end: validEnd,
        duration: countWorkingDays(nextStart, validEnd, cal),
      };
    }

    default: {
      const _exhaustive: never = mode;
      return _exhaustive;
    }
  }
}

export function isScheduleDragNoop(
  initial: GanttInitialSchedule,
  preview: GanttDragPreview,
): boolean {
  if (initial.isMilestone) {
    const anchor = initial.start ?? initial.end;
    return anchor !== null && preview.start === anchor && preview.end === anchor && preview.duration === 0;
  }
  return (
    preview.start === initial.start &&
    preview.end === initial.end &&
    (initial.duration === null || preview.duration === initial.duration)
  );
}

export function buildGanttSetScheduleCommand(params: {
  rowId: Id;
  schedule: GanttDragPreview;
  mode: GanttScheduleDragMode;
  taskName: string;
  hasDurationMapping: boolean;
}): { op: Extract<SheetOp, { type: 'row.setSchedule' }>; label: string } {
  const { rowId, schedule, mode, taskName, hasDurationMapping } = params;
  const trimmed = taskName.trim();
  const verb = mode === 'MOVE' ? 'Move' : 'Resize';
  const label = trimmed.length > 0 ? `${verb} "${trimmed}"` : `${verb} task`;
  const op: Extract<SheetOp, { type: 'row.setSchedule' }> = {
    type: 'row.setSchedule',
    rowId,
    start: schedule.start,
    end: schedule.end,
    duration: hasDurationMapping ? schedule.duration : null,
  };
  return { op, label };
}

export function getLeafResizeHandlesGeometry(
  bar: Pick<GanttLeafBarGeometry, 'x' | 'width'>,
): GanttResizeHandlesGeometry | null {
  if (bar.width >= FULL_RESIZE_MIN_BAR_WIDTH) {
    return {
      left: { x: bar.x, width: RESIZE_HANDLE_WIDTH },
      right: { x: bar.x + bar.width - RESIZE_HANDLE_WIDTH, width: RESIZE_HANDLE_WIDTH },
    };
  }
  if (bar.width >= COMPACT_RESIZE_MIN_BAR_WIDTH) {
    return {
      left: { x: bar.x - 1, width: COMPACT_RESIZE_HANDLE_WIDTH },
      right: {
        x: bar.x + bar.width - (COMPACT_RESIZE_HANDLE_WIDTH - 1),
        width: COMPACT_RESIZE_HANDLE_WIDTH,
      },
    };
  }
  return null;
}

export function formatDragPreviewBadge(preview: GanttDragPreview, isMilestone: boolean): string {
  if (isMilestone) {
    return `◆ ${preview.start}`;
  }
  return `${preview.start} → ${preview.end} (${preview.duration}d)`;
}
