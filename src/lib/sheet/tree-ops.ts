import {
  buildTree,
  validateHierarchyMove,
  type EngineResult,
  type EngineRow,
  type TreeIndex,
} from '@/engine';
import { compareByPosition, keyBetween, rebalance } from '@/lib/fractional-index';
import { getReadOnlyColumnIds, resolveStatusRollupConfig } from './column-mapping';
import type { RowSnapshot, SheetOp } from './ops';
import type { Id, Row, RowCells, SheetDocument } from './types';
import type { VisibleRow } from './visible-rows';

export type InsertRowPlacement = 'above' | 'below' | 'end';

export interface InsertRowOptions {
  referenceRowId: Id | null;
  placement: InsertRowPlacement;
  initialCells?: RowCells;
}

export interface InsertRowPlan {
  ops: SheetOp[];
  newRowId: Id;
}

export interface DuplicateRowPlan {
  ops: SheetOp[];
  newRootRowId: Id;
}

function emptyTreeIndex(): TreeIndex {
  return {
    order: [],
    depth: new Map(),
    parent: new Map(),
    children: new Map(),
    displayNumber: new Map(),
  };
}

export function buildDocumentTree(rows: readonly Row[]): TreeIndex {
  const engineRows: EngineRow[] = rows.map((row) => ({
    id: row.id,
    parentId: row.parentId,
    position: row.position,
    start: null,
    end: null,
    duration: null,
    percentComplete: null,
    statusOptionId: null,
  }));
  const outcome = buildTree(engineRows);
  return outcome.ok ? outcome.value : emptyTreeIndex();
}

export function getTopMostSelectedRowIds(tree: TreeIndex, selectedRowIds: Iterable<Id>): Id[] {
  const selected = new Set<Id>();
  for (const id of selectedRowIds) {
    if (tree.parent.has(id)) {
      selected.add(id);
    }
  }
  if (selected.size === 0) {
    return [];
  }

  const topMost: Id[] = [];
  for (const id of tree.order) {
    if (!selected.has(id)) {
      continue;
    }
    let ancestor = tree.parent.get(id) ?? null;
    let hasSelectedAncestor = false;
    while (ancestor !== null) {
      if (selected.has(ancestor)) {
        hasSelectedAncestor = true;
        break;
      }
      ancestor = tree.parent.get(ancestor) ?? null;
    }
    if (!hasSelectedAncestor) {
      topMost.push(id);
    }
  }
  return topMost;
}

export function collectSubtreeRowIds(tree: TreeIndex, rowIds: Iterable<Id>): Set<Id> {
  const collected = new Set<Id>();
  const stack = getTopMostSelectedRowIds(tree, rowIds);
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (collected.has(current)) {
      continue;
    }
    collected.add(current);
    const children = tree.children.get(current);
    if (children) {
      for (const childId of children) {
        stack.push(childId);
      }
    }
  }
  return collected;
}

export function countDescendants(tree: TreeIndex, rowIds: Iterable<Id>): number {
  const topMost = getTopMostSelectedRowIds(tree, rowIds);
  if (topMost.length === 0) {
    return 0;
  }
  return collectSubtreeRowIds(tree, topMost).size - topMost.length;
}

interface InsertPositionResult {
  position: string;
  rebalanceMoves: { rowId: Id; parentId: Id | null; position: string }[];
}

function computeInsertPosition(
  doc: SheetDocument,
  parentId: Id | null,
  insertIndex: number,
  sortedSiblings?: readonly Row[],
): InsertPositionResult {
  const siblings =
    sortedSiblings ?? doc.rows.filter((row) => row.parentId === parentId).sort(compareByPosition);
  const prevPos = insertIndex > 0 ? siblings[insertIndex - 1]!.position : null;
  const nextPos = insertIndex < siblings.length ? siblings[insertIndex]!.position : null;

  // Fallback for degenerate duplicate position keys so keyBetween never throws RangeError.
  if (prevPos !== null && nextPos !== null && prevPos >= nextPos) {
    const keys = rebalance(siblings.length + 1);
    const rebalanceMoves: { rowId: Id; parentId: Id | null; position: string }[] = [];
    for (let i = 0; i < siblings.length; i++) {
      const targetKeyIndex = i < insertIndex ? i : i + 1;
      const sib = siblings[i]!;
      const nextKey = keys[targetKeyIndex]!;
      if (sib.position !== nextKey) {
        rebalanceMoves.push({ rowId: sib.id, parentId, position: nextKey });
      }
    }
    return { position: keys[insertIndex]!, rebalanceMoves };
  }

  return { position: keyBetween(prevPos, nextPos), rebalanceMoves: [] };
}

