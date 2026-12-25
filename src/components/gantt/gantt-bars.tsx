'use client';

import type { VirtualItem } from '@tanstack/react-virtual';
import { memo, useId } from 'react';
import type { ComputedRow, EngineResult } from '@/engine';
import type { ColorToken, Id, Row } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import { cn } from '@/lib/utils';
import {
  GANTT_ALERT_STROKE_CLASSES,
  GANTT_DEPENDENCY_CLASSES,
  GANTT_PARENT_CLASSES,
  getGanttColorClasses,
} from '../sheet/color-tokens';
import {
  buildGanttBarAriaLabel,
  buildGanttBarTooltip,
  buildMilestoneDiamondPoints,
  computeRowBarGeometry,
  resolveBarColorToken,
  resolveBarLabel,
  resolveGanttBarKeyAction,
  type GanttBarLabelLayout,
  type GanttRowAlert,
  type GanttRowBarGeometry,
  type GanttScheduleOverride,
} from './gantt-bar-geometry';
import { getConnectorHandleGeometry } from './gantt-dependency-geometry';
import {
  getLeafResizeHandlesGeometry,
  type GanttInitialSchedule,
  type GanttScheduleDragMode,
} from './gantt-drag-math';
import type { TimelineRange } from './timeline';
import type { StartConnectDragParams, StartScheduleDragParams } from './use-gantt-drag';

export interface GanttBarsProps {
  virtualItems: readonly VirtualItem[];
  visibleRows: readonly VisibleRow[];
  rowById: ReadonlyMap<Id, Row>;
  result: EngineResult | null;
  range: TimelineRange;
  primaryColId: Id;
  statusColId: Id | null;
  statusOptionColorById: ReadonlyMap<Id, ColorToken>;
  hasPercentMapping: boolean;
  selectedRowIds?: ReadonlySet<Id>;
  activeRowId?: Id | null;
  criticalRowIds?: ReadonlySet<Id>;
  totalFloatByRowId?: ReadonlyMap<Id, number>;
  alertByRowId?: ReadonlyMap<Id, GanttRowAlert>;
  previewScheduleByRowId?: ReadonlyMap<Id, GanttScheduleOverride>;
  onBarClick?: (rowId: Id) => void;
  onBarDoubleClick?: (rowId: Id) => void;
  activeDragRowId?: Id | null;
  activeDragMode?: GanttScheduleDragMode | null;
  onStartBarDrag?: (
    params: StartScheduleDragParams,
    event: React.PointerEvent<SVGElement>,
  ) => void;
  isConnecting?: boolean;
  connectSourceRowId?: Id | null;
  connectTargetRowId?: Id | null;
  connectTargetValid?: boolean;
  onStartConnect?: (
    params: StartConnectDragParams,
    event: React.PointerEvent<SVGElement>,
  ) => void;
}

interface ClipPathEntry {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
}

interface RenderBarEntry {
  row: Row;
  rowIndex: number;
  visibleRow: VisibleRow;
  computed: ComputedRow | undefined;
  geometry: GanttRowBarGeometry;
  label: GanttBarLabelLayout | null;
  tooltip: string;
  ariaLabel: string;
  colorToken: ColorToken;
  isCritical: boolean;
  isSelected: boolean;
  isActive: boolean;
  alert: GanttRowAlert | null;
  clipId: string | null;
}

