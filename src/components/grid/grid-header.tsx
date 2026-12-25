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
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import type { Header, Table } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  clampColumnWidth,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
} from '@/lib/sheet/column-ops';
import type { SortSpec } from '@/lib/sheet/conditions';
import { getColumnSortState } from '@/lib/sheet/filter-ops';
import type { Column, Id } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import { cn } from '@/lib/utils';
import { ADD_COLUMN_WIDTH, GUTTER_WIDTH, HEADER_HEIGHT } from '../sheet/layout-constants';
import { ColumnMenu } from './column-menu';

export interface GridColumnMeta {
  column: Column;
  isPrimary: boolean;
}

interface ColumnHeaderCellActions {
  isResizing: boolean;
  resizingColumnId: Id | null;
  sortSpecs: readonly SortSpec[];
  shouldSuppressSortClick: () => boolean;
  onHeaderSortClick: (columnId: Id, multiKey: boolean) => void;
  onSetColumnSort: (columnId: Id, direction: 'ASC' | 'DESC' | null) => void;
  onStartResizeColumn: (columnId: Id, startWidth: number, startClientX: number) => void;
  onKeyboardResizeColumn: (columnId: Id, width: number) => void;
  onAutoFitColumn: (columnId: Id) => void;
  onInsertColumnLeft: (columnId: Id) => void;
  onInsertColumnRight: (columnId: Id) => void;
  onRenameColumn: (columnId: Id) => void;
  onChangeColumnType: (columnId: Id) => void;
  onFormatNumberColumn: (columnId: Id) => void;
  onEditSelectOptions: (columnId: Id) => void;
  onHideColumn: (columnId: Id) => void;
  onDeleteColumn: (columnId: Id) => void;
}

function SortIndicator({
  direction,
  priority,
  showPriority,
}: {
  direction: 'ASC' | 'DESC';
  priority: number;
  showPriority: boolean;
}) {
  return (
    <span
      className="text-primary ml-1 inline-flex shrink-0 items-center gap-0.5"
      aria-hidden="true"
    >
      {direction === 'ASC' ? (
        <ArrowUp className="size-3" />
      ) : (
        <ArrowDown className="size-3" />
      )}
      {showPriority ? (
        <span className="text-[10px] leading-none font-semibold tabular-nums">{priority}</span>
      ) : null}
    </span>
  );
}

