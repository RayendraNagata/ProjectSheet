import { isValidIsoDate, type EngineResult } from '@/engine';
import { compareByPosition } from '@/lib/fractional-index';
import { isValidPercentColumn } from './column-mapping';
import type { SheetOp } from './ops';
import { getRowTitle } from './row-detail-ops';
import { isColumnReadOnlyForRow } from './tree-ops';
import type { ColorToken, Column, Id, IsoDate, Row, SheetDocument } from './types';
import type { VisibleRow } from './visible-rows';

export const KANBAN_CARD_MAX_VISIBLE_TAGS = 4;
export const KANBAN_NO_VALUE_DROPPABLE_ID = 'lane:none';
export const KANBAN_LANE_OPTION_PREFIX = 'lane:opt:';
export const KANBAN_CARD_DRAGGABLE_PREFIX = 'card:';

const KANBAN_MOVE_LABEL_TITLE_MAX = 40;
const LOCKED_PARENT_REASON = 'Status is rolled up from child tasks (Auto-Status Rollup is ON).';

export interface KanbanTag {
  id: Id;
  label: string;
  color: ColorToken;
  columnId: Id;
  columnName: string;
}

export interface KanbanCard {
  rowId: Id;
  displayNumber: number;
  title: string;
  isUntitled: boolean;
  laneOptionId: Id | null;
  isParent: boolean;
  isLocked: boolean;
  lockReason: string | null;
  breadcrumb: string | null;
  breadcrumbFull: string | null;
  endDate: IsoDate | null;
  percentComplete: number | null;
  tags: readonly KanbanTag[];
}

export interface KanbanLane {
  optionId: Id | null;
  droppableId: string;
  title: string;
  color: ColorToken | null;
  isDone: boolean;
  cards: KanbanCard[];
}

export interface KanbanBoardModel {
  groupByColumn: Extract<Column, { type: 'SINGLE_SELECT' }> | null;
  lanes: KanbanLane[];
  totalCards: number;
  hiddenParentCount: number;
  cardLaneByRowId: ReadonlyMap<Id, Id | null>;
  cardByRowId: ReadonlyMap<Id, KanbanCard>;
}

export type KanbanMovePlan =
  | { status: 'valid'; ops: SheetOp[]; label: string; autoCompleted: boolean }
  | { status: 'noop' }
  | {
      status: 'blocked';
      reason: 'locked' | 'invalid_lane' | 'not_found' | 'not_configured';
      message: string;
    };

export function getKanbanLaneDroppableId(optionId: Id | null): string {
  return optionId === null
    ? KANBAN_NO_VALUE_DROPPABLE_ID
    : `${KANBAN_LANE_OPTION_PREFIX}${optionId}`;
}

export function getKanbanCardDraggableId(rowId: Id): string {
  return `${KANBAN_CARD_DRAGGABLE_PREFIX}${rowId}`;
}

export function resolveKanbanDropLaneOptionId(
  overId: string,
  cardLaneByRowId: ReadonlyMap<Id, Id | null>,
): { matched: true; optionId: Id | null } | { matched: false } {
  if (overId === KANBAN_NO_VALUE_DROPPABLE_ID) {
    return { matched: true, optionId: null };
  }
  if (overId.startsWith(KANBAN_LANE_OPTION_PREFIX)) {
    const suffix = overId.slice(KANBAN_LANE_OPTION_PREFIX.length);
    if (suffix.length > 0) {
      return { matched: true, optionId: suffix };
    }
    return { matched: false };
  }
  if (overId.startsWith(KANBAN_CARD_DRAGGABLE_PREFIX)) {
    const rowId = overId.slice(KANBAN_CARD_DRAGGABLE_PREFIX.length);
    if (cardLaneByRowId.has(rowId)) {
      return { matched: true, optionId: cardLaneByRowId.get(rowId) ?? null };
    }
    return { matched: false };
  }
  return { matched: false };
}

