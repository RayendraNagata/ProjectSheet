'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { EngineResult, WorkingCalendar } from '@/engine';
import type { GanttZoom, Id, SheetDocument } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import type { GanttBarAnchor, GanttScheduleOverride } from './gantt-bar-geometry';
import {
  hitTestGanttBarTarget,
  validateCreateGanttDependency,
} from './gantt-dependency-geometry';
import {
  computeGanttDragPreview,
  isScheduleDragNoop,
  type GanttDragPreview,
  type GanttInitialSchedule,
  type GanttScheduleDragMode,
} from './gantt-drag-math';
import type { TimelineRange } from './timeline';

const DRAG_THRESHOLD_PX = 4;

export interface ActiveGanttDrag {
  rowId: Id;
  rowIndex: number;
  mode: GanttScheduleDragMode;
  isMilestone: boolean;
  initial: GanttInitialSchedule;
  preview: GanttDragPreview;
}

interface ScopedActiveGanttDrag extends ActiveGanttDrag {
  sheetId: Id;
  zoom: GanttZoom;
}

export interface ActiveGanttConnectTarget {
  rowId: Id;
  rowIndex: number;
  anchor: GanttBarAnchor;
  valid: boolean;
  reason?: string;
}

export interface ActiveGanttConnect {
  sourceRowId: Id;
  sourceRowIndex: number;
  sourceAnchor: GanttBarAnchor;
  pointerX: number;
  pointerY: number;
  target: ActiveGanttConnectTarget | null;
}

interface ScopedActiveGanttConnect extends ActiveGanttConnect {
  sheetId: Id;
  zoom: GanttZoom;
}

export interface StartScheduleDragParams {
  rowId: Id;
  rowIndex: number;
  mode: GanttScheduleDragMode;
  initial: GanttInitialSchedule;
}

export interface StartConnectDragParams {
  sourceRowId: Id;
  sourceRowIndex: number;
  sourceAnchor: GanttBarAnchor;
}

export interface UseGanttDragOptions {
  sheetId: Id;
  pxPerDay: number;
  zoom: GanttZoom;
  calendar: WorkingCalendar;
  svgRef?: RefObject<SVGSVGElement | null>;
  doc?: SheetDocument;
  result?: EngineResult | null;
  visibleRows?: readonly VisibleRow[];
  range?: TimelineRange;
  previewScheduleByRowId?: ReadonlyMap<Id, GanttScheduleOverride>;
  onStartInteraction?: () => void;
  onCommitSchedule?: (rowId: Id, preview: GanttDragPreview, mode: GanttScheduleDragMode) => void;
  onCommitConnect?: (predecessorRowId: Id, successorRowId: Id) => void;
}

export interface UseGanttDragResult {
  activeDrag: ActiveGanttDrag | null;
  activeConnect: ActiveGanttConnect | null;
  previewScheduleByRowId: ReadonlyMap<Id, GanttScheduleOverride> | undefined;
  startScheduleDrag: (
    params: StartScheduleDragParams,
    event: React.PointerEvent<SVGElement>,
  ) => void;
  startConnectDrag: (
    params: StartConnectDragParams,
    event: React.PointerEvent<SVGElement>,
  ) => void;
  shouldSuppressClick: () => boolean;
  cancelDrag: () => void;
}

function isSamePreview(a: GanttDragPreview | null, b: GanttDragPreview | null): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  return a.start === b.start && a.end === b.end && a.duration === b.duration;
}

/**
 * Manages pointer drag/resize and CONNECT sessions locally inside GanttView.
 * At most one pointer session is active at a time via `sessionRef`.
 */
