'use client';

import { useDraggable } from '@dnd-kit/core';
import {
  AlertCircle,
  ArrowRightLeft,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  FolderTree,
  Lock,
} from 'lucide-react';
import { memo, type MouseEvent } from 'react';
import { formatIsoDateForDisplay } from '@/components/grid/grid-helpers';
import {
  getColorTokenClasses,
  KANBAN_ALERT_DATE_CLASSES,
  type RowAlert,
} from '@/components/sheet/color-tokens';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  getKanbanCardDraggableId,
  getKanbanMoveTargets,
  KANBAN_CARD_MAX_VISIBLE_TAGS,
  type KanbanCard as KanbanCardModel,
  type KanbanLane as KanbanLaneModel,
} from '@/lib/sheet/kanban-ops';
import type { Id } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';

const ALERT_LABELS: Record<RowAlert, string> = {
  OVERDUE: 'Overdue',
  DUE_SOON: 'Due soon',
  COMPLETE: 'Complete',
};

function DateAlertIcon({ alert }: { alert: RowAlert }) {
  switch (alert) {
    case 'OVERDUE':
      return <AlertCircle className="size-3 shrink-0" aria-hidden="true" />;
    case 'DUE_SOON':
      return <Clock className="size-3 shrink-0" aria-hidden="true" />;
    case 'COMPLETE':
      return <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />;
    default: {
      const _exhaustive: never = alert;
      return _exhaustive;
    }
  }
}

