'use client';

import type { VirtualItem } from '@tanstack/react-virtual';
import { CalendarRange } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { EngineResult, IsoDate } from '@/engine';
import type { Id, Row, SheetBundle } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/store/ui-store';
import { H_SCROLLBAR_HEIGHT, ROW_HEIGHT } from '../sheet/layout-constants';
import { hasOpenModalDialog, isEditableTarget } from '../sheet/use-sheet-shortcuts';
import {
  buildStatusOptionColorMap,
  countScheduledVisibleRows,
  getRowBarAnchor,
  type GanttRowAlert,
  type GanttScheduleOverride,
} from './gantt-bar-geometry';
import { GanttBars } from './gantt-bars';
import {
  GanttConnectorPreview,
  GanttDependencies,
  GanttDependencyContextMenu,
  type GanttDependencyMenuAnchor,
} from './gantt-dependencies';
import { computeVisibleDependencyArrows } from './gantt-dependency-geometry';
import {
  formatDragPreviewBadge,
  type GanttDragPreview,
  type GanttScheduleDragMode,
} from './gantt-drag-math';
import { GanttTimescale } from './gantt-timescale';
import { GanttTodayLine } from './gantt-today-line';
import { useGanttDrag } from './use-gantt-drag';
import {
  buildTimescaleTiers,
  computeCenteredScrollLeft,
  computeInitialGanttScrollLeft,
  computeTimelineRange,
  computeZoomAnchoredScrollLeft,
  getNonWorkingDayBands,
  getTodayCenterX,
  type NonWorkingDayBand,
  type TimelineRange,
  type TimescaleCell,
} from './timeline';

const GanttBackground = memo(function GanttBackground({
  totalWidth,
  totalHeight,
  nonWorkingBands,
  bottomCells,
}: {
  totalWidth: number;
  totalHeight: number;
  nonWorkingBands: readonly NonWorkingDayBand[];
  bottomCells: readonly TimescaleCell[];
}) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0"
      style={{ width: totalWidth, height: totalHeight }}
    >
      {nonWorkingBands.map((band) => (
        <div
          key={band.key}
          className="bg-muted/55 absolute top-0 bottom-0"
          style={{ left: band.x, width: band.width }}
        />
      ))}
      {bottomCells.map((cell) => (
        <div
          key={cell.key}
          className="border-border/35 absolute top-0 bottom-0 border-l"
          style={{ left: cell.x }}
        />
      ))}
    </div>
  );
});

export interface GanttViewProps {
  doc: SheetBundle;
  result: EngineResult | null;
  visibleRows: readonly VisibleRow[];
  virtualItems: readonly VirtualItem[];
  totalSize: number;
  today: IsoDate;
  hasActiveFilter: boolean;
  containerWidth?: number;
  scrollToTodayRef?: RefObject<(() => void) | null>;
  selectedRowIds?: ReadonlySet<Id>;
  activeRowId?: Id | null;
  criticalRowIds?: ReadonlySet<Id>;
  criticalDependencyIds?: ReadonlySet<Id>;
  totalFloatByRowId?: ReadonlyMap<Id, number>;
  alertByRowId?: ReadonlyMap<Id, GanttRowAlert>;
  previewScheduleByRowId?: ReadonlyMap<Id, GanttScheduleOverride>;
  onSelectRow?: (rowId: Id) => void;
  onOpenRowDetails?: (rowId: Id) => void;
  getBodyScrollTop?: () => number;
  onCommitSchedule?: (rowId: Id, preview: GanttDragPreview, mode: GanttScheduleDragMode) => void;
  onCommitConnect?: (predecessorRowId: Id, successorRowId: Id) => void;
  onDeleteDependency?: (dependencyId: Id) => void;
}