export function formatKanbanBreadcrumb(ancestorTitles: readonly string[]): string | null {
  const len = ancestorTitles.length;
  if (len === 0) {
    return null;
  }
  if (len === 1) {
    return ancestorTitles[0]!;
  }
  if (len === 2) {
    return `${ancestorTitles[0]!} › ${ancestorTitles[1]!}`;
  }
  return `… › ${ancestorTitles[len - 2]!} › ${ancestorTitles[len - 1]!}`;
}

function getGroupByColumn(
  doc: SheetDocument,
): Extract<Column, { type: 'SINGLE_SELECT' }> | null {
  const colId = doc.viewConfig.kanbanGroupByColId;
  if (colId === null) {
    return null;
  }
  const col = doc.columns.find((c) => c.id === colId);
  return col?.type === 'SINGLE_SELECT' ? col : null;
}

function getAncestorTitles(
  row: Row,
  rowById: ReadonlyMap<Id, Row>,
  primaryColId: Id,
): string[] {
  if (row.parentId === null) {
    return [];
  }
  const visited = new Set<Id>([row.id]);
  const titles: string[] = [];
  let currentId: Id | null = row.parentId;
  while (currentId !== null && !visited.has(currentId)) {
    visited.add(currentId);
    const parent = rowById.get(currentId);
    if (!parent) {
      break;
    }
    titles.push(getRowTitle(parent, primaryColId));
    currentId = parent.parentId;
  }
  titles.reverse();
  return titles;
}

function clampPercent(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return null;
  }
  return Math.round(Math.min(100, Math.max(0, raw)));
}

function truncateTitle(title: string): string {
  if (title.length <= KANBAN_MOVE_LABEL_TITLE_MAX) {
    return title;
  }
  return `${title.slice(0, KANBAN_MOVE_LABEL_TITLE_MAX - 1)}…`;
}