export function buildInsertRowOps(
  doc: SheetDocument,
  options: InsertRowOptions,
): InsertRowPlan | null {
  let parentId: Id | null;
  let siblings: Row[];
  let insertIndex: number;

  if (options.placement === 'end' || options.referenceRowId === null) {
    parentId = null;
    siblings = doc.rows.filter((row) => row.parentId === null).sort(compareByPosition);
    insertIndex = siblings.length;
  } else {
    const refRow = doc.rows.find((row) => row.id === options.referenceRowId);
    if (!refRow) {
      return null;
    }
    parentId = refRow.parentId;
    siblings = doc.rows.filter((row) => row.parentId === parentId).sort(compareByPosition);
    const refIdx = siblings.findIndex((row) => row.id === refRow.id);
    if (refIdx === -1) {
      return null;
    }
    // Placing immediately after refRow among its siblings visually follows its entire subtree.
    insertIndex = options.placement === 'above' ? refIdx : refIdx + 1;
  }

  const { position, rebalanceMoves } = computeInsertPosition(doc, parentId, insertIndex, siblings);
  const newRowId = crypto.randomUUID();
  const snapshot: RowSnapshot = {
    id: newRowId,
    parentId,
    position,
    cells: options.initialCells ? cloneCells(options.initialCells) : {},
    notes: '',
    links: [],
    collapsed: false,
  };

  const ops: SheetOp[] = [];
  if (rebalanceMoves.length > 0) {
    ops.push({ type: 'rows.move', moves: rebalanceMoves });
  }
  ops.push({ type: 'rows.insert', rows: [snapshot], dependencies: [] });
  return { ops, newRowId };
}

function cloneCells(cells: RowCells): RowCells {
  const cloned: RowCells = {};
  for (const [colId, val] of Object.entries(cells)) {
    cloned[colId] = Array.isArray(val) ? [...val] : val;
  }
  return cloned;
}

export function buildDuplicateRowOps(
  doc: SheetDocument,
  referenceRowId: Id,
): DuplicateRowPlan | null {
  const refRow = doc.rows.find((row) => row.id === referenceRowId);
  if (!refRow) {
    return null;
  }

  const tree = buildDocumentTree(doc.rows);
  const rowById = new Map(doc.rows.map((row) => [row.id, row]));
  const siblings = doc.rows
    .filter((row) => row.parentId === refRow.parentId)
    .sort(compareByPosition);
  const refIdx = siblings.findIndex((row) => row.id === refRow.id);
  if (refIdx === -1) {
    return null;
  }

  const { position, rebalanceMoves } = computeInsertPosition(
    doc,
    refRow.parentId,
    refIdx + 1,
    siblings,
  );

  // Pre-order traversal ensures parents always precede children in rows.insert.
  const orderedSourceIds: Id[] = [];
  const stack: Id[] = [referenceRowId];
  while (stack.length > 0) {
    const currentId = stack.pop()!;
    orderedSourceIds.push(currentId);
    const children = tree.children.get(currentId);
    if (children) {
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]!);
      }
    }
  }

  const newIdByOldId = new Map<Id, Id>();
  for (const oldId of orderedSourceIds) {
    newIdByOldId.set(oldId, crypto.randomUUID());
  }
  const newRootRowId = newIdByOldId.get(referenceRowId)!;

  const snapshots: RowSnapshot[] = orderedSourceIds.map((oldId) => {
    const src = rowById.get(oldId)!;
    const isRoot = oldId === referenceRowId;
    return {
      id: newIdByOldId.get(oldId)!,
      parentId: isRoot ? refRow.parentId : (src.parentId !== null ? (newIdByOldId.get(src.parentId) ?? null) : null),
      position: isRoot ? position : src.position,
      cells: cloneCells(src.cells),
      notes: src.notes,
      links: src.links.map((link) => ({ ...link, id: crypto.randomUUID() })),
      collapsed: src.collapsed,
    };
  });

  const ops: SheetOp[] = [];
  if (rebalanceMoves.length > 0) {
    ops.push({ type: 'rows.move', moves: rebalanceMoves });
  }
  // Dependencies are intentionally not copied on duplicate (ARCHITECTURE §8 / A-AR-7).
  ops.push({ type: 'rows.insert', rows: snapshots, dependencies: [] });
  return { ops, newRootRowId };
}

