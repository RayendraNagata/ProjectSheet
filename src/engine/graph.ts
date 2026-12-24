import { buildTree, isAncestorOf, isParentRow } from './tree';
import type {
  EngineDependency,
  EngineInput,
  EngineOutcome,
  EngineWarning,
  PredecessorSpec,
  RowId,
  TreeIndex,
} from './types';

export interface ScheduleGraph {
  topoOrder: RowId[];
  activeDependencies: EngineDependency[];
  activePredecessors: Map<RowId, EngineDependency[]>;
  dormantDependencies: EngineDependency[];
  warnings: EngineWarning[];
}

class MinHeap<T> {
  private readonly items: T[] = [];

  constructor(private readonly compare: (a: T, b: T) => number) {}

  get size(): number {
    return this.items.length;
  }

  push(value: T): void {
    this.items.push(value);
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const current = this.items[idx]!;
      const parent = this.items[parentIdx]!;
      if (this.compare(current, parent) >= 0) {
        break;
      }
      this.items[idx] = parent;
      this.items[parentIdx] = current;
      idx = parentIdx;
    }
  }

  pop(): T | undefined {
    if (this.items.length === 0) {
      return undefined;
    }
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let idx = 0;
      const len = this.items.length;
      while (true) {
        const leftIdx = idx * 2 + 1;
        const rightIdx = leftIdx + 1;
        let smallest = idx;
        if (leftIdx < len && this.compare(this.items[leftIdx]!, this.items[smallest]!) < 0) {
          smallest = leftIdx;
        }
        if (rightIdx < len && this.compare(this.items[rightIdx]!, this.items[smallest]!) < 0) {
          smallest = rightIdx;
        }
        if (smallest === idx) {
          break;
        }
        const tmp = this.items[idx]!;
        this.items[idx] = this.items[smallest]!;
        this.items[smallest] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function findCyclePath(
  leftover: ReadonlySet<RowId>,
  adj: ReadonlyMap<RowId, readonly RowId[]>,
  order: readonly RowId[],
): RowId[] {
  // 0 = unvisited, 1 = visiting (on stack), 2 = done
  const state = new Map<RowId, 0 | 1 | 2>();
  const stack: RowId[] = [];

  const dfs = (node: RowId): RowId[] | null => {
    state.set(node, 1);
    stack.push(node);

    const neighbors = adj.get(node) ?? [];
    for (const next of neighbors) {
      if (!leftover.has(next)) {
        continue;
      }
      const nextState = state.get(next) ?? 0;
      if (nextState === 1) {
        const startIdx = stack.indexOf(next);
        return [...stack.slice(startIdx), next];
      }
      if (nextState === 0) {
        const found = dfs(next);
        if (found) {
          return found;
        }
      }
    }

    stack.pop();
    state.set(node, 2);
    return null;
  };

  for (const node of order) {
    if (!leftover.has(node) || (state.get(node) ?? 0) !== 0) {
      continue;
    }
    const found = dfs(node);
    if (found) {
      return found;
    }
  }

  return [];
}

export function buildScheduleGraph(
  tree: TreeIndex,
  dependencies: readonly EngineDependency[],
): EngineOutcome<ScheduleGraph> {
  const dn = (id: RowId): number => tree.displayNumber.get(id) ?? 0;

  for (const dep of dependencies) {
    if (!tree.parent.has(dep.predecessorId)) {
      return {
        ok: false,
        error: {
          code: 'UNKNOWN_ROW',
          message: `Dependency "${dep.id}" references unknown predecessor row "${dep.predecessorId}".`,
          rowIds: [dep.predecessorId],
        },
      };
    }
    if (!tree.parent.has(dep.successorId)) {
      return {
        ok: false,
        error: {
          code: 'UNKNOWN_ROW',
          message: `Dependency "${dep.id}" references unknown successor row "${dep.successorId}".`,
          rowIds: [dep.successorId],
        },
      };
    }
  }

  const sortedDeps = [...dependencies].sort((a, b) => {
    const bySucc = dn(a.successorId) - dn(b.successorId);
    if (bySucc !== 0) {
      return bySucc;
    }
    const byPred = dn(a.predecessorId) - dn(b.predecessorId);
    if (byPred !== 0) {
      return byPred;
    }
    return compareAscii(a.id, b.id);
  });

  const activeDependencies: EngineDependency[] = [];
  const activePredecessors = new Map<RowId, EngineDependency[]>();
  const dormantDependencies: EngineDependency[] = [];
  const warnings: EngineWarning[] = [];

  for (const dep of sortedDeps) {
    if (isParentRow(tree, dep.successorId)) {
      dormantDependencies.push(dep);
      warnings.push({
        code: 'DEPENDENCY_ON_PARENT_IGNORED',
        rowId: dep.successorId,
        dependencyId: dep.id,
      });
      continue;
    }
    activeDependencies.push(dep);
    const list = activePredecessors.get(dep.successorId);
    if (list) {
      list.push(dep);
    } else {
      activePredecessors.set(dep.successorId, [dep]);
    }
  }

  const adjSets = new Map<RowId, Set<RowId>>();
  const inDegree = new Map<RowId, number>();
  for (const id of tree.order) {
    adjSets.set(id, new Set());
    inDegree.set(id, 0);
  }

  const addEdge = (from: RowId, to: RowId): void => {
    const set = adjSets.get(from);
    if (!set || set.has(to)) {
      return;
    }
    set.add(to);
    inDegree.set(to, (inDegree.get(to) ?? 0) + 1);
  };

  for (const dep of activeDependencies) {
    addEdge(dep.predecessorId, dep.successorId);
  }
  for (const id of tree.order) {
    const parentId = tree.parent.get(id) ?? null;
    if (parentId !== null) {
      addEdge(id, parentId);
    }
  }

  const adj = new Map<RowId, RowId[]>();
  for (const [node, set] of adjSets) {
    adj.set(
      node,
      [...set].sort((a, b) => dn(a) - dn(b)),
    );
  }

  const heap = new MinHeap<RowId>((a, b) => dn(a) - dn(b));
  for (const id of tree.order) {
    if ((inDegree.get(id) ?? 0) === 0) {
      heap.push(id);
    }
  }

  const topoOrder: RowId[] = [];
  while (heap.size > 0) {
    const node = heap.pop()!;
    topoOrder.push(node);
    const neighbors = adj.get(node) ?? [];
    for (const next of neighbors) {
      const remaining = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, remaining);
      if (remaining === 0) {
        heap.push(next);
      }
    }
  }

  if (topoOrder.length < tree.order.length) {
    const leftover = new Set<RowId>();
    for (const [id, deg] of inDegree) {
      if (deg > 0) {
        leftover.add(id);
      }
    }
    const cyclePath = findCyclePath(leftover, adj, tree.order);
    return {
      ok: false,
      error: {
        code: 'CYCLE_DEPENDENCY',
        message: `Circular dependency detected: ${cyclePath.join(' -> ')}.`,
        rowIds: cyclePath,
      },
    };
  }

  return {
    ok: true,
    value: {
      topoOrder,
      activeDependencies,
      activePredecessors,
      dormantDependencies,
      warnings,
    },
  };
}

export function validateDependencySet(
  input: EngineInput,
  successorId: RowId,
  predecessors: readonly PredecessorSpec[],
): EngineOutcome<void> {
  const treeOutcome = buildTree(input.rows);
  if (!treeOutcome.ok) {
    return treeOutcome;
  }
  const tree = treeOutcome.value;

  // Rule 1: every referenced row exists.
  if (!tree.parent.has(successorId)) {
    return {
      ok: false,
      error: {
        code: 'UNKNOWN_ROW',
        message: `Unknown successor row "${successorId}".`,
        rowIds: [successorId],
      },
    };
  }
  for (const spec of predecessors) {
    if (!tree.parent.has(spec.predecessorId)) {
      return {
        ok: false,
        error: {
          code: 'UNKNOWN_ROW',
          message: `Unknown predecessor row "${spec.predecessorId}".`,
          rowIds: [spec.predecessorId],
        },
      };
    }
  }

  // Rule 2: predecessor !== successor.
  for (const spec of predecessors) {
    if (spec.predecessorId === successorId) {
      return {
        ok: false,
        error: {
          code: 'SELF_DEPENDENCY',
          message: `Row "${successorId}" cannot depend on itself.`,
          rowIds: [successorId],
        },
      };
    }
  }

  // Rule 3: no duplicate predecessor in the set.
  const seen = new Set<RowId>();
  for (const spec of predecessors) {
    if (seen.has(spec.predecessorId)) {
      return {
        ok: false,
        error: {
          code: 'DUPLICATE_DEPENDENCY',
          message: `Duplicate predecessor "${spec.predecessorId}" for row "${successorId}".`,
          rowIds: [spec.predecessorId, successorId],
        },
      };
    }
    seen.add(spec.predecessorId);
  }

  // Rule 4: successor is not a parent row (clearing with [] stays allowed).
  if (predecessors.length > 0 && isParentRow(tree, successorId)) {
    return {
      ok: false,
      error: {
        code: 'PARENT_CANNOT_BE_SUCCESSOR',
        message: `Parent row "${successorId}" cannot have predecessors.`,
        rowIds: [successorId],
      },
    };
  }

  // Rule 5: predecessor is not an ancestor or descendant of successor.
  for (const spec of predecessors) {
    if (
      isAncestorOf(tree, spec.predecessorId, successorId) ||
      isAncestorOf(tree, successorId, spec.predecessorId)
    ) {
      return {
        ok: false,
        error: {
          code: 'DEPENDENCY_ANCESTOR_DESCENDANT',
          message: `Cannot link row "${spec.predecessorId}" and "${successorId}" because one is an ancestor of the other.`,
          rowIds: [spec.predecessorId, successorId],
        },
      };
    }
  }

  // Rule 6: combined graph is acyclic.
  const candidateDeps: EngineDependency[] = [
    ...input.dependencies.filter((d) => d.successorId !== successorId),
    ...predecessors.map((spec, idx) => ({
      id: `__candidate_${idx}`,
      predecessorId: spec.predecessorId,
      successorId,
      lagDays: spec.lagDays,
    })),
  ];

  const graphOutcome = buildScheduleGraph(tree, candidateDeps);
  if (!graphOutcome.ok) {
    return graphOutcome;
  }

  return { ok: true, value: undefined };
}
