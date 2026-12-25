'use client';

import { Trash2 } from 'lucide-react';
import { memo, useId, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Id } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { GANTT_DEPENDENCY_CLASSES } from '../sheet/color-tokens';
import {
  formatDependencyAriaLabel,
  formatFsLag,
  resolveGanttDependencyKeyAction,
  type GanttDependencyArrow,
} from './gantt-dependency-geometry';
import type { ActiveGanttConnect } from './use-gantt-drag';

export interface GanttDependenciesProps {
  arrows: readonly GanttDependencyArrow[];
  selectedDependencyId: Id | null;
  onSelectDependency?: (dependencyId: Id) => void;
  onDeleteDependency?: (dependencyId: Id) => void;
  onClearSelection?: () => void;
  onOpenDependencyMenu?: (
    dependencyId: Id,
    label: string,
    clientX: number,
    clientY: number,
  ) => void;
}

export interface GanttDependencyMenuAnchor {
  sheetId: Id;
  dependencyId: Id;
  label: string;
  x: number;
  y: number;
}

type ArrowVariant = 'default' | 'hover' | 'selected' | 'critical';

function getArrowVariant(
  isSelected: boolean,
  isHovered: boolean,
  isCritical: boolean,
): ArrowVariant {
  if (isSelected) return 'selected';
  if (isHovered) return 'hover';
  if (isCritical) return 'critical';
  return 'default';
}

function getArrowStrokeWidth(variant: ArrowVariant): number {
  switch (variant) {
    case 'selected':
      return 2.25;
    case 'hover':
    case 'critical':
      return 2;
    case 'default':
      return 1.5;
    default: {
      const _exhaustive: never = variant;
      return _exhaustive;
    }
  }
}

function getArrowPaintRank(
  isSelected: boolean,
  isHovered: boolean,
  isCritical: boolean,
): number {
  if (isSelected) return 3;
  if (isHovered) return 2;
  if (isCritical) return 1;
  return 0;
}