export function buildDeleteRowsOps(doc: SheetDocument, rowIds: Iterable<Id>): SheetOp[] {
  const topIds = getTopMostSelectedRowIds(buildDocumentTree(doc.rows), rowIds);
  return topIds.length === 0 ? [] : [{ type: 'rows.delete', rowIds: topIds }];
}

export function isColumnReadOnlyForRow(
  doc: SheetDocument,
  result: EngineResult | null,
  rowId: Id,
  columnId: Id,
  parentIds?: ReadonlySet<Id>,
): boolean {
  if (result !== null) {
    return getReadOnlyColumnIds(rowId, doc, result).has(columnId);
  }
  const isParent = parentIds
    ? parentIds.has(rowId)
    : doc.rows.some((row) => row.parentId === rowId);
  if (!isParent) {
    return false;
  }
  const vc = doc.viewConfig;
  if (
    columnId === vc.startDateColId ||
    columnId === vc.endDateColId ||
    columnId === vc.durationColId ||
    columnId === vc.percentCompleteColId ||
    columnId === vc.predecessorColId
  ) {
    return true;
  }
  return columnId === vc.statusColId && resolveStatusRollupConfig(doc) !== null;
}

export function buildBulkSingleSelectOps(
  doc: SheetDocument,
  result: EngineResult | null,
  rowIds: Iterable<Id>,
  columnId: Id,
  optionId: Id | null,
): SheetOp[] {
  const column = doc.columns.find((col) => col.id === columnId);
  if (column?.type !== 'SINGLE_SELECT') {
    return [];
  }
  if (optionId !== null && !column.config.options.some((opt) => opt.id === optionId)) {
    return [];
  }

  const rowById = new Map(doc.rows.map((row) => [row.id, row]));
  const parentIds =
    result === null
      ? new Set(doc.rows.flatMap((row) => (row.parentId !== null ? [row.parentId] : [])))
      : undefined;

  const seen = new Set<Id>();
  const ops: SheetOp[] = [];
  for (const rowId of rowIds) {
    if (seen.has(rowId)) {
      continue;
    }
    seen.add(rowId);

    const row = rowById.get(rowId);
    if (!row) {
      continue;
    }
    if (isColumnReadOnlyForRow(doc, result, rowId, columnId, parentIds)) {
      continue;
    }
    const currentValue = row.cells[columnId] ?? null;
    if (currentValue === optionId) {
      continue;
    }
    ops.push({ type: 'cell.set', rowId, columnId, value: optionId });
  }
  return ops;
}

export function computeVisibleRowRangeSelection(
  visibleRows: readonly { rowId: Id }[],
  anchorRowId: Id | null,
  targetRowId: Id,
  currentSelected: ReadonlySet<Id>,
): Set<Id> {
  const next = new Set(currentSelected);
  if (anchorRowId === null) {
    if (next.has(targetRowId)) {
      next.delete(targetRowId);
    } else {
      next.add(targetRowId);
    }
    return next;
  }

  const anchorIdx = visibleRows.findIndex((row) => row.rowId === anchorRowId);
  const targetIdx = visibleRows.findIndex((row) => row.rowId === targetRowId);
  if (anchorIdx === -1 || targetIdx === -1) {
    if (next.has(targetRowId)) {
      next.delete(targetRowId);
    } else {
      next.add(targetRowId);
    }
    return next;
  }

  const start = Math.min(anchorIdx, targetIdx);
  const end = Math.max(anchorIdx, targetIdx);
  for (let i = start; i <= end; i++) {
    next.add(visibleRows[i]!.rowId);
  }
  return next;
}