export function KanbanCardContent({
  card,
  alert = null,
  isOverlay = false,
  lanes,
  autoCompleteOnDone = false,
  hasPercentMapping = false,
  onOpenRowDetails,
  onMoveCard,
}: {
  card: KanbanCardModel;
  alert?: RowAlert | null;
  isOverlay?: boolean;
  lanes?: readonly KanbanLaneModel[];
  autoCompleteOnDone?: boolean;
  hasPercentMapping?: boolean;
  onOpenRowDetails?: (rowId: Id) => void;
  onMoveCard?: (rowId: Id, targetOptionId: Id | null) => void;
}) {
  const visibleTags = card.tags.slice(0, KANBAN_CARD_MAX_VISIBLE_TAGS);
  const overflowTags = card.tags.slice(KANBAN_CARD_MAX_VISIBLE_TAGS);
  const overflowTooltip = overflowTags.map((tag) => tag.label).join(', ');
  const formattedDate = card.endDate !== null ? formatIsoDateForDisplay(card.endDate) : '';
  const hasFooterMeta = formattedDate !== '' || card.percentComplete !== null;
  const hasTopMeta = card.breadcrumb !== null || card.isParent || card.isLocked;
  const showMoveMenu = !isOverlay && !card.isLocked && lanes !== undefined && onMoveCard !== undefined;
  const moveTargets = showMoveMenu
    ? getKanbanMoveTargets({ lanes, card, autoCompleteOnDone, hasPercentMapping })
    : [];

  return (
    <div className="flex flex-col gap-2">
      {hasTopMeta ? (
        <div className="flex min-w-0 items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {card.breadcrumb !== null ? (
              <span
                title={card.breadcrumbFull ?? card.breadcrumb}
                className="bg-muted/80 text-muted-foreground inline-flex max-w-full min-w-0 items-center gap-1 truncate rounded px-1.5 py-0.5 text-[11px] leading-tight"
              >
                <FolderTree className="size-2.5 shrink-0 opacity-70" aria-hidden="true" />
                <span className="truncate">{card.breadcrumb}</span>
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {card.isParent ? (
              <span className="bg-muted text-foreground/80 rounded px-1.5 py-0.5 text-[10px] leading-none font-medium tracking-wide uppercase">
                Parent
              </span>
            ) : null}
            {card.isLocked && card.lockReason !== null ? (
              isOverlay ? (
                <Lock className="text-muted-foreground size-3 shrink-0" aria-hidden="true" />
              ) : (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className="text-muted-foreground inline-flex items-center"
                      aria-label={card.lockReason}
                    >
                      <Lock className="size-3 shrink-0" aria-hidden="true" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-56">{card.lockReason}</TooltipContent>
                </Tooltip>
              )
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex items-start justify-between gap-2">
        {!isOverlay && onOpenRowDetails ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenRowDetails(card.rowId);
            }}
            aria-label={
              card.isLocked
                ? `${card.title}, parent row, open details`
                : `${card.title}, open details`
            }
            className={cn(
              'text-foreground focus-visible:ring-ring line-clamp-2 min-w-0 flex-1 cursor-pointer rounded text-left text-sm leading-snug break-words focus-visible:ring-2 focus-visible:outline-none',
              card.isParent ? 'font-semibold' : 'font-medium',
              card.isUntitled && 'text-muted-foreground italic',
            )}
          >
            {card.title}
          </button>
        ) : (
          <p
            className={cn(
              'text-foreground line-clamp-2 min-w-0 flex-1 text-sm leading-snug break-words',
              card.isParent ? 'font-semibold' : 'font-medium',
              card.isUntitled && 'text-muted-foreground italic',
            )}
          >
            {card.title}
          </p>
        )}

        <div className="flex shrink-0 items-center gap-1 pt-0.5">
          <span className="text-muted-foreground font-mono text-[10px] tabular-nums">
            #{card.displayNumber}
          </span>
          {showMoveMenu ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Move ${card.title} to another lane`}
                  title="Move to…"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => event.stopPropagation()}
                  className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring inline-flex size-5 shrink-0 items-center justify-center rounded opacity-70 transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none data-[state=open]:opacity-100 md:opacity-0 md:group-hover/card:opacity-100 md:group-focus-within/card:opacity-100"
                >
                  <ArrowRightLeft className="size-3" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-52"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <DropdownMenuLabel>Move to…</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {moveTargets.map((target) => {
                  const dotClass =
                    target.color !== null
                      ? getColorTokenClasses(target.color).dot
                      : 'bg-muted-foreground/40';
                  return (
                    <DropdownMenuItem
                      key={target.optionId ?? 'none'}
                      disabled={target.isCurrent}
                      onSelect={() => {
                        onMoveCard(card.rowId, target.optionId);
                      }}
                    >
                      <span
                        className={cn('size-2 shrink-0 rounded-full', dotClass)}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate">{target.title}</span>
                      {target.willAutoComplete ? (
                        <span className="rounded bg-green-100 px-1 py-0.5 text-[10px] leading-none font-medium text-green-800">
                          → 100%
                        </span>
                      ) : null}
                      {target.isCurrent ? (
                        <Check className="text-primary size-3.5 shrink-0" aria-hidden="true" />
                      ) : null}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : !isOverlay && card.isLocked ? (
            <button
              type="button"
              disabled
              aria-label={`Cannot move ${card.title}: ${card.lockReason ?? 'Parent row is locked'}`}
              title={card.lockReason ?? 'Parent row is locked'}
              className="text-muted-foreground/60 inline-flex size-5 shrink-0 cursor-not-allowed items-center justify-center rounded"
            >
              <ArrowRightLeft className="size-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {hasFooterMeta ? (
        <div className="flex items-center justify-between gap-2">
          {formattedDate !== '' && card.endDate !== null ? (
            <span
              title={alert ? `${ALERT_LABELS[alert]} — ${card.endDate}` : card.endDate}
              className={cn(
                'inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums',
                alert ? KANBAN_ALERT_DATE_CLASSES[alert] : 'text-muted-foreground',
              )}
            >
              {alert ? (
                <>
                  <DateAlertIcon alert={alert} />
                  <span className="sr-only">{ALERT_LABELS[alert]}: </span>
                </>
              ) : (
                <Calendar className="size-3 shrink-0 opacity-75" aria-hidden="true" />
              )}
              <time dateTime={card.endDate} suppressHydrationWarning>
                {formattedDate}
              </time>
            </span>
          ) : (
            <span />
          )}

          {card.percentComplete !== null ? (
            <div className="flex min-w-0 items-center gap-1.5" title={`${card.percentComplete}%`}>
              <div
                role="progressbar"
                aria-valuenow={card.percentComplete}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Progress: ${card.percentComplete}%`}
                className="bg-muted h-1.5 w-14 shrink-0 overflow-hidden rounded-full"
              >
                <div
                  className={cn(
                    'h-full rounded-full transition-[width]',
                    card.percentComplete >= 100 ? 'bg-green-600' : 'bg-primary',
                  )}
                  style={{ width: `${card.percentComplete}%` }}
                />
              </div>
              <span className="text-muted-foreground w-[3.5ch] shrink-0 text-right text-[11px] tabular-nums">
                {card.percentComplete}%
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {visibleTags.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          {visibleTags.map((tag) => (
            <span
              key={tag.id}
              title={`${tag.columnName}: ${tag.label}`}
              className={cn(
                'inline-flex max-w-full items-center truncate rounded-full border px-1.5 py-0.5 text-[11px] leading-none font-medium',
                getColorTokenClasses(tag.color).badge,
              )}
            >
              {tag.label}
            </span>
          ))}
          {overflowTags.length > 0 ? (
            <span
              title={overflowTooltip}
              aria-label={`${overflowTags.length} more tags: ${overflowTooltip}`}
              className="bg-muted text-muted-foreground border-border inline-flex items-center rounded-full border px-1.5 py-0.5 text-[11px] leading-none font-medium tabular-nums"
            >
              +{overflowTags.length}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export interface KanbanCardProps {
  card: KanbanCardModel;
  lanes: readonly KanbanLaneModel[];
  autoCompleteOnDone: boolean;
  hasPercentMapping: boolean;
  alert?: RowAlert | null;
  shouldSuppressClick: () => boolean;
  onOpenRowDetails: (rowId: Id) => void;
  onMoveCard: (rowId: Id, targetOptionId: Id | null) => void;
}

export const KanbanCard = memo(function KanbanCard({
  card,
  lanes,
  autoCompleteOnDone,
  hasPercentMapping,
  alert = null,
  shouldSuppressClick,
  onOpenRowDetails,
  onMoveCard,
}: KanbanCardProps) {
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: getKanbanCardDraggableId(card.rowId),
    disabled: card.isLocked,
    data: {
      kind: 'card',
      rowId: card.rowId,
      laneOptionId: card.laneOptionId,
    },
  });

  const handleOpenDetails = (rowId: Id): void => {
    if (shouldSuppressClick()) {
      return;
    }
    onOpenRowDetails(rowId);
  };

  const handleArticleClick = (event: MouseEvent<HTMLElement>): void => {
    if (shouldSuppressClick()) {
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    if (
      target?.closest(
        'button, [role="menuitem"], [data-slot="dropdown-menu-content"], [data-radix-popper-content-wrapper]',
      )
    ) {
      return;
    }
    onOpenRowDetails(card.rowId);
  };

  // Never spread dnd-kit `attributes` (role="button", tabIndex=0) onto <article> — that triggers nested-interactive.
  return (
    <article
      ref={setNodeRef}
      data-row-id={card.rowId}
      data-kanban-card=""
      data-kanban-locked={card.isLocked ? 'true' : undefined}
      aria-label={card.title}
      {...(!card.isLocked ? listeners : {})}
      onClick={handleArticleClick}
      className={cn(
        'group/card border-border bg-card rounded-lg border p-2.5 shadow-2xs transition-colors select-none',
        card.isParent && 'bg-muted/20',
        card.isLocked
          ? 'hover:border-foreground/25 cursor-pointer'
          : 'hover:border-foreground/25 cursor-grab active:cursor-grabbing',
        isDragging && 'border-primary/40 border-dashed opacity-40',
      )}
    >
      <KanbanCardContent
        card={card}
        alert={alert}
        lanes={lanes}
        autoCompleteOnDone={autoCompleteOnDone}
        hasPercentMapping={hasPercentMapping}
        onOpenRowDetails={handleOpenDetails}
        onMoveCard={onMoveCard}
      />
    </article>
  );
});
