'use client';

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { Plus } from 'lucide-react';
import { getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import type { VirtualItem } from '@tanstack/react-virtual';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { EngineResult } from '@/engine';
import type { RowAlert } from '@/lib/sheet/alerts';
import { getReadOnlyColumnIds } from '@/lib/sheet/column-mapping';
import { clampColumnWidth } from '@/lib/sheet/column-ops';
import type { SortSpec } from '@/lib/sheet/conditions';
import type { ResolvedRowFormatting } from '@/lib/sheet/formatting';
import type { SheetOp } from '@/lib/sheet/ops';
import { buildDisplayNumberMaps } from '@/lib/sheet/predecessor-edit';
import {
  buildDocumentTree,
  collectSubtreeRowIds,
  resolveRowDropTarget,
  type RowDropTargetResolution,
} from '@/lib/sheet/tree-ops';
import type { CellValue, Id, Row, SheetBundle } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import { cn } from '@/lib/utils';
import { useSheetStore } from '@/store/sheet-store';
import { useUiStore, type CellCoords } from '@/store/ui-store';
import {
  ADD_COLUMN_WIDTH,
  GUTTER_WIDTH,
  H_SCROLLBAR_HEIGHT,
  INDENT_PX,
  ROW_HEIGHT,
} from '../sheet/layout-constants';
import { commitCellEdit, commitPredecessorEdit } from './cell-edit-helpers';
import type { CellCommitOptions, CellCommitResult } from './cells/cell-types';
import { GridHeader, type GridColumnMeta } from './grid-header';
import {
  buildChildCountMap,
  buildPredecessorTextMap,
  computeAutoFitColumnWidth,
  computeDragDropGeometry,
  getGridContentWidth,
  getOrderedVisibleColumns,
} from './grid-helpers';
import {
  computeHorizontalScrollTarget,
  moveCell,
  resolveCellPosition,
} from './grid-navigation';
import { GridRow } from './grid-row';
import { RowContextMenu, type RowContextMenuAnchor } from './row-context-menu';
import { useGridKeyboard } from './use-grid-keyboard';

const EMPTY_READ_ONLY_SET: ReadonlySet<Id> = new Set<Id>();
const EMPTY_ID_SET: ReadonlySet<Id> = new Set<Id>();
const EMPTY_VISIBLE_ROWS: VisibleRow[] = [];
const EMPTY_ROW_IDS: Id[] = [];

interface ActiveRowDrag {
  rowId: Id;
  startDepth: number;
  startClientY: number | null;
  viewportWidth: number;
}

function extractActivatorClientY(event: Event | null): number | null {
  if (!event) {
    return null;
  }
  if ('touches' in event) {
    const touchEvent = event as TouchEvent;
    const first = touchEvent.touches[0] ?? touchEvent.changedTouches[0];
    return first ? first.clientY : null;
  }
  if ('clientY' in event) {
    const value = (event as MouseEvent).clientY;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  return null;
}

export interface GridViewProps {
  doc: SheetBundle;
  result: EngineResult | null;
  visibleRows: readonly VisibleRow[];
  virtualItems: readonly VirtualItem[];
  totalSize: number;
  hasActiveFilter: boolean;
  isHierarchyLocked: boolean;
  rowAlertsByRowId?: ReadonlyMap<Id, RowAlert>;
  rowFormattingByRowId?: ReadonlyMap<Id, ResolvedRowFormatting>;
  sortSpecs: readonly SortSpec[];
  onHeaderSortClick: (columnId: Id, multiKey: boolean) => void;
  onSetColumnSort: (columnId: Id, direction: 'ASC' | 'DESC' | null) => void;
  onClearFilters?: () => void;
  validSelectedRowIds: ReadonlySet<Id>;
  onScrollToRowIndex: (index: number) => void;
  onToggleSelectRow: (rowId: Id, shiftKey: boolean) => void;
  onToggleSelectAll: () => void;
  onToggleCollapse: (rowId: Id) => void;
  onIndentRows: () => void;
  onOutdentRows: () => void;
  onReorderRow: (ops: SheetOp[]) => void;
  onInsertRowAbove: (rowId: Id) => void;
  onInsertRowBelow: (referenceRowId: Id | null) => void;
  onAddRow: () => void;
  onDuplicateRow: (rowId: Id) => void;
  onDeleteRow: (rowId: Id) => void;
  onResizeColumn: (columnId: Id, width: number) => void;
  onReorderColumn: (activeColId: Id, overColId: Id) => void;
  onInsertColumnLeft: (columnId: Id) => void;
  onInsertColumnRight: (columnId: Id) => void;
  onRenameColumn: (columnId: Id) => void;
  onChangeColumnType: (columnId: Id) => void;
  onFormatNumberColumn: (columnId: Id) => void;
  onEditSelectOptions: (columnId: Id) => void;
  onHideColumn: (columnId: Id) => void;
  onDeleteColumn: (columnId: Id) => void;
  onAddColumn: () => void;
  onOpenRowDetails: (rowId: Id) => void;
  paneWidth?: number;
  gridFocusRef?: RefObject<(() => void) | null>;
}

export function GridView({
  doc,
  result,
  visibleRows,
  virtualItems,
  totalSize,
  hasActiveFilter,
  isHierarchyLocked,
  rowAlertsByRowId,
  rowFormattingByRowId,
  sortSpecs,
  onHeaderSortClick,
  onSetColumnSort,
  onClearFilters,
  validSelectedRowIds,
  onScrollToRowIndex,
  onToggleSelectRow,
  onToggleSelectAll,
  onToggleCollapse,
  onIndentRows,
  onOutdentRows,
  onReorderRow,
  onInsertRowAbove,
  onInsertRowBelow,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onResizeColumn,
  onReorderColumn,
  onInsertColumnLeft,
  onInsertColumnRight,
  onRenameColumn,
  onChangeColumnType,
  onFormatNumberColumn,
  onEditSelectOptions,
  onHideColumn,
  onDeleteColumn,
  onAddColumn,
  onOpenRowDetails,
  paneWidth,
  gridFocusRef,
}: GridViewProps) {
  const gridPaneRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const headerViewportRef = useRef<HTMLDivElement>(null);
  const bodyViewportRef = useRef<HTMLDivElement>(null);
  const virtualListRef = useRef<HTMLDivElement>(null);
  const hScrollbarRef = useRef<HTMLDivElement>(null);

  const activeCell = useUiStore((s) => s.activeCell);
  const editingCell = useUiStore((s) => s.editingCell);
  const setActiveCell = useUiStore((s) => s.setActiveCell);
  const startEditing = useUiStore((s) => s.startEditing);
  const stopEditing = useUiStore((s) => s.stopEditing);
  const dispatch = useSheetStore((s) => s.dispatch);

  const [lastSheetId, setLastSheetId] = useState(doc.sheet.id);
  const [isScrolledX, setIsScrolledX] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<RowContextMenuAnchor | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveRowDrag | null>(null);
  const [dropTarget, setDropTarget] = useState<RowDropTargetResolution | null>(null);
  const [resizePreview, setResizePreview] = useState<{ columnId: Id; width: number } | null>(null);

  const activeDragRef = useRef<ActiveRowDrag | null>(null);
  const dropTargetRef = useRef<RowDropTargetResolution | null>(null);
  const resizeSessionRef = useRef<{
    cleanup: () => void;
  } | null>(null);
  const onResizeColumnRef = useRef(onResizeColumn);

  useEffect(() => {
    onResizeColumnRef.current = onResizeColumn;
  }, [onResizeColumn]);

  if (doc.sheet.id !== lastSheetId) {
    setLastSheetId(doc.sheet.id);
    setIsScrolledX(false);
    setMenuAnchor(null);
    setActiveDrag(null);
    setDropTarget(null);
    setResizePreview(null);
  }

  useEffect(() => {
    return () => {
      resizeSessionRef.current?.cleanup();
      resizeSessionRef.current = null;
    };
  }, [doc.sheet.id]);

  useEffect(() => {
    activeDragRef.current = activeDrag;
    dropTargetRef.current = dropTarget;
  }, [activeDrag, dropTarget]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (hScrollbarRef.current) hScrollbarRef.current.scrollLeft = 0;
    if (headerViewportRef.current) headerViewportRef.current.scrollLeft = 0;
    if (bodyViewportRef.current) bodyViewportRef.current.scrollLeft = 0;
  }, [doc.sheet.id]);

  const orderedColumns = useMemo(
    () => getOrderedVisibleColumns(doc.columns, doc.viewConfig.primaryColId),
    [doc.columns, doc.viewConfig.primaryColId],
  );

  const displayColumns = useMemo(() => {
    if (resizePreview === null) {
      return orderedColumns;
    }
    let changed = false;
    const next = orderedColumns.map((col) => {
      if (col.id !== resizePreview.columnId || col.width === resizePreview.width) {
        return col;
      }
      changed = true;
      return { ...col, width: resizePreview.width };
    });
    return changed ? next : orderedColumns;
  }, [orderedColumns, resizePreview]);

  const totalContentWidth = useMemo(
    () => getGridContentWidth(displayColumns, GUTTER_WIDTH, ADD_COLUMN_WIDTH),
    [displayColumns],
  );

  // Re-sync viewport scrollLeft and sticky shadow when columns shrink/hide/delete or split pane resizes.
  useEffect(() => {
    const proxy = hScrollbarRef.current;
    const left = proxy?.scrollLeft ?? 0;
    if (headerViewportRef.current) {
      headerViewportRef.current.scrollLeft = left;
    }
    if (bodyViewportRef.current) {
      bodyViewportRef.current.scrollLeft = left;
    }
    const scrolled = left > 0;
    setIsScrolledX((prev) => (prev === scrolled ? prev : scrolled));
  }, [totalContentWidth, paneWidth]);

  const columnDefs = useMemo<ColumnDef<VisibleRow>[]>(
    () =>
      displayColumns.map((col) => ({
        id: col.id,
        header: col.name,
        size: col.width,
        minSize: 48,
        maxSize: 1200,
        meta: {
          column: col,
          isPrimary: col.id === doc.viewConfig.primaryColId,
        } satisfies GridColumnMeta,
      })),
    [displayColumns, doc.viewConfig.primaryColId],
  );

  // TanStack Table v8 is used solely for column metadata/headers; row virtualization uses BodyScroller.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: EMPTY_VISIBLE_ROWS,
    columns: columnDefs,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.rowId,
  });

  const rowsById = useMemo(() => {
    const map = new Map<Id, Row>();
    for (const row of doc.rows) {
      map.set(row.id, row);
    }
    return map;
  }, [doc.rows]);

  const childCountByRowId = useMemo(() => buildChildCountMap(doc.rows), [doc.rows]);

  const displayNumberByRowId = useMemo(
    () => buildDisplayNumberMaps(doc, result).displayNumberByRowId,
    [doc, result],
  );

  const predecessorTextByRowId = useMemo(
    () => buildPredecessorTextMap(doc.dependencies, displayNumberByRowId),
    [doc.dependencies, displayNumberByRowId],
  );

  // Derive a canonical string key so parentReadOnlyColIds keeps object identity for React.memo.
  const parentReadOnlyKey = useMemo(() => {
    if (!result) {
      return '';
    }
    let sampleParentId: Id | null = null;
    for (const vr of visibleRows) {
      if (vr.isParent) {
        sampleParentId = vr.rowId;
        break;
      }
    }
    if (sampleParentId === null) {
      return '';
    }
    return [...getReadOnlyColumnIds(sampleParentId, doc, result)].sort().join('\0');
  }, [doc, result, visibleRows]);

  const parentReadOnlyColIds = useMemo<ReadonlySet<Id>>(
    () => (parentReadOnlyKey === '' ? EMPTY_READ_ONLY_SET : new Set(parentReadOnlyKey.split('\0'))),
    [parentReadOnlyKey],
  );

  const visibleRowById = useMemo(() => {
    const map = new Map<Id, VisibleRow>();
    for (const vr of visibleRows) {
      map.set(vr.rowId, vr);
    }
    return map;
  }, [visibleRows]);

  const visibleRowIdsKey = useMemo(
    () => visibleRows.map((vr) => vr.rowId).join('\0'),
    [visibleRows],
  );
  const visibleRowIds = useMemo(
    () => (visibleRowIdsKey.length === 0 ? EMPTY_ROW_IDS : visibleRowIdsKey.split('\0')),
    [visibleRowIdsKey],
  );

  const draggedSubtreeIds = useMemo<ReadonlySet<Id>>(() => {
    if (activeDrag === null) {
      return EMPTY_ID_SET;
    }
    return collectSubtreeRowIds(buildDocumentTree(doc.rows), [activeDrag.rowId]);
  }, [activeDrag, doc.rows]);

  const dragOverlayInfo = useMemo(() => {
    if (activeDrag === null) {
      return null;
    }
    const row = rowsById.get(activeDrag.rowId);
    if (!row) {
      return null;
    }
    const rawTitle = row.cells[doc.viewConfig.primaryColId];
    const title =
      typeof rawTitle === 'string' && rawTitle.trim().length > 0 ? rawTitle.trim() : 'Untitled row';
    return {
      displayNumber: displayNumberByRowId.get(activeDrag.rowId) ?? 0,
      title,
      descendantCount: Math.max(0, draggedSubtreeIds.size - 1),
    };
  }, [activeDrag, rowsById, doc.viewConfig.primaryColId, displayNumberByRowId, draggedSubtreeIds]);

  const columnOffsets = useMemo(() => {
    const offsets = new Map<Id, { left: number; width: number; isPrimary: boolean }>();
    let left = GUTTER_WIDTH;
    for (const col of displayColumns) {
      offsets.set(col.id, {
        left,
        width: col.width,
        isPrimary: col.id === doc.viewConfig.primaryColId,
      });
      left += col.width;
    }
    return offsets;
  }, [displayColumns, doc.viewConfig.primaryColId]);

  // Ref snapshot keeps cell callbacks referentially stable so React.memo skips untouched rows.
  const latestRef = useRef({
    doc,
    result,
    visibleRows,
    visibleRowById,
    rowsById,
    predecessorTextByRowId,
    orderedColumns,
    parentReadOnlyColIds,
    columnOffsets,
    primaryColId: doc.viewConfig.primaryColId,
    onScrollToRowIndex,
    dispatch,
    setActiveCell,
    startEditing,
    stopEditing,
    activeCell,
    onToggleSelectRow,
    onToggleCollapse,
    onReorderRow,
    onInsertRowBelow,
    onOpenRowDetails,
    onEditSelectOptions,
  });

  useEffect(() => {
    latestRef.current = {
      doc,
      result,
      visibleRows,
      visibleRowById,
      rowsById,
      predecessorTextByRowId,
      orderedColumns,
      parentReadOnlyColIds,
      columnOffsets,
      primaryColId: doc.viewConfig.primaryColId,
      onScrollToRowIndex,
      dispatch,
      setActiveCell,
      startEditing,
      stopEditing,
      activeCell,
      onToggleSelectRow,
      onToggleCollapse,
      onReorderRow,
      onInsertRowBelow,
      onOpenRowDetails,
      onEditSelectOptions,
    };
  }, [
    doc,
    result,
    visibleRows,
    visibleRowById,
    rowsById,
    predecessorTextByRowId,
    orderedColumns,
    parentReadOnlyColIds,
    columnOffsets,
    onScrollToRowIndex,
    dispatch,
    setActiveCell,
    startEditing,
    stopEditing,
    activeCell,
    onToggleSelectRow,
    onToggleCollapse,
    onReorderRow,
    onInsertRowBelow,
    onOpenRowDetails,
    onEditSelectOptions,
  ]);

  const restoreGridFocus = useCallback(() => {
    gridRef.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      gridRef.current?.focus({ preventScroll: true });
    });
  }, []);

  useEffect(() => {
    if (!gridFocusRef) {
      return;
    }
    gridFocusRef.current = restoreGridFocus;
    return () => {
      gridFocusRef.current = null;
    };
  }, [gridFocusRef, restoreGridFocus]);

  const scrollCellIntoView = useCallback((coords: CellCoords) => {
    const {
      visibleRows: curRows,
      columnOffsets: curOffsets,
      primaryColId: curPrimaryId,
      onScrollToRowIndex: scrollRow,
    } = latestRef.current;

    const rowIndex = curRows.findIndex((vr) => vr.rowId === coords.rowId);
    if (rowIndex >= 0) {
      scrollRow(rowIndex);
    }

    const proxy = hScrollbarRef.current;
    const colInfo = curOffsets.get(coords.columnId);
    if (!proxy || !colInfo) {
      return;
    }
    const primaryWidth = curOffsets.get(curPrimaryId)?.width ?? 0;
    const targetLeft = computeHorizontalScrollTarget({
      colLeft: colInfo.left,
      colWidth: colInfo.width,
      isPrimary: colInfo.isPrimary,
      viewportWidth: proxy.clientWidth,
      currentScrollLeft: proxy.scrollLeft,
      stickyLeftWidth: GUTTER_WIDTH + primaryWidth,
    });
    if (targetLeft !== proxy.scrollLeft) {
      proxy.scrollLeft = targetLeft;
    }
  }, []);

  const handleSelectCell = useCallback((rowId: Id, columnId: Id) => {
    latestRef.current.setActiveCell({ rowId, columnId });
  }, []);

  const handleStartEdit = useCallback((rowId: Id, columnId: Id) => {
    latestRef.current.startEditing(rowId, columnId);
  }, []);

  const handleToggleSelectRow = useCallback((rowId: Id, shiftKey: boolean) => {
    latestRef.current.onToggleSelectRow(rowId, shiftKey);
  }, []);

  const handleToggleCollapse = useCallback((rowId: Id) => {
    latestRef.current.onToggleCollapse(rowId);
  }, []);

  const handleOpenRowMenu = useCallback((rowId: Id, x: number, y: number) => {
    setMenuAnchor({ rowId, x, y });
  }, []);

  const handleCloseRowMenu = useCallback(() => {
    setMenuAnchor(null);
  }, []);

  const handleOpenRowDetails = useCallback((rowId: Id) => {
    latestRef.current.onOpenRowDetails(rowId);
  }, []);

  const handleEditSelectOptions = useCallback((columnId: Id) => {
    latestRef.current.stopEditing();
    latestRef.current.onEditSelectOptions(columnId);
  }, []);

  const handleGridFocus = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) {
      return;
    }
    const {
      activeCell: cur,
      visibleRows: curRows,
      orderedColumns: curCols,
      setActiveCell: setCell,
    } = latestRef.current;
    if (curRows.length === 0 || curCols.length === 0) {
      return;
    }
    if (cur === null || resolveCellPosition(cur, curRows, curCols) === null) {
      setCell({ rowId: curRows[0]!.rowId, columnId: curCols[0]!.id });
    }
  }, []);

  const handleInsertRowBelowShortcut = useCallback(() => {
    latestRef.current.onInsertRowBelow(latestRef.current.activeCell?.rowId ?? null);
  }, []);

  const handleStartResizeColumn = useCallback(
    (columnId: Id, startWidth: number, startClientX: number) => {
      resizeSessionRef.current?.cleanup();
      latestRef.current.stopEditing();

      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      let latestWidth = clampColumnWidth(startWidth);
      let cleaned = false;

      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown, true);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        resizeSessionRef.current = null;
      };

      const onPointerMove = (event: PointerEvent) => {
        const nextWidth = clampColumnWidth(startWidth + (event.clientX - startClientX));
        if (nextWidth !== latestWidth) {
          latestWidth = nextWidth;
          setResizePreview({ columnId, width: nextWidth });
        }
      };

      const onPointerUp = () => {
        cleanup();
        setResizePreview(null);
        if (latestWidth !== startWidth) {
          onResizeColumnRef.current(columnId, latestWidth);
        }
      };

      const onPointerCancel = () => {
        cleanup();
        setResizePreview(null);
      };

      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          cleanup();
          setResizePreview(null);
        }
      };

      resizeSessionRef.current = { cleanup };
      setResizePreview({ columnId, width: latestWidth });
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [],
  );

  const handleAutoFitColumn = useCallback((columnId: Id) => {
    resizeSessionRef.current?.cleanup();
    setResizePreview(null);
    const cur = latestRef.current;
    const column = cur.orderedColumns.find((col) => col.id === columnId);
    if (!column) {
      return;
    }
    const width = computeAutoFitColumnWidth({
      column,
      isPrimary: column.id === cur.primaryColId,
      visibleRows: cur.visibleRows,
      rowsById: cur.rowsById,
      result: cur.result,
      viewConfig: cur.doc.viewConfig,
      predecessorTextByRowId: cur.predecessorTextByRowId,
    });
    if (width !== column.width) {
      onResizeColumnRef.current(columnId, width);
    }
  }, []);

  const clearDragState = useCallback(() => {
    activeDragRef.current = null;
    dropTargetRef.current = null;
    setActiveDrag(null);
    setDropTarget(null);
  }, []);

  const evaluateDragTarget = useCallback(
    (deltaX: number, deltaY: number, overId: string | number | undefined): RowDropTargetResolution | null => {
      const currentDrag = activeDragRef.current;
      if (!currentDrag) {
        return null;
      }
      const { doc: curDoc, visibleRows: curVisibleRows } = latestRef.current;
      const activeIndex = curVisibleRows.findIndex((vr) => vr.rowId === currentDrag.rowId);
      const overIndex =
        overId !== undefined ? curVisibleRows.findIndex((vr) => vr.rowId === String(overId)) : -1;
      const liveListTop = virtualListRef.current?.getBoundingClientRect().top ?? null;
      const liveViewportWidth = bodyViewportRef.current?.clientWidth ?? 0;

      if (liveViewportWidth > 0 && liveViewportWidth !== currentDrag.viewportWidth) {
        const updatedDrag: ActiveRowDrag = { ...currentDrag, viewportWidth: liveViewportWidth };
        activeDragRef.current = updatedDrag;
        setActiveDrag(updatedDrag);
      }

      const pointerClientY =
        currentDrag.startClientY !== null ? currentDrag.startClientY + deltaY : null;
      const { gapIndex, desiredDepth } = computeDragDropGeometry({
        visibleRowCount: curVisibleRows.length,
        rowHeight: ROW_HEIGHT,
        indentPx: INDENT_PX,
        dragStartDepth: currentDrag.startDepth,
        deltaX,
        pointerClientY,
        listTop: liveListTop,
        activeIndex,
        overIndex,
      });

      const resolution = resolveRowDropTarget({
        doc: curDoc,
        visibleRows: curVisibleRows,
        draggedRowId: currentDrag.rowId,
        gapIndex,
        desiredDepth,
      });

      const prev = dropTargetRef.current;
      if (
        !prev ||
        prev.gapIndex !== resolution.gapIndex ||
        prev.targetDepth !== resolution.targetDepth ||
        prev.status !== resolution.status
      ) {
        dropTargetRef.current = resolution;
        setDropTarget(resolution);
      }
      return resolution;
    },
    [],
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      if (isHierarchyLocked) {
        return;
      }
      const rowId = String(event.active.id);
      const startRow = latestRef.current.visibleRowById.get(rowId);
      if (!startRow) {
        return;
      }
      latestRef.current.stopEditing();
      const nextDrag: ActiveRowDrag = {
        rowId,
        startDepth: startRow.depth,
        startClientY: extractActivatorClientY(event.activatorEvent),
        viewportWidth: bodyViewportRef.current?.clientWidth ?? 0,
      };
      activeDragRef.current = nextDrag;
      dropTargetRef.current = null;
      setActiveDrag(nextDrag);
      setDropTarget(null);
    },
    [isHierarchyLocked],
  );

  const handleDragMove = useCallback(
    (event: DragMoveEvent) => {
      evaluateDragTarget(event.delta.x, event.delta.y, event.over?.id);
    },
    [evaluateDragTarget],
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      evaluateDragTarget(event.delta.x, event.delta.y, event.over?.id);
    },
    [evaluateDragTarget],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const resolution = evaluateDragTarget(event.delta.x, event.delta.y, event.over?.id);
      clearDragState();
      if (!resolution) {
        return;
      }
      if (resolution.status === 'invalid') {
        toast.error(resolution.message);
        return;
      }
      if (resolution.status === 'valid') {
        latestRef.current.onReorderRow(resolution.ops);
      }
    },
    [clearDragState, evaluateDragTarget],
  );

  const handleCommitCell = useCallback(
    (
      rowId: Id,
      columnId: Id,
      nextValue: CellValue | undefined,
      options?: CellCommitOptions,
    ): CellCommitResult => {
      const {
        doc: curDoc,
        result: curResult,
        visibleRows: curVisibleRows,
        visibleRowById: curRowById,
        orderedColumns: curCols,
        parentReadOnlyColIds: curReadOnly,
        dispatch: curDispatch,
        setActiveCell: curSetActive,
        stopEditing: curStopEditing,
      } = latestRef.current;

      const vr = curRowById.get(rowId);
      const isReadOnly = vr?.isParent === true && curReadOnly.has(columnId);
      const trigger = options?.trigger ?? 'keyboard';
      const moveAfter = options?.moveAfter ?? null;
      const column = curDoc.columns.find((col) => col.id === columnId);

      const outcome =
        column?.type === 'PREDECESSOR'
          ? commitPredecessorEdit({
              doc: curDoc,
              result: curResult,
              rowId,
              columnId,
              rawText:
                nextValue === undefined
                  ? ''
                  : typeof nextValue === 'string'
                    ? nextValue
                    : String(nextValue),
              isReadOnly,
              dispatch: curDispatch,
            })
          : commitCellEdit({
              doc: curDoc,
              rowId,
              columnId,
              nextValue,
              isReadOnly,
              dispatch: curDispatch,
              notifyError: trigger === 'blur',
            });

      if (!outcome.ok) {
        if (column?.type === 'PREDECESSOR' && trigger !== 'keyboard') {
          toast.error(outcome.message);
        }
        return { ok: false, message: outcome.message };
      }

      const currentEditing = useUiStore.getState().editingCell;
      if (currentEditing?.rowId === rowId && currentEditing.columnId === columnId) {
        curStopEditing();
      }

      if (moveAfter !== null) {
        const nextCell = moveCell({ rowId, columnId }, moveAfter, curVisibleRows, curCols);
        if (nextCell) {
          curSetActive(nextCell);
          scrollCellIntoView(nextCell);
        }
      }

      if (trigger === 'keyboard') {
        restoreGridFocus();
      }

      return { ok: true, skipped: outcome.skipped };
    },
    [restoreGridFocus, scrollCellIntoView],
  );

  const handleCancelEdit = useCallback(
    (options?: { restoreFocus?: boolean }) => {
      latestRef.current.stopEditing();
      if (options?.restoreFocus !== false) {
        restoreGridFocus();
      }
    },
    [restoreGridFocus],
  );

  const handleGridKeyDown = useGridKeyboard({
    activeCell,
    editingCell,
    visibleRows,
    orderedColumns,
    rowsById,
    parentReadOnlyColIds,
    setActiveCell,
    startEditing,
    scrollCellIntoView,
    isDragging: activeDrag !== null,
    isHierarchyLocked,
    onIndentRows,
    onOutdentRows,
    onInsertRowBelow: handleInsertRowBelowShortcut,
    onOpenRowDetails: handleOpenRowDetails,
    onCommitCell: handleCommitCell,
  });

  const { allSelected, someSelected } = useMemo(() => {
    if (visibleRows.length === 0) {
      return { allSelected: false, someSelected: false };
    }
    let count = 0;
    for (const vr of visibleRows) {
      if (validSelectedRowIds.has(vr.rowId)) {
        count += 1;
      }
    }
    return {
      allSelected: count === visibleRows.length,
      someSelected: count > 0 && count < visibleRows.length,
    };
  }, [visibleRows, validSelectedRowIds]);

  const handleProxyScroll = useCallback(() => {
    const proxy = hScrollbarRef.current;
    if (!proxy) {
      return;
    }
    const left = proxy.scrollLeft;
    if (headerViewportRef.current) {
      headerViewportRef.current.scrollLeft = left;
    }
    if (bodyViewportRef.current) {
      bodyViewportRef.current.scrollLeft = left;
    }
    const scrolled = left > 0;
    setIsScrolledX((prev) => (prev === scrolled ? prev : scrolled));
  }, []);

  useEffect(() => {
    const pane = gridPaneRef.current;
    if (!pane) {
      return;
    }

    const onWheel = (event: WheelEvent): void => {
      const proxy = hScrollbarRef.current;
      if (!proxy) {
        return;
      }
      const maxScrollLeft = proxy.scrollWidth - proxy.clientWidth;
      if (maxScrollLeft <= 0) {
        return;
      }
      const hasHorizontalDelta = Math.abs(event.deltaX) > 0;
      const isShiftWheel = event.shiftKey && Math.abs(event.deltaY) > 0;
      if (!hasHorizontalDelta && !isShiftWheel) {
        return;
      }

      const delta = hasHorizontalDelta ? event.deltaX : event.deltaY;
      const next = Math.min(maxScrollLeft, Math.max(0, proxy.scrollLeft + delta));
      if (next !== proxy.scrollLeft || isShiftWheel) {
        proxy.scrollLeft = next;
        event.preventDefault();
      }
    };

    pane.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      pane.removeEventListener('wheel', onWheel);
    };
  }, []);

  const blankSheetPlaceholderRowId =
    !hasActiveFilter &&
    doc.rows.length === 1 &&
    Object.keys(doc.rows[0]!.cells).length === 0
      ? doc.rows[0]!.id
      : null;

  return (
    <div ref={gridPaneRef} className="flex min-h-full min-w-0 flex-1 flex-col">
      <div
        ref={gridRef}
        role="grid"
        tabIndex={0}
        aria-label={doc.sheet.name}
        aria-rowcount={visibleRows.length + 1}
        aria-colcount={orderedColumns.length + 2}
        onFocus={handleGridFocus}
        onKeyDown={handleGridKeyDown}
        className="flex flex-col outline-none"
      >
        <GridHeader
          sheetId={doc.sheet.id}
          table={table}
          headerViewportRef={headerViewportRef}
          totalContentWidth={totalContentWidth}
          isScrolledX={isScrolledX}
          allSelected={allSelected}
          someSelected={someSelected}
          hasRows={visibleRows.length > 0}
          isResizing={resizePreview !== null}
          resizingColumnId={resizePreview?.columnId ?? null}
          sortSpecs={sortSpecs}
          onHeaderSortClick={onHeaderSortClick}
          onSetColumnSort={onSetColumnSort}
          onToggleSelectAll={onToggleSelectAll}
          onStartResizeColumn={handleStartResizeColumn}
          onKeyboardResizeColumn={onResizeColumn}
          onAutoFitColumn={handleAutoFitColumn}
          onReorderColumn={onReorderColumn}
          onInsertColumnLeft={onInsertColumnLeft}
          onInsertColumnRight={onInsertColumnRight}
          onRenameColumn={onRenameColumn}
          onChangeColumnType={onChangeColumnType}
          onFormatNumberColumn={onFormatNumberColumn}
          onEditSelectOptions={onEditSelectOptions}
          onHideColumn={onHideColumn}
          onDeleteColumn={onDeleteColumn}
          onAddColumn={onAddColumn}
        />

        {visibleRows.length > 0 ? (
          <div
            ref={bodyViewportRef}
            role="rowgroup"
            className="relative overflow-x-hidden overflow-y-hidden"
          >
            <DndContext
              id={`sheet-grid-dnd-${doc.sheet.id}`}
              sensors={sensors}
              collisionDetection={closestCenter}
              autoScroll={{ threshold: { x: 0, y: 0.15 } }}
              onDragStart={handleDragStart}
              onDragMove={handleDragMove}
              onDragOver={handleDragOver}
              onDragEnd={handleDragEnd}
              onDragCancel={clearDragState}
            >
              <SortableContext items={visibleRowIds} strategy={verticalListSortingStrategy}>
                {/* Keep virtual rows strictly at index * ROW_HEIGHT; footer sits below role="grid". */}
                <div
                  ref={virtualListRef}
                  className="relative"
                  style={{ width: totalContentWidth, minWidth: '100%', height: totalSize }}
                >
                  {virtualItems.map((virtualItem) => {
                    const visibleRow = visibleRows[virtualItem.index];
                    if (!visibleRow) {
                      return null;
                    }
                    const row = rowsById.get(visibleRow.rowId);
                    if (!row) {
                      return null;
                    }

                    const isRowActive = activeCell?.rowId === visibleRow.rowId;
                    const isRowEditing = editingCell?.rowId === visibleRow.rowId;

                    return (
                      <GridRow
                        key={visibleRow.rowId}
                        row={row}
                        depth={visibleRow.depth}
                        isParent={visibleRow.isParent}
                        isContext={visibleRow.isContext}
                        displayNumber={visibleRow.displayNumber}
                        childCount={childCountByRowId.get(visibleRow.rowId) ?? 0}
                        predecessorText={predecessorTextByRowId.get(visibleRow.rowId) ?? ''}
                        virtualIndex={virtualItem.index}
                        virtualStart={virtualItem.start}
                        totalContentWidth={totalContentWidth}
                        columns={displayColumns}
                        primaryColId={doc.viewConfig.primaryColId}
                        endDateColId={doc.viewConfig.endDateColId}
                        rowAlert={rowAlertsByRowId?.get(visibleRow.rowId) ?? null}
                        rowFormatting={rowFormattingByRowId?.get(visibleRow.rowId) ?? null}
                        readOnlyColIds={
                          visibleRow.isParent ? parentReadOnlyColIds : EMPTY_READ_ONLY_SET
                        }
                        isScrolledX={isScrolledX}
                        isSelected={validSelectedRowIds.has(visibleRow.rowId)}
                        isCollapseDisabled={hasActiveFilter}
                        isDragDisabled={isHierarchyLocked}
                        isInDraggedSubtree={draggedSubtreeIds.has(visibleRow.rowId)}
                        activeColumnId={isRowActive ? activeCell.columnId : null}
                        editingColumnId={isRowEditing ? editingCell.columnId : null}
                        editingInitialInput={isRowEditing ? editingCell.initialInput : undefined}
                        emptyPrimaryPlaceholder={
                          visibleRow.rowId === blankSheetPlaceholderRowId
                            ? 'Type a task name…'
                            : undefined
                        }
                        onSelectCell={handleSelectCell}
                        onStartEdit={handleStartEdit}
                        onCommitCell={handleCommitCell}
                        onCancelEdit={handleCancelEdit}
                        onEditSelectOptions={handleEditSelectOptions}
                        onToggleSelectRow={handleToggleSelectRow}
                        onToggleCollapse={handleToggleCollapse}
                        onOpenRowMenu={handleOpenRowMenu}
                        onOpenRowDetails={handleOpenRowDetails}
                      />
                    );
                  })}

                  {activeDrag !== null && dropTarget !== null && dropTarget.status !== 'noop' ? (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none"
                      style={{
                        position: 'absolute',
                        top: Math.max(
                          0,
                          Math.min(
                            Math.max(0, totalSize - 2),
                            dropTarget.gapIndex * ROW_HEIGHT - 1,
                          ),
                        ),
                        left: 0,
                        width: totalContentWidth,
                        minWidth: '100%',
                        height: 2,
                        zIndex: 40,
                      }}
                    >
                      <div
                        className="sticky left-0 flex h-0.5 items-center"
                        style={{
                          width:
                            activeDrag.viewportWidth > 0 &&
                            activeDrag.viewportWidth < totalContentWidth
                              ? activeDrag.viewportWidth
                              : '100%',
                          paddingLeft:
                            activeDrag.viewportWidth > 0
                              ? Math.min(
                                  GUTTER_WIDTH + 8 + dropTarget.targetDepth * INDENT_PX,
                                  Math.max(GUTTER_WIDTH + 8, activeDrag.viewportWidth - 48),
                                )
                              : GUTTER_WIDTH + 8 + dropTarget.targetDepth * INDENT_PX,
                        }}
                      >
                        <span
                          className={cn(
                            '-ml-1 size-2 shrink-0 rounded-full',
                            dropTarget.status === 'invalid' ? 'bg-destructive' : 'bg-primary',
                          )}
                        />
                        {dropTarget.status === 'invalid' ? (
                          <>
                            <span className="bg-destructive text-destructive-foreground mx-1.5 shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap shadow-sm">
                              Cannot move into own subtask
                            </span>
                            <span className="bg-destructive h-0.5 flex-1" />
                          </>
                        ) : (
                          <span className="bg-primary h-0.5 flex-1" />
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              </SortableContext>

              <DragOverlay dropAnimation={null}>
                {dragOverlayInfo ? (
                  <div className="bg-background border-primary/50 pointer-events-none flex max-w-80 items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm shadow-lg">
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                      {dragOverlayInfo.displayNumber}
                    </span>
                    <span className="truncate font-medium">{dragOverlayInfo.title}</span>
                    {dragOverlayInfo.descendantCount > 0 ? (
                      <span className="bg-muted text-muted-foreground shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-none tabular-nums">
                        +{dragOverlayInfo.descendantCount}{' '}
                        {dragOverlayInfo.descendantCount === 1 ? 'subtask' : 'subtasks'}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>
          </div>
        ) : null}
      </div>

      {/* Rendered outside role="grid" so ARIA grid strictly contains only rowgroup/row children. */}
      {visibleRows.length === 0 ? (
        <div className="text-muted-foreground flex min-h-40 flex-1 flex-col items-center justify-center gap-2 text-sm">
          <span>{hasActiveFilter ? 'No matching rows.' : 'No rows in this sheet.'}</span>
          {hasActiveFilter && onClearFilters ? (
            <Button variant="outline" size="sm" onClick={onClearFilters}>
              Clear filters
            </Button>
          ) : !hasActiveFilter ? (
            <Button variant="outline" size="sm" onClick={onAddRow}>
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Add row</span>
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          {!hasActiveFilter ? (
            <div
              className="border-border/70 flex shrink-0 items-center border-b px-2"
              style={{ height: ROW_HEIGHT }}
            >
              <button
                type="button"
                onClick={onAddRow}
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex items-center gap-1.5 rounded px-1.5 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Add row</span>
              </button>
            </div>
          ) : null}
          <div className="min-h-0 flex-1" aria-hidden="true" />
        </>
      )}

      <RowContextMenu
        anchor={menuAnchor}
        onClose={handleCloseRowMenu}
        onOpenDetails={handleOpenRowDetails}
        onInsertAbove={onInsertRowAbove}
        onInsertBelow={(rowId) => onInsertRowBelow(rowId)}
        onDuplicate={onDuplicateRow}
        onDelete={onDeleteRow}
      />

      <div
        aria-hidden="true"
        className="border-border bg-background sticky bottom-0 z-20 shrink-0 border-t"
      >
        <div
          ref={hScrollbarRef}
          onScroll={handleProxyScroll}
          className="w-full overflow-x-auto overflow-y-hidden"
          style={{ height: H_SCROLLBAR_HEIGHT }}
        >
          <div style={{ width: totalContentWidth, height: 1 }} />
        </div>
      </div>
    </div>
  );
}
