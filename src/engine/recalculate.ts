import { validateCalendar } from './calendar';
import { compareDates, isValidIsoDate } from './dates';
import { runForwardPass } from './forward-pass';
import { buildScheduleGraph } from './graph';
import { clampPercent, runRollups } from './rollup';
import { buildTree, isParentRow } from './tree';
import type {
  ComputedRow,
  EngineInput,
  EngineOutcome,
  EngineResult,
  EngineRow,
  RowId,
} from './types';

const MAX_DURATION = 9999;

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function recalculate(input: EngineInput): EngineOutcome<EngineResult> {
  // 1. Validate calendar
  const calendarCheck = validateCalendar(input.options.calendar);
  if (!calendarCheck.ok) {
    return calendarCheck;
  }

  // 2. Build tree (order, depth, display numbers, hierarchy cycle check)
  const rowById = new Map<RowId, EngineRow>();
  for (const row of input.rows) {
    rowById.set(row.id, row);
  }

  const treeOutcome = buildTree(input.rows);
  if (!treeOutcome.ok) {
    return treeOutcome;
  }
  const tree = treeOutcome.value;

  // Validate leaf date/duration inputs (parents' dates/durations are always derived).
  for (const rowId of tree.order) {
    const row = rowById.get(rowId);
    if (!row || isParentRow(tree, rowId)) {
      continue;
    }
    if (row.start !== null && !isValidIsoDate(row.start)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_DATE',
          message: `Invalid start date "${row.start}" on row "${row.id}".`,
          rowIds: [row.id],
        },
      };
    }
    if (row.end !== null && !isValidIsoDate(row.end)) {
      return {
        ok: false,
        error: {
          code: 'INVALID_DATE',
          message: `Invalid end date "${row.end}" on row "${row.id}".`,
          rowIds: [row.id],
        },
      };
    }
    if (
      row.duration !== null &&
      (!Number.isInteger(row.duration) || row.duration < 0 || row.duration > MAX_DURATION)
    ) {
      return {
        ok: false,
        error: {
          code: 'INVALID_DURATION',
          message: `Invalid duration "${row.duration}" on row "${row.id}". Expected integer 0–${MAX_DURATION}.`,
          rowIds: [row.id],
        },
      };
    }
    if (row.start !== null && row.end !== null && compareDates(row.end, row.start) < 0) {
      return {
        ok: false,
        error: {
          code: 'END_BEFORE_START',
          message: `End date "${row.end}" cannot be before start date "${row.start}" on row "${row.id}".`,
          rowIds: [row.id],
        },
      };
    }
  }

  // 3–5. Classify dependencies, build combined graph, and topologically sort
  const graphOutcome = buildScheduleGraph(tree, input.dependencies);
  if (!graphOutcome.ok) {
    return graphOutcome;
  }
  const graph = graphOutcome.value;

  // 6. Forward pass in topological order
  const forwardOutcome = runForwardPass(rowById, tree, graph, input.options);
  if (!forwardOutcome.ok) {
    return forwardOutcome;
  }
  const forward = forwardOutcome.value;

  // 7. Post-order % complete & Auto-Status rollups
  const rollups = runRollups(rowById, tree, forward.schedules, input.options);

  // 8. Assemble output and diff against input
  const rows = new Map<RowId, ComputedRow>();
  const changedRowIds: RowId[] = [];

  for (const rowId of tree.order) {
    const inputRow = rowById.get(rowId);
    const sched = forward.schedules.get(rowId);
    if (!inputRow || !sched) {
      continue;
    }

    const percentComplete = rollups.percentComplete.get(rowId) ?? null;
    const statusOptionId = rollups.statusOptionId.get(rowId) ?? null;
    const depth = tree.depth.get(rowId) ?? 0;
    const displayNumber = tree.displayNumber.get(rowId) ?? 0;

    rows.set(rowId, {
      id: rowId,
      start: sched.start,
      end: sched.end,
      duration: sched.duration,
      percentComplete,
      statusOptionId,
      isParent: sched.isParent,
      isMilestone: sched.isMilestone,
      depth,
      displayNumber,
      autoScheduled: sched.autoScheduled,
    });

    const inputPercentRounded =
      inputRow.percentComplete === null ? null : Math.round(clampPercent(inputRow.percentComplete));

    if (
      sched.start !== inputRow.start ||
      sched.end !== inputRow.end ||
      sched.duration !== inputRow.duration ||
      percentComplete !== inputPercentRounded ||
      statusOptionId !== inputRow.statusOptionId
    ) {
      changedRowIds.push(rowId);
    }
  }

  const dn = (id: RowId): number => tree.displayNumber.get(id) ?? 0;
  const warnings = [...graph.warnings, ...forward.warnings].sort((a, b) => {
    const byRow = dn(a.rowId) - dn(b.rowId);
    if (byRow !== 0) {
      return byRow;
    }
    const byCode = compareAscii(a.code, b.code);
    if (byCode !== 0) {
      return byCode;
    }
    return compareAscii(a.dependencyId ?? '', b.dependencyId ?? '');
  });

  return {
    ok: true,
    value: {
      rows,
      order: tree.order,
      changedRowIds,
      warnings,
    },
  };
}