export function buildKanbanBoardModel(
  doc: SheetDocument,
  result: EngineResult | null,
  visibleRows: readonly VisibleRow[],
): KanbanBoardModel {
  const groupCol = getGroupByColumn(doc);
  if (!groupCol) {
    return {
      groupByColumn: null,
      lanes: [],
      totalCards: 0,
      hiddenParentCount: 0,
      cardLaneByRowId: new Map(),
      cardByRowId: new Map(),
    };
  }

  const doneOptionSet = new Set<Id>(doc.viewConfig.doneOptionIds);
  const laneByOptionId = new Map<Id, KanbanLane>();
  const lanes: KanbanLane[] = [];

  for (const opt of groupCol.config.options) {
    const lane: KanbanLane = {
      optionId: opt.id,
      droppableId: getKanbanLaneDroppableId(opt.id),
      title: opt.label,
      color: opt.color,
      isDone: doneOptionSet.has(opt.id),
      cards: [],
    };
    laneByOptionId.set(opt.id, lane);
    lanes.push(lane);
  }

  const noValueLane: KanbanLane = {
    optionId: null,
    droppableId: KANBAN_NO_VALUE_DROPPABLE_ID,
    title: 'No value',
    color: null,
    isDone: false,
    cards: [],
  };
  lanes.push(noValueLane);

  const rowById = new Map<Id, Row>();
  const parentIds = new Set<Id>();
  for (const row of doc.rows) {
    rowById.set(row.id, row);
    if (row.parentId !== null) {
      parentIds.add(row.parentId);
    }
  }

  const colById = new Map(doc.columns.map((c) => [c.id, c]));
  const vc = doc.viewConfig;
  const endDateColId =
    vc.endDateColId !== null && colById.get(vc.endDateColId)?.type === 'DATE'
      ? vc.endDateColId
      : null;
  const percentColId =
    vc.percentCompleteColId !== null && isValidPercentColumn(colById.get(vc.percentCompleteColId))
      ? vc.percentCompleteColId
      : null;

  const multiSelectCols = doc.columns
    .filter(
      (col): col is Extract<Column, { type: 'MULTI_SELECT' }> =>
        !col.hidden && col.type === 'MULTI_SELECT',
    )
    .sort(compareByPosition);

  const cardLaneByRowId = new Map<Id, Id | null>();
  const cardByRowId = new Map<Id, KanbanCard>();
  let totalCards = 0;
  let hiddenParentCount = 0;

  for (const vr of visibleRows) {
    // Non-matching context ancestors are omitted on Kanban; child cards carry their own breadcrumbs.
    if (vr.isContext) {
      continue;
    }
    const row = rowById.get(vr.rowId);
    if (!row) {
      continue;
    }
    const computed = result?.rows.get(row.id);
    const isParent = vr.isParent || (computed?.isParent ?? parentIds.has(row.id));

    if (vc.kanbanHideParentRows && isParent) {
      hiddenParentCount += 1;
      continue;
    }

    const isLocked = isColumnReadOnlyForRow(doc, result, row.id, groupCol.id, parentIds);
    const rawGroupVal = row.cells[groupCol.id];
    const targetLane =
      typeof rawGroupVal === 'string' && laneByOptionId.has(rawGroupVal)
        ? laneByOptionId.get(rawGroupVal)!
        : noValueLane;

    const rawPrimary = row.cells[vc.primaryColId];
    const isUntitled = typeof rawPrimary !== 'string' || rawPrimary.trim().length === 0;
    const title = getRowTitle(row, vc.primaryColId);

    const ancestorTitles = getAncestorTitles(row, rowById, vc.primaryColId);
    const breadcrumb = formatKanbanBreadcrumb(ancestorTitles);
    const breadcrumbFull = ancestorTitles.length > 0 ? ancestorTitles.join(' › ') : null;

    let endDate: IsoDate | null = null;
    if (endDateColId !== null) {
      const rawEnd = isParent ? (computed?.end ?? row.cells[endDateColId]) : row.cells[endDateColId];
      if (typeof rawEnd === 'string' && isValidIsoDate(rawEnd)) {
        endDate = rawEnd;
      }
    }

    let percentComplete: number | null = null;
    if (percentColId !== null) {
      const rawPct = isParent
        ? (computed?.percentComplete ?? row.cells[percentColId])
        : (row.cells[percentColId] ?? computed?.percentComplete);
      percentComplete = clampPercent(rawPct);
    }

    const tags: KanbanTag[] = [];
    const seenTagIds = new Set<Id>();
    for (const col of multiSelectCols) {
      const rawTags = row.cells[col.id];
      if (!Array.isArray(rawTags) || rawTags.length === 0) {
        continue;
      }
      const selected = new Set(rawTags);
      for (const opt of col.config.options) {
        if (selected.has(opt.id) && !seenTagIds.has(opt.id)) {
          seenTagIds.add(opt.id);
          tags.push({
            id: opt.id,
            label: opt.label,
            color: opt.color,
            columnId: col.id,
            columnName: col.name,
          });
        }
      }
    }

    const card: KanbanCard = {
      rowId: row.id,
      displayNumber: vr.displayNumber,
      title,
      isUntitled,
      laneOptionId: targetLane.optionId,
      isParent,
      isLocked,
      lockReason: isLocked ? LOCKED_PARENT_REASON : null,
      breadcrumb,
      breadcrumbFull,
      endDate,
      percentComplete,
      tags,
    };

    targetLane.cards.push(card);
    cardLaneByRowId.set(row.id, targetLane.optionId);
    cardByRowId.set(row.id, card);
    totalCards += 1;
  }

  return {
    groupByColumn: groupCol,
    lanes,
    totalCards,
    hiddenParentCount,
    cardLaneByRowId,
    cardByRowId,
  };
}

