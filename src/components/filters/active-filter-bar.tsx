'use client';

import { ArrowDown, ArrowUp, Bookmark, Lock, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { FilterDefinition } from '@/lib/sheet/conditions';
import { getHierarchyLockTooltip, summarizeActiveFilter } from '@/lib/sheet/filter-ops';
import type { Column, SavedFilter } from '@/lib/sheet/types';

const MAX_VISIBLE_CONDITION_CHIPS = 4;

export interface ActiveFilterBarProps {
  effectiveFilter: FilterDefinition;
  columns: readonly Column[];
  activeSavedFilter: SavedFilter | null;
  isSavedViewDirty: boolean;
  isKanbanView: boolean;
  onClearSearch: () => void;
  onRemoveCondition: (index: number) => void;
  onClearSort: () => void;
  onClearAll: () => void;
  onOpenFilterBuilder?: () => void;
}

export function ActiveFilterBar({
  effectiveFilter,
  columns,
  activeSavedFilter,
  isSavedViewDirty,
  isKanbanView,
  onClearSearch,
  onRemoveCondition,
  onClearSort,
  onClearAll,
  onOpenFilterBuilder,
}: ActiveFilterBarProps) {
  const summary = summarizeActiveFilter(effectiveFilter, columns);
  if (!summary.isHierarchyLocked && activeSavedFilter === null) {
    return null;
  }

  const visibleConditions = summary.conditionSummaries.slice(0, MAX_VISIBLE_CONDITION_CHIPS);
  const hiddenConditionCount = Math.max(
    0,
    summary.conditionSummaries.length - MAX_VISIBLE_CONDITION_CHIPS,
  );

  return (
    <div
      role="region"
      aria-label="Active filters and sort"
      className="border-border bg-muted/40 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {activeSavedFilter !== null ? (
          <span className="border-primary/30 bg-primary/10 text-foreground inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium">
            <Bookmark className="size-3 shrink-0" aria-hidden="true" />
            <span className="max-w-[160px] truncate">{activeSavedFilter.name}</span>
            {isSavedViewDirty ? (
              <span className="text-muted-foreground font-normal">(modified)</span>
            ) : null}
          </span>
        ) : null}

        {summary.hasSearch ? (
          <span className="border-border bg-background inline-flex max-w-[200px] items-center gap-1 rounded-full border py-0.5 pr-1 pl-2">
            <span className="truncate">
              Search: <span className="font-medium">&ldquo;{summary.searchText}&rdquo;</span>
            </span>
            <button
              type="button"
              aria-label="Clear search"
              onClick={onClearSearch}
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-4 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ) : null}

        {visibleConditions.map((label, index) => (
          <span
            key={`${index}-${label}`}
            className="border-border bg-background inline-flex max-w-[240px] items-center gap-1 rounded-full border py-0.5 pr-1 pl-2"
          >
            <span className="truncate">{label}</span>
            <button
              type="button"
              aria-label={`Remove filter condition: ${label}`}
              onClick={() => onRemoveCondition(index)}
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-4 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}

        {hiddenConditionCount > 0 ? (
          onOpenFilterBuilder ? (
            <button
              type="button"
              onClick={onOpenFilterBuilder}
              aria-label={`Show ${hiddenConditionCount} more active filter ${hiddenConditionCount === 1 ? 'condition' : 'conditions'}`}
              className="bg-muted text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring cursor-pointer rounded-full px-2 py-0.5 font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
            >
              +{hiddenConditionCount} more
            </button>
          ) : (
            <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 font-medium">
              +{hiddenConditionCount} more
            </span>
          )
        ) : null}

        {summary.sortSummaries.length > 0 ? (
          <span className="border-border bg-background inline-flex items-center gap-1 rounded-full border py-0.5 pr-1 pl-2">
            <span className="text-muted-foreground">Sort:</span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              {summary.sortSummaries.map((item) => (
                <span key={item.columnId} className="inline-flex items-center gap-0.5">
                  <span className="max-w-[100px] truncate">{item.columnName}</span>
                  {item.direction === 'ASC' ? (
                    <ArrowUp className="size-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <ArrowDown className="size-3 shrink-0" aria-hidden="true" />
                  )}
                </span>
              ))}
            </span>
            <button
              type="button"
              aria-label="Clear sort"
              onClick={onClearSort}
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex size-4 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:outline-none"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {!isKanbanView && summary.isHierarchyLocked ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-muted-foreground inline-flex items-center gap-1 text-[11px]">
                <Lock className="size-3 shrink-0" aria-hidden="true" />
                <span className="hidden md:inline">Reordering &amp; indent locked</span>
              </span>
            </TooltipTrigger>
            <TooltipContent>{getHierarchyLockTooltip('Row reordering', effectiveFilter)}</TooltipContent>
          </Tooltip>
        ) : null}

        <Button type="button" variant="ghost" size="xs" onClick={onClearAll}>
          Clear all
        </Button>
      </div>
    </div>
  );
}
