'use client';

import type { IsoDate } from '@/engine';
import { getTodayCenterX, type TimelineRange } from './timeline';

export function GanttTodayLine({
  today,
  range,
  height,
}: {
  today: IsoDate | null | undefined;
  range: TimelineRange;
  height: number | '100%';
}) {
  const centerX = getTodayCenterX(today, range);
  if (centerX === null) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      data-slot="gantt-today-line"
      className="pointer-events-none absolute top-0 z-10 w-0"
      style={{
        left: Math.round(centerX),
        height,
      }}
    >
      <div className="bg-red-500/80 h-full w-0.5 -translate-x-1/2" />
      <div className="absolute -top-1 left-0 size-2 -translate-x-1/2 rounded-full bg-red-500" />
    </div>
  );
}