export function planKanbanCardMove({
  doc,
  result,
  rowId,
  targetOptionId,
}: {
  doc: SheetDocument;
  result: EngineResult | null;
  rowId: Id;
  targetOptionId: Id | null;
}): KanbanMovePlan {
  const groupCol = getGroupByColumn(doc);
  if (!groupCol) {
    return {
      status: 'blocked',
      reason: 'not_configured',
      message: 'Kanban Group By column is not configured.',
    };
  }

  const row = doc.rows.find((r) => r.id === rowId);
  if (!row) {
    return {
      status: 'blocked',
      reason: 'not_found',
      message: 'Card row could not be found.',
    };
  }

  const targetOption =
    targetOptionId !== null
      ? groupCol.config.options.find((opt) => opt.id === targetOptionId)
      : undefined;
  if (targetOptionId !== null && !targetOption) {
    return {
      status: 'blocked',
      reason: 'invalid_lane',
      message: 'Target lane no longer exists.',
    };
  }

  if (isColumnReadOnlyForRow(doc, result, rowId, groupCol.id)) {
    return {
      status: 'blocked',
      reason: 'locked',
      message: 'Cannot move parent row while Auto-Status Rollup is enabled.',
    };
  }

  const validOptionIds = new Set(groupCol.config.options.map((opt) => opt.id));
  const rawCurrent = row.cells[groupCol.id];
  const currentOptionId =
    typeof rawCurrent === 'string' && validOptionIds.has(rawCurrent) ? rawCurrent : null;

  if (currentOptionId === targetOptionId && (targetOptionId !== null || rawCurrent === undefined)) {
    return { status: 'noop' };
  }

  const ops: SheetOp[] = [{ type: 'cell.set', rowId, columnId: groupCol.id, value: targetOptionId }];
  let autoCompleted = false;

  const isParent = result?.rows.get(rowId)?.isParent ?? doc.rows.some((r) => r.parentId === rowId);
  const vc = doc.viewConfig;
  const percentColId = vc.percentCompleteColId;
  const percentCol =
    percentColId !== null ? doc.columns.find((c) => c.id === percentColId) : undefined;
  const isTargetDone = targetOptionId !== null && vc.doneOptionIds.includes(targetOptionId);

  if (
    vc.kanbanAutoCompleteOnDone &&
    isTargetDone &&
    !isParent &&
    percentColId !== null &&
    isValidPercentColumn(percentCol) &&
    !isColumnReadOnlyForRow(doc, result, rowId, percentColId) &&
    row.cells[percentColId] !== 100
  ) {
    ops.push({ type: 'cell.set', rowId, columnId: percentColId, value: 100 });
    autoCompleted = true;
  }

  const shortTitle = truncateTitle(getRowTitle(row, vc.primaryColId));
  const targetLabel = targetOption ? targetOption.label : 'No value';
  return {
    status: 'valid',
    ops,
    label: `Move "${shortTitle}" to ${targetLabel}`,
    autoCompleted,
  };
}

export interface KanbanMoveTarget {
  optionId: Id | null;
  title: string;
  color: ColorToken | null;
  isDone: boolean;
  isCurrent: boolean;
  willAutoComplete: boolean;
}

export function getKanbanMoveTargets({
  lanes,
  card,
  autoCompleteOnDone,
  hasPercentMapping,
}: {
  lanes: readonly KanbanLane[];
  card: Pick<KanbanCard, 'laneOptionId' | 'isParent' | 'isLocked' | 'percentComplete'>;
  autoCompleteOnDone: boolean;
  hasPercentMapping: boolean;
}): KanbanMoveTarget[] {
  return lanes.map((lane) => {
    const isCurrent = lane.optionId === card.laneOptionId;
    const willAutoComplete =
      !isCurrent &&
      !card.isParent &&
      !card.isLocked &&
      autoCompleteOnDone &&
      hasPercentMapping &&
      lane.isDone &&
      card.percentComplete !== 100;
    return {
      optionId: lane.optionId,
      title: lane.title,
      color: lane.color,
      isDone: lane.isDone,
      isCurrent,
      willAutoComplete,
    };
  });
}

export function buildSetKanbanHideParentRowsOps(
  doc: SheetDocument,
  hideParents: boolean,
): SheetOp[] {
  if (doc.viewConfig.kanbanHideParentRows === hideParents) {
    return [];
  }
  return [{ type: 'viewConfig.update', patch: { kanbanHideParentRows: hideParents } }];
}
