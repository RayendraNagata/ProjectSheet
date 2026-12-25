'use client';

import { useDroppable } from '@dnd-kit/core';
import { CheckCircle2, Plus } from 'lucide-react';
import { getColorTokenClasses, type RowAlert } from '@/components/sheet/color-tokens';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { KanbanLane as KanbanLaneModel } from '@/lib/sheet/kanban-ops';
import type { Id } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { KanbanCard } from './kanban-card';

export interface KanbanLaneProps {
  lane: KanbanLaneModel;
  allLanes: readonly KanbanLaneModel[];
  autoCompleteOnDone: boolean;
  hasPercentMapping: boolean;
  isDropTarget: boolean;
  showAutoCompleteHint: boolean;
  rowAlertsByRowId?: ReadonlyMap<Id, RowAlert>;
  shouldSuppressClick: () => boolean;
  onOpenRowDetails: (rowId: Id) => void;
  onMoveCard: (rowId: Id, targetOptionId: Id | null) => void;
  onAddCard?: (optionId: Id | null) => void;
}

export function KanbanLane({
  lane,
  allLanes,
  autoCompleteOnDone,
  hasPercentMapping,
  isDropTarget,
  showAutoCompleteHint,
  rowAlertsByRowId,
  shouldSuppressClick,
  onOpenRowDetails,
  onMoveCard,
  onAddCard,
}: KanbanLaneProps) {
  const { setNodeRef } = useDroppable({
    id: lane.droppableId,
    data: {
      kind: 'lane',
      optionId: lane.optionId,
    },
  });

  const dotClass =
    lane.color !== null ? getColorTokenClasses(lane.color).dot : 'bg-muted-foreground/40';

  return (
    <section
      ref={setNodeRef}
      aria-label={`${lane.title} (${lane.cards.length} ${lane.cards.length === 1 ? 'card' : 'cards'})`}
      data-kanban-lane={lane.optionId ?? 'none'}
      className={cn(
        'border-border bg-muted/40 flex h-full min-h-0 w-[288px] shrink-0 flex-col rounded-lg border transition-colors',
        isDropTarget && 'border-primary/40 bg-primary/[0.03] ring-primary/50 ring-2',
      )}
    >
      <header className="border-border/70 flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('size-2.5 shrink-0 rounded-full', dotClass)} aria-hidden="true" />
          <h2 className="text-foreground truncate text-xs font-semibold">{lane.title}</h2>
          {lane.isDone ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex shrink-0 text-green-700" aria-label="Done lane">
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                </span>
              </TooltipTrigger>
              <TooltipContent>Marked as Done</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {isDropTarget && showAutoCompleteHint ? (
            <span className="rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-medium text-green-800">
              → 100%
            </span>
          ) : null}
          <span className="bg-background text-muted-foreground border-border inline-flex min-w-[22px] items-center justify-center rounded-full border px-1.5 py-0.5 text-[11px] leading-none font-medium tabular-nums">
            {lane.cards.length}
          </span>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
        {lane.cards.length === 0 ? (
          <div
            className={cn(
              'text-muted-foreground flex h-20 items-center justify-center rounded-md border border-dashed text-xs transition-colors',
              isDropTarget ? 'border-primary/50 bg-primary/5 text-primary' : 'border-border/80',
            )}
          >
            {isDropTarget ? 'Drop card here' : 'No cards'}
          </div>
        ) : (
          lane.cards.map((card) => (
            <KanbanCard
              key={card.rowId}
              card={card}
              lanes={allLanes}
              autoCompleteOnDone={autoCompleteOnDone}
              hasPercentMapping={hasPercentMapping}
              alert={rowAlertsByRowId?.get(card.rowId) ?? null}
              shouldSuppressClick={shouldSuppressClick}
              onOpenRowDetails={onOpenRowDetails}
              onMoveCard={onMoveCard}
            />
          ))
        )}
      </div>

      {onAddCard ? (
        <div className="border-border/60 shrink-0 border-t p-1.5">
          <button
            type="button"
            onClick={() => onAddCard(lane.optionId)}
            aria-label={`Add card to ${lane.title}`}
            className="text-muted-foreground hover:bg-background/80 hover:text-foreground focus-visible:ring-ring flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <Plus className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Add card</span>
          </button>
        </div>
      ) : null}
    </section>
  );
}
