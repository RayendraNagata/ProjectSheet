import { formatPredecessorText, isValidIsoDate, type PredecessorSpec } from '@/engine';
import { compareByPosition } from '@/lib/fractional-index';
import type { FilterDefinition } from '@/lib/sheet/conditions';
import type { Column, Dependency, Id, IsoDate, Row, SheetBundle } from '@/lib/sheet/types';
import { isFilterActive, isSortActive } from '@/lib/sheet/visible-rows';

const MIN_COLUMN_WIDTH = 48;
const MAX_COLUMN_WIDTH = 1200;

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getDateFormatter(locale?: string): Intl.DateTimeFormat {
  const key = locale ?? '__default__';
  const cached = dateFormatterCache.get(key);
  if (cached) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  dateFormatterCache.set(key, formatter);
  return formatter;
}

export function getUtcTodayIsoDate(now: Date = new Date()): IsoDate {
  return `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-${pad2(now.getUTCDate())}`;
}

export function getLocalTodayIsoDate(now: Date = new Date()): IsoDate {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function getOrderedVisibleColumns(
  columns: readonly Column[],
  primaryColId: Id,
): Column[] {
  const primary = columns.find((col) => col.id === primaryColId);
  const rest = columns
    .filter((col) => col.id !== primaryColId && !col.hidden)
    .sort(compareByPosition);

  // Defensively keep the primary column pinned first even if marked hidden.
  return primary ? [primary, ...rest] : rest;
}

export function getGridContentWidth(columns: readonly Column[], gutterWidth: number): number {
  let width = gutterWidth;
  for (const col of columns) {
    width += Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, col.width));
  }
  return width;
}

export function formatIsoDateForDisplay(isoDate: IsoDate, locale?: string): string {
  if (!isValidIsoDate(isoDate)) {
    return '';
  }
  const parts = isoDate.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return getDateFormatter(locale).format(utcDate);
}

export function buildChildCountMap(rows: readonly Row[]): ReadonlyMap<Id, number> {
  const counts = new Map<Id, number>();
  for (const row of rows) {
    if (row.parentId !== null) {
      counts.set(row.parentId, (counts.get(row.parentId) ?? 0) + 1);
    }
  }
  return counts;
}

export function buildPredecessorTextMap(
  dependencies: readonly Dependency[],
  displayNumberByRowId: ReadonlyMap<Id, number>,
): ReadonlyMap<Id, string> {
  const specsBySuccessor = new Map<Id, PredecessorSpec[]>();
  for (const dep of dependencies) {
    let list = specsBySuccessor.get(dep.successorRowId);
    if (!list) {
      list = [];
      specsBySuccessor.set(dep.successorRowId, list);
    }
    list.push({ predecessorId: dep.predecessorRowId, lagDays: dep.lagDays });
  }

  const textByRowId = new Map<Id, string>();
  const lookupDisplayNumber = (id: Id): number => displayNumberByRowId.get(id) ?? 0;
  for (const [successorId, specs] of specsBySuccessor) {
    const validSpecs = specs.filter((spec) => displayNumberByRowId.has(spec.predecessorId));
    if (validSpecs.length === 0) {
      continue;
    }
    const text = formatPredecessorText(validSpecs, lookupDisplayNumber);
    if (text !== '') {
      textByRowId.set(successorId, text);
    }
  }
  return textByRowId;
}

export function resolveEffectiveFilter(
  bundle: Pick<SheetBundle, 'viewConfig' | 'savedFilters'>,
  adHocFilter: FilterDefinition,
  hasAdHocOverride?: boolean,
): FilterDefinition {
  if (hasAdHocOverride === true) {
    return adHocFilter;
  }
  if (hasAdHocOverride === undefined && (isFilterActive(adHocFilter) || isSortActive(adHocFilter))) {
    return adHocFilter;
  }
  const activeId = bundle.viewConfig.activeSavedFilterId;
  if (activeId !== null) {
    const saved = bundle.savedFilters.find((item) => item.id === activeId);
    if (saved) {
      return saved.definition;
    }
  }
  return adHocFilter;
}

export interface DragDropGeometryInput {
  visibleRowCount: number;
  rowHeight: number;
  indentPx: number;
  dragStartDepth: number;
  deltaX: number;
  pointerClientY: number | null;
  listTop: number | null;
  activeIndex: number;
  overIndex: number;
}

export interface DragDropGeometry {
  gapIndex: number;
  desiredDepth: number;
}

export function computeDragDropGeometry(input: DragDropGeometryInput): DragDropGeometry {
  const {
    visibleRowCount,
    rowHeight,
    indentPx,
    dragStartDepth,
    deltaX,
    pointerClientY,
    listTop,
    activeIndex,
    overIndex,
  } = input;

  const desiredDepth =
    indentPx > 0 ? Math.max(0, dragStartDepth + Math.round(deltaX / indentPx)) : dragStartDepth;

  let rawGapIndex: number;
  if (pointerClientY !== null && listTop !== null && rowHeight > 0) {
    rawGapIndex = Math.round((pointerClientY - listTop) / rowHeight);
  } else if (overIndex >= 0) {
    rawGapIndex = overIndex > activeIndex ? overIndex + 1 : overIndex;
  } else {
    rawGapIndex = activeIndex;
  }

  const gapIndex = Math.max(0, Math.min(visibleRowCount, rawGapIndex));
  return { gapIndex, desiredDepth };
}