interface WorkingSibling {
  id: Id;
  position: string;
}

interface MoveEntry {
  rowId: Id;
  parentId: Id | null;
  position: string;
}

interface WorkingTree {
  rowById: Map<Id, Row>;
  parentById: Map<Id, Id | null>;
  childrenByParent: Map<Id | null, WorkingSibling[]>;
  moves: MoveEntry[];
  moveIndexByRowId: Map<Id, number>;
  recordMove: (move: MoveEntry) => void;
}

function createWorkingTree(rows: readonly Row[]): WorkingTree {
  const rowById = new Map<Id, Row>();
  const parentById = new Map<Id, Id | null>();
  const rawByParent = new Map<Id | null, Row[]>();

  for (const row of rows) {
    rowById.set(row.id, row);
    parentById.set(row.id, row.parentId);
    const bucket = rawByParent.get(row.parentId);
    if (bucket) {
      bucket.push(row);
    } else {
      rawByParent.set(row.parentId, [row]);
    }
  }

  const childrenByParent = new Map<Id | null, WorkingSibling[]>();
  for (const [parentId, siblings] of rawByParent) {
    siblings.sort(compareByPosition);
    childrenByParent.set(
      parentId,
      siblings.map((row) => ({ id: row.id, position: row.position })),
    );
  }
  if (!childrenByParent.has(null)) {
    childrenByParent.set(null, []);
  }

  const moves: MoveEntry[] = [];
  const moveIndexByRowId = new Map<Id, number>();
  // Keep at most one entry per rowId carrying its final target in valid move order.
  const recordMove = (move: MoveEntry): void => {
    const existingIdx = moveIndexByRowId.get(move.rowId);
    if (existingIdx !== undefined) {
      moves[existingIdx] = move;
    } else {
      moveIndexByRowId.set(move.rowId, moves.length);
      moves.push(move);
    }
  };

  return { rowById, parentById, childrenByParent, moves, moveIndexByRowId, recordMove };
}

function getOrCreateChildren(working: WorkingTree, parentId: Id | null): WorkingSibling[] {
  let children = working.childrenByParent.get(parentId);
  if (!children) {
    children = [];
    working.childrenByParent.set(parentId, children);
  }
  return children;
}

function appendToWorkingChildren(working: WorkingTree, parentId: Id | null, rowId: Id): void {
  const targetChildren = getOrCreateChildren(working, parentId);
  const lastPos = targetChildren.length > 0 ? targetChildren[targetChildren.length - 1]!.position : null;
  const position = keyBetween(lastPos, null);
  targetChildren.push({ id: rowId, position });
  working.parentById.set(rowId, parentId);
  working.recordMove({ rowId, parentId, position });
}

function insertIntoWorkingSiblings(
  working: WorkingTree,
  parentId: Id | null,
  rowId: Id,
  insertIndex: number,
): void {
  const siblings = getOrCreateChildren(working, parentId);
  const prevPos = insertIndex > 0 ? siblings[insertIndex - 1]!.position : null;
  const nextPos = insertIndex < siblings.length ? siblings[insertIndex]!.position : null;

  let position: string;
  // Rebalance degenerate duplicate keys so keyBetween never throws RangeError.
  if (prevPos !== null && nextPos !== null && prevPos >= nextPos) {
    const keys = rebalance(siblings.length + 1);
    for (let i = 0; i < siblings.length; i++) {
      const sib = siblings[i]!;
      const nextKey = keys[i < insertIndex ? i : i + 1]!;
      if (sib.position !== nextKey) {
        sib.position = nextKey;
        working.recordMove({ rowId: sib.id, parentId, position: nextKey });
      }
    }
    position = keys[insertIndex]!;
  } else {
    position = keyBetween(prevPos, nextPos);
  }

  siblings.splice(insertIndex, 0, { id: rowId, position });
  working.parentById.set(rowId, parentId);
  working.recordMove({ rowId, parentId, position });
}

