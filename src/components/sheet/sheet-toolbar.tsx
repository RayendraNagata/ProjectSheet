'use client';

import {
  AlertCircle,
  Bell,
  BellOff,
  Check,
  Crosshair,
  Eye,
  EyeOff,
  ListChevronsDownUp,
  ListChevronsUpDown,
  ListIndentDecrease,
  ListIndentIncrease,
  Loader2,
  Paintbrush,
  Plus,
  Redo2,
  Search,
  Settings,
  Undo2,
  X,
} from 'lucide-react';
import { useId, type ReactNode, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { FeatureAvailability } from '@/lib/sheet/column-mapping';
import { COLUMN_TYPE_LABELS } from '@/lib/sheet/column-ops';
import type { FilterDefinition } from '@/lib/sheet/conditions';
import { getHierarchyLockTooltip } from '@/lib/sheet/filter-ops';
import type { ActiveView, Column, GanttZoom, Id, Sheet, ViewConfig } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { useSheetStore, type SaveState } from '@/store/sheet-store';
import { useUiStore } from '@/store/ui-store';
import { useUndoStore } from '@/store/undo-stack';
import { ViewSwitcher } from './view-switcher';

const VIEW_LABELS: Record<ActiveView, string> = {
  GRID: 'Grid',
  GANTT: 'Gantt',
  KANBAN: 'Kanban',
};

function SaveStatusIndicator({ saveState }: { saveState: SaveState }) {
  if (saveState === 'saving') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="text-muted-foreground inline-flex shrink-0 items-center gap-1.5 text-xs"
      >
        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        <span>Saving…</span>
      </span>
    );
  }

  if (saveState === 'error') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="text-destructive inline-flex shrink-0 items-center gap-1.5 text-xs font-medium"
      >
        <AlertCircle className="size-3.5" aria-hidden="true" />
        <span>Couldn&apos;t save</span>
      </span>
    );
  }

  return (
    <span
      role="status"
      aria-live="polite"
      className="text-muted-foreground inline-flex shrink-0 items-center gap-1.5 text-xs"
    >
      <Check className="size-3.5" aria-hidden="true" />
      <span>Saved</span>
    </span>
  );
}

