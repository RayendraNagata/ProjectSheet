import {
  addWorkingDayNums,
  countWorkingDays,
  endFromStartDuration,
  snapForwardNum,
} from './calendar';
import { compareDates, fromDayNum, isValidIsoDate, toDayNum } from './dates';
import type { ScheduleGraph } from './graph';
import { isParentRow } from './tree';
import type {
  EngineOptions,
  EngineOutcome,
  EngineRow,
  EngineWarning,
  IsoDate,
  RowId,
  ScheduleFields,
  TreeIndex,
  WorkingCalendar,
} from './types';

export interface ScheduledRow extends ScheduleFields {
  isParent: boolean;
  isMilestone: boolean;
  autoScheduled: boolean;
}

export interface ForwardPassOutput {
  schedules: Map<RowId, ScheduledRow>;
  warnings: EngineWarning[];
}

interface MilestoneSummary {
  hasDatedLeaf: boolean;
  allDatedLeavesAreMilestones: boolean;
}

export function earliestStart(
  predecessorEnd: IsoDate,
  lagDays: number,
  calendar: WorkingCalendar,
): IsoDate {
  // Stay in DayNum space so out-of-range intermediates (e.g. year 2200) don't throw before validation.
  const endNum = toDayNum(predecessorEnd);
  return fromDayNum(snapForwardNum(addWorkingDayNums(endNum, 1 + lagDays, calendar), calendar));
}

export function runForwardPass(
  rowById: ReadonlyMap<RowId, EngineRow>,
  tree: TreeIndex,
  graph: ScheduleGraph,
  options: EngineOptions,
): EngineOutcome<ForwardPassOutput> {
  const schedules = new Map<RowId, ScheduledRow>();
  const milestones = new Map<RowId, MilestoneSummary>();
  const warnings: EngineWarning[] = [];

  for (const rowId of graph.topoOrder) {
    const row = rowById.get(rowId);
    if (!row) {
      continue;
    }

    if (isParentRow(tree, rowId)) {
      const kids = tree.children.get(rowId) ?? [];
      let minStart: IsoDate | null = null;
      let maxEnd: IsoDate | null = null;
      let hasDatedLeaf = false;
      let allDatedLeavesAreMilestones = true;

      for (const kidId of kids) {
        const kidSched = schedules.get(kidId);
        if (kidSched) {
          if (kidSched.start !== null) {
            minStart =
              minStart === null || compareDates(kidSched.start, minStart) < 0
                ? kidSched.start
                : minStart;
          }
          if (kidSched.end !== null) {
            maxEnd =
              maxEnd === null || compareDates(kidSched.end, maxEnd) > 0 ? kidSched.end : maxEnd;
          }
        }

        const kidMs = milestones.get(kidId);
        if (kidMs) {
          if (kidMs.hasDatedLeaf) {
            hasDatedLeaf = true;
          }
          if (!kidMs.allDatedLeavesAreMilestones) {
            allDatedLeavesAreMilestones = false;
          }
        }
      }

      let duration: number | null = null;
      if (minStart !== null && maxEnd !== null) {
        // Partial-date children can produce a start-only child later than an end-only child.
        if (compareDates(maxEnd, minStart) < 0) {
          maxEnd = minStart;
          warnings.push({ code: 'END_ADJUSTED', rowId });
        }
        duration =
          minStart === maxEnd && hasDatedLeaf && allDatedLeavesAreMilestones
            ? 0
            : countWorkingDays(minStart, maxEnd, options.calendar);
      }

      schedules.set(rowId, {
        start: minStart,
        end: maxEnd,
        duration,
        isParent: true,
        isMilestone: false,
        autoScheduled: false,
      });
      milestones.set(rowId, { hasDatedLeaf, allDatedLeavesAreMilestones });
      continue;
    }

    // Leaf row
    const preds = graph.activePredecessors.get(rowId) ?? [];
    let start = row.start;
    let end = row.end;
    let duration = row.duration;
    let autoScheduled = false;

    if (options.autoSchedule && preds.length > 0) {
      let es: IsoDate | null = null;
      for (const dep of preds) {
        const predSched = schedules.get(dep.predecessorId);
        if (!predSched || predSched.end === null) {
          warnings.push({ code: 'PREDECESSOR_WITHOUT_END', rowId, dependencyId: dep.id });
          continue;
        }
        const cand = earliestStart(predSched.end, dep.lagDays, options.calendar);
        if (!isValidIsoDate(cand)) {
          return {
            ok: false,
            error: {
              code: 'INVALID_DATE',
              message: `Scheduled start date "${cand}" for row "${rowId}" is out of range (1900–2199).`,
              rowIds: [rowId],
            },
          };
        }
        es = es === null || compareDates(cand, es) > 0 ? cand : es;
      }

      if (es !== null) {
        const d =
          row.duration ??
          (row.start !== null && row.end !== null
            ? countWorkingDays(row.start, row.end, options.calendar)
            : null);

        if (d !== null) {
          const computedEnd = endFromStartDuration(es, d, options.calendar);
          if (!isValidIsoDate(computedEnd)) {
            return {
              ok: false,
              error: {
                code: 'INVALID_DATE',
                message: `Scheduled end date "${computedEnd}" for row "${rowId}" is out of range (1900–2199).`,
                rowIds: [rowId],
              },
            };
          }
          start = es;
          end = computedEnd;
          duration = d;
        } else if (row.end !== null) {
          start = es;
          if (compareDates(row.end, es) < 0) {
            end = es;
            warnings.push({ code: 'END_ADJUSTED', rowId });
          } else {
            end = row.end;
          }
          duration = countWorkingDays(start, end, options.calendar);
        } else {
          start = es;
          end = null;
          duration = null;
        }

        autoScheduled = true;
      }
    }

    const isDatedLeaf = start !== null || end !== null;
    const isMilestone = duration === 0 && isDatedLeaf;

    schedules.set(rowId, {
      start,
      end,
      duration,
      isParent: false,
      isMilestone,
      autoScheduled,
    });
    milestones.set(rowId, {
      hasDatedLeaf: isDatedLeaf,
      allDatedLeavesAreMilestones: !isDatedLeaf || isMilestone,
    });
  }

  return { ok: true, value: { schedules, warnings } };
}
