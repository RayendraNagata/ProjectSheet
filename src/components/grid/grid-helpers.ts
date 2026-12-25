import { formatPredecessorText, isValidIsoDate, type EngineResult, type PredecessorSpec } from '@/engine';
import { compareByPosition } from '@/lib/fractional-index';
import { formatCellValue } from '@/lib/sheet/cell-values';
import type { FilterDefinition } from '@/lib/sheet/conditions';
import type {
  CellValue,
  Column,
  Dependency,
  Id,
  IsoDate,
  Row,
  SheetBundle,
  ViewConfig,
} from '@/lib/sheet/types';
import { isFilterActive, isSortActive } from '@/lib/sheet/visible-rows';
import { INDENT_PX } from '../sheet/layout-constants';

const MIN_COLUMN_WIDTH = 48;
const MAX_COLUMN_WIDTH = 1200;
export const AUTO_FIT_MAX_COLUMN_WIDTH = 520;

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

export function getGridContentWidth(
  columns: readonly Column[],
  gutterWidth: number,
  trailingWidth = 0,
): number {
  let width = gutterWidth + trailingWidth;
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

export interface ComputeAutoFitColumnWidthParams {
  column: Column;
  isPrimary: boolean;
  visibleRows: readonly { rowId: Id; depth: number }[];
  rowsById: ReadonlyMap<Id, Row>;
  result?: EngineResult | null;
  viewConfig?: Pick<
    ViewConfig,
    | 'startDateColId'
    | 'endDateColId'
    | 'durationColId'
    | 'percentCompleteColId'
    | 'statusColId'
  >;
  predecessorTextByRowId?: ReadonlyMap<Id, string>;
  locale?: string;
}

function resolveEffectiveCellValue(
  row: Row,
  column: Column,
  result: EngineResult | null | undefined,
  viewConfig: ComputeAutoFitColumnWidthParams['viewConfig'],
): CellValue | undefined {
  const raw = row.cells[column.id];
  if (!result || !viewConfig) {
    return raw;
  }
  const computed = result.rows.get(row.id);
  if (!computed) {
    return raw;
  }

  let computedValue: CellValue | null | undefined;
  if (column.id === viewConfig.startDateColId) {
    computedValue = computed.start;
  } else if (column.id === viewConfig.endDateColId) {
    computedValue = computed.end;
  } else if (column.id === viewConfig.durationColId) {
    computedValue = computed.duration;
  } else if (column.id === viewConfig.percentCompleteColId) {
    computedValue = computed.percentComplete;
  } else if (column.id === viewConfig.statusColId) {
    computedValue = computed.statusOptionId;
  } else {
    return raw;
  }

  if (computedValue !== undefined && computedValue !== null) {
    return computedValue;
  }
  return raw;
}

export function computeAutoFitColumnWidth(params: ComputeAutoFitColumnWidthParams): number {
  const {
    column,
    isPrimary,
    visibleRows,
    rowsById,
    result,
    viewConfig,
    predecessorTextByRowId,
    locale,
  } = params;

  const headerFloor = Math.ceil(column.name.length * 7.5) + (isPrimary ? 64 : 56);
  let maxWidth = headerFloor;

  const singleOptionLabels =
    column.type === 'SINGLE_SELECT'
      ? new Map(column.config.options.map((opt) => [opt.id, opt.label]))
      : null;
  const multiOptionLabels =
    column.type === 'MULTI_SELECT'
      ? new Map(column.config.options.map((opt) => [opt.id, opt.label]))
      : null;

  for (const visibleRow of visibleRows) {
    const row = rowsById.get(visibleRow.rowId);
    if (!row) {
      continue;
    }

    const value = resolveEffectiveCellValue(row, column, result, viewConfig);
    let contentWidth = 0;

    switch (column.type) {
      case 'CHECKBOX':
        contentWidth = 40;
        break;
      case 'PROGRESS':
        contentWidth = 112;
        break;
      case 'DATE':
        if (typeof value === 'string' && value.length > 0) {
          const display = formatIsoDateForDisplay(value, locale);
          if (display.length > 0) {
            contentWidth = Math.ceil(display.length * 7.8) + 24;
          }
        }
        break;
      case 'SINGLE_SELECT':
        if (typeof value === 'string' && singleOptionLabels) {
          const label = singleOptionLabels.get(value);
          if (label) {
            contentWidth = Math.ceil(label.length * 7.6) + 40;
          }
        }
        break;
      case 'MULTI_SELECT':
        if (Array.isArray(value) && value.length > 0 && multiOptionLabels) {
          let pillsWidth = 0;
          let count = 0;
          for (const optId of value) {
            const label = multiOptionLabels.get(optId);
            if (!label) continue;
            pillsWidth += Math.ceil(label.length * 7.4) + 26;
            count += 1;
          }
          if (count > 0) {
            contentWidth = pillsWidth + (count - 1) * 4 + 20;
          }
        }
        break;
      case 'PREDECESSOR': {
        const text = predecessorTextByRowId?.get(visibleRow.rowId) ?? '';
        if (text.length > 0) {
          contentWidth = Math.ceil(text.length * 7.8) + 24;
        }
        break;
      }
      case 'TEXT':
      case 'URL':
      case 'NUMBER':
      case 'DURATION': {
        const text = formatCellValue(value, column);
        if (text.length > 0) {
          contentWidth = Math.ceil(text.length * 7.8) + 24;
        }
        break;
      }
      default: {
        const _exhaustive: never = column;
        return _exhaustive;
      }
    }

    if (isPrimary && contentWidth > 0) {
      contentWidth += visibleRow.depth * INDENT_PX + 48;
    }

    if (contentWidth > maxWidth) {
      maxWidth = contentWidth;
    }
  }

  return Math.min(AUTO_FIT_MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, maxWidth));
}