function GanttDependenciesComponent({
  arrows,
  selectedDependencyId,
  onSelectDependency,
  onDeleteDependency,
  onClearSelection,
  onOpenDependencyMenu,
}: GanttDependenciesProps) {
  // React 19 useId() may include colons that break SVG url(#...) references.
  const markerPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [hoveredDependencyId, setHoveredDependencyId] = useState<Id | null>(null);
  const [focusedDependencyId, setFocusedDependencyId] = useState<Id | null>(null);

  const markerIds: Record<ArrowVariant, string> = {
    default: `${markerPrefix}-arr-default`,
    hover: `${markerPrefix}-arr-hover`,
    selected: `${markerPrefix}-arr-selected`,
    critical: `${markerPrefix}-arr-critical`,
  };

  // Paint order: normal -> critical -> hovered/focused -> selected.
  const sortedArrows =
    arrows.length <= 1
      ? arrows
      : [...arrows].sort((a, b) => {
          const rankA = getArrowPaintRank(
            a.id === selectedDependencyId,
            a.id === hoveredDependencyId || a.id === focusedDependencyId,
            a.isCritical,
          );
          const rankB = getArrowPaintRank(
            b.id === selectedDependencyId,
            b.id === hoveredDependencyId || b.id === focusedDependencyId,
            b.isCritical,
          );
          return rankA - rankB;
        });

  return (
    <g data-slot="gantt-dependencies-layer">
      {arrows.length > 0 ? (
        <defs>
          {(['default', 'hover', 'selected', 'critical'] as const).map((variant) => (
            <marker
              key={variant}
              id={markerIds[variant]}
              markerUnits="userSpaceOnUse"
              viewBox="0 0 8 8"
              markerWidth={8}
              markerHeight={8}
              refX={7.5}
              refY={4}
              orient="auto"
            >
              <path d="M 0 1 L 7.5 4 L 0 7 Z" className={GANTT_DEPENDENCY_CLASSES[variant].fill} />
            </marker>
          ))}
        </defs>
      ) : null}

      {sortedArrows.map((arrow) => {
        const isSelected = arrow.id === selectedDependencyId;
        const isHovered = arrow.id === hoveredDependencyId || arrow.id === focusedDependencyId;
        const variant = getArrowVariant(isSelected, isHovered, arrow.isCritical);
        const menuLabel = `Row ${arrow.predDisplayNumber} → Row ${arrow.succDisplayNumber} (${formatFsLag(arrow.dependency.lagDays)})`;
        const ariaLabel = formatDependencyAriaLabel(
          arrow.dependency,
          arrow.predDisplayNumber,
          arrow.succDisplayNumber,
        );

        return (
          <g key={arrow.id} data-gantt-dependency={arrow.id}>
            <title>{arrow.tooltip}</title>
            <path
              d={arrow.path}
              fill="none"
              stroke="transparent"
              strokeWidth={12}
              tabIndex={0}
              role="button"
              aria-pressed={isSelected}
              aria-label={ariaLabel}
              data-gantt-dependency-id={arrow.id}
              className="focus-visible:outline-ring pointer-events-auto cursor-pointer outline-none focus-visible:outline-2"
              onClick={(event) => {
                event.stopPropagation();
                onSelectDependency?.(arrow.id);
              }}
              onFocus={() => setFocusedDependencyId(arrow.id)}
              onBlur={() =>
                setFocusedDependencyId((prev) => (prev === arrow.id ? null : prev))
              }
              onKeyDown={(event) => {
                const action = resolveGanttDependencyKeyAction(event);
                if (!action) {
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                if (action === 'select') {
                  onSelectDependency?.(arrow.id);
                } else if (action === 'delete') {
                  onDeleteDependency?.(arrow.id);
                } else if (action === 'deselect') {
                  onClearSelection?.();
                  event.currentTarget.blur();
                }
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onOpenDependencyMenu?.(arrow.id, menuLabel, event.clientX, event.clientY);
              }}
              onMouseEnter={() => setHoveredDependencyId(arrow.id)}
              onMouseLeave={() =>
                setHoveredDependencyId((prev) => (prev === arrow.id ? null : prev))
              }
            />
            <path
              d={arrow.path}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={getArrowStrokeWidth(variant)}
              markerEnd={`url(#${markerIds[variant]})`}
              data-gantt-critical={arrow.isCritical ? 'true' : undefined}
              data-gantt-selected={isSelected ? 'true' : undefined}
              className={cn(
                'pointer-events-none transition-colors',
                GANTT_DEPENDENCY_CLASSES[variant].stroke,
                arrow.isContext && !isSelected && 'opacity-45',
              )}
            />
          </g>
        );
      })}
    </g>
  );
}

export const GanttDependencies = memo(GanttDependenciesComponent);

export function GanttConnectorPreview({
  activeConnect,
}: {
  activeConnect: ActiveGanttConnect | null;
}) {
  const markerPrefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  if (!activeConnect) {
    return null;
  }

  const validMarkerId = `${markerPrefix}-conn-valid`;
  const invalidMarkerId = `${markerPrefix}-conn-invalid`;
  const hasInvalidTarget = activeConnect.target !== null && !activeConnect.target.valid;
  const snappedValid = activeConnect.target !== null && activeConnect.target.valid;
  const endX = snappedValid ? activeConnect.target!.anchor.leftX : activeConnect.pointerX;
  const endY = snappedValid ? activeConnect.target!.anchor.centerY : activeConnect.pointerY;
  const style = hasInvalidTarget
    ? GANTT_DEPENDENCY_CLASSES.connectInvalid
    : GANTT_DEPENDENCY_CLASSES.connectValid;
  const markerId = hasInvalidTarget ? invalidMarkerId : validMarkerId;

  return (
    <g data-slot="gantt-connector-preview" className="pointer-events-none">
      <defs>
        <marker
          id={validMarkerId}
          markerUnits="userSpaceOnUse"
          viewBox="0 0 8 8"
          markerWidth={8}
          markerHeight={8}
          refX={7.5}
          refY={4}
          orient="auto"
        >
          <path d="M 0 1 L 7.5 4 L 0 7 Z" className={GANTT_DEPENDENCY_CLASSES.connectValid.fill} />
        </marker>
        <marker
          id={invalidMarkerId}
          markerUnits="userSpaceOnUse"
          viewBox="0 0 8 8"
          markerWidth={8}
          markerHeight={8}
          refX={7.5}
          refY={4}
          orient="auto"
        >
          <path
            d="M 0 1 L 7.5 4 L 0 7 Z"
            className={GANTT_DEPENDENCY_CLASSES.connectInvalid.fill}
          />
        </marker>
      </defs>

      <line
        x1={activeConnect.sourceAnchor.rightX}
        y1={activeConnect.sourceAnchor.centerY}
        x2={endX}
        y2={endY}
        strokeWidth={1.75}
        strokeDasharray="5 3"
        markerEnd={`url(#${markerId})`}
        className={style.stroke}
      />
      <circle
        cx={activeConnect.sourceAnchor.rightX}
        cy={activeConnect.sourceAnchor.centerY}
        r={3}
        className={style.fill}
      />
      {snappedValid ? (
        <circle
          cx={endX}
          cy={endY}
          r={3.5}
          strokeWidth={1.5}
          className="fill-background stroke-emerald-600"
        />
      ) : null}
    </g>
  );
}

export function GanttDependencyContextMenu({
  anchor,
  onClose,
  onDelete,
}: {
  anchor: GanttDependencyMenuAnchor | null;
  onClose: () => void;
  onDelete: (dependencyId: Id) => void;
}) {
  const menuKey = anchor ? `${anchor.dependencyId}:${anchor.x}:${anchor.y}` : 'closed';

  return (
    <DropdownMenu
      key={menuKey}
      modal={false}
      open={anchor !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      {anchor ? (
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            className="pointer-events-none fixed size-px"
            style={{ left: anchor.x, top: anchor.y }}
          />
        </DropdownMenuTrigger>
      ) : null}
      {anchor ? (
        <DropdownMenuContent
          data-slot="gantt-dependency-menu"
          align="start"
          sideOffset={2}
          className="w-52"
        >
          <DropdownMenuLabel className="text-muted-foreground text-xs font-medium">
            {anchor.label}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              onDelete(anchor.dependencyId);
              onClose();
            }}
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            <span>Delete dependency</span>
            <DropdownMenuShortcut>Del</DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      ) : null}
    </DropdownMenu>
  );
}