export function SheetToolbar({
  fallbackSheet,
  fallbackViewConfig,
  availability,
  effectiveView,
  showGanttOption = true,
  isViewGated = false,
  isKanbanView = false,
  kanbanHideParentRows = true,
  onToggleKanbanHideParentRows,
  showGanttControls = false,
  ganttZoom = 'WEEK',
  autoScheduleEnabled = false,
  showCriticalPath = false,
  onChangeGanttZoom,
  onJumpToToday,
  onToggleAutoSchedule,
  onToggleCriticalPath,
  onSelectView,
  onOpenSettings,
  onAddRow,
  canIndent = false,
  canOutdent = false,
  isHierarchyLocked = false,
  canExpandAll = false,
  canCollapseAll = false,
  isCollapseLocked = false,
  onIndent,
  onOutdent,
  onExpandAll,
  onCollapseAll,
  hiddenColumns,
  onShowColumn,
  onShowAllHiddenColumns,
  searchValue = '',
  searchInputRef,
  onSearchChange,
  onSearchEscape,
  filterControlsSlot,
  hierarchyLockFilter,
  showAlerts = true,
  hasEndDateMapping = false,
  onToggleShowAlerts,
  enabledRuleCount = 0,
  onOpenFormattingRules,
  exportSlot,
  rightSlot,
}: {
  fallbackSheet?: Sheet;
  fallbackViewConfig?: ViewConfig;
  availability?: FeatureAvailability;
  effectiveView?: ActiveView;
  showGanttOption?: boolean;
  isViewGated?: boolean;
  isKanbanView?: boolean;
  kanbanHideParentRows?: boolean;
  onToggleKanbanHideParentRows?: (hideParents: boolean) => void;
  showGanttControls?: boolean;
  ganttZoom?: GanttZoom;
  autoScheduleEnabled?: boolean;
  showCriticalPath?: boolean;
  onChangeGanttZoom?: (zoom: GanttZoom) => void;
  onJumpToToday?: () => void;
  onToggleAutoSchedule?: (enabled: boolean) => void;
  onToggleCriticalPath?: (enabled: boolean) => void;
  onSelectView?: (view: ActiveView) => void;
  onOpenSettings?: () => void;
  onAddRow?: () => void;
  canIndent?: boolean;
  canOutdent?: boolean;
  isHierarchyLocked?: boolean;
  canExpandAll?: boolean;
  canCollapseAll?: boolean;
  isCollapseLocked?: boolean;
  onIndent?: () => void;
  onOutdent?: () => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  hiddenColumns?: readonly Column[];
  onShowColumn?: (columnId: Id) => void;
  onShowAllHiddenColumns?: () => void;
  searchValue?: string;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  onSearchChange?: (search: string) => void;
  onSearchEscape?: () => void;
  filterControlsSlot?: ReactNode;
  hierarchyLockFilter?: FilterDefinition;
  showAlerts?: boolean;
  hasEndDateMapping?: boolean;
  onToggleShowAlerts?: (showAlerts: boolean) => void;
  enabledRuleCount?: number;
  onOpenFormattingRules?: () => void;
  exportSlot?: ReactNode;
  rightSlot?: ReactNode;
}) {
  const autoScheduleId = useId();
  const criticalPathId = useId();
  const hideParentsId = useId();

  const confirmedSheetId = useSheetStore((s) => s.confirmed?.sheet.id ?? null);
  const storeSheet = useSheetStore((s) => s.doc?.sheet ?? null);
  const storeViewConfig = useSheetStore((s) => s.doc?.viewConfig ?? null);
  const storeSaveState = useSheetStore((s) => s.saveState);
  const latestUndo = useUndoStore((s) => s.past[s.past.length - 1] ?? null);
  const latestRedo = useUndoStore((s) => s.future[s.future.length - 1] ?? null);

  const isSyncedSheet =
    fallbackSheet === undefined ? storeSheet !== null : confirmedSheetId === fallbackSheet.id;
  const activeSheet = isSyncedSheet && storeSheet !== null ? storeSheet : fallbackSheet;
  const activeViewConfig =
    isSyncedSheet && storeViewConfig !== null ? storeViewConfig : fallbackViewConfig;
  const effectiveSaveState: SaveState = isSyncedSheet ? storeSaveState : 'idle';
  const nextUndo = isSyncedSheet ? latestUndo : null;
  const nextRedo = isSyncedSheet ? latestRedo : null;

  const handleUndo = () => {
    useUiStore.getState().stopEditing();
    useUndoStore.getState().undo();
  };

  const handleRedo = () => {
    useUiStore.getState().stopEditing();
    useUndoStore.getState().redo();
  };

  return (
    <div className="border-border flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b px-3 py-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h1 className="max-w-[180px] truncate text-sm font-semibold tracking-tight sm:max-w-none">
          {activeSheet?.name ?? ''}
        </h1>
        {activeViewConfig && availability && onSelectView ? (
          <ViewSwitcher
            activeView={activeViewConfig.activeView}
            effectiveView={effectiveView}
            showGanttOption={showGanttOption}
            availability={availability}
            disabled={!isSyncedSheet}
            onSelectView={onSelectView}
          />
        ) : activeViewConfig ? (
          <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-[11px] font-medium">
            {VIEW_LABELS[effectiveView ?? activeViewConfig.activeView]}
          </span>
        ) : null}
        {showGanttControls && onChangeGanttZoom && onJumpToToday ? (
          <>
            <div className="bg-border mx-1 h-4 w-px shrink-0" aria-hidden="true" />
            <div className="flex shrink-0 items-center gap-1.5" role="group" aria-label="Gantt controls">
              <Select
                value={ganttZoom}
                onValueChange={(value) => onChangeGanttZoom(value as GanttZoom)}
                disabled={!isSyncedSheet}
              >
                <SelectTrigger
                  size="sm"
                  aria-label="Gantt zoom"
                  className="h-7 w-[92px] px-2 text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DAY">Day</SelectItem>
                  <SelectItem value="WEEK">Week</SelectItem>
                  <SelectItem value="MONTH">Month</SelectItem>
                  <SelectItem value="QUARTER">Quarter</SelectItem>
                </SelectContent>
              </Select>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={!isSyncedSheet}
                    onClick={onJumpToToday}
                  >
                    <Crosshair className="size-3.5" aria-hidden="true" />
                    <span className="hidden xl:inline">Today</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Jump to Today</TooltipContent>
              </Tooltip>
              {onToggleAutoSchedule ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="border-border bg-background inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs">
                      <Switch
                        id={autoScheduleId}
                        size="sm"
                        checked={autoScheduleEnabled}
                        disabled={!isSyncedSheet}
                        aria-label="Auto-Schedule"
                        onCheckedChange={onToggleAutoSchedule}
                      />
                      <label
                        htmlFor={autoScheduleId}
                        className={cn(
                          'cursor-pointer font-medium select-none',
                          !isSyncedSheet && 'cursor-not-allowed opacity-50',
                        )}
                      >
                        Auto-Schedule
                      </label>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent>
                    When ON, dependencies shift successors automatically (ASAP). When OFF, bars move freely.
                  </TooltipContent>
                </Tooltip>
              ) : null}
              {onToggleCriticalPath ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div
                      className={cn(
                        'inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors',
                        showCriticalPath
                          ? 'border-red-300 bg-red-50/70 text-red-700'
                          : 'border-border bg-background',
                      )}
                    >
                      <Switch
                        id={criticalPathId}
                        size="sm"
                        checked={showCriticalPath}
                        disabled={!isSyncedSheet}
                        aria-label="Highlight Critical Path"
                        className="data-checked:bg-red-600"
                        onCheckedChange={onToggleCriticalPath}
                      />
                      <label
                        htmlFor={criticalPathId}
                        className={cn(
                          'cursor-pointer font-medium select-none',
                          !isSyncedSheet && 'cursor-not-allowed opacity-50',
                        )}
                      >
                        Critical Path
                      </label>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent>
                    Highlight zero-float tasks and driving dependency arrows in red.
                  </TooltipContent>
                </Tooltip>
              ) : null}
            </div>
          </>
        ) : null}
        {isKanbanView && onToggleKanbanHideParentRows ? (
          <>
            <div className="bg-border mx-1 h-4 w-px shrink-0" aria-hidden="true" />
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="border-border bg-background inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs">
                  <Switch
                    id={hideParentsId}
                    size="sm"
                    checked={kanbanHideParentRows}
                    disabled={!isSyncedSheet}
                    aria-label="Hide parent rows"
                    onCheckedChange={onToggleKanbanHideParentRows}
                  />
                  <label
                    htmlFor={hideParentsId}
                    className={cn(
                      'cursor-pointer font-medium select-none',
                      !isSyncedSheet && 'cursor-not-allowed opacity-50',
                    )}
                  >
                    Hide parent rows
                  </label>
                </div>
              </TooltipTrigger>
              <TooltipContent>
                Hide summary/parent rows on the board so only actionable leaf tasks appear.
              </TooltipContent>
            </Tooltip>
          </>
        ) : null}
        <div className="bg-border mx-1 h-4 w-px shrink-0" aria-hidden="true" />
        <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="History">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={nextUndo === null}
                  aria-label={nextUndo ? `Undo: ${nextUndo.label}` : 'Undo'}
                  onClick={handleUndo}
                >
                  <Undo2 className="size-4" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {nextUndo ? `Undo: ${nextUndo.label} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={nextRedo === null}
                  aria-label={nextRedo ? `Redo: ${nextRedo.label}` : 'Redo'}
                  onClick={handleRedo}
                >
                  <Redo2 className="size-4" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {nextRedo ? `Redo: ${nextRedo.label} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
            </TooltipContent>
          </Tooltip>
        </div>
        {!isViewGated && !isKanbanView && (onOutdent || onIndent || onExpandAll || onCollapseAll) ? (
          <>
            <div className="bg-border mx-1 h-4 w-px shrink-0" aria-hidden="true" />
            <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Hierarchy">
              {onOutdent ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={!isSyncedSheet || !canOutdent || isHierarchyLocked}
                        aria-label="Outdent"
                        onClick={onOutdent}
                      >
                        <ListIndentDecrease className="size-4" />
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {isHierarchyLocked
                      ? hierarchyLockFilter
                        ? getHierarchyLockTooltip('Outdent', hierarchyLockFilter)
                        : 'Outdent is disabled while search, filter, or sort is active'
                      : 'Outdent (Ctrl+[)'}
                  </TooltipContent>
                </Tooltip>
              ) : null}
              {onIndent ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={!isSyncedSheet || !canIndent || isHierarchyLocked}
                        aria-label="Indent"
                        onClick={onIndent}
                      >
                        <ListIndentIncrease className="size-4" />
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {isHierarchyLocked
                      ? hierarchyLockFilter
                        ? getHierarchyLockTooltip('Indent', hierarchyLockFilter)
                        : 'Indent is disabled while search, filter, or sort is active'
                      : 'Indent (Ctrl+])'}
                  </TooltipContent>
                </Tooltip>
              ) : null}
              {onExpandAll ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={!isSyncedSheet || !canExpandAll || isCollapseLocked}
                        aria-label="Expand all"
                        onClick={onExpandAll}
                      >
                        <ListChevronsUpDown className="size-4" />
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {isCollapseLocked
                      ? 'Expand all is disabled while search or filter is active'
                      : 'Expand all'}
                  </TooltipContent>
                </Tooltip>
              ) : null}
              {onCollapseAll ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={!isSyncedSheet || !canCollapseAll || isCollapseLocked}
                        aria-label="Collapse all"
                        onClick={onCollapseAll}
                      >
                        <ListChevronsDownUp className="size-4" />
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {isCollapseLocked
                      ? 'Collapse all is disabled while search or filter is active'
                      : 'Collapse all'}
                  </TooltipContent>
                </Tooltip>
              ) : null}
            </div>
          </>
        ) : null}
        {!isViewGated && onAddRow ? (
          <>
            <div className="bg-border mx-1 h-4 w-px shrink-0" aria-hidden="true" />
            <Button variant="outline" size="xs" onClick={onAddRow} disabled={!isSyncedSheet}>
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Add row</span>
            </Button>
          </>
        ) : null}
        {!isViewGated && onSearchChange ? (
          <>
            <div className="bg-border mx-1 h-4 w-px shrink-0" aria-hidden="true" />
            <div className="relative flex w-[140px] shrink-0 items-center sm:w-[176px]">
              <Search
                className="text-muted-foreground pointer-events-none absolute left-2 size-3.5"
                aria-hidden="true"
              />
              <Input
                ref={searchInputRef}
                type="text"
                value={searchValue}
                disabled={!isSyncedSheet}
                placeholder="Search… (Ctrl+F)"
                aria-label="Search sheet"
                onChange={(event) => onSearchChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.blur();
                    onSearchEscape?.();
                  }
                }}
                className={cn('h-7 pl-7 text-xs', searchValue.length > 0 ? 'pr-6' : 'pr-2')}
              />
              {searchValue.length > 0 ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  title="Clear search"
                  onClick={() => {
                    onSearchChange('');
                    searchInputRef?.current?.focus();
                  }}
                  className="text-muted-foreground hover:text-foreground focus-visible:ring-ring absolute right-1 inline-flex size-5 items-center justify-center rounded focus-visible:ring-2 focus-visible:outline-none"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </>
        ) : null}
        {!isViewGated && filterControlsSlot ? (
          <div className="flex shrink-0 items-center gap-1">{filterControlsSlot}</div>
        ) : null}
        {!isViewGated && !isKanbanView && hiddenColumns !== undefined && onShowColumn ? (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant={hiddenColumns.length > 0 ? 'secondary' : 'outline'}
                size="xs"
                disabled={!isSyncedSheet}
                aria-label={
                  hiddenColumns.length > 0
                    ? `Hidden columns (${hiddenColumns.length})`
                    : 'Hidden columns'
                }
              >
                <EyeOff className="size-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">
                  {hiddenColumns.length > 0 ? `Hidden (${hiddenColumns.length})` : 'Hidden'}
                </span>
                {hiddenColumns.length > 0 ? (
                  <span className="xl:hidden">{hiddenColumns.length}</span>
                ) : null}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-2">
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-xs font-semibold">Hidden columns</span>
                {hiddenColumns.length > 0 && onShowAllHiddenColumns ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={onShowAllHiddenColumns}
                  >
                    Show all
                  </Button>
                ) : null}
              </div>
              {hiddenColumns.length === 0 ? (
                <p className="text-muted-foreground px-1 py-3 text-center text-xs">
                  No hidden columns.
                </p>
              ) : (
                <ul className="max-h-60 space-y-0.5 overflow-y-auto">
                  {hiddenColumns.map((col) => (
                    <li
                      key={col.id}
                      className="hover:bg-muted flex items-center justify-between gap-2 rounded px-1.5 py-1"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium">{col.name}</div>
                        <div className="text-muted-foreground text-[11px]">
                          {COLUMN_TYPE_LABELS[col.type]}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        aria-label={`Show column ${col.name}`}
                        onClick={() => onShowColumn(col.id)}
                      >
                        <Eye className="size-3.5" aria-hidden="true" />
                        <span>Show</span>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        {rightSlot}
        {!isViewGated && onOpenFormattingRules ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant={enabledRuleCount > 0 ? 'secondary' : 'outline'}
                size="xs"
                disabled={!isSyncedSheet}
                aria-label={
                  enabledRuleCount > 0
                    ? `Conditional formatting (${enabledRuleCount} active)`
                    : 'Conditional formatting'
                }
                onClick={onOpenFormattingRules}
              >
                <Paintbrush className="size-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">Format</span>
                {enabledRuleCount > 0 ? (
                  <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[10px] leading-4 font-semibold tabular-nums">
                    {enabledRuleCount}
                  </span>
                ) : null}
              </Button>
            </TooltipTrigger>
            <TooltipContent>Conditional formatting rules</TooltipContent>
          </Tooltip>
        ) : null}
        {!isViewGated && onToggleShowAlerts ? (
          (() => {
            const alertsDisabled = !isSyncedSheet || !hasEndDateMapping;
            const alertsActive = hasEndDateMapping && showAlerts;
            const tooltipText = !hasEndDateMapping
              ? 'Map an End Date column in Sheet Settings to enable visual alerts.'
              : showAlerts
                ? 'Visual alerts ON (Overdue, Due soon, Complete) — click to hide'
                : 'Visual alerts OFF — click to show';
            return (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={alertsDisabled ? 0 : undefined}
                    aria-label={alertsDisabled ? tooltipText : undefined}
                    className="focus-visible:ring-ring inline-flex rounded-md focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <Button
                      type="button"
                      variant={alertsActive ? 'secondary' : 'outline'}
                      size="xs"
                      disabled={alertsDisabled}
                      aria-pressed={alertsActive}
                      aria-label={
                        !hasEndDateMapping
                          ? 'Visual alerts unavailable (map an End Date column)'
                          : showAlerts
                            ? 'Hide visual alerts'
                            : 'Show visual alerts'
                      }
                      onClick={() => onToggleShowAlerts(!showAlerts)}
                    >
                      {alertsActive ? (
                        <Bell className="size-3.5" aria-hidden="true" />
                      ) : (
                        <BellOff className="size-3.5" aria-hidden="true" />
                      )}
                      <span className="hidden xl:inline">Alerts</span>
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{tooltipText}</TooltipContent>
              </Tooltip>
            );
          })()
        ) : null}
        {exportSlot}
        {onOpenSettings ? (
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={!isSyncedSheet}
            aria-label="Sheet settings"
            onClick={onOpenSettings}
          >
            <Settings className="size-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">Settings</span>
          </Button>
        ) : null}
        <SaveStatusIndicator saveState={effectiveSaveState} />
      </div>
    </div>
  );
}