function buildExpandOps(expandParentIds: ReadonlySet<Id>): SheetOp[] {
  const ops: SheetOp[] = [];
  for (const rowId of expandParentIds) {
    ops.push({ type: 'row.update', rowId, patch: { collapsed: false } });
  }
  return ops;
}

export function canIndentRows(
  doc: SheetDocument,
  rowIds: Iterable<Id>,
  precomputedTree?: TreeIndex,
): boolean {
  const tree = precomputedTree ?? buildDocumentTree(doc.rows);
  const topMost = getTopMostSelectedRowIds(tree, rowIds);
  for (const rowId of topMost) {
    const parentId = tree.parent.get(rowId) ?? null;
    const siblings = tree.children.get(parentId);
    if (siblings && siblings.indexOf(rowId) > 0) {
      return true;
    }
  }
  return false;
}

export function buildIndentRowsOps(doc: SheetDocument, rowIds: Iterable<Id>): SheetOp[] {
  const tree = buildDocumentTree(doc.rows);
  const topMost = getTopMostSelectedRowIds(tree, rowIds);
  if (topMost.length === 0) {
    return [];
  }

  const working = createWorkingTree(doc.rows);
  const expandParentIds = new Set<Id>();

  for (const rowId of topMost) {
    const currentParentId = working.parentById.get(rowId) ?? null;
    const siblings = working.childrenByParent.get(currentParentId);
    if (!siblings) {
      continue;
    }
    const idx = siblings.findIndex((sib) => sib.id === rowId);
    if (idx <= 0) {
      continue;
    }

    const newParentId = siblings[idx - 1]!.id;
    siblings.splice(idx, 1);
    appendToWorkingChildren(working, newParentId, rowId);

    if (working.rowById.get(newParentId)?.collapsed === true) {
      expandParentIds.add(newParentId);
    }
  }

  if (working.moves.length === 0) {
    return [];
  }

  return [{ type: 'rows.move', moves: working.moves }, ...buildExpandOps(expandParentIds)];
}

export function canOutdentRows(
  doc: SheetDocument,
  rowIds: Iterable<Id>,
  precomputedTree?: TreeIndex,
): boolean {
  const tree = precomputedTree ?? buildDocumentTree(doc.rows);
  const topMost = getTopMostSelectedRowIds(tree, rowIds);
  for (const rowId of topMost) {
    if ((tree.parent.get(rowId) ?? null) !== null) {
      return true;
    }
  }
  return false;
}

export function buildOutdentRowsOps(doc: SheetDocument, rowIds: Iterable<Id>): SheetOp[] {
  const tree = buildDocumentTree(doc.rows);
  const topMost = getTopMostSelectedRowIds(tree, rowIds);
  if (topMost.length === 0) {
    return [];
  }

  const working = createWorkingTree(doc.rows);
  const expandParentIds = new Set<Id>();

  // Process bottom-up so outdenting multiple siblings preserves visual order and avoids re-adoption.
  for (let i = topMost.length - 1; i >= 0; i--) {
    const rowId = topMost[i]!;
    const parentId = working.parentById.get(rowId) ?? null;
    if (parentId === null) {
      continue;
    }
    const grandparentId = working.parentById.get(parentId) ?? null;
    const parentSiblings = working.childrenByParent.get(parentId);
    const grandparentSiblings = working.childrenByParent.get(grandparentId);
    if (!parentSiblings || !grandparentSiblings) {
      continue;
    }

    const idx = parentSiblings.findIndex((sib) => sib.id === rowId);
    const parentIdx = grandparentSiblings.findIndex((sib) => sib.id === parentId);
    if (idx === -1 || parentIdx === -1) {
      continue;
    }

    const followingSiblings = parentSiblings.splice(idx + 1);
    parentSiblings.splice(idx, 1);

    insertIntoWorkingSiblings(working, grandparentId, rowId, parentIdx + 1);

    for (const sib of followingSiblings) {
      appendToWorkingChildren(working, rowId, sib.id);
    }

    // Expand if adopting visible following siblings so they remain visible (ARCHITECTURE §8).
    if (followingSiblings.length > 0 && working.rowById.get(rowId)?.collapsed === true) {
      expandParentIds.add(rowId);
    }
  }

  if (working.moves.length === 0) {
    return [];
  }

  return [{ type: 'rows.move', moves: working.moves }, ...buildExpandOps(expandParentIds)];
}