function GanttBarsComponent({
  virtualItems,
  visibleRows,
  rowById,
  result,
  range,
  primaryColId,
  statusColId,
  statusOptionColorById,
  hasPercentMapping,
  selectedRowIds,
  activeRowId,
  criticalRowIds,
  totalFloatByRowId,
  alertByRowId,
  previewScheduleByRowId,
  onBarClick,
  onBarDoubleClick,
  activeDragRowId,
  activeDragMode,
  onStartBarDrag,
  isConnecting = false,
  connectSourceRowId = null,
  connectTargetRowId = null,
  connectTargetValid = false,
  onStartConnect,
}: GanttBarsProps) {
  // React 19 useId() may include colons/wrapper characters that break SVG url(#...) references.
  const clipIdPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  const clipPaths: ClipPathEntry[] = [];
  const entries: RenderBarEntry[] = [];

  for (const virtualItem of virtualItems) {
    const visibleRow = visibleRows[virtualItem.index];
    if (!visibleRow) {
      continue;
    }
    const row = rowById.get(visibleRow.rowId);
    if (!row) {
      continue;
    }
    const computed = result?.rows.get(visibleRow.rowId);
    const scheduleOverride = previewScheduleByRowId?.get(row.id);
    const geometry = computeRowBarGeometry(computed, virtualItem.index, range, {
      hasPercentMapping,
      ...(scheduleOverride !== undefined ? { scheduleOverride } : {}),
    });
    if (!geometry) {
      continue;
    }

    let clipId: string | null = null;
    if (
      geometry.kind === 'leaf' &&
      geometry.progressWidth > 0 &&
      geometry.progressWidth < geometry.width
    ) {
      clipId = `${clipIdPrefix}-b-${virtualItem.index}`;
      clipPaths.push({
        id: clipId,
        x: geometry.x,
        y: geometry.y,
        width: geometry.width,
        height: geometry.height,
        rx: geometry.rx,
      });
    }

    const rawName = row.cells[primaryColId];
    const name = typeof rawName === 'string' ? rawName : '';
    const isCritical = criticalRowIds?.has(row.id) ?? false;
    const isSelected = selectedRowIds?.has(row.id) ?? false;
    const isActive = activeRowId === row.id;
    const alert = alertByRowId?.get(row.id) ?? null;

    const tooltipParams = {
      name,
      displayNumber: visibleRow.displayNumber,
      geometry,
      hasPercentMapping,
      percentComplete: computed?.percentComplete ?? null,
      alert,
      isCritical: criticalRowIds !== undefined ? isCritical : undefined,
      totalFloatDays: totalFloatByRowId?.get(row.id),
    };

    entries.push({
      row,
      rowIndex: virtualItem.index,
      visibleRow,
      computed,
      geometry,
      label: resolveBarLabel(rawName, geometry, range),
      tooltip: buildGanttBarTooltip(tooltipParams),
      ariaLabel: buildGanttBarAriaLabel(tooltipParams),
      colorToken: isCritical ? 'red' : resolveBarColorToken(row, statusColId, statusOptionColorById),
      isCritical,
      isSelected,
      isActive,
      alert,
      clipId,
    });
  }

  return (
    <g data-slot="gantt-bars">
      {clipPaths.length > 0 ? (
        <defs>
          {clipPaths.map((clip) => (
            <clipPath key={clip.id} id={clip.id}>
              <rect
                x={clip.x}
                y={clip.y}
                width={clip.width}
                height={clip.height}
                rx={clip.rx}
                ry={clip.rx}
              />
            </clipPath>
          ))}
        </defs>
      ) : null}

      {entries.map((entry) => {
        const {
          row,
          rowIndex,
          visibleRow,
          computed,
          geometry,
          label,
          tooltip,
          ariaLabel,
          colorToken,
          isCritical,
          isSelected,
          isActive,
          alert,
          clipId,
        } = entry;

        const isDraggingThis = activeDragRowId === row.id;
        const isConnectSource = isConnecting && connectSourceRowId === row.id;
        const isConnectTarget = isConnecting && connectTargetRowId === row.id;
        const canDrag = onStartBarDrag !== undefined && geometry.kind !== 'parent';
        const showConnectorHandle =
          onStartConnect !== undefined &&
          activeDragRowId == null &&
          (!isConnecting || isConnectSource);
        const leafHandles =
          geometry.kind === 'leaf' && canDrag ? getLeafResizeHandlesGeometry(geometry) : null;
        const connectorHandle = showConnectorHandle
          ? getConnectorHandleGeometry(
              geometry,
              range.totalWidth,
              leafHandles ? leafHandles.right.x + leafHandles.right.width : null,
            )
          : null;
        const initialSchedule: GanttInitialSchedule | null =
          canDrag && computed
            ? {
                start: computed.start,
                end: computed.end,
                duration: computed.duration,
                isMilestone: computed.isMilestone,
              }
            : null;
        const cursorClass = !canDrag
          ? 'cursor-default'
          : isDraggingThis
            ? activeDragMode === 'MOVE'
              ? 'cursor-grabbing'
              : 'cursor-ew-resize'
            : 'cursor-grab';

        const handleBodyPointerDown =
          canDrag && initialSchedule !== null
            ? (event: React.PointerEvent<SVGElement>) => {
                onStartBarDrag(
                  {
                    rowId: row.id,
                    rowIndex,
                    mode: 'MOVE',
                    initial: initialSchedule,
                  },
                  event,
                );
              }
            : undefined;

        const connectRingClass = connectTargetValid
          ? GANTT_DEPENDENCY_CLASSES.connectValid.ring
          : GANTT_DEPENDENCY_CLASSES.connectInvalid.ring;

        return (
          <g
            key={row.id}
            tabIndex={0}
            role="button"
            aria-label={ariaLabel}
            data-row-id={row.id}
            data-gantt-bar-kind={geometry.kind}
            data-gantt-parent={geometry.kind === 'parent' ? 'true' : undefined}
            data-gantt-critical={isCritical ? 'true' : undefined}
            data-gantt-alert={alert ?? undefined}
            data-gantt-context={visibleRow.isContext ? 'true' : undefined}
            data-gantt-dragging={isDraggingThis ? 'true' : undefined}
            className={cn(
              'group/bar focus-visible:outline-ring pointer-events-auto outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
              cursorClass,
              visibleRow.isContext && 'opacity-45',
            )}
            onPointerDown={handleBodyPointerDown}
            onClick={() => onBarClick?.(row.id)}
            onDoubleClick={() => onBarDoubleClick?.(row.id)}
            onKeyDown={(event) => {
              const action = resolveGanttBarKeyAction(event);
              if (!action) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              if (action === 'select') {
                onBarClick?.(row.id);
              } else if (action === 'open_details') {
                onBarClick?.(row.id);
                onBarDoubleClick?.(row.id);
              } else if (action === 'blur') {
                event.currentTarget.blur();
              }
            }}
          >
            <title>{tooltip}</title>

            {geometry.kind === 'leaf'
              ? (() => {
                  const palette = getGanttColorClasses(colorToken);
                  const handles = leafHandles;
                  const gripY = geometry.y + (geometry.height - 10) / 2;
                  return (
                    <>
                      <rect
                        x={geometry.x}
                        y={geometry.y}
                        width={geometry.width}
                        height={geometry.height}
                        rx={geometry.rx}
                        ry={geometry.rx}
                        className={cn(
                          palette.barFill,
                          'transition-opacity group-hover/bar:opacity-90',
                        )}
                      />
                      {geometry.progressWidth > 0 ? (
                        geometry.progressWidth >= geometry.width ? (
                          <rect
                            x={geometry.x}
                            y={geometry.y}
                            width={geometry.width}
                            height={geometry.height}
                            rx={geometry.rx}
                            ry={geometry.rx}
                            className={palette.progressFill}
                          />
                        ) : (
                          <rect
                            x={geometry.x}
                            y={geometry.y}
                            width={geometry.progressWidth}
                            height={geometry.height}
                            clipPath={clipId !== null ? `url(#${clipId})` : undefined}
                            className={palette.progressFill}
                          />
                        )
                      ) : null}
                      <rect
                        x={geometry.x}
                        y={geometry.y}
                        width={geometry.width}
                        height={geometry.height}
                        rx={geometry.rx}
                        ry={geometry.rx}
                        fill="none"
                        strokeWidth={isCritical || isDraggingThis ? 1.5 : 1}
                        className={cn(
                          palette.barStroke,
                          'group-focus-visible/bar:stroke-primary',
                          (isActive || isSelected || isDraggingThis) && 'stroke-primary',
                        )}
                      />
                      {alert !== null ? (
                        <rect
                          x={geometry.x - 1.5}
                          y={geometry.y - 1.5}
                          width={geometry.width + 3}
                          height={geometry.height + 3}
                          rx={geometry.rx + 1}
                          ry={geometry.rx + 1}
                          fill="none"
                          strokeWidth={alert === 'COMPLETE' ? 1.5 : 2}
                          className={cn('pointer-events-none', GANTT_ALERT_STROKE_CLASSES[alert])}
                        />
                      ) : null}
                      {isConnectTarget ? (
                        <rect
                          data-gantt-connect-target={connectTargetValid ? 'valid' : 'invalid'}
                          x={geometry.x - 2}
                          y={geometry.y - 2}
                          width={geometry.width + 4}
                          height={geometry.height + 4}
                          rx={geometry.rx + 2}
                          ry={geometry.rx + 2}
                          fill="none"
                          strokeWidth={2}
                          strokeDasharray={connectTargetValid ? undefined : '3 2'}
                          className={cn('pointer-events-none', connectRingClass)}
                        />
                      ) : null}
                      {handles !== null && initialSchedule !== null ? (
                        <>
                          <rect
                            x={geometry.x + 2}
                            y={gripY}
                            width={2}
                            height={10}
                            rx={1}
                            className="fill-foreground/60 pointer-events-none opacity-0 transition-opacity group-hover/bar:opacity-55"
                          />
                          <rect
                            x={geometry.x + geometry.width - 4}
                            y={gripY}
                            width={2}
                            height={10}
                            rx={1}
                            className="fill-foreground/60 pointer-events-none opacity-0 transition-opacity group-hover/bar:opacity-55"
                          />
                          <rect
                            data-gantt-handle="resize-start"
                            x={handles.left.x}
                            y={geometry.y}
                            width={handles.left.width}
                            height={geometry.height}
                            fill="transparent"
                            className="cursor-ew-resize"
                            onPointerDown={(event) => {
                              event.stopPropagation();
                              onStartBarDrag?.(
                                {
                                  rowId: row.id,
                                  rowIndex,
                                  mode: 'RESIZE_START',
                                  initial: initialSchedule,
                                },
                                event,
                              );
                            }}
                          />
                          <rect
                            data-gantt-handle="resize-end"
                            x={handles.right.x}
                            y={geometry.y}
                            width={handles.right.width}
                            height={geometry.height}
                            fill="transparent"
                            className="cursor-ew-resize"
                            onPointerDown={(event) => {
                              event.stopPropagation();
                              onStartBarDrag?.(
                                {
                                  rowId: row.id,
                                  rowIndex,
                                  mode: 'RESIZE_END',
                                  initial: initialSchedule,
                                },
                                event,
                              );
                            }}
                          />
                        </>
                      ) : null}
                    </>
                  );
                })()
              : geometry.kind === 'parent'
                ? (() => {
                    const parentStyle = isCritical
                      ? GANTT_PARENT_CLASSES.critical
                      : GANTT_PARENT_CLASSES.default;
                    return (
                      <>
                        <path
                          d={geometry.path}
                          strokeWidth={1}
                          className={cn(
                            parentStyle.fill,
                            parentStyle.stroke,
                            'group-focus-visible/bar:stroke-primary transition-opacity group-hover/bar:opacity-85',
                            (isActive || isSelected) && 'stroke-primary',
                          )}
                        />
                        {alert !== null ? (
                          <path
                            d={geometry.path}
                            fill="none"
                            strokeWidth={alert === 'COMPLETE' ? 1.5 : 2}
                            className={cn('pointer-events-none', GANTT_ALERT_STROKE_CLASSES[alert])}
                          />
                        ) : null}
                        {isConnectTarget ? (
                          <path
                            data-gantt-connect-target={connectTargetValid ? 'valid' : 'invalid'}
                            d={geometry.path}
                            fill="none"
                            strokeWidth={2}
                            strokeDasharray={connectTargetValid ? undefined : '3 2'}
                            className={cn('pointer-events-none', connectRingClass)}
                          />
                        ) : null}
                      </>
                    );
                  })()
                : (() => {
                    const palette = getGanttColorClasses(colorToken);
                    return (
                      <>
                        <polygon
                          points={geometry.points}
                          strokeWidth={isCritical || isDraggingThis ? 1.5 : 1}
                          className={cn(
                            palette.milestoneFill,
                            palette.milestoneStroke,
                            'group-focus-visible/bar:stroke-primary transition-opacity group-hover/bar:opacity-85',
                            (isActive || isSelected || isDraggingThis) && 'stroke-primary',
                          )}
                        />
                        {alert !== null ? (
                          <polygon
                            points={buildMilestoneDiamondPoints(
                              geometry.cx,
                              geometry.cy,
                              geometry.size + 5,
                            )}
                            fill="none"
                            strokeWidth={alert === 'COMPLETE' ? 1.5 : 2}
                            className={cn('pointer-events-none', GANTT_ALERT_STROKE_CLASSES[alert])}
                          />
                        ) : null}
                        {isConnectTarget ? (
                          <polygon
                            data-gantt-connect-target={connectTargetValid ? 'valid' : 'invalid'}
                            points={buildMilestoneDiamondPoints(
                              geometry.cx,
                              geometry.cy,
                              geometry.size + 6,
                            )}
                            fill="none"
                            strokeWidth={2}
                            strokeDasharray={connectTargetValid ? undefined : '3 2'}
                            className={cn('pointer-events-none', connectRingClass)}
                          />
                        ) : null}
                      </>
                    );
                  })()}

            {connectorHandle !== null ? (
              <g
                data-gantt-handle="connect"
                className={cn(
                  'cursor-crosshair',
                  isConnectSource
                    ? 'opacity-100'
                    : 'opacity-0 transition-opacity group-hover/bar:opacity-100',
                  isConnecting && 'pointer-events-none',
                )}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  onStartConnect?.(
                    {
                      sourceRowId: row.id,
                      sourceRowIndex: rowIndex,
                      sourceAnchor: {
                        kind: geometry.kind,
                        leftX: geometry.leftX,
                        rightX: geometry.rightX,
                        centerY: geometry.centerY,
                      },
                    },
                    event,
                  );
                }}
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
              >
                <title>Drag to link dependency</title>
                <rect
                  x={connectorHandle.hitRect.x}
                  y={connectorHandle.hitRect.y}
                  width={connectorHandle.hitRect.width}
                  height={connectorHandle.hitRect.height}
                  fill="transparent"
                />
                <circle
                  cx={connectorHandle.cx}
                  cy={connectorHandle.cy}
                  r={connectorHandle.visualRadius}
                  strokeWidth={1.75}
                  className={cn(
                    isConnectSource
                      ? 'fill-primary stroke-primary'
                      : 'fill-background stroke-primary',
                  )}
                />
              </g>
            ) : null}

            {label !== null ? (
              <text
                x={label.x}
                y={label.y}
                dominantBaseline="central"
                className={cn(
                  'pointer-events-none text-[11px] select-none',
                  onStartConnect !== undefined &&
                    !isConnecting &&
                    'transition-transform group-hover/bar:translate-x-2',
                  geometry.kind === 'parent'
                    ? 'fill-foreground font-semibold'
                    : 'fill-foreground/80 font-medium',
                )}
              >
                {label.text}
              </text>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

export const GanttBars = memo(GanttBarsComponent);
