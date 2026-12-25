'use client';

import {
  Bell,
  BellOff,
  Crosshair,
  Eye,
  EyeOff,
  Keyboard,
  ListChevronsDownUp,
  ListChevronsUpDown,
  ListIndentDecrease,
  ListIndentIncrease,
  Paintbrush,
  Pencil,
  Plus,
  Redo2,
  Search,
  Settings,
  Undo2,
  X,
} from 'lucide-react';
import { useId, useRef, useState, type ReactNode, type RefObject } from 'react';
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
import {
  formatModShortcut,
  formatRedoShortcut,
  useIsMacPlatform,
} from './keyboard-shortcuts';
import { SaveStatusIndicator } from './save-status-indicator';
import { ToolbarToolsMenu } from './toolbar-tools-menu';
import { ViewSwitcher } from './view-switcher';

const MAX_SHEET_NAME_LENGTH = 120;

const VIEW_LABELS: Record<ActiveView, string> = {
  GRID: 'Grid',
  GANTT: 'Gantt',
  KANBAN: 'Kanban',
};

function SheetTitleEditor({
  name,
  canRename,
  onRenameSheet,
}: {
  name: string;
  canRename: boolean;
  onRenameSheet?: (name: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const [submitting, setSubmitting] = useState(false);
  const settledRef = useRef(false);

  const startEditing = () => {
    if (!canRename || !onRenameSheet) {
      return;
    }
    settledRef.current = false;
    setDraft(name);
    setEditing(true);
  };

  const cancel = () => {
    settledRef.current = true;
    setEditing(false);
    setDraft(name);
  };

  const commit = async () => {
    if (settledRef.current || submitting || !onRenameSheet) {
      return;
    }
    settledRef.current = true;
    const trimmed = draft.trim();
    if (trimmed.length === 0 || trimmed === name) {
      setEditing(false);
      setDraft(name);
      return;
    }
    setSubmitting(true);
    try {
      const ok = await onRenameSheet(trimmed);
      setEditing(false);
      if (!ok) {
        setDraft(name);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (editing) {
    return (
      <Input
        type="text"
        value={draft}
        maxLength={MAX_SHEET_NAME_LENGTH}
        disabled={submitting}
        autoFocus
        aria-label="Sheet name"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            void commit();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            cancel();
          }
        }}
        onBlur={() => {
          void commit();
        }}
        className="h-7 w-[140px] max-w-[240px] px-2 text-sm font-semibold tracking-tight xl:w-[180px] 2xl:w-[220px]"
      />
    );
  }

  if (!canRename || !onRenameSheet) {
    return (
      <h1 className="max-w-[110px] min-w-0 truncate text-sm font-semibold tracking-tight xl:max-w-[150px] 2xl:max-w-[220px]">
        {name}
      </h1>
    );
  }

  return (
    <h1 className="max-w-[124px] min-w-0 xl:max-w-[168px] 2xl:max-w-[236px]">
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={startEditing}
            aria-label={`Rename sheet ${name}`}
            className="group/title hover:bg-muted focus-visible:ring-ring flex max-w-full min-w-0 items-center gap-1 rounded px-1 py-0.5 text-left text-sm font-semibold tracking-tight transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <span className="truncate">{name}</span>
            <Pencil
              className="text-muted-foreground size-3 shrink-0 opacity-0 transition-opacity group-hover/title:opacity-100 group-focus-within/title:opacity-100"
              aria-hidden="true"
            />
          </button>
        </TooltipTrigger>
        <TooltipContent>Click to rename sheet</TooltipContent>
      </Tooltip>
    </h1>
  );
}

function HierarchyButtons({
  isSyncedSheet,
  isMac,
  canOutdent,
  canIndent,
  isHierarchyLocked,
  canExpandAll,
  canCollapseAll,
  isCollapseLocked,
  hierarchyLockFilter,
  onOutdent,
  onIndent,
  onExpandAll,
  onCollapseAll,
}: {
  isSyncedSheet: boolean;
  isMac: boolean;
  canOutdent: boolean;
  canIndent: boolean;
  isHierarchyLocked: boolean;
  canExpandAll: boolean;
  canCollapseAll: boolean;
  isCollapseLocked: boolean;
  hierarchyLockFilter?: FilterDefinition;
  onOutdent?: () => void;
  onIndent?: () => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
}) {
  return (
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
              : `Outdent (${formatModShortcut('[', isMac)})`}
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
              : `Indent (${formatModShortcut(']', isMac)})`}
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
  );
}

