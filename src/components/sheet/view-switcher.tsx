'use client';

import { Columns3, GanttChart, Plus, Settings2, Table2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { MAPPING_SLOT_LABELS, type FeatureAvailability } from '@/lib/sheet/column-mapping';
import type { ViewGatingState } from '@/lib/sheet/sheet-settings-ops';
import type { ActiveView } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';

const VIEW_OPTIONS: readonly {
  view: ActiveView;
  label: string;
  Icon: typeof Table2;
}[] = [
  { view: 'GRID', label: 'Grid', Icon: Table2 },
  { view: 'GANTT', label: 'Gantt', Icon: GanttChart },
  { view: 'KANBAN', label: 'Kanban', Icon: Columns3 },
];

export function ViewSwitcher({
  activeView,
  effectiveView,
  showGanttOption = true,
  availability,
  disabled = false,
  onSelectView,
}: {
  activeView: ActiveView;
  effectiveView?: ActiveView;
  showGanttOption?: boolean;
  availability: FeatureAvailability;
  disabled?: boolean;
  onSelectView: (view: ActiveView) => void;
}) {
  const highlightedView = effectiveView ?? activeView;
  const visibleOptions = showGanttOption
    ? VIEW_OPTIONS
    : VIEW_OPTIONS.filter((opt) => opt.view !== 'GANTT');

  return (
    <div
      role="group"
      aria-label="Sheet view"
      className="bg-muted inline-flex h-7 shrink-0 items-center rounded-md p-0.5"
    >
      {visibleOptions.map(({ view, label, Icon }) => {
        const isActive = highlightedView === view;
        const isUnmapped =
          (view === 'GANTT' && !availability.gantt) ||
          (view === 'KANBAN' && !availability.kanban);
        const tooltipText =
          view === 'GANTT' && !availability.gantt
            ? 'Gantt — map Start Date and End Date columns to enable'
            : view === 'KANBAN' && !availability.kanban
              ? 'Kanban — map a Kanban Group By column to enable'
              : `${label} view`;

        return (
          <Tooltip key={view}>
            <TooltipTrigger asChild>
              <button
                type="button"
                disabled={disabled}
                aria-pressed={isActive}
                aria-label={isUnmapped ? `${label} (needs column mapping)` : label}
                onClick={() => onSelectView(view)}
                className={cn(
                  'focus-visible:ring-ring relative inline-flex h-6 items-center gap-1 rounded-[5px] px-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
                  isActive
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">{label}</span>
                {isUnmapped ? (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-amber-500"
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            </TooltipTrigger>
            <TooltipContent>{tooltipText}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

export function ViewGatingEmptyState({
  gating,
  scaffoldLabel,
  hasEligibleExistingColumns = false,
  onScaffoldColumns,
  onOpenMapping,
  onSwitchToGrid,
}: {
  gating: Extract<ViewGatingState, { gated: true }>;
  scaffoldLabel?: string;
  hasEligibleExistingColumns?: boolean;
  onScaffoldColumns?: () => void;
  onOpenMapping: () => void;
  onSwitchToGrid: () => void;
}) {
  const isGantt = gating.activeView === 'GANTT';
  const Icon = isGantt ? GanttChart : Columns3;
  const viewName = isGantt ? 'Gantt' : 'Kanban';
  const missingLabels = gating.missingSlots.map((slot) => MAPPING_SLOT_LABELS[slot]);
  const canScaffold = onScaffoldColumns !== undefined && scaffoldLabel !== undefined;
  const scaffoldFirst = canScaffold && !hasEligibleExistingColumns;

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="border-border bg-card w-full max-w-md rounded-xl border p-6 text-center shadow-xs">
        <div className="bg-muted text-muted-foreground mx-auto mb-3 flex size-10 items-center justify-center rounded-lg">
          <Icon className="size-5" aria-hidden="true" />
        </div>
        <h2 className="text-foreground text-base font-semibold">
          {viewName} view needs column mapping
        </h2>
        <p className="text-muted-foreground mt-1.5 text-sm">
          {isGantt ? (
            <>
              Map distinct <strong className="text-foreground font-medium">Date</strong> columns
              for{' '}
              <strong className="text-foreground font-medium">
                {missingLabels.join(' and ')}
              </strong>{' '}
              to enable the Gantt timeline.
            </>
          ) : (
            <>
              Map a <strong className="text-foreground font-medium">Single Select</strong> column
              to <strong className="text-foreground font-medium">{missingLabels.join(', ')}</strong>{' '}
              to organize rows into Kanban lanes.
            </>
          )}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {scaffoldFirst ? (
            <>
              <Button type="button" onClick={onScaffoldColumns}>
                <Plus className="size-4" aria-hidden="true" />
                <span>{scaffoldLabel}</span>
              </Button>
              <Button type="button" variant="outline" onClick={onOpenMapping}>
                <Settings2 className="size-4" aria-hidden="true" />
                <span>Map existing columns</span>
              </Button>
            </>
          ) : (
            <>
              <Button type="button" onClick={onOpenMapping}>
                <Settings2 className="size-4" aria-hidden="true" />
                <span>Map columns to enable</span>
              </Button>
              {canScaffold ? (
                <Button type="button" variant="outline" onClick={onScaffoldColumns}>
                  <Plus className="size-4" aria-hidden="true" />
                  <span>{scaffoldLabel}</span>
                </Button>
              ) : null}
            </>
          )}
          <Button type="button" variant="outline" onClick={onSwitchToGrid}>
            <Table2 className="size-4" aria-hidden="true" />
            <span>Switch to Grid</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function GanttNarrowViewportBanner({
  onSwitchToGrid,
  onDismiss,
}: {
  onSwitchToGrid: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="border-border bg-muted/50 text-muted-foreground flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b px-3 py-1.5 text-xs sm:px-4"
    >
      <div className="flex min-w-0 items-center gap-2">
        <GanttChart className="text-foreground size-3.5 shrink-0" aria-hidden="true" />
        <span>
          Gantt split view requires a wider screen (≥ 1024 px). Showing Grid view instead.
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button type="button" variant="outline" size="xs" onClick={onSwitchToGrid}>
          Switch to Grid
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Dismiss narrow screen notice"
          onClick={onDismiss}
        >
          <X className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
