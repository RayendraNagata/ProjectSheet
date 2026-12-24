'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { clampGridPaneWidth } from '../gantt/timeline';
import {
  MIN_GANTT_PANE_WIDTH,
  MIN_GRID_PANE_WIDTH,
  SPLITTER_WIDTH,
} from './layout-constants';

export function SplitPaneSplitter({
  width,
  containerWidth,
  onPreviewWidth,
  onCommitWidth,
}: {
  width: number;
  containerWidth: number;
  onPreviewWidth: (nextWidth: number | null) => void;
  onCommitWidth: (nextWidth: number) => void;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const sessionRef = useRef<{ cleanup: () => void } | null>(null);
  const onPreviewRef = useRef(onPreviewWidth);
  const onCommitRef = useRef(onCommitWidth);

  useEffect(() => {
    onPreviewRef.current = onPreviewWidth;
    onCommitRef.current = onCommitWidth;
  }, [onPreviewWidth, onCommitWidth]);

  useEffect(() => {
    return () => {
      sessionRef.current?.cleanup();
      sessionRef.current = null;
    };
  }, []);

  const available = Math.max(0, containerWidth - SPLITTER_WIDTH);
  const minWidth =
    available >= MIN_GRID_PANE_WIDTH + MIN_GANTT_PANE_WIDTH
      ? MIN_GRID_PANE_WIDTH
      : Math.max(1, Math.floor(available * 0.25));
  const maxWidth =
    available >= MIN_GRID_PANE_WIDTH + MIN_GANTT_PANE_WIDTH
      ? Math.floor(available - MIN_GANTT_PANE_WIDTH)
      : Math.max(minWidth, Math.ceil(available * 0.75));

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      sessionRef.current?.cleanup();

      const startClientX = event.clientX;
      const startWidth = width;
      const startContainerWidth = containerWidth;
      let latestWidth = clampGridPaneWidth(startWidth, startContainerWidth);
      let cleaned = false;

      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown, true);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        sessionRef.current = null;
        setIsDragging(false);
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        const nextWidth = clampGridPaneWidth(
          startWidth + (moveEvent.clientX - startClientX),
          startContainerWidth,
        );
        if (nextWidth !== latestWidth) {
          latestWidth = nextWidth;
          onPreviewRef.current(nextWidth);
        }
      };

      const onPointerUp = () => {
        cleanup();
        onPreviewRef.current(null);
        if (latestWidth !== startWidth) {
          onCommitRef.current(latestWidth);
        }
      };

      const onPointerCancel = () => {
        cleanup();
        onPreviewRef.current(null);
      };

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          cleanup();
          onPreviewRef.current(null);
        }
      };

      sessionRef.current = { cleanup };
      setIsDragging(true);
      onPreviewRef.current(latestWidth);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [width, containerWidth],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
        return;
      }
      event.preventDefault();
      const step = event.shiftKey ? 4 : 16;
      const delta = event.key === 'ArrowRight' ? step : -step;
      const nextWidth = clampGridPaneWidth(width + delta, containerWidth);
      if (nextWidth !== width) {
        onCommitWidth(nextWidth);
      }
    },
    [width, containerWidth, onCommitWidth],
  );

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize grid and Gantt panes"
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
      className="group bg-muted/40 focus-visible:ring-ring relative shrink-0 cursor-col-resize touch-none self-stretch focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
      style={{ width: SPLITTER_WIDTH }}
    >
      <div
        aria-hidden="true"
        className={cn(
          'bg-border group-hover:bg-primary/60 group-focus-visible:bg-primary mx-auto h-full w-px transition-colors',
          isDragging && 'bg-primary w-0.5',
        )}
      />
    </div>
  );
}
