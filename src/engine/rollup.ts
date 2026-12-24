import type { ScheduledRow } from './forward-pass';
import { isParentRow } from './tree';
import type { EngineOptions, EngineRow, OptionId, RowId, TreeIndex } from './types';

export interface RollupOutput {
  percentComplete: Map<RowId, number | null>;
  statusOptionId: Map<RowId, OptionId | null>;
}

export function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

export function runRollups(
  rowById: ReadonlyMap<RowId, EngineRow>,
  tree: TreeIndex,
  schedules: ReadonlyMap<RowId, ScheduledRow>,
  options: EngineOptions,
): RollupOutput {
  const rawPercent = new Map<RowId, number | null>();
  const percentComplete = new Map<RowId, number | null>();
  const statusOptionId = new Map<RowId, OptionId | null>();
  const doneSet = new Set<OptionId>(options.doneOptionIds);

  // Reverse pre-order guarantees every child is processed before its parent.
  for (let i = tree.order.length - 1; i >= 0; i--) {
    const rowId = tree.order[i];
    if (rowId === undefined) {
      continue;
    }
    const row = rowById.get(rowId);
    if (!row) {
      continue;
    }

    if (!isParentRow(tree, rowId)) {
      const raw = row.percentComplete === null ? null : clampPercent(row.percentComplete);
      rawPercent.set(rowId, raw);
      percentComplete.set(rowId, raw === null ? null : Math.round(raw));
      statusOptionId.set(rowId, row.statusOptionId);
      continue;
    }

    const kids = tree.children.get(rowId) ?? [];

    // % Complete rollup (§9.1) — propagate unrounded value to higher ancestors.
    let allNull = true;
    let sumSimple = 0;
    let sumWeighted = 0;
    let totalWeight = 0;

    for (const kidId of kids) {
      const p = rawPercent.get(kidId) ?? null;
      if (p !== null) {
        allNull = false;
      }
      const val = p ?? 0;
      const weight = schedules.get(kidId)?.duration ?? 0;
      sumSimple += val;
      sumWeighted += weight * val;
      totalWeight += weight;
    }

    if (allNull) {
      rawPercent.set(rowId, null);
      percentComplete.set(rowId, null);
    } else {
      const simple = sumSimple / kids.length;
      const raw =
        options.percentRollupMode === 'DURATION_WEIGHTED' && totalWeight > 0
          ? sumWeighted / totalWeight
          : simple;
      const clamped = clampPercent(raw);
      rawPercent.set(rowId, clamped);
      percentComplete.set(rowId, Math.round(clamped));
    }

    // Auto-Status Rollup (§9.2)
    if (options.statusRollup === null) {
      statusOptionId.set(rowId, row.statusOptionId);
    } else {
      const { notStartedOptionId, inProgressOptionId, doneOptionId } = options.statusRollup;
      let allDone = true;
      let anyStarted = false;

      for (const kidId of kids) {
        const kidStatus = statusOptionId.get(kidId) ?? null;
        const kidPercent = rawPercent.get(kidId) ?? 0;
        const isDone = kidStatus !== null && doneSet.has(kidStatus);
        const isStarted =
          isDone || (kidStatus !== null && kidStatus !== notStartedOptionId) || kidPercent > 0;

        if (!isDone) {
          allDone = false;
        }
        if (isStarted) {
          anyStarted = true;
        }
      }

      statusOptionId.set(
        rowId,
        allDone ? doneOptionId : anyStarted ? inProgressOptionId : notStartedOptionId,
      );
    }
  }

  return { percentComplete, statusOptionId };
}
