'use client';

import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { CriticalPathResult, EngineResult, IsoDate } from '@/engine';
import type { GanttDragPreview, GanttScheduleDragMode } from '@/components/gantt/gantt-drag-math';
import { GanttView } from '@/components/gantt/gantt-view';
import { clampGridPaneWidth } from '@/components/gantt/timeline';
import { GridView } from '@/components/grid/grid-view';
import type { RowAlert } from '@/lib/sheet/alerts';
import type { SortSpec } from '@/lib/sheet/conditions';
import type { ResolvedRowFormatting } from '@/lib/sheet/formatting';
import type { SheetOp } from '@/lib/sheet/ops';
import type { Id, SheetBundle } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import {
  H_SCROLLBAR_HEIGHT,
  HEADER_HEIGHT,
  MIN_GANTT_PANE_WIDTH,
  OVERSCAN,
  ROW_HEIGHT,
  SPLITTER_WIDTH,
} from './layout-constants';
import { SplitPaneSplitter } from './split-pane-splitter';

export interface SheetSplitBodyProps {
  doc: SheetBundle;
  result: EngineResult | null;
  visibleRows: readonly VisibleRow[];
  isGanttSplit: boolean;
  today: IsoDate;
  hasActiveFilter: boolean;
  isHierarchyLocked: boolean;
  rowAlertsByRowId: ReadonlyMap<Id, RowAlert>;
  rowFormattingByRowId: ReadonlyMap<Id, ResolvedRowFormatting>;
  sortSpecs: readonly SortSpec[];
  validSelectedRowIds: ReadonlySet<Id>;
  activeRowId: Id | null;
  criticalPathResult: CriticalPathResult | null;
  gridPaneWidth: number;
  pendingScrollRowIdRef: RefObject<Id | null>;
  gridFocusRef: RefObject<(() => void) | null>;
  ganttScrollToTodayRef: RefObject<(() => void) | null>;
  onHeaderSortClick: (columnId: Id, multiKey: boolean) => void;
  onSetColumnSort: (columnId: Id, direction: 'ASC' | 'DESC' | null) => void;
  onClearFilters: () => void;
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
  onSelectGanttRow: (rowId: Id) => void;
  onCommitGanttSchedule: (
    rowId: Id,
    preview: GanttDragPreview,
    mode: GanttScheduleDragMode,
  ) => void;
  onCommitGanttConnect: (predecessorRowId: Id, successorRowId: Id) => void;
  onDeleteGanttDependency: (dependencyId: Id) => void;
  onCommitGridPaneWidth: (width: number) => void;
}

/**
 * Isolates BodyScroller and useVirtualizer from SheetView so vertical scrolling
 * never re-renders the toolbar, filter bar, bulk bar, dialogs, or drawer.
 */
