'use client';

import { useSortable } from '@dnd-kit/sortable';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  GripVertical,
  Lock,
  Maximize2,
  MoreHorizontal,
} from 'lucide-react';
import { memo, useRef } from 'react';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { ROW_ALERT_LABELS, type RowAlert } from '@/lib/sheet/alerts';
import {
  areResolvedRowFormattingsEqual,
  getEffectiveCellFormatting,
  type ResolvedRowFormatting,
} from '@/lib/sheet/formatting';
import type { CellValue, Column, Id, Row } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { getFormatColorClasses, GRID_ALERT_CLASSES } from '../sheet/color-tokens';
import { ADD_COLUMN_WIDTH, GUTTER_WIDTH, INDENT_PX, ROW_HEIGHT } from '../sheet/layout-constants';
import { canEditCell } from './cell-edit-helpers';
import { CellRenderer } from './cells/cell-renderer';
import type { CellCommitOptions, CellCommitResult } from './cells/cell-types';
import { getReadOnlyCellFeedback, READ_ONLY_CELL_TOAST_ID } from './grid-navigation';

function RowAlertIcon({ alert }: { alert: RowAlert }) {
  switch (alert) {
    case 'OVERDUE':
      return <AlertCircle className="size-3.5" aria-hidden="true" />;
    case 'DUE_SOON':
      return <Clock className="size-3.5" aria-hidden="true" />;
    case 'COMPLETE':
      return <CheckCircle2 className="size-3.5" aria-hidden="true" />;
    default: {
      const _exhaustive: never = alert;
      return _exhaustive;
    }
  }
}

export interface GridRowProps {
  row: Row;
  depth: number;
  isParent: boolean;
  isContext: boolean;
  displayNumber: number;
  childCount: number;
  predecessorText: string;
  virtualIndex: number;
  virtualStart: number;
  totalContentWidth: number;
  columns: readonly Column[];
  primaryColId: Id;
  endDateColId: Id | null;
  rowAlert: RowAlert | null;
  rowFormatting: ResolvedRowFormatting | null;
  readOnlyColIds: ReadonlySet<Id>;
  isScrolledX: boolean;
  isSelected: boolean;
  isCollapseDisabled: boolean;
  isDragDisabled: boolean;
  isInDraggedSubtree: boolean;
  activeColumnId: Id | null;
  editingColumnId: Id | null;
  editingInitialInput: string | undefined;
  emptyPrimaryPlaceholder?: string;
  onSelectCell: (rowId: Id, columnId: Id) => void;
  onStartEdit: (rowId: Id, columnId: Id) => void;
  onCommitCell: (
    rowId: Id,
    columnId: Id,
    nextValue: CellValue | undefined,
    options?: CellCommitOptions,
  ) => CellCommitResult;
  onCancelEdit: (options?: { restoreFocus?: boolean }) => void;
  onEditSelectOptions?: (columnId: Id) => void;
  onToggleSelectRow: (rowId: Id, shiftKey: boolean) => void;
  onToggleCollapse: (rowId: Id) => void;
  onOpenRowMenu: (rowId: Id, x: number, y: number) => void;
  onOpenRowDetails: (rowId: Id) => void;
}

