'use client';

import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { Columns3, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RowAlert } from '@/components/sheet/color-tokens';
import { Button } from '@/components/ui/button';
import {
  resolveKanbanDropLaneOptionId,
  type KanbanBoardModel,
} from '@/lib/sheet/kanban-ops';
import type { Id, SheetBundle } from '@/lib/sheet/types';
import { KanbanCardContent } from './kanban-card';
import { KanbanLane } from './kanban-lane';

const kanbanCollisionDetection: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  if (pointerCollisions.length > 0) {
    return pointerCollisions;
  }
  return rectIntersection(args);
};

export interface KanbanViewProps {
  doc: SheetBundle;
  board: KanbanBoardModel;
  hasActiveFilter: boolean;
  rowAlertsByRowId?: ReadonlyMap<Id, RowAlert>;
  onMoveCard: (rowId: Id, targetOptionId: Id | null) => void;
  onOpenRowDetails: (rowId: Id) => void;
  onAddRow?: () => void;
  onAddCard?: (optionId: Id | null) => void;
  onShowParentRows?: () => void;
  onClearFilters?: () => void;
}

export function KanbanView({
  doc,
  board,
  hasActiveFilter,
  rowAlertsByRowId,
  onMoveCard,
  onOpenRowDetails,
  onAddRow,
  onAddCard,
  onShowParentRows,
  onClearFilters,
}: KanbanViewProps) {
  const [lastSheetId, setLastSheetId] = useState(doc.sheet.id);
  const [activeDragRowId, setActiveDragRowId] = useState<Id | null>(null);
  const [overLaneOptionId, setOverLaneOptionId] = useState<Id | null | undefined>(undefined);

  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (doc.sheet.id !== lastSheetId) {
    setLastSheetId(doc.sheet.id);
    setActiveDragRowId(null);
    setOverLaneOptionId(undefined);
  }

  useEffect(() => {
    return () => {
      if (suppressTimerRef.current !== null) {
        clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
      suppressClickRef.current = false;
    };
  }, []);

  const scheduleClearClickSuppression = useCallback(() => {
    if (suppressTimerRef.current !== null) {
      clearTimeout(suppressTimerRef.current);
    }
    suppressTimerRef.current = setTimeout(() => {
      suppressClickRef.current = false;
      suppressTimerRef.current = null;
    }, 0);
  }, []);

  const shouldSuppressClick = useCallback(() => suppressClickRef.current, []);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const activeDragCard =
    activeDragRowId !== null ? (board.cardByRowId.get(activeDragRowId) ?? null) : null;

  const canAutoCompleteOnDrop =
    activeDragCard !== null &&
    !activeDragCard.isParent &&
    doc.viewConfig.kanbanAutoCompleteOnDone &&
    doc.viewConfig.percentCompleteColId !== null &&
    activeDragCard.percentComplete !== 100;

  const clearDragState = useCallback(() => {
    setActiveDragRowId(null);
    setOverLaneOptionId(undefined);
  }, []);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const data = event.active.data.current;
    const rowId =
      data && typeof data === 'object' && 'rowId' in data && typeof data.rowId === 'string'
        ? data.rowId
        : null;
    if (!rowId) {
      return;
    }
    if (suppressTimerRef.current !== null) {
      clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
    suppressClickRef.current = true;
    setActiveDragRowId(rowId);
    const laneOpt =
      data &&
      'laneOptionId' in data &&
      (typeof data.laneOptionId === 'string' || data.laneOptionId === null)
        ? data.laneOptionId
        : undefined;
    setOverLaneOptionId(laneOpt);
  }, []);

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      if (!event.over) {
        setOverLaneOptionId(undefined);
        return;
      }
      const resolved = resolveKanbanDropLaneOptionId(String(event.over.id), board.cardLaneByRowId);
      setOverLaneOptionId(resolved.matched ? resolved.optionId : undefined);
    },
    [board.cardLaneByRowId],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const draggedRowId = activeDragRowId;
      clearDragState();
      scheduleClearClickSuppression();

      if (!draggedRowId || !event.over) {
        return;
      }
      const activeCard = board.cardByRowId.get(draggedRowId);
      if (!activeCard) {
        return;
      }
      const resolved = resolveKanbanDropLaneOptionId(String(event.over.id), board.cardLaneByRowId);
      if (!resolved.matched || resolved.optionId === activeCard.laneOptionId) {
        return;
      }
      onMoveCard(draggedRowId, resolved.optionId);
    },
    [
      activeDragRowId,
      board.cardByRowId,
      board.cardLaneByRowId,
      clearDragState,
      onMoveCard,
      scheduleClearClickSuppression,
    ],
  );

  const handleDragCancel = useCallback(() => {
    clearDragState();
    scheduleClearClickSuppression();
  }, [clearDragState, scheduleClearClickSuppression]);

  if (doc.rows.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div className="border-border bg-card w-full max-w-sm rounded-xl border p-6 text-center shadow-xs">
          <div className="bg-muted text-muted-foreground mx-auto mb-3 flex size-10 items-center justify-center rounded-lg">
            <Columns3 className="size-5" aria-hidden="true" />
          </div>
          <h2 className="text-foreground text-sm font-semibold">No cards yet</h2>
          <p className="text-muted-foreground mt-1 text-xs">
            Add a row to create your first card on this board.
          </p>
          {onAddRow ? (
            <Button type="button" size="sm" className="mt-4" onClick={onAddRow}>
              <Plus className="size-4" aria-hidden="true" />
              <span>Add row</span>
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {board.totalCards === 0 ? (
        <div
          role="status"
          aria-live="polite"
          className="border-border bg-muted/50 text-muted-foreground flex shrink-0 items-center justify-between gap-3 border-b px-4 py-1.5 text-xs"
        >
          <span>
            {hasActiveFilter
              ? 'No cards match the active search or filter.'
              : board.hiddenParentCount > 0
                ? 'All rows are parent rows and currently hidden.'
                : 'No cards to display.'}
          </span>
          {hasActiveFilter && onClearFilters ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onClearFilters}
              className="shrink-0"
            >
              Clear filters
            </Button>
          ) : !hasActiveFilter && board.hiddenParentCount > 0 && onShowParentRows ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onShowParentRows}
              className="shrink-0"
            >
              Show parent rows
            </Button>
          ) : null}
        </div>
      ) : null}

      <DndContext
        id={`kanban-dnd-${doc.sheet.id}`}
        sensors={sensors}
        collisionDetection={kanbanCollisionDetection}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <div className="flex min-h-0 flex-1 items-stretch gap-3 overflow-x-auto overflow-y-hidden p-4">
          {board.lanes.map((lane) => {
            const isOverDifferentLane =
              activeDragCard !== null &&
              overLaneOptionId !== undefined &&
              overLaneOptionId === lane.optionId &&
              activeDragCard.laneOptionId !== lane.optionId;
            return (
              <KanbanLane
                key={lane.droppableId}
                lane={lane}
                allLanes={board.lanes}
                autoCompleteOnDone={doc.viewConfig.kanbanAutoCompleteOnDone}
                hasPercentMapping={doc.viewConfig.percentCompleteColId !== null}
                isDropTarget={isOverDifferentLane}
                showAutoCompleteHint={canAutoCompleteOnDrop && lane.isDone}
                rowAlertsByRowId={rowAlertsByRowId}
                shouldSuppressClick={shouldSuppressClick}
                onOpenRowDetails={onOpenRowDetails}
                onMoveCard={onMoveCard}
                onAddCard={onAddCard}
              />
            );
          })}
        </div>

        <DragOverlay dropAnimation={null}>
          {activeDragCard ? (
            <div className="border-border bg-card ring-primary/30 w-[272px] rotate-[1deg] rounded-lg border p-2.5 shadow-lg ring-2">
              <KanbanCardContent
                card={activeDragCard}
                alert={rowAlertsByRowId?.get(activeDragCard.rowId) ?? null}
                isOverlay
              />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