export function SheetSplitBody({
  doc,
  result,
  visibleRows,
  isGanttSplit,
  today,
  hasActiveFilter,
  isHierarchyLocked,
  rowAlertsByRowId,
  rowFormattingByRowId,
  sortSpecs,
  validSelectedRowIds,
  activeRowId,
  criticalPathResult,
  gridPaneWidth,
  pendingScrollRowIdRef,
  gridFocusRef,
  ganttScrollToTodayRef,
  onHeaderSortClick,
  onSetColumnSort,
  onClearFilters,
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
  onSelectGanttRow,
  onCommitGanttSchedule,
  onCommitGanttConnect,
  onDeleteGanttDependency,
  onCommitGridPaneWidth,
}: SheetSplitBodyProps) {
  const bodyScrollerRef = useRef<HTMLDivElement>(null);
  const [bodyContainerWidth, setBodyContainerWidth] = useState(0);
  const [splitterPreview, setSplitterPreview] = useState<{
    sheetId: Id;
    width: number;
  } | null>(null);

  const sheetId = doc.sheet.id;

  useEffect(() => {
    if (bodyScrollerRef.current) {
      bodyScrollerRef.current.scrollTop = 0;
    }
  }, [sheetId]);

  useEffect(() => {
    const el = bodyScrollerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const updateWidth = () => {
      const next = Math.round(el.clientWidth);
      setBodyContainerWidth((prev) => (prev === next ? prev : next));
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [sheetId]);

  // Single vertical virtualizer shared by Grid and Gantt inside BodyScroller.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: visibleRows.length,
    getScrollElement: () => bodyScrollerRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
    scrollPaddingStart: HEADER_HEIGHT,
    scrollPaddingEnd: H_SCROLLBAR_HEIGHT,
  });

  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();

  const handleScrollToRowIndex = useCallback(
    (index: number) => {
      virtualizer.scrollToIndex(index, { align: 'auto' });
    },
    [virtualizer],
  );

  useEffect(() => {
    const targetRowId = pendingScrollRowIdRef.current;
    if (targetRowId === null) {
      return;
    }
    const idx = visibleRows.findIndex((vr) => vr.rowId === targetRowId);
    if (idx >= 0) {
      pendingScrollRowIdRef.current = null;
      handleScrollToRowIndex(idx);
    }
  }, [visibleRows, handleScrollToRowIndex, pendingScrollRowIdRef]);

  const handleGetBodyScrollTop = useCallback(() => bodyScrollerRef.current?.scrollTop ?? 0, []);

  const handlePreviewWidth = useCallback(
    (width: number | null) => {
      setSplitterPreview(width === null ? null : { sheetId, width });
    },
    [sheetId],
  );

  const activePreviewWidth =
    splitterPreview !== null && splitterPreview.sheetId === sheetId ? splitterPreview.width : null;

  const effectiveGridWidth = isGanttSplit
    ? clampGridPaneWidth(activePreviewWidth ?? gridPaneWidth, bodyContainerWidth)
    : undefined;

  return (
    <div
      ref={bodyScrollerRef}
      className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
    >
      <div className="flex min-h-full w-full items-stretch">
        {/* Keep Grid wrapper free of overflow-hidden so sticky header/scrollbar attach to BodyScroller. */}
        <div
          className={
            isGanttSplit
              ? 'flex min-h-full min-w-0 shrink-0 flex-col'
              : 'flex min-h-full min-w-0 flex-1 flex-col'
          }
          style={
            isGanttSplit
              ? {
                  width: effectiveGridWidth,
                  ...(bodyContainerWidth === 0
                    ? { maxWidth: `calc(100% - ${MIN_GANTT_PANE_WIDTH + SPLITTER_WIDTH}px)` }
                    : undefined),
                }
              : undefined
          }
        >
          <GridView
            doc={doc}
            result={result}
            visibleRows={visibleRows}
            virtualItems={virtualItems}
            totalSize={totalSize}
            hasActiveFilter={hasActiveFilter}
            isHierarchyLocked={isHierarchyLocked}
            rowAlertsByRowId={rowAlertsByRowId}
            rowFormattingByRowId={rowFormattingByRowId}
            sortSpecs={sortSpecs}
            onHeaderSortClick={onHeaderSortClick}
            onSetColumnSort={onSetColumnSort}
            onClearFilters={onClearFilters}
            validSelectedRowIds={validSelectedRowIds}
            onScrollToRowIndex={handleScrollToRowIndex}
            onToggleSelectRow={onToggleSelectRow}
            onToggleSelectAll={onToggleSelectAll}
            onToggleCollapse={onToggleCollapse}
            onIndentRows={onIndentRows}
            onOutdentRows={onOutdentRows}
            onReorderRow={onReorderRow}
            onInsertRowAbove={onInsertRowAbove}
            onInsertRowBelow={onInsertRowBelow}
            onAddRow={onAddRow}
            onDuplicateRow={onDuplicateRow}
            onDeleteRow={onDeleteRow}
            onResizeColumn={onResizeColumn}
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
            onOpenRowDetails={onOpenRowDetails}
            paneWidth={effectiveGridWidth}
            gridFocusRef={gridFocusRef}
          />
        </div>

        {isGanttSplit && effectiveGridWidth !== undefined ? (
          <>
            <SplitPaneSplitter
              width={effectiveGridWidth}
              containerWidth={bodyContainerWidth}
              onPreviewWidth={handlePreviewWidth}
              onCommitWidth={onCommitGridPaneWidth}
            />
            <GanttView
              doc={doc}
              result={result}
              visibleRows={visibleRows}
              virtualItems={virtualItems}
              totalSize={totalSize}
              today={today}
              hasActiveFilter={hasActiveFilter}
              containerWidth={bodyContainerWidth}
              scrollToTodayRef={ganttScrollToTodayRef}
              selectedRowIds={validSelectedRowIds}
              activeRowId={activeRowId}
              criticalRowIds={criticalPathResult?.criticalRowIds}
              criticalDependencyIds={criticalPathResult?.criticalDependencyIds}
              totalFloatByRowId={criticalPathResult?.totalFloat}
              alertByRowId={rowAlertsByRowId}
              onSelectRow={onSelectGanttRow}
              onOpenRowDetails={onOpenRowDetails}
              getBodyScrollTop={handleGetBodyScrollTop}
              onCommitSchedule={onCommitGanttSchedule}
              onCommitConnect={onCommitGanttConnect}
              onDeleteDependency={onDeleteGanttDependency}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}