function GridRowComponent({
  row,
  depth,
  isParent,
  isContext,
  displayNumber,
  childCount,
  predecessorText,
  virtualIndex,
  virtualStart,
  totalContentWidth,
  columns,
  primaryColId,
  endDateColId,
  rowAlert,
  rowFormatting,
  readOnlyColIds,
  isScrolledX,
  isSelected,
  isCollapseDisabled,
  isDragDisabled,
  isInDraggedSubtree,
  activeColumnId,
  editingColumnId,
  editingInitialInput,
  emptyPrimaryPlaceholder,
  onSelectCell,
  onStartEdit,
  onCommitCell,
  onCancelEdit,
  onEditSelectOptions,
  onToggleSelectRow,
  onToggleCollapse,
  onOpenRowMenu,
  onOpenRowDetails,
}: GridRowProps) {
  const isRowActive = activeColumnId !== null;
  const shiftClickRef = useRef(false);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, isDragging } = useSortable({
    id: row.id,
    disabled: isDragDisabled,
  });

  // Sticky cells need solid opaque backgrounds so horizontally scrolled columns never bleed through.
  const rowBgToken = rowFormatting?.rowStyle?.background ?? null;
  const rowBgClasses = isSelected
    ? 'bg-sky-50 hover:bg-sky-100/80'
    : rowBgToken !== null
      ? cn(getFormatColorClasses(rowBgToken).bg, getFormatColorClasses(rowBgToken).bgHover)
      : isParent
        ? 'bg-neutral-50 hover:bg-neutral-100'
        : 'bg-background hover:bg-neutral-50';
  const stickyGutterBgClass = isSelected
    ? 'bg-sky-50 group-hover/row:bg-sky-100'
    : rowBgToken !== null
      ? cn(getFormatColorClasses(rowBgToken).bg, getFormatColorClasses(rowBgToken).bgGroupHover)
      : isParent
        ? 'bg-neutral-50 group-hover/row:bg-neutral-100'
        : 'bg-background group-hover/row:bg-neutral-50';

  return (
    <div
      ref={setNodeRef}
      role="row"
      aria-rowindex={virtualIndex + 2}
      aria-level={depth + 1}
      aria-expanded={isParent ? !row.collapsed : undefined}
      aria-selected={isSelected || undefined}
      data-row-alert={rowAlert ?? undefined}
      data-row-formatted={rowFormatting?.rowStyle ? 'true' : undefined}
      onContextMenu={(event) => {
        event.preventDefault();
        onOpenRowMenu(row.id, event.clientX, event.clientY);
      }}
      className={cn(
        'group/row border-border/70 flex items-stretch border-b text-sm whitespace-nowrap',
        rowBgClasses,
        isContext && 'text-muted-foreground opacity-65',
        (isDragging || isInDraggedSubtree) && 'opacity-45',
      )}
      style={{
        position: 'absolute',
        top: virtualStart,
        left: 0,
        width: totalContentWidth,
        minWidth: '100%',
        height: ROW_HEIGHT,
      }}
    >
      <div
        role="gridcell"
        aria-colindex={1}
        className={cn(
          'border-border sticky left-0 z-10 flex shrink-0 items-center gap-1 border-r px-1.5',
          stickyGutterBgClass,
        )}
        style={{ width: GUTTER_WIDTH }}
      >
        {rowAlert !== null ? (
          <span
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-y-0 left-0 w-[3px]',
              GRID_ALERT_CLASSES[rowAlert].stripe,
            )}
          />
        ) : null}
        <span
          className="inline-flex shrink-0"
          title={
            isDragDisabled
              ? 'Row reordering is disabled while search, filter, or sort is active'
              : 'Drag to reorder'
          }
        >
          <button
            ref={setActivatorNodeRef}
            type="button"
            disabled={isDragDisabled}
            aria-label={`Drag to reorder row ${displayNumber}`}
            onClick={(event) => {
              event.stopPropagation();
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
            }}
            className="text-muted-foreground/45 hover:text-foreground group-hover/row:text-muted-foreground/80 focus-visible:ring-ring inline-flex size-4 shrink-0 cursor-grab items-center justify-center rounded transition-colors focus-visible:ring-2 focus-visible:outline-none active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-30"
            {...(!isDragDisabled ? attributes : {})}
            {...(!isDragDisabled ? listeners : {})}
          >
            <GripVertical className="size-3.5" aria-hidden="true" />
          </button>
        </span>
        <Checkbox
          checked={isSelected}
          aria-label={`Select row ${displayNumber}`}
          onClick={(event) => {
            event.stopPropagation();
            shiftClickRef.current = event.shiftKey;
          }}
          onCheckedChange={() => {
            const shiftKey = shiftClickRef.current;
            shiftClickRef.current = false;
            onToggleSelectRow(row.id, shiftKey);
          }}
          className="size-3.5"
        />
        <span className="text-muted-foreground min-w-[2.2ch] flex-1 text-right text-xs tabular-nums">
          {displayNumber}
        </span>
        <button
          type="button"
          aria-label={`Row actions for row ${displayNumber}`}
          title="Row actions"
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            onOpenRowMenu(row.id, rect.left, rect.bottom);
          }}
          className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring inline-flex size-[18px] shrink-0 items-center justify-center rounded opacity-70 transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none md:opacity-0 md:group-hover/row:opacity-100 md:group-focus-within/row:opacity-100"
        >
          <MoreHorizontal className="size-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={`Open details for row ${displayNumber}`}
          title="Open row details (Shift+Space)"
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
            onOpenRowDetails(row.id);
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
          }}
          className={cn(
            'text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring inline-flex size-4 shrink-0 items-center justify-center rounded transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none md:group-hover/row:opacity-100 md:group-focus-within/row:opacity-100',
            isRowActive ? 'opacity-60' : 'opacity-70 md:opacity-0',
          )}
        >
          <Maximize2 className="size-3" aria-hidden="true" />
        </button>
      </div>

      {columns.map((col, idx) => {
        const isPrimary = col.id === primaryColId;
        const isReadOnly = readOnlyColIds.has(col.id);
        const editable = canEditCell(col, isReadOnly);
        const isActive = activeColumnId === col.id;
        const isEditing = editingColumnId === col.id;
        const value = row.cells[col.id];

        const handleCellPointerDown = () => {
          onSelectCell(row.id, col.id);
        };

        const handleCellClick = () => {
          onSelectCell(row.id, col.id);
          if (col.type === 'CHECKBOX' && !isReadOnly) {
            onCommitCell(row.id, col.id, value === true ? undefined : true, {
              moveAfter: null,
              trigger: 'action',
            });
          }
        };

        const handleCellDoubleClick = () => {
          if (editable && col.type !== 'CHECKBOX') {
            onStartEdit(row.id, col.id);
          } else if (isReadOnly) {
            toast.info(getReadOnlyCellFeedback(col.type), { id: READ_ONLY_CELL_TOAST_ID });
          }
        };

        const handleCommit = (
          nextValue: CellValue | undefined,
          options?: CellCommitOptions,
        ): CellCommitResult => onCommitCell(row.id, col.id, nextValue, options);

        const activeRingClass = isActive && 'ring-primary ring-2 ring-inset';

        if (isPrimary) {
          const primaryStyle = getEffectiveCellFormatting(rowFormatting, col.id);
          const primaryBgClass =
            !isSelected && primaryStyle?.background !== null && primaryStyle?.background !== undefined
              ? cn(
                  getFormatColorClasses(primaryStyle.background).bg,
                  getFormatColorClasses(primaryStyle.background).bgGroupHover,
                )
              : stickyGutterBgClass;

          return (
            <div
              key={col.id}
              role="gridcell"
              aria-colindex={idx + 2}
              aria-readonly={isReadOnly ? true : undefined}
              aria-selected={isActive || undefined}
              onPointerDown={handleCellPointerDown}
              onClick={handleCellClick}
              onDoubleClick={handleCellDoubleClick}
              className={cn(
                'border-border sticky flex shrink-0 cursor-default items-center overflow-hidden border-r px-2',
                isActive ? 'z-30' : 'z-10',
                primaryBgClass,
                isScrolledX && 'shadow-[4px_0_6px_-2px_rgba(0,0,0,0.08)]',
                activeRingClass,
              )}
              style={{ left: GUTTER_WIDTH, width: col.width }}
            >
              <div
                className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden"
                style={{ paddingLeft: depth * INDENT_PX }}
              >
                {isParent ? (
                  <span
                    className="inline-flex w-4 shrink-0 items-center justify-center"
                    title={
                      isCollapseDisabled
                        ? 'Expand/collapse is disabled while search or filter is active'
                        : row.collapsed
                          ? 'Expand'
                          : 'Collapse'
                    }
                  >
                    <button
                      type="button"
                      disabled={isCollapseDisabled}
                      aria-label={
                        row.collapsed
                          ? `Expand row ${displayNumber}`
                          : `Collapse row ${displayNumber}`
                      }
                      aria-expanded={!row.collapsed}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                      }}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (!isCollapseDisabled) {
                          onToggleCollapse(row.id);
                        }
                      }}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                      }}
                      className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring inline-flex size-4 items-center justify-center rounded transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {row.collapsed ? (
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="size-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </span>
                ) : (
                  <span className="flex w-4 shrink-0 items-center justify-center" aria-hidden="true" />
                )}
                <div
                  className={cn(
                    'min-w-0 flex-1 overflow-hidden',
                    isParent && 'font-semibold',
                    !isEditing &&
                      primaryStyle?.textColor &&
                      getFormatColorClasses(primaryStyle.textColor).text,
                    !isEditing && primaryStyle?.bold && 'font-bold',
                    !isEditing && primaryStyle?.strikethrough && 'line-through',
                  )}
                >
                  <CellRenderer
                    column={col}
                    value={value}
                    rowId={row.id}
                    displayNumber={displayNumber}
                    predecessorText={predecessorText}
                    placeholder={emptyPrimaryPlaceholder}
                    isParent={isParent}
                    isReadOnly={isReadOnly}
                    isEditing={isEditing}
                    initialInput={isEditing ? editingInitialInput : undefined}
                    onCommit={handleCommit}
                    onCancel={onCancelEdit}
                  />
                </div>
                {rowAlert !== null && !isEditing ? (
                  <span
                    title={ROW_ALERT_LABELS[rowAlert]}
                    aria-label={ROW_ALERT_LABELS[rowAlert]}
                    className={cn(
                      'ml-1 inline-flex shrink-0 items-center',
                      GRID_ALERT_CLASSES[rowAlert].icon,
                    )}
                  >
                    <RowAlertIcon alert={rowAlert} />
                  </span>
                ) : null}
                {isParent && childCount > 0 && !isEditing ? (
                  <span
                    title={`${childCount} ${childCount === 1 ? 'child row' : 'child rows'}`}
                    className="bg-muted text-muted-foreground ml-1 shrink-0 rounded px-1.5 py-0.5 text-[11px] leading-none font-normal tabular-nums opacity-0 transition-opacity group-hover/row:opacity-100"
                  >
                    {childCount}
                  </span>
                ) : null}
              </div>
            </div>
          );
        }

        const isAlertEndDateCell = col.id === endDateColId && rowAlert !== null && !isEditing;
        const cellOverride = rowFormatting?.cellStyles.get(col.id) ?? null;
        const cellStyle = cellOverride ?? rowFormatting?.rowStyle ?? null;
        const hasCustomCellBg =
          !isSelected && cellOverride !== null && cellOverride.background !== null;
        const hasAnyCustomBg = !isSelected && cellStyle !== null && cellStyle.background !== null;
        const hasCustomTextColor =
          !isEditing && !isAlertEndDateCell && cellStyle !== null && cellStyle.textColor !== null;

        return (
          <div
            key={col.id}
            role="gridcell"
            aria-colindex={idx + 2}
            aria-readonly={isReadOnly ? true : undefined}
            aria-selected={isActive || undefined}
            onPointerDown={handleCellPointerDown}
            onClick={handleCellClick}
            onDoubleClick={handleCellDoubleClick}
            className={cn(
              'border-border/70 relative flex shrink-0 cursor-default items-center overflow-hidden border-r px-2.5',
              hasCustomCellBg
                ? getFormatColorClasses(cellOverride.background!).bg
                : isReadOnly
                  ? hasAnyCustomBg
                    ? 'bg-black/[0.025]'
                    : 'bg-neutral-100/70'
                  : undefined,
              isReadOnly && !isAlertEndDateCell && !hasCustomTextColor && 'text-muted-foreground',
              isActive && 'z-20',
              activeRingClass,
            )}
            style={{ width: col.width }}
          >
            <div
              className={cn(
                'min-w-0 flex-1 overflow-hidden',
                isAlertEndDateCell
                  ? GRID_ALERT_CLASSES[rowAlert].dateText
                  : hasCustomTextColor
                    ? getFormatColorClasses(cellStyle.textColor!).text
                    : undefined,
                !isEditing && cellStyle?.bold && 'font-bold',
                !isEditing && cellStyle?.strikethrough && 'line-through',
              )}
            >
              <CellRenderer
                column={col}
                value={value}
                rowId={row.id}
                displayNumber={displayNumber}
                predecessorText={predecessorText}
                isParent={isParent}
                isReadOnly={isReadOnly}
                isEditing={isEditing}
                initialInput={isEditing ? editingInitialInput : undefined}
                onCommit={handleCommit}
                onCancel={onCancelEdit}
                onStartEdit={onStartEdit}
                onEditSelectOptions={onEditSelectOptions}
              />
            </div>
            {isReadOnly && !isEditing ? (
              <span
                title={
                  col.type === 'PREDECESSOR'
                    ? 'Parent rows cannot have predecessors'
                    : 'Calculated automatically from child rows'
                }
                aria-label={
                  col.type === 'PREDECESSOR'
                    ? 'Parent rows cannot have predecessors'
                    : 'Read-only rolled-up value'
                }
                className={cn(
                  'text-muted-foreground/70 ml-1 inline-flex shrink-0 items-center transition-opacity group-hover/row:opacity-100',
                  isActive ? 'opacity-45' : 'opacity-0',
                )}
              >
                <Lock className="size-3" aria-hidden="true" />
              </span>
            ) : null}
          </div>
        );
      })}

      <div
        role="gridcell"
        aria-colindex={columns.length + 2}
        className="shrink-0"
        style={{ width: ADD_COLUMN_WIDTH }}
      />
    </div>
  );
}

function areGridRowPropsEqual(prev: GridRowProps, next: GridRowProps): boolean {
  if (prev === next) {
    return true;
  }
  if (prev.emptyPrimaryPlaceholder !== next.emptyPrimaryPlaceholder) {
    return false;
  }
  if (prev.onEditSelectOptions !== next.onEditSelectOptions) {
    return false;
  }
  const prevKeys = Object.keys(prev) as (keyof GridRowProps)[];
  for (const key of prevKeys) {
    if (key === 'rowFormatting') {
      if (!areResolvedRowFormattingsEqual(prev.rowFormatting, next.rowFormatting)) {
        return false;
      }
      continue;
    }
    if (!Object.is(prev[key], next[key])) {
      return false;
    }
  }
  return true;
}

export const GridRow = memo(GridRowComponent, areGridRowPropsEqual);
