import {
  countWorkingDays,
  endFromStartDuration,
  startFromEndDuration,
  validateCalendar,
} from './calendar';
import { compareDates, isValidIsoDate } from './dates';
import type { EngineOutcome, IsoDate, ScheduleEdit, ScheduleFields, WorkingCalendar } from './types';

const MAX_DURATION = 9999;

function isValidDuration(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= MAX_DURATION;
}

function invalidDate(value: string): EngineOutcome<never> {
  return {
    ok: false,
    error: {
      code: 'INVALID_DATE',
      message: `Invalid ISO date "${value}". Expected YYYY-MM-DD in years 1900–2199.`,
    },
  };
}

function invalidDuration(value: number): EngineOutcome<never> {
  return {
    ok: false,
    error: {
      code: 'INVALID_DURATION',
      message: `Invalid duration "${value}". Expected an integer from 0 to ${MAX_DURATION}.`,
    },
  };
}

function endBeforeStart(start: IsoDate, end: IsoDate): EngineOutcome<never> {
  return {
    ok: false,
    error: {
      code: 'END_BEFORE_START',
      message: `End date "${end}" cannot be before start date "${start}".`,
    },
  };
}

function deriveEnd(
  start: IsoDate,
  duration: number,
  calendar: WorkingCalendar,
): EngineOutcome<IsoDate> {
  const end = endFromStartDuration(start, duration, calendar);
  return isValidIsoDate(end) ? { ok: true, value: end } : invalidDate(end);
}

function deriveStart(
  end: IsoDate,
  duration: number,
  calendar: WorkingCalendar,
): EngineOutcome<IsoDate> {
  const start = startFromEndDuration(end, duration, calendar);
  return isValidIsoDate(start) ? { ok: true, value: start } : invalidDate(start);
}

function deriveDuration(
  start: IsoDate,
  end: IsoDate,
  calendar: WorkingCalendar,
  keepZeroMilestone: boolean,
): EngineOutcome<number> {
  if (compareDates(end, start) < 0) {
    return endBeforeStart(start, end);
  }
  const duration = keepZeroMilestone && end === start ? 0 : countWorkingDays(start, end, calendar);
  return isValidDuration(duration) ? { ok: true, value: duration } : invalidDuration(duration);
}

export function syncScheduleFields(
  current: ScheduleFields,
  edit: ScheduleEdit,
  calendar: WorkingCalendar,
): EngineOutcome<ScheduleFields> {
  const calendarCheck = validateCalendar(calendar);
  if (!calendarCheck.ok) {
    return calendarCheck;
  }

  switch (edit.field) {
    case 'start': {
      if (edit.value === null) {
        return { ok: true, value: { start: null, end: current.end, duration: current.duration } };
      }
      if (!isValidIsoDate(edit.value)) {
        return invalidDate(edit.value);
      }
      if (current.duration !== null) {
        if (!isValidDuration(current.duration)) {
          return invalidDuration(current.duration);
        }
        const end = deriveEnd(edit.value, current.duration, calendar);
        if (!end.ok) {
          return end;
        }
        return { ok: true, value: { start: edit.value, end: end.value, duration: current.duration } };
      }
      if (current.end !== null) {
        if (!isValidIsoDate(current.end)) {
          return invalidDate(current.end);
        }
        const duration = deriveDuration(edit.value, current.end, calendar, false);
        if (!duration.ok) {
          return duration;
        }
        return { ok: true, value: { start: edit.value, end: current.end, duration: duration.value } };
      }
      return { ok: true, value: { start: edit.value, end: null, duration: null } };
    }

    case 'end': {
      if (edit.value === null) {
        return { ok: true, value: { start: current.start, end: null, duration: current.duration } };
      }
      if (!isValidIsoDate(edit.value)) {
        return invalidDate(edit.value);
      }
      if (current.start !== null) {
        if (!isValidIsoDate(current.start)) {
          return invalidDate(current.start);
        }
        const duration = deriveDuration(
          current.start,
          edit.value,
          calendar,
          current.duration === 0,
        );
        if (!duration.ok) {
          return duration;
        }
        return { ok: true, value: { start: current.start, end: edit.value, duration: duration.value } };
      }
      if (current.duration !== null) {
        if (!isValidDuration(current.duration)) {
          return invalidDuration(current.duration);
        }
        const start = deriveStart(edit.value, current.duration, calendar);
        if (!start.ok) {
          return start;
        }
        return { ok: true, value: { start: start.value, end: edit.value, duration: current.duration } };
      }
      return { ok: true, value: { start: null, end: edit.value, duration: null } };
    }

    case 'duration': {
      if (edit.value === null) {
        return { ok: true, value: { start: current.start, end: current.end, duration: null } };
      }
      if (!isValidDuration(edit.value)) {
        return invalidDuration(edit.value);
      }
      if (current.start !== null) {
        if (!isValidIsoDate(current.start)) {
          return invalidDate(current.start);
        }
        const end = deriveEnd(current.start, edit.value, calendar);
        if (!end.ok) {
          return end;
        }
        return { ok: true, value: { start: current.start, end: end.value, duration: edit.value } };
      }
      if (current.end !== null) {
        if (!isValidIsoDate(current.end)) {
          return invalidDate(current.end);
        }
        const start = deriveStart(current.end, edit.value, calendar);
        if (!start.ok) {
          return start;
        }
        return { ok: true, value: { start: start.value, end: current.end, duration: edit.value } };
      }
      return { ok: true, value: { start: null, end: null, duration: edit.value } };
    }

    default: {
      const _exhaustive: never = edit;
      return _exhaustive;
    }
  }
}

export function isScheduleConsistent(fields: ScheduleFields, calendar: WorkingCalendar): boolean {
  if (!validateCalendar(calendar).ok) {
    return false;
  }
  if (fields.start !== null && !isValidIsoDate(fields.start)) {
    return false;
  }
  if (fields.end !== null && !isValidIsoDate(fields.end)) {
    return false;
  }
  if (fields.duration !== null && !isValidDuration(fields.duration)) {
    return false;
  }
  if (fields.start !== null && fields.end !== null && compareDates(fields.end, fields.start) < 0) {
    return false;
  }
  if (fields.start === null || fields.end === null || fields.duration === null) {
    return true;
  }
  if (fields.duration === 0) {
    // Allow weekend-only ranges (0 working days) produced by syncScheduleFields.
    return fields.start === fields.end || countWorkingDays(fields.start, fields.end, calendar) === 0;
  }
  return countWorkingDays(fields.start, fields.end, calendar) === fields.duration;
}