export function SheetToolbar({
  sheetId,
  sheetName,
  hasPendingOps = false,
  isReloading = false,
  onReloadSheet,
  onRenameSheet,
  onOpenShortcuts,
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
  sheetId?: Id;
  sheetName?: string;
  hasPendingOps?: boolean;
  isReloading?: boolean;
  onReloadSheet?: () => void;
  onRenameSheet?: (name: string) => Promise<boolean>;
  onOpenShortcuts?: () => void;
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
  const isMac = useIsMacPlatform();
  const undoShortcut = formatModShortcut('Z', isMac);
  const redoShortcut = formatRedoShortcut(isMac);
  const searchShortcut = formatModShortcut('F', isMac);

  const confirmedSheetId = useSheetStore((s) => s.confirmed?.sheet.id ?? null);
  const storeSheet = useSheetStore((s) => s.doc?.sheet ?? null);
  const storeViewConfig = useSheetStore((s) => s.doc?.viewConfig ?? null);
  const storeSaveState = useSheetStore((s) => s.saveState);
  const storeHasSavedSinceInit = useSheetStore((s) => s.hasSavedSinceInit);
  const storeLastSaveError = useSheetStore((s) => s.lastSaveError);
  const latestUndo = useUndoStore((s) => s.past[s.past.length - 1] ?? null);
  const latestRedo = useUndoStore((s) => s.future[s.future.length - 1] ?? null);

  const isSyncedSheet =
    fallbackSheet === undefined ? storeSheet !== null : confirmedSheetId === fallbackSheet.id;
  const activeSheet = isSyncedSheet && storeSheet !== null ? storeSheet : fallbackSheet;
  const activeViewConfig =
    isSyncedSheet && storeViewConfig !== null ? storeViewConfig : fallbackViewConfig;
  const effectiveSaveState: SaveState = isSyncedSheet ? storeSaveState : 'idle';
  const effectiveHasSavedSinceInit = isSyncedSheet ? storeHasSavedSinceInit : false;
  const effectiveLastSaveError = isSyncedSheet ? storeLastSaveError : null;
  const nextUndo = isSyncedSheet ? latestUndo : null;
  const nextRedo = isSyncedSheet ? latestRedo : null;

  const hasHierarchyHandlers = Boolean(onOutdent || onIndent || onExpandAll || onCollapseAll);
  const showGanttSubBar =
    !isViewGated && showGanttControls && Boolean(onChangeGanttZoom && onJumpToToday);
  const showKanbanSubBar =
    !isViewGated && isKanbanView && Boolean(onToggleKanbanHideParentRows);
  const showSubBar = showGanttSubBar || showKanbanSubBar;
  const showGridInlineHierarchy =
    !isViewGated && !isKanbanView && !showGanttSubBar && hasHierarchyHandlers;
  const showHiddenColumnsPill =
    !isViewGated &&
    !isKanbanView &&
    hiddenColumns !== undefined &&
    hiddenColumns.length > 0 &&
    onShowColumn !== undefined;
  const showAlertsButton = !isViewGated && hasEndDateMapping && onToggleShowAlerts !== undefined;

  const handleUndo = () => {
    useUiStore.getState().stopEditing();
    useUndoStore.getState().undo();
  };

  const handleRedo = () => {
    useUiStore.getState().stopEditing();
    useUndoStore.getState().redo();
  };

  return (
    <div className="shrink-0">
      <div className="border-border flex min-h-11 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b px-3 py-1.5 lg:flex-nowrap">
        <div className="flex min-w-0 items-center gap-1.5">
          <SheetTitleEditor
            key={activeSheet?.id ?? 'sheet-title'}
            name={activeSheet?.name ?? ''}
            canRename={isSyncedSheet && activeSheet !== undefined}
            onRenameSheet={onRenameSheet}
          />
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

          <div className="bg-border mx-0.5 h-4 w-px shrink-0" aria-hidden="true" />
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
                {nextUndo
                  ? `Undo: ${nextUndo.label} (${undoShortcut})`
                  : `Undo (${undoShortcut})`}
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
                {nextRedo
                  ? `Redo: ${nextRedo.label} (${redoShortcut})`
                  : `Redo (${redoShortcut})`}
              </TooltipContent>
            </Tooltip>
          </div>

          {showGridInlineHierarchy ? (
            <div className="hidden items-center gap-1 xl:flex">
              <div className="bg-border mx-0.5 h-4 w-px shrink-0" aria-hidden="true" />
              <HierarchyButtons
                isSyncedSheet={isSyncedSheet}
                isMac={isMac}
                canOutdent={canOutdent}
                canIndent={canIndent}
                isHierarchyLocked={isHierarchyLocked}
                canExpandAll={canExpandAll}
                canCollapseAll={canCollapseAll}
                isCollapseLocked={isCollapseLocked}
                hierarchyLockFilter={hierarchyLockFilter}
                onOutdent={onOutdent}
                onIndent={onIndent}
                onExpandAll={onExpandAll}
                onCollapseAll={onCollapseAll}
              />
            </div>
          ) : null}

          {!isViewGated && onAddRow ? (
            <>
              <div className="bg-border mx-0.5 h-4 w-px shrink-0" aria-hidden="true" />
              <Button
                variant="outline"
                size="xs"
                className="shrink-0"
                onClick={onAddRow}
                disabled={!isSyncedSheet}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Add row</span>
              </Button>
            </>
          ) : null}
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:flex-nowrap lg:shrink-0">
          {!isViewGated && onSearchChange ? (
            <div className="relative flex w-[120px] shrink-0 items-center xl:w-[144px] 2xl:w-[176px]">
              <Search
                className="text-muted-foreground pointer-events-none absolute left-2 size-3.5"
                aria-hidden="true"
              />
              <Input
                ref={searchInputRef}
                type="text"
                value={searchValue}
                disabled={!isSyncedSheet}
                placeholder="Search…"
                title={`Search (${searchShortcut})`}
                aria-label={`Search sheet (${searchShortcut})`}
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
          ) : null}

          {!isViewGated && filterControlsSlot ? (
            <div className="flex shrink-0 items-center gap-1">{filterControlsSlot}</div>
          ) : null}

          {showHiddenColumnsPill && hiddenColumns && onShowColumn ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={!isSyncedSheet}
                  aria-label={`Hidden columns (${hiddenColumns.length})`}
                  className="shrink-0"
                >
                  <EyeOff className="size-3.5" aria-hidden="true" />
                  <span className="hidden 2xl:inline">Hidden ({hiddenColumns.length})</span>
                  <span className="2xl:hidden">{hiddenColumns.length}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-2">
                <div className="mb-1.5 flex items-center justify-between px-1">
                  <span className="text-xs font-semibold">Hidden columns</span>
                  {onShowAllHiddenColumns ? (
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
              </PopoverContent>
            </Popover>
          ) : null}

          <div className="hidden items-center gap-1.5 2xl:flex">
            {!showSubBar ? rightSlot : null}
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
                    <span>Format</span>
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
            {showAlertsButton && onToggleShowAlerts ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant={showAlerts ? 'secondary' : 'outline'}
                    size="xs"
                    disabled={!isSyncedSheet}
                    aria-pressed={showAlerts}
                    aria-label={showAlerts ? 'Hide visual alerts' : 'Show visual alerts'}
                    onClick={() => onToggleShowAlerts(!showAlerts)}
                  >
                    {showAlerts ? (
                      <Bell className="size-3.5" aria-hidden="true" />
                    ) : (
                      <BellOff className="size-3.5" aria-hidden="true" />
                    )}
                    <span>Alerts</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  {showAlerts
                    ? 'Visual alerts ON (Overdue, Due soon, Complete) — click to hide'
                    : 'Visual alerts OFF — click to show'}
                </TooltipContent>
              </Tooltip>
            ) : null}
            {exportSlot}
            {onOpenShortcuts ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    disabled={!isSyncedSheet}
                    aria-label="Keyboard shortcuts"
                    onClick={onOpenShortcuts}
                  >
                    <Keyboard className="size-3.5" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Keyboard shortcuts (?)</TooltipContent>
              </Tooltip>
            ) : null}
          </div>

          {!isViewGated ? (
            <div className="shrink-0 2xl:hidden">
              <ToolbarToolsMenu
                sheetId={sheetId ?? activeSheet?.id}
                sheetName={sheetName ?? activeSheet?.name}
                disabled={!isSyncedSheet}
                hasPendingOps={hasPendingOps}
                isViewGated={isViewGated}
                isKanbanView={isKanbanView}
                showGanttControls={showGanttSubBar}
                canIndent={canIndent}
                canOutdent={canOutdent}
                isHierarchyLocked={isHierarchyLocked}
                canExpandAll={canExpandAll}
                canCollapseAll={canCollapseAll}
                isCollapseLocked={isCollapseLocked}
                onIndent={onIndent}
                onOutdent={onOutdent}
                onExpandAll={onExpandAll}
                onCollapseAll={onCollapseAll}
                hiddenColumns={hiddenColumns}
                onShowColumn={onShowColumn}
                onShowAllHiddenColumns={onShowAllHiddenColumns}
                showAlerts={showAlerts}
                hasEndDateMapping={hasEndDateMapping}
                onToggleShowAlerts={onToggleShowAlerts}
                enabledRuleCount={enabledRuleCount}
                onOpenFormattingRules={onOpenFormattingRules}
                onOpenSettings={onOpenSettings}
                onOpenShortcuts={onOpenShortcuts}
              />
            </div>
          ) : null}

          {onOpenSettings ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={!isSyncedSheet}
                  aria-label="Sheet settings"
                  className={cn('shrink-0', !isViewGated && 'hidden xl:inline-flex')}
                  onClick={onOpenSettings}
                >
                  <Settings className="size-3.5" aria-hidden="true" />
                  <span className="hidden 2xl:inline">Settings</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>Sheet settings</TooltipContent>
            </Tooltip>
          ) : null}

          <SaveStatusIndicator
            saveState={effectiveSaveState}
            hasSavedSinceInit={effectiveHasSavedSinceInit}
            lastSaveError={effectiveLastSaveError}
            isReloading={isReloading}
            onReloadSheet={onReloadSheet}
          />
        </div>
      </div>

      {showSubBar ? (
        <div className="border-border bg-muted/25 flex min-h-9 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b px-3 py-1">
          {showGanttSubBar && onChangeGanttZoom && onJumpToToday ? (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {hasHierarchyHandlers ? (
                <>
                  <HierarchyButtons
                    isSyncedSheet={isSyncedSheet}
                    isMac={isMac}
                    canOutdent={canOutdent}
                    canIndent={canIndent}
                    isHierarchyLocked={isHierarchyLocked}
                    canExpandAll={canExpandAll}
                    canCollapseAll={canCollapseAll}
                    isCollapseLocked={isCollapseLocked}
                    hierarchyLockFilter={hierarchyLockFilter}
                    onOutdent={onOutdent}
                    onIndent={onIndent}
                    onExpandAll={onExpandAll}
                    onCollapseAll={onCollapseAll}
                  />
                  <div className="bg-border mx-0.5 h-4 w-px shrink-0" aria-hidden="true" />
                </>
              ) : null}
              <div
                className="flex shrink-0 flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Gantt controls"
              >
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
                      <span>Today</span>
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
            </div>
          ) : showKanbanSubBar && onToggleKanbanHideParentRows ? (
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
          ) : null}

          <div className="flex shrink-0 items-center">{rightSlot}</div>
        </div>
      ) : null}
    </div>
  );
}