export function buildToggleCollapseOps(doc: SheetDocument, rowId: Id): SheetOp[] {
  const row = doc.rows.find((candidate) => candidate.id === rowId);
  if (!row) {
    return [];
  }
  const isParent = doc.rows.some((candidate) => candidate.parentId === rowId);
  if (!isParent) {
    return [];
  }
  return [{ type: 'row.update', rowId, patch: { collapsed: !row.collapsed } }];
}

function buildSetAllCollapsedOps(doc: SheetDocument, targetCollapsed: boolean): SheetOp[] {
  const tree = buildDocumentTree(doc.rows);
  const rowById = new Map(doc.rows.map((row) => [row.id, row]));
  const ops: SheetOp[] = [];
  for (const rowId of tree.order) {
    if ((tree.children.get(rowId)?.length ?? 0) === 0) {
      continue;
    }
    const row = rowById.get(rowId);
    if (row && row.collapsed !== targetCollapsed) {
      ops.push({ type: 'row.update', rowId, patch: { collapsed: targetCollapsed } });
    }
  }
  return ops;
}

export function buildExpandAllOps(doc: SheetDocument): SheetOp[] {
  return buildSetAllCollapsedOps(doc, false);
}

export function buildCollapseAllOps(doc: SheetDocument): SheetOp[] {
  return buildSetAllCollapsedOps(doc, true);
}

export type DropVisibleRow = Pick<VisibleRow, 'rowId' | 'depth' | 'isParent'>;

export interface RowDropTargetInput {
  doc: SheetDocument;
  visibleRows: readonly DropVisibleRow[];
  draggedRowId: Id;
  gapIndex: number;
  desiredDepth: number;
}

export type RowDropTargetResolution =
  | {
      status: 'valid';
      targetDepth: number;
      targetParentId: Id | null;
      gapIndex: number;
      ops: SheetOp[];
    }
  | {
      status: 'noop';
      targetDepth: number;
      targetParentId: Id | null;
      gapIndex: number;
      ops: [];
    }
  | {
      status: 'invalid';
      targetDepth: number;
      targetParentId: Id | null;
      gapIndex: number;
      code: 'CYCLE_HIERARCHY' | 'UNKNOWN_ROW';
      message: string;
    };