export function useGanttDrag({
  sheetId,
  pxPerDay,
  zoom,
  calendar,
  svgRef,
  doc,
  result,
  visibleRows,
  range,
  previewScheduleByRowId: externalPreviewMap,
  onStartInteraction,
  onCommitSchedule,
  onCommitConnect,
}: UseGanttDragOptions): UseGanttDragResult {
  const [rawActiveDrag, setRawActiveDrag] = useState<ScopedActiveGanttDrag | null>(null);
  const [rawActiveConnect, setRawActiveConnect] = useState<ScopedActiveGanttConnect | null>(null);
  const sessionRef = useRef<{ cleanup: () => void } | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const latestRef = useRef({
    sheetId,
    pxPerDay,
    zoom,
    calendar,
    svgRef,
    doc,
    result,
    visibleRows,
    range,
    externalPreviewMap,
    onStartInteraction,
    onCommitSchedule,
    onCommitConnect,
  });

  useEffect(() => {
    latestRef.current = {
      sheetId,
      pxPerDay,
      zoom,
      calendar,
      svgRef,
      doc,
      result,
      visibleRows,
      range,
      externalPreviewMap,
      onStartInteraction,
      onCommitSchedule,
      onCommitConnect,
    };
  }, [
    sheetId,
    pxPerDay,
    zoom,
    calendar,
    svgRef,
    doc,
    result,
    visibleRows,
    range,
    externalPreviewMap,
    onStartInteraction,
    onCommitSchedule,
    onCommitConnect,
  ]);

  const armClickSuppression = useCallback(() => {
    suppressClickRef.current = true;
    if (suppressTimerRef.current !== null) {
      clearTimeout(suppressTimerRef.current);
    }
    suppressTimerRef.current = setTimeout(() => {
      suppressClickRef.current = false;
      suppressTimerRef.current = null;
    }, 0);
  }, []);

  const cancelDrag = useCallback(() => {
    sessionRef.current?.cleanup();
    sessionRef.current = null;
    setRawActiveDrag(null);
    setRawActiveConnect(null);
  }, []);

  useEffect(() => {
    // Cancel any active pointer session when switching sheets or zoom levels.
    sessionRef.current?.cleanup();
    sessionRef.current = null;
  }, [sheetId, zoom]);

  useEffect(() => {
    return () => {
      sessionRef.current?.cleanup();
      sessionRef.current = null;
      if (suppressTimerRef.current !== null) {
        clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
    };
  }, []);

  const startScheduleDrag = useCallback(
    (params: StartScheduleDragParams, event: React.PointerEvent<SVGElement>) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      sessionRef.current?.cleanup();
      latestRef.current.onStartInteraction?.();

      const { rowId, rowIndex, mode, initial } = params;
      const startClientX = event.clientX;
      const startClientY = event.clientY;
      const sessionSheetId = latestRef.current.sheetId;
      const sessionZoom = latestRef.current.zoom;
      const pointerTarget = event.currentTarget;
      const pointerId = event.pointerId;

      try {
        pointerTarget.setPointerCapture(pointerId);
      } catch {
        // Some synthetic or detached SVG targets do not support pointer capture.
      }

      let activated = false;
      let cleaned = false;
      let latestPreview: GanttDragPreview | null = null;
      let prevCursor = '';
      let prevUserSelect = '';
      let lockedBodyStyle = false;

      const cleanup = () => {
        if (cleaned) {
          return;
        }
        cleaned = true;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown, true);
        if (lockedBodyStyle) {
          document.body.style.cursor = prevCursor;
          document.body.style.userSelect = prevUserSelect;
          lockedBodyStyle = false;
        }
        try {
          if (pointerTarget.hasPointerCapture(pointerId)) {
            pointerTarget.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore release errors if element unmounted during drag.
        }
        sessionRef.current = null;
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startClientX;
        const dy = moveEvent.clientY - startClientY;

        if (!activated) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
            return;
          }
          activated = true;
          prevCursor = document.body.style.cursor;
          prevUserSelect = document.body.style.userSelect;
          document.body.style.cursor = mode === 'MOVE' ? 'grabbing' : 'ew-resize';
          document.body.style.userSelect = 'none';
          lockedBodyStyle = true;
        }

        const nextPreview = computeGanttDragPreview({
          initial,
          mode,
          deltaX: dx,
          pxPerDay: latestRef.current.pxPerDay,
          calendar: latestRef.current.calendar,
        });
        if (!nextPreview) {
          return;
        }
        if (isSamePreview(latestPreview, nextPreview)) {
          return;
        }
        latestPreview = nextPreview;
        setRawActiveDrag({
          sheetId: sessionSheetId,
          zoom: sessionZoom,
          rowId,
          rowIndex,
          mode,
          isMilestone: initial.isMilestone,
          initial,
          preview: nextPreview,
        });
      };

      const onPointerUp = () => {
        const wasActivated = activated;
        const finalPreview = latestPreview;
        cleanup();
        if (!wasActivated) {
          return;
        }
        armClickSuppression();
        setRawActiveDrag(null);
        if (finalPreview !== null && !isScheduleDragNoop(initial, finalPreview)) {
          latestRef.current.onCommitSchedule?.(rowId, finalPreview, mode);
        }
      };

      const onPointerCancel = () => {
        const wasActivated = activated;
        cleanup();
        if (wasActivated) {
          armClickSuppression();
          setRawActiveDrag(null);
        }
      };

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== 'Escape') {
          return;
        }
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        const wasActivated = activated;
        cleanup();
        if (wasActivated) {
          armClickSuppression();
          setRawActiveDrag(null);
        }
      };

      sessionRef.current = { cleanup };
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [armClickSuppression],
  );

  const startConnectDrag = useCallback(
    (params: StartConnectDragParams, event: React.PointerEvent<SVGElement>) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      sessionRef.current?.cleanup();
      latestRef.current.onStartInteraction?.();

      const { sourceRowId, sourceRowIndex, sourceAnchor } = params;
      const startClientX = event.clientX;
      const startClientY = event.clientY;
      const sessionSheetId = latestRef.current.sheetId;
      const sessionZoom = latestRef.current.zoom;
      const pointerTarget = event.currentTarget;
      const pointerId = event.pointerId;

      try {
        pointerTarget.setPointerCapture(pointerId);
      } catch {
        // Some synthetic or detached SVG targets do not support pointer capture.
      }

      let activated = false;
      let cleaned = false;
      let latestTarget: ActiveGanttConnectTarget | null = null;
      let cachedTargetRowId: Id | null = null;
      let cachedValidation: { valid: boolean; reason?: string } | null = null;
      let prevCursor = '';
      let prevUserSelect = '';
      let lockedBodyStyle = false;

      const cleanup = () => {
        if (cleaned) {
          return;
        }
        cleaned = true;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('keydown', onKeyDown, true);
        if (lockedBodyStyle) {
          document.body.style.cursor = prevCursor;
          document.body.style.userSelect = prevUserSelect;
          lockedBodyStyle = false;
        }
        try {
          if (pointerTarget.hasPointerCapture(pointerId)) {
            pointerTarget.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore release errors if element unmounted during drag.
        }
        sessionRef.current = null;
      };

      const onPointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startClientX;
        const dy = moveEvent.clientY - startClientY;

        if (!activated) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
            return;
          }
          activated = true;
          prevCursor = document.body.style.cursor;
          prevUserSelect = document.body.style.userSelect;
          document.body.style.cursor = 'crosshair';
          document.body.style.userSelect = 'none';
          lockedBodyStyle = true;
        }

        const cur = latestRef.current;
        const svgEl = cur.svgRef?.current;
        const range = cur.range;
        const doc = cur.doc;
        const visibleRows = cur.visibleRows;
        if (!svgEl || !range || !doc || !visibleRows) {
          return;
        }

        const rect = svgEl.getBoundingClientRect();
        const canvasX = moveEvent.clientX - rect.left;
        const canvasY = moveEvent.clientY - rect.top;
        const pointerX = Math.min(range.totalWidth, Math.max(0, canvasX));
        const pointerY = Math.min(Math.max(0, rect.height), Math.max(0, canvasY));

        const hit = hitTestGanttBarTarget({
          canvasX,
          canvasY,
          visibleRows,
          result: cur.result ?? null,
          range,
          previewScheduleByRowId: cur.externalPreviewMap,
          sourceRowId,
        });

        let target: ActiveGanttConnectTarget | null = null;
        if (hit !== null) {
          if (hit.rowId !== cachedTargetRowId || cachedValidation === null) {
            cachedTargetRowId = hit.rowId;
            const validation = validateCreateGanttDependency(
              doc,
              cur.result ?? null,
              sourceRowId,
              hit.rowId,
            );
            cachedValidation = validation.ok
              ? { valid: true }
              : { valid: false, reason: validation.message };
          }
          target = {
            rowId: hit.rowId,
            rowIndex: hit.rowIndex,
            anchor: hit.anchor,
            valid: cachedValidation.valid,
            ...(cachedValidation.reason !== undefined ? { reason: cachedValidation.reason } : {}),
          };
        } else {
          cachedTargetRowId = null;
          cachedValidation = null;
        }

        latestTarget = target;
        setRawActiveConnect({
          sheetId: sessionSheetId,
          zoom: sessionZoom,
          sourceRowId,
          sourceRowIndex,
          sourceAnchor,
          pointerX,
          pointerY,
          target,
        });
      };

      const onPointerUp = () => {
        const wasActivated = activated;
        const finalTarget = latestTarget;
        cleanup();
        if (!wasActivated) {
          return;
        }
        armClickSuppression();
        setRawActiveConnect(null);
        // Dropping on any bar (valid or invalid) runs commit so invalid links toast with display numbers.
        if (finalTarget !== null) {
          latestRef.current.onCommitConnect?.(sourceRowId, finalTarget.rowId);
        }
      };

      const onPointerCancel = () => {
        const wasActivated = activated;
        cleanup();
        if (wasActivated) {
          armClickSuppression();
          setRawActiveConnect(null);
        }
      };

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key !== 'Escape') {
          return;
        }
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        const wasActivated = activated;
        cleanup();
        if (wasActivated) {
          armClickSuppression();
          setRawActiveConnect(null);
        }
      };

      sessionRef.current = { cleanup };
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('keydown', onKeyDown, true);
    },
    [armClickSuppression],
  );

  const shouldSuppressClick = useCallback(() => suppressClickRef.current, []);

  const activeDrag = useMemo<ActiveGanttDrag | null>(() => {
    if (!rawActiveDrag) {
      return null;
    }
    if (rawActiveDrag.sheetId !== sheetId || rawActiveDrag.zoom !== zoom) {
      return null;
    }
    return {
      rowId: rawActiveDrag.rowId,
      rowIndex: rawActiveDrag.rowIndex,
      mode: rawActiveDrag.mode,
      isMilestone: rawActiveDrag.isMilestone,
      initial: rawActiveDrag.initial,
      preview: rawActiveDrag.preview,
    };
  }, [rawActiveDrag, sheetId, zoom]);

  const activeConnect = useMemo<ActiveGanttConnect | null>(() => {
    if (!rawActiveConnect) {
      return null;
    }
    if (rawActiveConnect.sheetId !== sheetId || rawActiveConnect.zoom !== zoom) {
      return null;
    }
    return {
      sourceRowId: rawActiveConnect.sourceRowId,
      sourceRowIndex: rawActiveConnect.sourceRowIndex,
      sourceAnchor: rawActiveConnect.sourceAnchor,
      pointerX: rawActiveConnect.pointerX,
      pointerY: rawActiveConnect.pointerY,
      target: rawActiveConnect.target,
    };
  }, [rawActiveConnect, sheetId, zoom]);

  const previewScheduleByRowId = useMemo<ReadonlyMap<Id, GanttScheduleOverride> | undefined>(() => {
    if (!activeDrag) {
      return undefined;
    }
    return new Map<Id, GanttScheduleOverride>([[activeDrag.rowId, activeDrag.preview]]);
  }, [activeDrag]);

  return {
    activeDrag,
    activeConnect,
    previewScheduleByRowId,
    startScheduleDrag,
    startConnectDrag,
    shouldSuppressClick,
    cancelDrag,
  };
}
