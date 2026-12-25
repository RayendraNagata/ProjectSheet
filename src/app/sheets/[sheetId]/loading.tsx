import { GUTTER_WIDTH, HEADER_HEIGHT, ROW_HEIGHT } from '@/components/sheet/layout-constants';

const SKELETON_COLUMNS = [
  { width: 240, bars: ['w-3/4', 'w-1/2', 'w-2/3', 'w-3/5', 'w-4/5', 'w-1/2', 'w-3/4', 'w-2/5'] },
  { width: 130, bars: ['w-2/3', 'w-1/2', 'w-3/4', 'w-2/3', 'w-1/2', 'w-3/4', 'w-1/2', 'w-2/3'] },
  { width: 120, bars: ['w-3/5', 'w-3/5', 'w-1/2', 'w-3/5', 'w-3/5', 'w-1/2', 'w-3/5', 'w-1/2'] },
  { width: 120, bars: ['w-3/5', 'w-1/2', 'w-3/5', 'w-1/2', 'w-3/5', 'w-3/5', 'w-1/2', 'w-3/5'] },
  { width: 110, bars: ['w-1/2', 'w-2/5', 'w-1/2', 'w-2/5', 'w-1/2', 'w-1/3', 'w-1/2', 'w-2/5'] },
] as const;

const SKELETON_ROW_COUNT = 8;

export default function SheetLoading() {
  return (
    <div
      role="status"
      aria-label="Loading sheet"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <div className="border-border flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="bg-muted h-4 w-36 animate-pulse rounded" />
          <div className="bg-muted h-7 w-40 animate-pulse rounded-md" />
          <div className="bg-muted h-7 w-14 animate-pulse rounded-md" />
          <div className="bg-muted h-7 w-20 animate-pulse rounded-md" />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="bg-muted hidden h-7 w-32 animate-pulse rounded-md sm:block" />
          <div className="bg-muted h-7 w-16 animate-pulse rounded-md" />
          <div className="bg-muted h-7 w-7 animate-pulse rounded-md" />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        <div
          className="border-border bg-muted flex items-stretch border-b"
          style={{ height: HEADER_HEIGHT }}
        >
          <div
            className="border-border flex shrink-0 items-center border-r px-2"
            style={{ width: GUTTER_WIDTH }}
          >
            <div className="bg-muted-foreground/20 h-3 w-8 animate-pulse rounded" />
          </div>
          {SKELETON_COLUMNS.map((col, idx) => (
            <div
              key={idx}
              className="border-border flex shrink-0 items-center border-r px-2.5"
              style={{ width: col.width }}
            >
              <div className="bg-muted-foreground/20 h-3 w-2/3 animate-pulse rounded" />
            </div>
          ))}
        </div>

        {Array.from({ length: SKELETON_ROW_COUNT }, (_, rowIdx) => (
          <div
            key={rowIdx}
            className="border-border/70 flex items-stretch border-b"
            style={{ height: ROW_HEIGHT }}
          >
            <div
              className="border-border/70 flex shrink-0 items-center justify-end border-r px-2"
              style={{ width: GUTTER_WIDTH }}
            >
              <div className="bg-muted h-3 w-5 animate-pulse rounded" />
            </div>
            {SKELETON_COLUMNS.map((col, colIdx) => (
              <div
                key={colIdx}
                className="border-border/70 flex shrink-0 items-center border-r px-2.5"
                style={{ width: col.width }}
              >
                <div className={`bg-muted h-3 animate-pulse rounded ${col.bars[rowIdx]}`} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