export function resolveRowDropTarget(input: RowDropTargetInput): RowDropTargetResolution {
  const { doc, visibleRows, draggedRowId } = input;
  const tree = buildDocumentTree(doc.rows);
  const rowById = new Map(doc.rows.map((row) => [row.id, row]));

  const gapIndex = Math.max(0, Math.min(visibleRows.length, Math.trunc(input.gapIndex)));
  const rowA = gapIndex > 0 ? visibleRows[gapIndex - 1]! : null;
  const rowB = gapIndex < visibleRows.length ? visibleRows[gapIndex]! : null;

  const minDepth = rowB ? rowB.depth : 0;
  const maxDepth = rowA ? rowA.depth + 1 : 0;
  const effectiveMin = Math.min(minDepth, maxDepth);
  const targetDepth = Math.max(effectiveMin, Math.min(maxDepth, Math.trunc(input.desiredDepth)));

  if (!tree.parent.has(draggedRowId)) {
    return {
      status: 'invalid',
      targetDepth,
      targetParentId: null,
      gapIndex,
      code: 'UNKNOWN_ROW',
      message: `Row "${draggedRowId}" not found.`,
    };
  }

  let targetParentId: Id | null;
  let fullSiblings: Row[];
  let insertIndex: number;
  let shouldExpandTargetParent = false;

  if (rowA !== null && targetDepth === rowA.depth + 1) {
    targetParentId = rowA.rowId;
    const check = validateHierarchyMove(tree, draggedRowId, targetParentId);
    if (!check.ok) {
      return {
        status: 'invalid',
        targetDepth,
        targetParentId,
        gapIndex,
        code: check.error.code === 'CYCLE_HIERARCHY' ? 'CYCLE_HIERARCHY' : 'UNKNOWN_ROW',
        message:
          check.error.code === 'CYCLE_HIERARCHY'
            ? 'Cannot move a row into itself or one of its own subtasks.'
            : check.error.message,
      };
    }

    // Expand even former-parent leaves that retain collapsed: true (DATA_MODEL §5.1).
    shouldExpandTargetParent = rowById.get(rowA.rowId)?.collapsed === true;
    fullSiblings = doc.rows.filter((row) => row.parentId === targetParentId).sort(compareByPosition);
    insertIndex = shouldExpandTargetParent && fullSiblings.length > 0 ? fullSiblings.length : 0;
  } else if (rowA === null) {
    targetParentId = null;
    fullSiblings = doc.rows.filter((row) => row.parentId === null).sort(compareByPosition);
    insertIndex = 0;
  } else {
    let prevSiblingId = rowA.rowId;
    while ((tree.depth.get(prevSiblingId) ?? 0) > targetDepth) {
      const nextParent = tree.parent.get(prevSiblingId) ?? null;
      if (nextParent === null) {
        break;
      }
      prevSiblingId = nextParent;
    }

    targetParentId = tree.parent.get(prevSiblingId) ?? null;
    const check = validateHierarchyMove(tree, draggedRowId, targetParentId);
    if (!check.ok) {
      return {
        status: 'invalid',
        targetDepth,
        targetParentId,
        gapIndex,
        code: check.error.code === 'CYCLE_HIERARCHY' ? 'CYCLE_HIERARCHY' : 'UNKNOWN_ROW',
        message:
          check.error.code === 'CYCLE_HIERARCHY'
            ? 'Cannot move a row into itself or one of its own subtasks.'
            : check.error.message,
      };
    }

    fullSiblings = doc.rows.filter((row) => row.parentId === targetParentId).sort(compareByPosition);
    const prevIdx = fullSiblings.findIndex((row) => row.id === prevSiblingId);
    insertIndex = prevIdx === -1 ? fullSiblings.length : prevIdx + 1;
    shouldExpandTargetParent =
      targetParentId !== null && rowById.get(targetParentId)?.collapsed === true;
  }

  const currentIdx = fullSiblings.findIndex((row) => row.id === draggedRowId);
  if (currentIdx !== -1 && (insertIndex === currentIdx || insertIndex === currentIdx + 1)) {
    return { status: 'noop', targetDepth, targetParentId, gapIndex, ops: [] };
  }

  const otherSiblings =
    currentIdx !== -1 ? fullSiblings.filter((row) => row.id !== draggedRowId) : fullSiblings;
  const targetIdx = currentIdx !== -1 && insertIndex > currentIdx ? insertIndex - 1 : insertIndex;
  const prevPos = targetIdx > 0 ? otherSiblings[targetIdx - 1]!.position : null;
  const nextPos = targetIdx < otherSiblings.length ? otherSiblings[targetIdx]!.position : null;

  const moves: MoveEntry[] = [];
  if (prevPos !== null && nextPos !== null && prevPos >= nextPos) {
    const keys = rebalance(otherSiblings.length + 1);
    for (let i = 0; i < otherSiblings.length; i++) {
      const sib = otherSiblings[i]!;
      const nextKey = keys[i < targetIdx ? i : i + 1]!;
      if (sib.position !== nextKey) {
        moves.push({ rowId: sib.id, parentId: targetParentId, position: nextKey });
      }
    }
    moves.push({ rowId: draggedRowId, parentId: targetParentId, position: keys[targetIdx]! });
  } else {
    moves.push({
      rowId: draggedRowId,
      parentId: targetParentId,
      position: keyBetween(prevPos, nextPos),
    });
  }

  const ops: SheetOp[] = [{ type: 'rows.move', moves }];
  if (shouldExpandTargetParent && targetParentId !== null) {
    ops.push({ type: 'row.update', rowId: targetParentId, patch: { collapsed: false } });
  }

  return { status: 'valid', targetDepth, targetParentId, gapIndex, ops };
}