export function GanttView({
  doc,
  result,
  visibleRows,
  virtualItems,
  totalSize,
  today,
  hasActiveFilter,
  containerWidth = 0,
  scrollToTodayRef,
  selectedRowIds,
  activeRowId,
  criticalRowIds,
  criticalDependencyIds,
  totalFloatByRowId,
  alertByRowId,
  previewScheduleByRowId,
  onSelectRow,
  onOpenRowDetails,
  getBodyScrollTop,
  onCommitSchedule,
  onCommitConnect,
  onDeleteDependency,
}: GanttViewProps) {
  const ganttPaneRef = useRef<HTMLDivElement>(null);
  const timescaleViewportRef = useRef<HTMLDivElement>(null);
  const bodyViewportRef = useRef<HTMLDivElement>(null);
  const hScrollbarRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const prevSheetIdRef = useRef<string | null>(null);
  const initAppliedSheetIdRef = useRef<string | null>(null);
  const prevRangeRef = useRef<TimelineRange | null>(null);

  const [selectedDepState, setSelectedDepState] = useState<{ sheetId: Id; id: Id } | null>(null);
  const [dependencyMenuAnchor, setDependencyMenuAnchor] =
    useState<GanttDependencyMenuAnchor | null>(null);

  const zoom = doc.viewConfig.ganttZoom;
  const startColId = doc.viewConfig.startDateColId;
  const endColId = doc.viewConfig.endDateColId;
  const primaryColId = doc.viewConfig.primaryColId;
  const statusColId = doc.viewConfig.statusColId;
  const hasPercentMapping = doc.viewConfig.percentCompleteColId !== null;

  const rowById = useMemo(() => {
    const map = new Map<Id, Row>();
    for (const row of doc.rows) {
      map.set(row.id, row);
    }
    return map;
  }, [doc.rows]);

  const statusOptionColorById = useMemo(
    () => buildStatusOptionColorMap(doc.columns, statusColId),
    [doc.columns, statusColId],
  );

  // Derive timeline bounds from ALL sheet rows (not visibleRows) so collapsing parents never jumps the timeline.
  const { timelineDates, earliestTaskDate } = useMemo(() => {
    const dates: IsoDate[] = [];
    let earliest: IsoDate | null = null;

    const push = (val: unknown): void => {
      if (typeof val === 'string' && val.length > 0) {
        dates.push(val);
        if (earliest === null || val < earliest) {
          earliest = val;
        }
      }
    };

    for (const row of doc.rows) {
      const computed = result?.rows.get(row.id);
      if (computed) {
        push(computed.start);
        push(computed.end);
      } else {
        if (startColId !== null) push(row.cells[startColId]);
        if (endColId !== null) push(row.cells[endColId]);
      }
    }

    return { timelineDates: dates, earliestTaskDate: earliest };
  }, [doc.rows, result, startColId, endColId]);

  const timelineRange = useMemo(
    () => computeTimelineRange(timelineDates, today, zoom),
    [timelineDates, today, zoom],
  );

  const tiers = useMemo(
    () => buildTimescaleTiers(timelineRange, today),
    [timelineRange, today],
  );

  const calendar = useMemo(
    () => ({
      enabled: doc.sheet.workingDaysEnabled,
      workingWeekdays: doc.sheet.workingWeekdays,
    }),
    [doc.sheet.workingDaysEnabled, doc.sheet.workingWeekdays],
  );

  const nonWorkingBands = useMemo(
    () => getNonWorkingDayBands(timelineRange, calendar, zoom),
    [timelineRange, calendar, zoom],
  );

  const selectedDependencyId = useMemo(() => {
    if (!selectedDepState || selectedDepState.sheetId !== doc.sheet.id) {
      return null;
    }
    return doc.dependencies.some((dep) => dep.id === selectedDepState.id)
      ? selectedDepState.id
      : null;
  }, [selectedDepState, doc.sheet.id, doc.dependencies]);

  const activeMenuAnchor = useMemo(() => {
    if (!dependencyMenuAnchor || dependencyMenuAnchor.sheetId !== doc.sheet.id) {
      return null;
    }
    return doc.dependencies.some((dep) => dep.id === dependencyMenuAnchor.dependencyId)
      ? dependencyMenuAnchor
      : null;
  }, [dependencyMenuAnchor, doc.sheet.id, doc.dependencies]);

  const clearSelectedDependency = useCallback(() => {
    setSelectedDepState((prev) => (prev === null ? null : null));
    setDependencyMenuAnchor((prev) => (prev === null ? null : null));
  }, []);

  const handleSelectDependency = useCallback(
    (dependencyId: Id) => {
      setDependencyMenuAnchor((prev) => (prev === null ? null : null));
      setSelectedDepState({ sheetId: doc.sheet.id, id: dependencyId });
    },
    [doc.sheet.id],
  );

  const handleOpenDependencyMenu = useCallback(
    (dependencyId: Id, label: string, clientX: number, clientY: number) => {
      setSelectedDepState({ sheetId: doc.sheet.id, id: dependencyId });
      setDependencyMenuAnchor({
        sheetId: doc.sheet.id,
        dependencyId,
        label,
        x: clientX,
        y: clientY,
      });
    },
    [doc.sheet.id],
  );

  const handleCloseDependencyMenu = useCallback(() => {
    setDependencyMenuAnchor(null);
  }, []);

  const handleDeleteSelectedDependency = useCallback(
    (dependencyId: Id) => {
      // Clear before dispatch so Undo does not unexpectedly re-select the restored arrow.
      clearSelectedDependency();
      onDeleteDependency?.(dependencyId);
    },
    [clearSelectedDependency, onDeleteDependency],
  );

  const {
    activeDrag,
    activeConnect,
    previewScheduleByRowId: dragPreviewMap,
    startScheduleDrag,
    startConnectDrag,
    shouldSuppressClick,
  } = useGanttDrag({
    sheetId: doc.sheet.id,
    pxPerDay: timelineRange.pxPerDay,
    zoom,
    calendar,
    svgRef,
    doc,
    result,
    visibleRows,
    range: timelineRange,
    previewScheduleByRowId,
    onStartInteraction: clearSelectedDependency,
    onCommitSchedule,
    onCommitConnect,
  });

  const mergedPreviewMap = useMemo<ReadonlyMap<Id, GanttScheduleOverride> | undefined>(() => {
    if (!previewScheduleByRowId) {
      return dragPreviewMap;
    }
    if (!dragPreviewMap) {
      return previewScheduleByRowId;
    }
    const merged = new Map(previewScheduleByRowId);
    for (const [id, override] of dragPreviewMap) {
      merged.set(id, override);
    }
    return merged;
  }, [previewScheduleByRowId, dragPreviewMap]);

  const scheduledBarCount = useMemo(
    () => countScheduledVisibleRows(visibleRows, result, mergedPreviewMap),
    [visibleRows, result, mergedPreviewMap],
  );

  // Independent of `activeConnect` so pointermove during CONNECT never re-renders arrows.
  const dependencyArrows = useMemo(
    () =>
      computeVisibleDependencyArrows({
        dependencies: doc.dependencies,
        result,
        visibleRows,
        virtualItems,
        range: timelineRange,
        previewScheduleByRowId: mergedPreviewMap,
        criticalDependencyIds,
      }),
    [
      doc.dependencies,
      result,
      visibleRows,
      virtualItems,
      timelineRange,
      mergedPreviewMap,
      criticalDependencyIds,
    ],
  );

  const handleBarClick = useCallback(
    (rowId: Id) => {
      if (shouldSuppressClick()) {
        return;
      }
      clearSelectedDependency();
      onSelectRow?.(rowId);
    },
    [onSelectRow, shouldSuppressClick, clearSelectedDependency],
  );

  const handleBarDoubleClick = useCallback(
    (rowId: Id) => {
      if (shouldSuppressClick()) {
        return;
      }
      clearSelectedDependency();
      onOpenRowDetails?.(rowId);
    },
    [onOpenRowDetails, shouldSuppressClick, clearSelectedDependency],
  );

  const handleBodyPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target;
      if (
        target instanceof Element &&
        (target.closest('[data-gantt-dependency-id]') !== null ||
          target.closest('[data-slot="gantt-dependency-menu"]') !== null)
      ) {
        return;
      }
      clearSelectedDependency();
    },
    [clearSelectedDependency],
  );

  // Clear selected arrow on Grid cell navigation or entering cell edit mode.
  useEffect(() => {
    return useUiStore.subscribe((state, prev) => {
      if (state.activeCell !== prev.activeCell || state.editingCell !== prev.editingCell) {
        clearSelectedDependency();
      }
    });
  }, [clearSelectedDependency]);

  // Deselect arrow when clicking outside the Gantt pane (except inside its context menu).
  useEffect(() => {
    if (selectedDependencyId === null && activeMenuAnchor === null) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-slot="gantt-dependency-menu"]')) {
        return;
      }
      if (ganttPaneRef.current && target instanceof Node && ganttPaneRef.current.contains(target)) {
        return;
      }
      clearSelectedDependency();
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [selectedDependencyId, activeMenuAnchor, clearSelectedDependency]);

  // Capture Delete/Backspace/Escape before GridView's bubble-phase keyboard handler.
  useEffect(() => {
    if (selectedDependencyId === null) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest('[data-gantt-dependency-id]') !== null
      ) {
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }
      if (useUiStore.getState().editingCell !== null) {
        return;
      }
      if (hasOpenModalDialog(typeof document !== 'undefined' ? document : null)) {
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        event.stopPropagation();
        handleDeleteSelectedDependency(selectedDependencyId);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        clearSelectedDependency();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [selectedDependencyId, handleDeleteSelectedDependency, clearSelectedDependency]);

  const connectFeedbackBadge = useMemo(() => {
    const target = activeConnect?.target;
    if (!target || target.valid || !target.reason) {
      return null;
    }
    const rowTop = target.rowIndex * ROW_HEIGHT;
    const scrollTop = getBodyScrollTop?.() ?? 0;
    const flipBelow = target.rowIndex === 0 || rowTop - scrollTop < 32;
    const top = flipBelow ? rowTop + ROW_HEIGHT + 4 : rowTop - 26;
    const centerX = (target.anchor.leftX + target.anchor.rightX) / 2;
    const left = Math.min(Math.max(96, timelineRange.totalWidth - 96), Math.max(96, centerX));
    return {
      left,
      top,
      text: target.reason,
    };
  }, [activeConnect, timelineRange.totalWidth, getBodyScrollTop]);

  const dragPreviewBadge = useMemo(() => {
    if (!activeDrag) {
      return null;
    }
    const computed = result?.rows.get(activeDrag.rowId);
    const anchor = getRowBarAnchor(
      computed,
      activeDrag.rowIndex,
      timelineRange,
      activeDrag.preview,
    );
    if (!anchor) {
      return null;
    }
    const rowTop = activeDrag.rowIndex * ROW_HEIGHT;
    const scrollTop = getBodyScrollTop?.() ?? 0;
    const flipBelow = activeDrag.rowIndex === 0 || rowTop - scrollTop < 32;
    const top = flipBelow ? rowTop + ROW_HEIGHT + 4 : rowTop - 26;
    const centerX = (anchor.leftX + anchor.rightX) / 2;
    const left = Math.min(Math.max(72, timelineRange.totalWidth - 72), Math.max(72, centerX));
    return {
      left,
      top,
      text: formatDragPreviewBadge(activeDrag.preview, activeDrag.isMilestone),
    };
  }, [activeDrag, result, timelineRange, getBodyScrollTop]);

  const applyHorizontalScroll = useCallback((left: number, record = true) => {
    if (timescaleViewportRef.current) {
      timescaleViewportRef.current.scrollLeft = left;
    }
    if (bodyViewportRef.current) {
      bodyViewportRef.current.scrollLeft = left;
    }
    if (record) {
      useUiStore.getState().setGanttScrollLeft(left);
    }
  }, []);

  const handleProxyScroll = useCallback(() => {
    const proxy = hScrollbarRef.current;
    if (!proxy) {
      return;
    }
    applyHorizontalScroll(proxy.scrollLeft, true);
  }, [applyHorizontalScroll]);

  // Synchronously initialize scroll position on sheet open/switch and anchor center day across zoom changes.
  useLayoutEffect(() => {
    const proxy = hScrollbarRef.current;
    if (!proxy) {
      return;
    }

    const sheetId = doc.sheet.id;
    const prevSheetId = prevSheetIdRef.current;
    const prevRange = prevRangeRef.current;
    const viewportWidth = proxy.clientWidth;

    if (prevSheetId !== sheetId || initAppliedSheetIdRef.current !== sheetId) {
      prevSheetIdRef.current = sheetId;
      prevRangeRef.current = timelineRange;

      const uiState = useUiStore.getState();
      if (uiState.ganttScrollInitialized) {
        initAppliedSheetIdRef.current = sheetId;
        const clamped = Math.min(
          Math.max(0, timelineRange.totalWidth - viewportWidth),
          Math.max(0, uiState.ganttScrollLeft),
        );
        proxy.scrollLeft = clamped;
        applyHorizontalScroll(clamped, false);
        return;
      }

      if (viewportWidth > 0) {
        initAppliedSheetIdRef.current = sheetId;
        const initialLeft = computeInitialGanttScrollLeft({
          range: timelineRange,
          today,
          earliestTaskDate,
          viewportWidth,
        });
        proxy.scrollLeft = initialLeft;
        applyHorizontalScroll(initialLeft, true);
      }
      return;
    }

    if (prevRange !== null && prevRange.zoom !== timelineRange.zoom) {
      const anchoredLeft = computeZoomAnchoredScrollLeft({
        prevRange,
        nextRange: timelineRange,
        prevScrollLeft: proxy.scrollLeft,
        viewportWidth,
      });
      prevRangeRef.current = timelineRange;
      proxy.scrollLeft = anchoredLeft;
      applyHorizontalScroll(anchoredLeft, true);
      return;
    }

    prevRangeRef.current = timelineRange;

    // Keep timescale and body viewports locked to proxy scrollLeft when range totalWidth updates.
    const clamped = Math.min(
      Math.max(0, timelineRange.totalWidth - viewportWidth),
      Math.max(0, proxy.scrollLeft),
    );
    if (clamped !== proxy.scrollLeft) {
      proxy.scrollLeft = clamped;
    }
    applyHorizontalScroll(clamped, false);
  }, [doc.sheet.id, timelineRange, today, earliestTaskDate, containerWidth, applyHorizontalScroll]);

  useEffect(() => {
    if (!scrollToTodayRef) {
      return;
    }
    scrollToTodayRef.current = () => {
      const proxy = hScrollbarRef.current;
      if (!proxy) {
        return;
      }
      const centerX = getTodayCenterX(today, timelineRange);
      if (centerX === null) {
        return;
      }
      const targetLeft = computeCenteredScrollLeft(
        centerX,
        proxy.clientWidth,
        timelineRange.totalWidth,
      );
      proxy.scrollTo({ left: targetLeft, behavior: 'smooth' });
    };
    return () => {
      scrollToTodayRef.current = null;
    };
  }, [scrollToTodayRef, today, timelineRange]);

  useEffect(() => {
    const pane = ganttPaneRef.current;
    if (!pane) {
      return;
    }

    const onWheel = (event: WheelEvent): void => {
      const proxy = hScrollbarRef.current;
      if (!proxy) {
        return;
      }
      const maxScrollLeft = proxy.scrollWidth - proxy.clientWidth;
      if (maxScrollLeft <= 0) {
        return;
      }
      const hasHorizontalDelta = Math.abs(event.deltaX) > 0;
      const isShiftWheel = event.shiftKey && Math.abs(event.deltaY) > 0;
      if (!hasHorizontalDelta && !isShiftWheel) {
        return;
      }

      const delta = hasHorizontalDelta ? event.deltaX : event.deltaY;
      const next = Math.min(maxScrollLeft, Math.max(0, proxy.scrollLeft + delta));
      if (next !== proxy.scrollLeft || isShiftWheel) {
        proxy.scrollLeft = next;
        event.preventDefault();
      }
    };

    pane.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      pane.removeEventListener('wheel', onWheel);
    };
  }, []);

  return (
    // Keep root free of overflow-hidden so sticky top timescale and sticky bottom scrollbar attach to BodyScroller.
    <div ref={ganttPaneRef} className="flex min-h-full min-w-0 flex-1 flex-col">
      <GanttTimescale
        range={timelineRange}
        tiers={tiers}
        timescaleViewportRef={timescaleViewportRef}
      />

      <div className="relative flex min-w-0 flex-1">
        <div
          ref={bodyViewportRef}
          onPointerDown={handleBodyPointerDown}
          className="bg-background relative min-w-0 flex-1 overflow-x-hidden overflow-y-hidden"
          aria-label="Gantt timeline"
        >
        {visibleRows.length === 0 ? (
          <div
            className="relative h-40 min-w-full"
            style={{ width: timelineRange.totalWidth }}
          >
            <div className="pointer-events-none absolute top-0 left-0 h-full" style={{ width: timelineRange.totalWidth }}>
              {nonWorkingBands.map((band) => (
                <div
                  key={band.key}
                  aria-hidden="true"
                  className="bg-muted/55 absolute top-0 bottom-0"
                  style={{ left: band.x, width: band.width }}
                />
              ))}
              {tiers.bottom.map((cell) => (
                <div
                  key={cell.key}
                  aria-hidden="true"
                  className="border-border/35 absolute top-0 bottom-0 border-l"
                  style={{ left: cell.x }}
                />
              ))}
              <GanttTodayLine today={today} range={timelineRange} height="100%" />
            </div>
          </div>
        ) : (
          <>
            <div
              className="relative"
              style={{ width: timelineRange.totalWidth, minWidth: '100%', height: totalSize }}
            >
              {/* Coordinate-locked background layer anchored at left: 0 with exact totalWidth. */}
              <GanttBackground
                totalWidth={timelineRange.totalWidth}
                totalHeight={totalSize}
                nonWorkingBands={nonWorkingBands}
                bottomCells={tiers.bottom}
              />

              {/* Horizontal row stripes & borders match GridView virtual items pixel-for-pixel. */}
              {virtualItems.map((virtualItem) => {
                const visibleRow = visibleRows[virtualItem.index];
                if (!visibleRow) {
                  return null;
                }
                const isSelected = selectedRowIds?.has(visibleRow.rowId) ?? false;
                return (
                  <div
                    key={visibleRow.rowId}
                    aria-hidden="true"
                    className={cn(
                      'border-border/70 pointer-events-none border-b',
                      isSelected
                        ? 'bg-sky-50/80'
                        : visibleRow.isParent
                          ? 'bg-neutral-50/75'
                          : undefined,
                      visibleRow.isContext && 'opacity-65',
                    )}
                    style={{
                      position: 'absolute',
                      top: virtualItem.start,
                      left: 0,
                      width: timelineRange.totalWidth,
                      minWidth: '100%',
                      height: ROW_HEIGHT,
                    }}
                  />
                );
              })}

              {/* SVG layer anchored at left: 0: dependencies -> bars -> live connector preview. */}
              <svg
                ref={svgRef}
                data-slot="gantt-canvas"
                role="group"
                aria-label="Gantt chart bars"
                width={timelineRange.totalWidth}
                height={totalSize}
                className="pointer-events-none absolute top-0 left-0 overflow-hidden"
              >
                <GanttDependencies
                  arrows={dependencyArrows}
                  selectedDependencyId={selectedDependencyId}
                  onSelectDependency={handleSelectDependency}
                  onDeleteDependency={handleDeleteSelectedDependency}
                  onClearSelection={clearSelectedDependency}
                  onOpenDependencyMenu={handleOpenDependencyMenu}
                />
                <GanttBars
                  virtualItems={virtualItems}
                  visibleRows={visibleRows}
                  rowById={rowById}
                  result={result}
                  range={timelineRange}
                  primaryColId={primaryColId}
                  statusColId={statusColId}
                  statusOptionColorById={statusOptionColorById}
                  hasPercentMapping={hasPercentMapping}
                  selectedRowIds={selectedRowIds}
                  activeRowId={activeRowId}
                  criticalRowIds={criticalRowIds}
                  totalFloatByRowId={totalFloatByRowId}
                  alertByRowId={alertByRowId}
                  previewScheduleByRowId={mergedPreviewMap}
                  onBarClick={handleBarClick}
                  onBarDoubleClick={handleBarDoubleClick}
                  activeDragRowId={activeDrag?.rowId ?? null}
                  activeDragMode={activeDrag?.mode ?? null}
                  onStartBarDrag={onCommitSchedule ? startScheduleDrag : undefined}
                  isConnecting={activeConnect !== null}
                  connectSourceRowId={activeConnect?.sourceRowId ?? null}
                  connectTargetRowId={activeConnect?.target?.rowId ?? null}
                  connectTargetValid={activeConnect?.target?.valid ?? false}
                  onStartConnect={onCommitConnect ? startConnectDrag : undefined}
                />
                <GanttConnectorPreview activeConnect={activeConnect} />
              </svg>

              {dragPreviewBadge !== null ? (
                <div
                  data-slot="gantt-drag-preview"
                  className="bg-popover text-popover-foreground border-border pointer-events-none absolute z-20 -translate-x-1/2 rounded border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap tabular-nums shadow-sm"
                  style={{ left: dragPreviewBadge.left, top: dragPreviewBadge.top }}
                >
                  {dragPreviewBadge.text}
                </div>
              ) : null}

              {connectFeedbackBadge !== null ? (
                <div
                  data-slot="gantt-connect-feedback"
                  className="pointer-events-none absolute z-20 -translate-x-1/2 rounded border border-red-300 bg-red-50 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-red-700 shadow-sm"
                  style={{ left: connectFeedbackBadge.left, top: connectFeedbackBadge.top }}
                >
                  {connectFeedbackBadge.text}
                </div>
              ) : null}

              <GanttTodayLine today={today} range={timelineRange} height={totalSize} />
            </div>

            {/* Matching trailing blank row aligns with GridView's + Add row footer. */}
            {!hasActiveFilter ? (
              <div
                aria-hidden="true"
                className="border-border/70 border-b"
                style={{ width: timelineRange.totalWidth, minWidth: '100%', height: ROW_HEIGHT }}
              />
            ) : null}
          </>
        )}
        </div>

        {visibleRows.length > 0 && scheduledBarCount === 0 ? (
          <div
            data-slot="gantt-empty-dates-overlay"
            role="status"
            className="pointer-events-none absolute inset-0 z-10"
          >
            <div className="sticky top-10 flex h-[min(100%,calc(100vh-14rem))] items-center justify-center p-4">
              <div className="bg-background/90 border-border/80 text-muted-foreground flex max-w-xs items-center gap-2 rounded-lg border px-3.5 py-2 text-center text-xs shadow-xs backdrop-blur-[2px]">
                <CalendarRange className="size-4 shrink-0 opacity-80" aria-hidden="true" />
                <span>Enter Start and End dates in the grid to display timeline bars</span>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div
        aria-hidden="true"
        className="border-border bg-background sticky bottom-0 z-20 shrink-0 border-t"
      >
        <div
          ref={hScrollbarRef}
          onScroll={handleProxyScroll}
          className="w-full overflow-x-auto overflow-y-hidden"
          style={{ height: H_SCROLLBAR_HEIGHT }}
        >
          <div style={{ width: timelineRange.totalWidth, height: 1 }} />
        </div>
      </div>

      <GanttDependencyContextMenu
        anchor={activeMenuAnchor}
        onClose={handleCloseDependencyMenu}
        onDelete={handleDeleteSelectedDependency}
      />
    </div>
  );
}