function ResizeHandle({
  column,
  isResizingThis,
  onStartResize,
  onKeyboardResize,
  onAutoFit,
}: {
  column: Column;
  isResizingThis: boolean;
  onStartResize: (columnId: Id, startWidth: number, startClientX: number) => void;
  onKeyboardResize: (columnId: Id, width: number) => void;
  onAutoFit: (columnId: Id) => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize column ${column.name}`}
      aria-valuemin={MIN_COLUMN_WIDTH}
      aria-valuemax={MAX_COLUMN_WIDTH}
      aria-valuenow={column.width}
      title="Drag to resize · Double-click to auto-fit"
      tabIndex={0}
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.detail >= 2) {
          return;
        }
        onStartResize(column.id, column.width, event.clientX);
      }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onAutoFit(column.id);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? 4 : 16;
        const delta = event.key === 'ArrowRight' ? step : -step;
        onKeyboardResize(column.id, clampColumnWidth(column.width + delta));
      }}
      className="group/resize absolute top-0 right-0 z-20 flex h-full w-2 cursor-col-resize touch-none items-stretch justify-end focus-visible:outline-none"
    >
      <span
        aria-hidden="true"
        className={cn(
          'block h-full w-0.5 transition-colors',
          isResizingThis
            ? 'bg-primary'
            : 'group-hover/resize:bg-primary/70 group-focus-visible/resize:bg-primary bg-transparent',
        )}
      />
    </div>
  );
}

function SortableColumnHeader({
  column,
  colIndex,
  actions,
}: {
  column: Column;
  colIndex: number;
  actions: ColumnHeaderCellActions;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: column.id,
    disabled: actions.isResizing,
  });

  const sortState = getColumnSortState(actions.sortSpecs, column.id);
  const ariaSort =
    sortState === null ? 'none' : sortState.direction === 'ASC' ? 'ascending' : 'descending';
  const isRightAligned = column.type === 'NUMBER' || column.type === 'DURATION';
  const isCentered = column.type === 'CHECKBOX';

  return (
    <div
      ref={setNodeRef}
      role="columnheader"
      aria-colindex={colIndex}
      aria-sort={ariaSort}
      title={`${column.name} — click to sort (Shift+Click for multi-sort), drag to reorder`}
      className={cn(
        'group/col border-border bg-muted text-muted-foreground relative flex shrink-0 items-center gap-0.5 border-r pr-1 pl-2 text-xs font-medium select-none',
        isDragging && 'z-20 opacity-45',
      )}
      style={{
        width: column.width,
        ...(transform
          ? {
              transform: `translate3d(${Math.round(transform.x)}px, 0, 0)`,
              transition,
            }
          : undefined),
      }}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={`Sort or drag to reorder column ${column.name}`}
        onClick={(event) => {
          if (actions.isResizing || actions.shouldSuppressSortClick()) {
            return;
          }
          actions.onHeaderSortClick(column.id, event.shiftKey);
        }}
        className={cn(
          'hover:text-foreground focus-visible:ring-ring flex min-w-0 flex-1 cursor-pointer items-center truncate rounded py-1 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none active:cursor-grabbing',
          isRightAligned && 'justify-end text-right',
          isCentered && 'justify-center text-center',
          sortState !== null && 'text-foreground',
        )}
        {...attributes}
        {...listeners}
      >
        <span className="truncate">{column.name}</span>
        {sortState !== null ? (
          <SortIndicator
            direction={sortState.direction}
            priority={sortState.priority}
            showPriority={actions.sortSpecs.length > 1}
          />
        ) : null}
      </button>
      <ColumnMenu
        column={column}
        isPrimary={false}
        sortDirection={sortState?.direction ?? null}
        onSortAsc={(colId) => actions.onSetColumnSort(colId, 'ASC')}
        onSortDesc={(colId) => actions.onSetColumnSort(colId, 'DESC')}
        onClearSort={(colId) => actions.onSetColumnSort(colId, null)}
        onInsertLeft={actions.onInsertColumnLeft}
        onInsertRight={actions.onInsertColumnRight}
        onRename={actions.onRenameColumn}
        onChangeType={actions.onChangeColumnType}
        onFormatNumber={actions.onFormatNumberColumn}
        onEditOptions={actions.onEditSelectOptions}
        onHide={actions.onHideColumn}
        onDelete={actions.onDeleteColumn}
      />
      <ResizeHandle
        column={column}
        isResizingThis={actions.resizingColumnId === column.id}
        onStartResize={actions.onStartResizeColumn}
        onKeyboardResize={actions.onKeyboardResizeColumn}
        onAutoFit={actions.onAutoFitColumn}
      />
    </div>
  );
}

interface GridHeaderProps {
  sheetId: Id;
  table: Table<VisibleRow>;
  headerViewportRef: RefObject<HTMLDivElement | null>;
  totalContentWidth: number;
  isScrolledX: boolean;
  allSelected: boolean;
  someSelected: boolean;
  hasRows: boolean;
  isResizing: boolean;
  resizingColumnId: Id | null;
  sortSpecs: readonly SortSpec[];
  onHeaderSortClick: (columnId: Id, multiKey: boolean) => void;
  onSetColumnSort: (columnId: Id, direction: 'ASC' | 'DESC' | null) => void;
  onToggleSelectAll: () => void;
  onStartResizeColumn: (columnId: Id, startWidth: number, startClientX: number) => void;
  onKeyboardResizeColumn: (columnId: Id, width: number) => void;
  onAutoFitColumn: (columnId: Id) => void;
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
}

function GridHeaderComponent({
  sheetId,
  table,
  headerViewportRef,
  totalContentWidth,
  isScrolledX,
  allSelected,
  someSelected,
  hasRows,
  isResizing,
  resizingColumnId,
  sortSpecs,
  onHeaderSortClick,
  onSetColumnSort,
  onToggleSelectAll,
  onStartResizeColumn,
  onKeyboardResizeColumn,
  onAutoFitColumn,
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
}: GridHeaderProps) {
  const [activeDragColumnId, setActiveDragColumnId] = useState<Id | null>(null);
  const suppressSortClickRef = useRef(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (suppressTimerRef.current !== null) {
        clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
      suppressSortClickRef.current = false;
    };
  }, []);

  const scheduleClearSuppressSortClick = useCallback(() => {
    if (suppressTimerRef.current !== null) {
      clearTimeout(suppressTimerRef.current);
    }
    suppressTimerRef.current = setTimeout(() => {
      suppressSortClickRef.current = false;
      suppressTimerRef.current = null;
    }, 0);
  }, []);

  const shouldSuppressSortClick = useCallback(() => suppressSortClickRef.current, []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const headerGroups = table.getHeaderGroups();
  const firstGroupHeaders = useMemo<readonly Header<VisibleRow, unknown>[]>(
    () => headerGroups[0]?.headers ?? [],
    [headerGroups],
  );

  const { nonPrimaryIds, columnById } = useMemo(() => {
    const ids: Id[] = [];
    const map = new Map<Id, Column>();
    for (const header of firstGroupHeaders) {
      const meta = header.column.columnDef.meta as GridColumnMeta | undefined;
      if (!meta?.column) continue;
      map.set(meta.column.id, meta.column);
      if (!meta.isPrimary) {
        ids.push(meta.column.id);
      }
    }
    return { nonPrimaryIds: ids, columnById: map };
  }, [firstGroupHeaders]);

  const actions: ColumnHeaderCellActions = {
    isResizing,
    resizingColumnId,
    sortSpecs,
    shouldSuppressSortClick,
    onHeaderSortClick,
    onSetColumnSort,
    onStartResizeColumn,
    onKeyboardResizeColumn,
    onAutoFitColumn,
    onInsertColumnLeft,
    onInsertColumnRight,
    onRenameColumn,
    onChangeColumnType,
    onFormatNumberColumn,
    onEditSelectOptions,
    onHideColumn,
    onDeleteColumn,
  };

  const activeDragColumn =
    activeDragColumnId !== null ? (columnById.get(activeDragColumnId) ?? null) : null;

  const handleDragStart = (event: DragStartEvent) => {
    if (isResizing) {
      return;
    }
    const colId = String(event.active.id);
    if (nonPrimaryIds.includes(colId)) {
      if (suppressTimerRef.current !== null) {
        clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
      suppressSortClickRef.current = true;
      setActiveDragColumnId(colId);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragColumnId(null);
    scheduleClearSuppressSortClick();
    if (!event.over) {
      return;
    }
    const activeColId = String(event.active.id);
    const overColId = String(event.over.id);
    if (activeColId !== overColId) {
      onReorderColumn(activeColId, overColId);
    }
  };

  const handleDragCancel = () => {
    setActiveDragColumnId(null);
    scheduleClearSuppressSortClick();
  };

  return (
    <div
      role="rowgroup"
      className="border-border bg-muted sticky top-0 z-20 shrink-0 border-b"
      style={{ height: HEADER_HEIGHT }}
    >
      <DndContext
        id={`sheet-grid-col-dnd-${sheetId}`}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <div ref={headerViewportRef} className="h-full w-full overflow-x-hidden overflow-y-hidden">
          {headerGroups.map((headerGroup) => (
            <div
              key={headerGroup.id}
              role="row"
              aria-rowindex={1}
              className="flex h-full items-stretch"
              style={{ width: totalContentWidth, minWidth: '100%', height: HEADER_HEIGHT }}
            >
              <div
                role="columnheader"
                aria-colindex={1}
                className="border-border bg-muted text-muted-foreground sticky left-0 z-30 flex shrink-0 items-center gap-1 border-r px-1.5 text-xs font-medium"
                style={{ width: GUTTER_WIDTH }}
              >
                <span className="size-3.5 shrink-0" aria-hidden="true" />
                <Checkbox
                  disabled={!hasRows}
                  checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                  onCheckedChange={() => onToggleSelectAll()}
                  aria-label="Select all rows"
                  className="size-3.5 disabled:opacity-60"
                />
                <span className="min-w-[2.2ch] flex-1 text-right tabular-nums" title="Row number">
                  #
                </span>
                <span className="size-[18px] shrink-0" aria-hidden="true" />
                <span className="size-4 shrink-0" aria-hidden="true" />
              </div>

              <SortableContext items={nonPrimaryIds} strategy={horizontalListSortingStrategy}>
                {headerGroup.headers.map((header, index) => {
                  const meta = header.column.columnDef.meta as GridColumnMeta | undefined;
                  const col = meta?.column;
                  if (!col) {
                    return null;
                  }
                  if (meta.isPrimary) {
                    const sortState = getColumnSortState(sortSpecs, col.id);
                    const ariaSort =
                      sortState === null
                        ? 'none'
                        : sortState.direction === 'ASC'
                          ? 'ascending'
                          : 'descending';
                    return (
                      <div
                        key={header.id}
                        role="columnheader"
                        aria-colindex={index + 2}
                        aria-sort={ariaSort}
                        title={`${col.name} — click to sort (Shift+Click for multi-sort)`}
                        className={cn(
                          'group/col border-border bg-muted text-muted-foreground sticky z-30 flex shrink-0 items-center gap-0.5 border-r pr-1 pl-2.5 text-xs font-medium select-none',
                          isScrolledX && 'shadow-[4px_0_6px_-2px_rgba(0,0,0,0.08)]',
                        )}
                        style={{
                          width: col.width,
                          left: GUTTER_WIDTH,
                        }}
                      >
                        <button
                          type="button"
                          onClick={(event) => {
                            if (isResizing) {
                              return;
                            }
                            onHeaderSortClick(col.id, event.shiftKey);
                          }}
                          className={cn(
                            'hover:text-foreground focus-visible:ring-ring flex min-w-0 flex-1 cursor-pointer items-center truncate rounded py-1 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none',
                            sortState !== null && 'text-foreground',
                          )}
                        >
                          <span className="truncate">{col.name}</span>
                          {sortState !== null ? (
                            <SortIndicator
                              direction={sortState.direction}
                              priority={sortState.priority}
                              showPriority={sortSpecs.length > 1}
                            />
                          ) : null}
                        </button>
                        <ColumnMenu
                          column={col}
                          isPrimary
                          sortDirection={sortState?.direction ?? null}
                          onSortAsc={(colId) => onSetColumnSort(colId, 'ASC')}
                          onSortDesc={(colId) => onSetColumnSort(colId, 'DESC')}
                          onClearSort={(colId) => onSetColumnSort(colId, null)}
                          onInsertLeft={onInsertColumnLeft}
                          onInsertRight={onInsertColumnRight}
                          onRename={onRenameColumn}
                          onChangeType={onChangeColumnType}
                          onFormatNumber={onFormatNumberColumn}
                          onEditOptions={onEditSelectOptions}
                          onHide={onHideColumn}
                          onDelete={onDeleteColumn}
                        />
                        <ResizeHandle
                          column={col}
                          isResizingThis={resizingColumnId === col.id}
                          onStartResize={onStartResizeColumn}
                          onKeyboardResize={onKeyboardResizeColumn}
                          onAutoFit={onAutoFitColumn}
                        />
                      </div>
                    );
                  }

                  return (
                    <SortableColumnHeader
                      key={header.id}
                      column={col}
                      colIndex={index + 2}
                      actions={actions}
                    />
                  );
                })}
              </SortableContext>

              <div
                role="columnheader"
                aria-colindex={headerGroup.headers.length + 2}
                className="border-border bg-muted flex shrink-0 items-center justify-center border-r"
                style={{ width: ADD_COLUMN_WIDTH }}
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Add column"
                      onClick={onAddColumn}
                      className="text-muted-foreground hover:bg-background/80 hover:text-foreground focus-visible:ring-ring inline-flex size-7 items-center justify-center rounded transition-colors focus-visible:ring-2 focus-visible:outline-none"
                    >
                      <Plus className="size-4" aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Add column</TooltipContent>
                </Tooltip>
              </div>
            </div>
          ))}
        </div>

        {/* Kept outside headerViewportRef so overflow-x-hidden never clips the dragged pill. */}
        <DragOverlay dropAnimation={null}>
          {activeDragColumn ? (
            <div className="border-primary/50 bg-muted text-foreground pointer-events-none flex h-9 max-w-60 items-center rounded-md border px-3 text-xs font-medium shadow-md">
              <span className="truncate">{activeDragColumn.name}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

export const GridHeader = memo(GridHeaderComponent);
