import type { EngineOutcome, EngineRow, RowId, TreeIndex } from './types';

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareRows(a: EngineRow, b: EngineRow): number {
  const cmp = compareAscii(a.position, b.position);
  return cmp !== 0 ? cmp : compareAscii(a.id, b.id);
}

function findHierarchyCycle(
  byId: ReadonlyMap<RowId, EngineRow>,
  visited: ReadonlySet<RowId>,
): RowId[] {
  const unvisited: RowId[] = [];
  for (const id of byId.keys()) {
    if (!visited.has(id)) {
      unvisited.push(id);
    }
  }
  unvisited.sort(compareAscii);

  const start = unvisited[0];
  if (start === undefined) {
    return [];
  }

  const path: RowId[] = [];
  const seenIndex = new Map<RowId, number>();
  let current: RowId | null = start;

  while (current !== null) {
    const idx = seenIndex.get(current);
    if (idx !== undefined) {
      // Trim any non-cycle lead-in nodes so rowIds holds only the closed cycle.
      return [...path.slice(idx), current];
    }
    seenIndex.set(current, path.length);
    path.push(current);
    current = byId.get(current)?.parentId ?? null;
  }

  return [];
}

export function buildTree(rows: readonly EngineRow[]): EngineOutcome<TreeIndex> {
  const byId = new Map<RowId, EngineRow>();
  for (const row of rows) {
    byId.set(row.id, row);
  }

  const siblingRows = new Map<RowId | null, EngineRow[]>();
  siblingRows.set(null, []);

  for (const row of rows) {
    if (row.parentId !== null && !byId.has(row.parentId)) {
      return {
        ok: false,
        error: {
          code: 'UNKNOWN_ROW',
          message: `Row "${row.id}" references unknown parent "${row.parentId}".`,
          rowIds: [row.id, row.parentId],
        },
      };
    }

    const bucket = siblingRows.get(row.parentId);
    if (bucket) {
      bucket.push(row);
    } else {
      siblingRows.set(row.parentId, [row]);
    }
  }

  const children = new Map<RowId | null, RowId[]>();
  for (const [parentId, bucket] of siblingRows) {
    bucket.sort(compareRows);
    children.set(
      parentId,
      bucket.map((r) => r.id),
    );
  }

  const order: RowId[] = [];
  const depth = new Map<RowId, number>();
  const parent = new Map<RowId, RowId | null>();
  const displayNumber = new Map<RowId, number>();
  const visited = new Set<RowId>();

  const roots = children.get(null) ?? [];
  const stack: { id: RowId; d: number }[] = [];
  for (let i = roots.length - 1; i >= 0; i--) {
    const id = roots[i];
    if (id !== undefined) {
      stack.push({ id, d: 0 });
    }
  }

  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame || visited.has(frame.id)) {
      continue;
    }

    const row = byId.get(frame.id);
    if (!row) {
      continue;
    }

    visited.add(frame.id);
    order.push(frame.id);
    depth.set(frame.id, frame.d);
    parent.set(frame.id, row.parentId);
    displayNumber.set(frame.id, order.length);

    const kids = children.get(frame.id);
    if (kids) {
      for (let i = kids.length - 1; i >= 0; i--) {
        const kidId = kids[i];
        if (kidId !== undefined) {
          stack.push({ id: kidId, d: frame.d + 1 });
        }
      }
    }
  }

  if (order.length < rows.length) {
    const cycle = findHierarchyCycle(byId, visited);
    return {
      ok: false,
      error: {
        code: 'CYCLE_HIERARCHY',
        message: `Circular hierarchy detected: ${cycle.join(' -> ')}.`,
        rowIds: cycle,
      },
    };
  }

  return {
    ok: true,
    value: { order, depth, parent, children, displayNumber },
  };
}

export function isParentRow(tree: TreeIndex, rowId: RowId): boolean {
  return (tree.children.get(rowId)?.length ?? 0) > 0;
}

export function getDescendants(tree: TreeIndex, rowId: RowId): RowId[] {
  const result: RowId[] = [];
  const kids = tree.children.get(rowId);
  if (!kids || kids.length === 0) {
    return result;
  }

  const stack: RowId[] = [];
  for (let i = kids.length - 1; i >= 0; i--) {
    const kidId = kids[i];
    if (kidId !== undefined) {
      stack.push(kidId);
    }
  }

  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      continue;
    }
    result.push(current);
    const subKids = tree.children.get(current);
    if (subKids) {
      for (let i = subKids.length - 1; i >= 0; i--) {
        const kidId = subKids[i];
        if (kidId !== undefined) {
          stack.push(kidId);
        }
      }
    }
  }

  return result;
}

export function isAncestorOf(tree: TreeIndex, ancestorId: RowId, descendantId: RowId): boolean {
  let current = tree.parent.get(descendantId) ?? null;
  while (current !== null) {
    if (current === ancestorId) {
      return true;
    }
    current = tree.parent.get(current) ?? null;
  }
  return false;
}

export function validateHierarchyMove(
  tree: TreeIndex,
  rowId: RowId,
  newParentId: RowId | null,
): EngineOutcome<void> {
  if (!tree.parent.has(rowId)) {
    return {
      ok: false,
      error: {
        code: 'UNKNOWN_ROW',
        message: `Unknown row "${rowId}".`,
        rowIds: [rowId],
      },
    };
  }

  if (newParentId === null) {
    return { ok: true, value: undefined };
  }

  if (!tree.parent.has(newParentId)) {
    return {
      ok: false,
      error: {
        code: 'UNKNOWN_ROW',
        message: `Unknown target parent row "${newParentId}".`,
        rowIds: [newParentId],
      },
    };
  }

  if (newParentId === rowId) {
    return {
      ok: false,
      error: {
        code: 'CYCLE_HIERARCHY',
        message: `Cannot move row "${rowId}" under itself.`,
        rowIds: [rowId, rowId],
      },
    };
  }

  const walk: RowId[] = [rowId];
  let current: RowId | null = newParentId;
  while (current !== null) {
    walk.push(current);
    if (current === rowId) {
      return {
        ok: false,
        error: {
          code: 'CYCLE_HIERARCHY',
          message: `Cannot move row "${rowId}" into its own descendant "${newParentId}".`,
          rowIds: walk,
        },
      };
    }
    current = tree.parent.get(current) ?? null;
  }

  return { ok: true, value: undefined };
}
