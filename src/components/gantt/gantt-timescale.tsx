'use client';

import { memo, type RefObject } from 'react';
import { cn } from '@/lib/utils';
import { HEADER_HEIGHT } from '../sheet/layout-constants';
import type { TimelineRange, TimescaleTiers } from './timeline';

function GanttTimescaleComponent({
  range,
  tiers,
  timescaleViewportRef,
}: {
  range: TimelineRange;
  tiers: TimescaleTiers;
  timescaleViewportRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div
      className="border-border bg-muted sticky top-0 z-20 shrink-0 border-b select-none"
      style={{ height: HEADER_HEIGHT }}
      aria-label="Gantt timescale"
    >
      <div
        ref={timescaleViewportRef}
        className="h-full w-full overflow-x-hidden overflow-y-hidden"
      >
        {/* Strictly anchored at left: 0 with exact totalWidth so dayNumToX never drifts on ultra-wide screens. */}
        <div
          className="relative flex flex-col"
          style={{ width: range.totalWidth, height: HEADER_HEIGHT }}
        >
          <div className="border-border/70 relative h-5 shrink-0 border-b">
            {tiers.top.map((cell) => (
              <div
                key={cell.key}
                title={cell.title}
                className={cn(
                  'border-border/60 text-muted-foreground absolute top-0 flex h-full items-center overflow-hidden border-r px-1.5 text-[11px] font-medium text-ellipsis whitespace-nowrap',
                  cell.isToday && 'bg-primary/10 text-primary',
                )}
                style={{ left: cell.x, width: cell.width }}
              >
                <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                  {cell.label}
                </span>
              </div>
            ))}
          </div>

          <div className="relative min-h-0 flex-1">
            {tiers.bottom.map((cell) => (
              <div
                key={cell.key}
                title={cell.title}
                className={cn(
                  'border-border/60 text-muted-foreground absolute top-0 flex h-full items-center justify-center overflow-hidden border-r px-1 text-[11px] text-ellipsis whitespace-nowrap tabular-nums',
                  cell.isToday && 'bg-primary/15 text-primary font-semibold',
                )}
                style={{ left: cell.x, width: cell.width }}
              >
                <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                  {cell.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export const GanttTimescale = memo(GanttTimescaleComponent);
