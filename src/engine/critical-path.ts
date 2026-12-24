import {
  addWorkingDayNums,
  countWorkingDayNums,
  snapForwardNum,
  startFromEndDurationNum,
  workingDayDiffNums,
} from './calendar';
import { toDayNum } from './dates';
import { buildTree, getDescendants, isParentRow } from './tree';
import type { CriticalPathResult, DayNum, EngineInput, EngineResult, RowId } from './types';

interface LeafSchedule {
  startNum: DayNum;
  endNum: DayNum;
  duration: number;
}

interface ExpandedEdge {
  pred: RowId;
  succ: RowId;
  lagDays: number;
  depId: string;
}

export function computeCriticalPath(input: EngineInput, result: EngineResult): CriticalPathResult {
  const criticalRowIds = new Set<RowId>();
  const criticalDependencyIds = new Set<string>();
  const totalFloat = new Map<RowId, number>();

  const calendar = input.options.calendar;
  const datedLeaves = new Map<RowId, LeafSchedule>();
  let projectFinishNum: DayNum | null = null;

  for (const rowId of result.order) {
    const row = result.rows.get(rowId);
    if (!row || row.isParent || row.start === null || row.end === null) {
      continue;
    }
    const startNum = toDayNum(row.start);
    const endNum = toDayNum(row.end);
    const duration = row.duration ?? countWorkingDayNums(startNum, endNum, calendar);
    datedLeaves.set(rowId, { startNum, endNum, duration });
    if (projectFinishNum === null || endNum > projectFinishNum) {
      projectFinishNum = endNum;
    }
  }

  if (datedLeaves.size === 0 || projectFinishNum === null) {
    return { criticalRowIds, criticalDependencyIds, totalFloat };
  }

  const treeOutcome = buildTree(input.rows);
  if (!treeOutcome.ok) {
    return { criticalRowIds, criticalDependencyIds, totalFloat };
  }
  const tree = treeOutcome.value;

  const edges: ExpandedEdge[] = [];
  const outEdges = new Map<RowId, ExpandedEdge[]>();
  const inDegree = new Map<RowId, number>();

  for (const leafId of datedLeaves.keys()) {
    outEdges.set(leafId, []);
    inDegree.set(leafId, 0);
  }

  const pushEdge = (pred: RowId, succ: RowId, lagDays: number, depId: string): void => {
    const edge: ExpandedEdge = { pred, succ, lagDays, depId };
    edges.push(edge);
    outEdges.get(pred)?.push(edge);
    inDegree.set(succ, (inDegree.get(succ) ?? 0) + 1);
  };

  for (const dep of input.dependencies) {
    if (!datedLeaves.has(dep.successorId)) {
      continue;
    }
    if (datedLeaves.has(dep.predecessorId)) {
      pushEdge(dep.predecessorId, dep.successorId, dep.lagDays, dep.id);
    } else if (isParentRow(tree, dep.predecessorId)) {
      for (const descId of getDescendants(tree, dep.predecessorId)) {
        if (datedLeaves.has(descId)) {
          pushEdge(descId, dep.successorId, dep.lagDays, dep.id);
        }
      }
    }
  }

  // Topological sort on dated leaves via Kahn's algorithm.
  const queue: RowId[] = [];
  for (const [leafId, deg] of inDegree) {
    if (deg === 0) {
      queue.push(leafId);
    }
  }

  const topo: RowId[] = [];
  for (let head = 0; head < queue.length; head++) {
    const node = queue[head];
    if (node === undefined) {
      continue;
    }
    topo.push(node);
    const outgoing = outEdges.get(node) ?? [];
    for (const edge of outgoing) {
      const nextDeg = (inDegree.get(edge.succ) ?? 0) - 1;
      inDegree.set(edge.succ, nextDeg);
      if (nextDeg === 0) {
        queue.push(edge.succ);
      }
    }
  }

  // Backward pass strictly in DayNum space to avoid intermediate 1900–2199 throws.
  const lsMap = new Map<RowId, DayNum>();
  const criticalLeaves: RowId[] = [];

  for (let i = topo.length - 1; i >= 0; i--) {
    const node = topo[i];
    if (node === undefined) {
      continue;
    }
    const leaf = datedLeaves.get(node);
    if (!leaf) {
      continue;
    }

    let lf = projectFinishNum;
    const outgoing = outEdges.get(node) ?? [];
    for (const edge of outgoing) {
      const succLs = lsMap.get(edge.succ);
      if (succLs !== undefined) {
        const bound = addWorkingDayNums(succLs, -(1 + edge.lagDays), calendar);
        if (bound < lf) {
          lf = bound;
        }
      }
    }

    const ls = startFromEndDurationNum(lf, leaf.duration, calendar);
    lsMap.set(node, ls);

    const floatDays = workingDayDiffNums(leaf.startNum, ls, calendar);
    totalFloat.set(node, floatDays);
    if (floatDays <= 0) {
      criticalRowIds.add(node);
      criticalLeaves.push(node);
    }
  }

  // Driving dependencies between critical endpoints.
  for (const edge of edges) {
    if (!criticalRowIds.has(edge.pred) || !criticalRowIds.has(edge.succ)) {
      continue;
    }
    const predLeaf = datedLeaves.get(edge.pred);
    const succLeaf = datedLeaves.get(edge.succ);
    if (!predLeaf || !succLeaf) {
      continue;
    }
    const esNum = snapForwardNum(
      addWorkingDayNums(predLeaf.endNum, 1 + edge.lagDays, calendar),
      calendar,
    );
    if (esNum === succLeaf.startNum) {
      criticalDependencyIds.add(edge.depId);
    }
  }

  // Mark every ancestor parent containing at least one critical leaf.
  for (const leafId of criticalLeaves) {
    let parentId = tree.parent.get(leafId) ?? null;
    while (parentId !== null) {
      if (criticalRowIds.has(parentId)) {
        break;
      }
      criticalRowIds.add(parentId);
      parentId = tree.parent.get(parentId) ?? null;
    }
  }

  return { criticalRowIds, criticalDependencyIds, totalFloat };
}
