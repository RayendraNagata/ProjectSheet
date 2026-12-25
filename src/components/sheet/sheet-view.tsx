'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from 'react';
import { toast } from 'sonner';
import { ActiveFilterBar } from '@/components/filters/active-filter-bar';
import { FilterBuilder } from '@/components/filters/filter-builder';
import { SavedFilterMenu } from '@/components/filters/saved-filter-menu';
import { ConditionalRulesDialog } from '@/components/formatting/conditional-rules-dialog';
import { ExportMenu } from '@/components/import-export/export-menu';
import { RowDetailDrawer } from '@/components/drawer/row-detail-drawer';
import {
  planCreateGanttDependency,
  planDeleteGanttDependency,
} from '@/components/gantt/gantt-dependency-geometry';
import {
  buildGanttSetScheduleCommand,
  type GanttDragPreview,
  type GanttScheduleDragMode,
} from '@/components/gantt/gantt-drag-math';
import { ChangeColumnTypeDialog } from '@/components/grid/change-column-type-dialog';
import {
  NumberFormatDialog,
  SelectOptionsDialog,
} from '@/components/grid/column-config-dialogs';
import {
  AddColumnDialog,
  DeleteColumnDialog,
  RenameColumnDialog,
  type AddColumnTarget,
} from '@/components/grid/column-dialogs';
import {
  DeleteRowsDialog,
  type DeleteRowsDialogTarget,
} from '@/components/grid/delete-rows-dialog';
import { KanbanView } from '@/components/kanban/kanban-view';
import {
  getLocalTodayIsoDate,
  getOrderedVisibleColumns,
  getUtcTodayIsoDate,
  resolveEffectiveFilter,
} from '@/components/grid/grid-helpers';
import { writeLastSheetId } from '@/components/layout/sidebar/last-sheet-storage';
import {
  createConditionalRuleApi,
  createSavedFilterApi,
  deleteConditionalRuleApi,
  deleteSavedFilterApi,
  isApiClientError,
  listConditionalRulesApi,
  updateConditionalRuleApi,
  updateSavedFilterApi,
  updateSheetApi,
} from '@/lib/api/client';
import { computeRowAlertsByRowId, hasAlertEndDateMapping } from '@/lib/sheet/alerts';
import { getFeatureAvailability } from '@/lib/sheet/column-mapping';
import type { FilterDefinition } from '@/lib/sheet/conditions';
import {
  computeSheetFormatting,
  planRuleReorder,
  sortConditionalRules,
  type ConditionalRuleInput,
} from '@/lib/sheet/formatting';
import {
  buildSetActiveSavedFilterOps,
  getHierarchyLockTooltip,
  isSavedFilterDirty,
  pruneFilterDefinitionForColumns,
  setColumnSort,
  toggleHeaderSort,
  validateFilterDefinition,
} from '@/lib/sheet/filter-ops';
import {
  buildChangeColumnTypeOps,
  buildDeleteColumnOps,
  buildInsertColumnOps,
  buildRenameColumnOps,
  buildReorderColumnOps,
  buildResizeColumnOps,
  buildSetColumnHiddenOps,
  buildShowAllHiddenColumnsOps,
  buildUpdateNumberConfigOps,
  buildUpdateSelectOptionsOps,
  COLUMN_TYPE_LABELS,
  getHiddenColumns,
  type UpdateNumberConfigInput,
} from '@/lib/sheet/column-ops';
import { computeSheetCriticalPath, recalculateDocument } from '@/lib/sheet/engine-adapter';
import {
  buildKanbanBoardModel,
  buildSetKanbanHideParentRowsOps,
  planKanbanCardMove,
} from '@/lib/sheet/kanban-ops';
import {
  GANTT_VIEWPORT_MEDIA_QUERY,
  resolveResponsiveViewState,
  shouldShowGanttNarrowBanner,
} from '@/lib/sheet/responsive-view';
import type { SheetOp } from '@/lib/sheet/ops';
import { buildDisplayNumberMaps, formatPredecessorError } from '@/lib/sheet/predecessor-edit';
import {
  buildSetActiveViewOps,
  buildSetGanttZoomOps,
  buildSetGridPaneWidthOps,
  buildSetShowAlertsOps,
  buildSetShowCriticalPathOps,
  buildSheetSettingsOps,
  buildToggleAutoScheduleOps,
  countRescheduledLeafRows,
  getAutoScheduleToggleLabel,
  getViewGatingState,
  type SheetSettingsDraft,
  type SheetSettingsTab,
} from '@/lib/sheet/sheet-settings-ops';
import {
  buildBulkSingleSelectOps,
  buildCollapseAllOps,
  buildDeleteRowsOps,
  buildDocumentTree,
  buildDuplicateRowOps,
  buildExpandAllOps,
  buildIndentRowsOps,
  buildInsertRowOps,
  buildOutdentRowsOps,
  buildToggleCollapseOps,
  canIndentRows,
  canOutdentRows,
  collectSubtreeRowIds,
  computeVisibleRowRangeSelection,
  countDescendants,
  getTopMostSelectedRowIds,
  isColumnReadOnlyForRow,
} from '@/lib/sheet/tree-ops';
import type {
  ActiveView,
  Column,
  ColumnConfig,
  ColumnType,
  GanttZoom,
  Id,
  IsoDate,
  SelectOption,
  SheetBundle,
} from '@/lib/sheet/types';
import { getVisibleRows, isFilterActive, isHierarchyMutationLocked } from '@/lib/sheet/visible-rows';
import { buildScaffoldViewColumnsOps, getViewScaffoldPlan } from '@/lib/sheet/view-scaffold';
import { useSheetStore } from '@/store/sheet-store';
import { useUiStore } from '@/store/ui-store';
import { canUndoCommand, useUndoStore } from '@/store/undo-stack';
import { BulkActionBar } from './bulk-action-bar';
import { formatModShortcut, useIsMacPlatform } from './keyboard-shortcuts';
import { KeyboardShortcutsDialog } from './keyboard-shortcuts-dialog';
import { SheetSettingsDialog } from './sheet-settings-dialog';
import { SheetSplitBody } from './sheet-split-body';
import { SheetToolbar } from './sheet-toolbar';
import { useBeforeUnloadGuard } from './use-before-unload';
import { subscribeMediaQuery, useIsDesktopGanttViewport } from './use-media-query';
import { useSheetShortcuts } from './use-sheet-shortcuts';
import { GanttNarrowViewportBanner, ViewGatingEmptyState } from './view-switcher';

const noopSubscribe = () => () => {};
const getClientTodayIsoDate = (): IsoDate => getLocalTodayIsoDate();
const getServerTodayIsoDate = (): IsoDate => getUtcTodayIsoDate();

export function SheetView({ bundle }: { bundle: SheetBundle }) {
  return <SheetViewInner key={bundle.sheet.id} bundle={bundle} />;
}

function SheetViewInner({ bundle }: { bundle: SheetBundle }) {
  const router = useRouter();
  const isMac = useIsMacPlatform();
  const [isReloadingSheet, startReloadTransition] = useTransition();
  const storeDoc = useSheetStore((s) => s.doc);
  const storeResult = useSheetStore((s) => s.result);
  const hasPending = useSheetStore(
    (s) => s.confirmed?.sheet.id === bundle.sheet.id && s.pending.length > 0,
  );
  const adHocFilter = useUiStore((s) => s.adHocFilter);
  const hasAdHocFilterOverride = useUiStore((s) => s.hasAdHocFilterOverride);
  const selectedRowIds = useUiStore((s) => s.selectedRowIds);
  const activeRowId = useUiStore((s) => s.activeCell?.rowId ?? null);
  const drawerRowId = useUiStore((s) => s.drawerRowId);

  const sheetContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const gridFocusRef = useRef<(() => void) | null>(null);
  const ganttScrollToTodayRef = useRef<(() => void) | null>(null);
  const pendingScrollRowIdRef = useRef<Id | null>(null);
  const isGanttViewportSupported = useIsDesktopGanttViewport();
  const today = useSyncExternalStore(
    noopSubscribe,
    getClientTodayIsoDate,
    getServerTodayIsoDate,
  );
  const [hasInvalidFilterCondition, setHasInvalidFilterCondition] = useState(false);
  const [dismissedGanttBannerSheetId, setDismissedGanttBannerSheetId] = useState<Id | null>(null);
  const [deleteDialogTarget, setDeleteDialogTarget] = useState<DeleteRowsDialogTarget | null>(null);
  const [addColumnTarget, setAddColumnTarget] = useState<AddColumnTarget | null>(null);
  const [renameColumnId, setRenameColumnId] = useState<Id | null>(null);
  const [changeTypeColumnId, setChangeTypeColumnId] = useState<Id | null>(null);
  const [deleteColumnId, setDeleteColumnId] = useState<Id | null>(null);
  const [numberFormatColumnId, setNumberFormatColumnId] = useState<Id | null>(null);
  const [selectOptionsColumnId, setSelectOptionsColumnId] = useState<Id | null>(null);
  const [rulesDialogOpen, setRulesDialogOpen] = useState(false);
  const [shortcutsDialogOpen, setShortcutsDialogOpen] = useState(false);
  const [filterBuilderOpen, setFilterBuilderOpen] = useState(false);
  const [settingsDialog, setSettingsDialog] = useState<{
    open: boolean;
    tab: SheetSettingsTab;
    openKey: number;
  }>({ open: false, tab: 'scheduling', openKey: 0 });

  useEffect(() => {
    return subscribeMediaQuery(GANTT_VIEWPORT_MEDIA_QUERY, (matches) => {
      if (matches) {
        setDismissedGanttBannerSheetId(null);
      }
    });
  }, []);

  useEffect(() => {
    const previousSheetId = useSheetStore.getState().confirmed?.sheet.id ?? null;
    if (previousSheetId !== null && previousSheetId !== bundle.sheet.id) {
      useUiStore.getState().resetForSheet();
      pendingScrollRowIdRef.current = null;
    }
    useSheetStore.getState().initSheet(bundle);
    writeLastSheetId(bundle.sheet.id);
  }, [bundle]);

  const handleFocusSearch = useCallback(() => {
    const input = searchInputRef.current;
    if (!input || input.disabled) {
      return;
    }
    input.focus();
    input.select();
  }, []);

  const handleOpenShortcuts = useCallback(() => {
    setShortcutsDialogOpen(true);
  }, []);

  const handleOpenFilterBuilder = useCallback(() => {
    setFilterBuilderOpen(true);
  }, []);

  useBeforeUnloadGuard(hasPending);
  useSheetShortcuts(bundle.sheet.id, {
    onFocusSearch: handleFocusSearch,
    onOpenShortcuts: handleOpenShortcuts,
    containerRef: sheetContainerRef,
    searchInputRef,
  });

  const isStoreSynced = storeDoc !== null && storeDoc.sheet.id === bundle.sheet.id;

  const fallbackResult = useMemo(() => {
    if (isStoreSynced) {
      return null;
    }
    const outcome = recalculateDocument(bundle);
    return outcome.ok ? outcome.value.result : null;
  }, [bundle, isStoreSynced]);

  const activeDoc = isStoreSynced ? storeDoc : bundle;
  const activeResult = isStoreSynced ? storeResult : fallbackResult;
  const primaryColId = activeDoc.viewConfig.primaryColId;
  const availability = useMemo(() => getFeatureAvailability(activeDoc), [activeDoc]);
  const viewGating = useMemo(() => getViewGatingState(activeDoc), [activeDoc]);
  const responsiveView = useMemo(
    () =>
      resolveResponsiveViewState({
        activeView: activeDoc.viewConfig.activeView,
        viewGating,
        isGanttViewportSupported,
      }),
    [activeDoc.viewConfig.activeView, viewGating, isGanttViewportSupported],
  );
  const isKanbanView = responsiveView.isKanbanView;
  const isGanttSplit = responsiveView.isGanttSplit;
  const showGanttNarrowBanner = shouldShowGanttNarrowBanner(
    responsiveView.isGanttNarrowFallback,
    dismissedGanttBannerSheetId === activeDoc.sheet.id,
  );

  const {
    columns: activeColumns,
    rows: activeRows,
    dependencies: activeDependencies,
    conditionalRules: activeConditionalRules,
    viewConfig: activeViewConfig,
    sheet: activeSheet,
  } = activeDoc;

  useEffect(() => {
    if (typeof document !== 'undefined' && activeSheet.name) {
      document.title = `${activeSheet.name} — ProjectSheet`;
    }
  }, [activeSheet.name]);

  const hasEndDateMapping = useMemo(
    () => hasAlertEndDateMapping({ columns: activeColumns, viewConfig: activeViewConfig }),
    [activeColumns, activeViewConfig],
  );
  const rowAlertsByRowId = useMemo(
    () =>
      computeRowAlertsByRowId(
        {
          sheet: activeSheet,
          viewConfig: activeViewConfig,
          columns: activeColumns,
          rows: activeRows,
        },
        activeResult,
        today,
      ),
    [activeSheet, activeViewConfig, activeColumns, activeRows, activeResult, today],
  );
  const rowFormattingByRowId = useMemo(
    () =>
      computeSheetFormatting(
        { columns: activeColumns, rows: activeRows, dependencies: activeDependencies },
        activeConditionalRules,
        today,
      ),
    [activeColumns, activeRows, activeDependencies, activeConditionalRules, today],
  );
  const enabledRuleCount = useMemo(
    () => activeConditionalRules.reduce((count, rule) => count + (rule.enabled ? 1 : 0), 0),
    [activeConditionalRules],
  );
  const criticalPathResult = useMemo(
    () => (isGanttSplit ? computeSheetCriticalPath(activeDoc, activeResult) : null),
    [isGanttSplit, activeDoc, activeResult],
  );

  const drawerRow = useMemo(
    () =>
      drawerRowId !== null ? (activeDoc.rows.find((row) => row.id === drawerRowId) ?? null) : null,
    [activeDoc.rows, drawerRowId],
  );

  // Close drawer cleanly if its target row is deleted, undone away, or removed on conflict reset.
  useEffect(() => {
    if (drawerRowId !== null && drawerRow === null && isStoreSynced) {
      useUiStore.getState().closeDrawer();
      gridFocusRef.current?.();
    }
  }, [drawerRowId, drawerRow, isStoreSynced]);

  const handleOpenRowDetails = useCallback((rowId: Id) => {
    useUiStore.getState().stopEditing();
    useUiStore.getState().openDrawer(rowId);
  }, []);

  const handleSelectGanttRow = useCallback(
    (rowId: Id) => {
      useUiStore.getState().stopEditing();
      useUiStore.getState().setActiveCell({ rowId, columnId: primaryColId });
    },
    [primaryColId],
  );

  const handleCommitGanttSchedule = useCallback(
    (rowId: Id, preview: GanttDragPreview, mode: GanttScheduleDragMode) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const row = doc.rows.find((r) => r.id === rowId);
      if (!row) {
        return;
      }
      const rawName = row.cells[doc.viewConfig.primaryColId];
      const { op, label } = buildGanttSetScheduleCommand({
        rowId,
        schedule: preview,
        mode,
        taskName: typeof rawName === 'string' ? rawName : '',
        hasDurationMapping: doc.viewConfig.durationColId !== null,
      });
      useUiStore.getState().stopEditing();
      dispatch({ ops: [op], label });
    },
    [bundle.sheet.id],
  );

  const handleCommitGanttConnect = useCallback(
    (predecessorRowId: Id, successorRowId: Id) => {
      const { doc, result, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const outcome = planCreateGanttDependency(doc, result, predecessorRowId, successorRowId);
      if (!outcome.ok) {
        toast.error(outcome.message);
        return;
      }
      useUiStore.getState().stopEditing();
      const res = dispatch({ ops: [outcome.op], label: outcome.label, notifyError: false });
      if (!res.ok) {
        const { displayNumberByRowId } = buildDisplayNumberMaps(doc, result);
        toast.error(formatPredecessorError(res.error, displayNumberByRowId));
      }
    },
    [bundle.sheet.id],
  );

  const handleDeleteGanttDependency = useCallback(
    (dependencyId: Id) => {
      const { doc, result, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const outcome = planDeleteGanttDependency(doc, result, dependencyId);
      if (!outcome.ok) {
        return;
      }
      useUiStore.getState().stopEditing();
      dispatch({ ops: [outcome.op], label: outcome.label });
    },
    [bundle.sheet.id],
  );

  const handleCloseDrawer = useCallback(() => {
    useUiStore.getState().closeDrawer();
  }, []);

  const handleRestoreGridFocus = useCallback(() => {
    gridFocusRef.current?.();
  }, []);

  const hiddenColumns = useMemo(
    () => getHiddenColumns(activeDoc.columns, activeDoc.viewConfig.primaryColId),
    [activeDoc.columns, activeDoc.viewConfig.primaryColId],
  );

  const renameColumn = useMemo(
    () =>
      renameColumnId !== null
        ? (activeDoc.columns.find((col) => col.id === renameColumnId) ?? null)
        : null,
    [activeDoc.columns, renameColumnId],
  );
  const changeTypeColumn = useMemo(
    () =>
      changeTypeColumnId !== null
        ? (activeDoc.columns.find((col) => col.id === changeTypeColumnId) ?? null)
        : null,
    [activeDoc.columns, changeTypeColumnId],
  );
  const deleteColumn = useMemo(
    () =>
      deleteColumnId !== null
        ? (activeDoc.columns.find((col) => col.id === deleteColumnId) ?? null)
        : null,
    [activeDoc.columns, deleteColumnId],
  );
  const numberFormatColumn = useMemo<Extract<Column, { type: 'NUMBER' }> | null>(() => {
    if (numberFormatColumnId === null) return null;
    const col = activeDoc.columns.find((c) => c.id === numberFormatColumnId);
    return col?.type === 'NUMBER' ? col : null;
  }, [activeDoc.columns, numberFormatColumnId]);
  const selectOptionsColumn = useMemo<
    Extract<Column, { type: 'SINGLE_SELECT' | 'MULTI_SELECT' }> | null
  >(() => {
    if (selectOptionsColumnId === null) return null;
    const col = activeDoc.columns.find((c) => c.id === selectOptionsColumnId);
    return col?.type === 'SINGLE_SELECT' || col?.type === 'MULTI_SELECT' ? col : null;
  }, [activeDoc.columns, selectOptionsColumnId]);

  const effectiveFilter = useMemo(
    () => resolveEffectiveFilter(activeDoc, adHocFilter, hasAdHocFilterOverride),
    [activeDoc, adHocFilter, hasAdHocFilterOverride],
  );

  const activeSavedFilter = useMemo(
    () =>
      activeDoc.viewConfig.activeSavedFilterId !== null
        ? (activeDoc.savedFilters.find((f) => f.id === activeDoc.viewConfig.activeSavedFilterId) ??
          null)
        : null,
    [activeDoc.savedFilters, activeDoc.viewConfig.activeSavedFilterId],
  );

  const isSavedViewDirty = useMemo(
    () => isSavedFilterDirty(effectiveFilter, activeSavedFilter),
    [effectiveFilter, activeSavedFilter],
  );

  const hasActiveFilter = isFilterActive(effectiveFilter);
  const isHierarchyLocked = isHierarchyMutationLocked(effectiveFilter);

  const indentLockTooltip = useMemo(
    () => getHierarchyLockTooltip('Indent', effectiveFilter),
    [effectiveFilter],
  );
  const outdentLockTooltip = useMemo(
    () => getHierarchyLockTooltip('Outdent', effectiveFilter),
    [effectiveFilter],
  );

  const getLatestEffectiveFilter = useCallback((): FilterDefinition => {
    const uiState = useUiStore.getState();
    const doc = useSheetStore.getState().doc ?? bundle;
    return resolveEffectiveFilter(doc, uiState.adHocFilter, uiState.hasAdHocFilterOverride);
  }, [bundle]);

  const pruneAdHocFilterIfOverridden = useCallback(() => {
    const uiState = useUiStore.getState();
    if (!uiState.hasAdHocFilterOverride) {
      return;
    }
    const latestDoc = useSheetStore.getState().doc;
    if (!latestDoc || latestDoc.sheet.id !== bundle.sheet.id) {
      return;
    }
    const pruned = pruneFilterDefinitionForColumns(uiState.adHocFilter, latestDoc.columns);
    if (pruned !== uiState.adHocFilter) {
      uiState.setAdHocFilter(pruned);
    }
  }, [bundle.sheet.id]);

  const handleFilterChange = useCallback((nextFilter: FilterDefinition) => {
    useUiStore.getState().setAdHocFilter(nextFilter);
  }, []);

  const handleSearchChange = useCallback(
    (search: string) => {
      const current = getLatestEffectiveFilter();
      useUiStore.getState().setAdHocFilter({ ...current, search });
    },
    [getLatestEffectiveFilter],
  );

  const handleClearSearchOnly = useCallback(() => {
    const current = getLatestEffectiveFilter();
    useUiStore.getState().setAdHocFilter({ ...current, search: '' });
  }, [getLatestEffectiveFilter]);

  const handleRemoveFilterCondition = useCallback(
    (index: number) => {
      const current = getLatestEffectiveFilter();
      useUiStore.getState().setAdHocFilter({
        ...current,
        conditions: current.conditions.filter((_, i) => i !== index),
      });
    },
    [getLatestEffectiveFilter],
  );

  const handleClearSortOnly = useCallback(() => {
    const current = getLatestEffectiveFilter();
    useUiStore.getState().setAdHocFilter({ ...current, sort: [] });
  }, [getLatestEffectiveFilter]);

  const handleReloadSheet = useCallback(() => {
    startReloadTransition(() => {
      router.refresh();
    });
  }, [router]);

  const handleRenameSheet = useCallback(
    async (nextName: string): Promise<boolean> => {
      try {
        const updated = await updateSheetApi(bundle.sheet.id, { name: nextName });
        useSheetStore.getState().updateSheetName(bundle.sheet.id, updated.name);
        if (typeof document !== 'undefined') {
          document.title = `${updated.name} — ProjectSheet`;
        }
        router.refresh();
        return true;
      } catch (err) {
        toast.error(isApiClientError(err) ? err.message : 'Failed to rename sheet.');
        return false;
      }
    },
    [bundle.sheet.id, router],
  );

  const handleClearAllFilters = useCallback(() => {
    setHasInvalidFilterCondition(false);
    useUiStore.getState().clearAdHocFilter();
    const { doc, dispatch } = useSheetStore.getState();
    if (!doc || doc.sheet.id !== bundle.sheet.id) {
      return;
    }
    const ops = buildSetActiveSavedFilterOps(doc, null);
    if (ops.length > 0) {
      dispatch({ ops, label: 'Clear saved filter', recordUndo: false });
    }
  }, [bundle.sheet.id]);

  const handleHeaderSortClick = useCallback(
    (columnId: Id, multiKey: boolean) => {
      const current = getLatestEffectiveFilter();
      const { sort, capped } = toggleHeaderSort(current.sort, columnId, multiKey);
      if (capped) {
        toast.info('Up to 3 sort keys are supported.');
        return;
      }
      useUiStore.getState().setAdHocFilter({ ...current, sort });
    },
    [getLatestEffectiveFilter],
  );

  const handleSetColumnSort = useCallback(
    (columnId: Id, direction: 'ASC' | 'DESC' | null) => {
      const current = getLatestEffectiveFilter();
      const nextSort = setColumnSort(current.sort, columnId, direction);
      useUiStore.getState().setAdHocFilter({ ...current, sort: nextSort });
    },
    [getLatestEffectiveFilter],
  );

  const handleSelectSavedFilter = useCallback(
    (filterId: Id | null) => {
      setHasInvalidFilterCondition(false);
      useUiStore.getState().clearAdHocFilter();
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const ops = buildSetActiveSavedFilterOps(doc, filterId);
      if (ops.length > 0) {
        dispatch({ ops, label: 'Switch saved filter', recordUndo: false });
      }
    },
    [bundle.sheet.id],
  );

  const handleRevertSavedFilter = useCallback(() => {
    setHasInvalidFilterCondition(false);
    useUiStore.getState().clearAdHocFilter();
  }, []);

  const handleCreateSavedFilter = useCallback(
    async (name: string): Promise<boolean> => {
      const { doc, upsertSavedFilter, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return false;
      }
      const currentFilter = getLatestEffectiveFilter();
      const validation = validateFilterDefinition(currentFilter, doc.columns);
      if (!validation.ok) {
        toast.error(validation.errors[0]?.message ?? 'Invalid filter definition.');
        return false;
      }
      try {
        const created = await createSavedFilterApi(bundle.sheet.id, {
          name,
          definition: currentFilter,
        });
        upsertSavedFilter(created);
        setHasInvalidFilterCondition(false);
        useUiStore.getState().clearAdHocFilter();
        const latestDoc = useSheetStore.getState().doc;
        if (latestDoc && latestDoc.sheet.id === bundle.sheet.id) {
          const ops = buildSetActiveSavedFilterOps(latestDoc, created.id);
          if (ops.length > 0) {
            dispatch({ ops, label: 'Activate saved filter', recordUndo: false });
          }
        }
        toast.success(`Saved filter "${created.name}".`);
        return true;
      } catch (err) {
        toast.error(isApiClientError(err) ? err.message : 'Failed to save filter.');
        return false;
      }
    },
    [bundle.sheet.id, getLatestEffectiveFilter],
  );

  const handleUpdateSavedFilter = useCallback(
    async (filterId: Id): Promise<boolean> => {
      const { doc, upsertSavedFilter } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return false;
      }
      const currentFilter = getLatestEffectiveFilter();
      const validation = validateFilterDefinition(currentFilter, doc.columns);
      if (!validation.ok) {
        toast.error(validation.errors[0]?.message ?? 'Invalid filter definition.');
        return false;
      }
      try {
        const updated = await updateSavedFilterApi(bundle.sheet.id, filterId, {
          definition: currentFilter,
        });
        upsertSavedFilter(updated);
        setHasInvalidFilterCondition(false);
        useUiStore.getState().clearAdHocFilter();
        toast.success(`Updated filter "${updated.name}".`);
        return true;
      } catch (err) {
        toast.error(isApiClientError(err) ? err.message : 'Failed to update saved filter.');
        return false;
      }
    },
    [bundle.sheet.id, getLatestEffectiveFilter],
  );

  const handleRenameSavedFilter = useCallback(
    async (filterId: Id, name: string): Promise<boolean> => {
      try {
        const updated = await updateSavedFilterApi(bundle.sheet.id, filterId, { name });
        useSheetStore.getState().upsertSavedFilter(updated);
        toast.success(`Renamed filter to "${updated.name}".`);
        return true;
      } catch (err) {
        toast.error(isApiClientError(err) ? err.message : 'Failed to rename saved filter.');
        return false;
      }
    },
    [bundle.sheet.id],
  );

  const handleDeleteSavedFilter = useCallback(
    async (filterId: Id): Promise<boolean> => {
      const wasActive =
        useSheetStore.getState().doc?.viewConfig.activeSavedFilterId === filterId;
      try {
        await deleteSavedFilterApi(bundle.sheet.id, filterId);
        useSheetStore.getState().removeSavedFilter(bundle.sheet.id, filterId);
        if (wasActive) {
          setHasInvalidFilterCondition(false);
          useUiStore.getState().clearAdHocFilter();
        }
        toast.success('Deleted saved filter.');
        return true;
      } catch (err) {
        toast.error(isApiClientError(err) ? err.message : 'Failed to delete saved filter.');
        return false;
      }
    },
    [bundle.sheet.id],
  );

  const visibleRows = useMemo(
    () =>
      getVisibleRows(
        { columns: activeColumns, rows: activeRows, dependencies: activeDependencies },
        {
          filter: effectiveFilter,
          today,
          ignoreCollapse: isKanbanView,
        },
      ),
    [activeColumns, activeRows, activeDependencies, effectiveFilter, today, isKanbanView],
  );

  const kanbanBoard = useMemo(
    () => (isKanbanView ? buildKanbanBoardModel(activeDoc, activeResult, visibleRows) : null),
    [isKanbanView, activeDoc, activeResult, visibleRows],
  );

  // Intersect UI selection with current doc rows so Undo/Redo never leaves ghost IDs.
  const existingRowIdSet = useMemo(
    () => new Set(activeRows.map((row) => row.id)),
    [activeRows],
  );

  const { validSelectedRowIds, validSelectedRowIdSet } = useMemo(() => {
    const list: Id[] = [];
    const set = new Set<Id>();
    for (const id of selectedRowIds) {
      if (existingRowIdSet.has(id)) {
        list.push(id);
        set.add(id);
      }
    }
    return {
      validSelectedRowIds: list,
      validSelectedRowIdSet: set as ReadonlySet<Id>,
    };
  }, [selectedRowIds, existingRowIdSet]);

  const targetHierarchyRowIds = useMemo<Id[]>(() => {
    if (validSelectedRowIds.length > 0) {
      return validSelectedRowIds;
    }
    return activeRowId !== null && existingRowIdSet.has(activeRowId) ? [activeRowId] : [];
  }, [validSelectedRowIds, activeRowId, existingRowIdSet]);

  const docTree = useMemo(
    () => (isHierarchyLocked ? null : buildDocumentTree(activeRows)),
    [isHierarchyLocked, activeRows],
  );

  const canIndent = useMemo(
    () => !isHierarchyLocked && canIndentRows(activeDoc, targetHierarchyRowIds, docTree ?? undefined),
    [activeDoc, isHierarchyLocked, targetHierarchyRowIds, docTree],
  );

  const canOutdent = useMemo(
    () => !isHierarchyLocked && canOutdentRows(activeDoc, targetHierarchyRowIds, docTree ?? undefined),
    [activeDoc, isHierarchyLocked, targetHierarchyRowIds, docTree],
  );

  const { canExpandAll, canCollapseAll } = useMemo(() => {
    const parentIds = new Set<Id>();
    for (const row of activeRows) {
      if (row.parentId !== null) {
        parentIds.add(row.parentId);
      }
    }
    let hasCollapsed = false;
    let hasExpanded = false;
    for (const row of activeRows) {
      if (!parentIds.has(row.id)) {
        continue;
      }
      if (row.collapsed) {
        hasCollapsed = true;
      } else {
        hasExpanded = true;
      }
      if (hasCollapsed && hasExpanded) {
        break;
      }
    }
    return { canExpandAll: hasCollapsed, canCollapseAll: hasExpanded };
  }, [activeRows]);

  const handleInsertRow = useCallback(
    (referenceRowId: Id | null, placement: 'above' | 'below' | 'end') => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const plan = buildInsertRowOps(doc, { referenceRowId, placement });
      if (!plan) {
        return;
      }
      useUiStore.getState().stopEditing();
      const res = dispatch({ ops: plan.ops, label: 'Insert row' });
      if (res.ok) {
        if (
          doc.viewConfig.activeView === 'KANBAN' &&
          !getViewGatingState(doc).gated &&
          placement === 'end'
        ) {
          useUiStore.getState().openDrawer(plan.newRowId);
        } else {
          pendingScrollRowIdRef.current = plan.newRowId;
          const activeFilter = resolveEffectiveFilter(
            doc,
            useUiStore.getState().adHocFilter,
            useUiStore.getState().hasAdHocFilterOverride,
          );
          if (placement === 'end' && !isFilterActive(activeFilter)) {
            useUiStore.getState().startEditing(plan.newRowId, doc.viewConfig.primaryColId);
          } else {
            useUiStore.getState().setActiveCell({
              rowId: plan.newRowId,
              columnId: doc.viewConfig.primaryColId,
            });
            if (placement === 'end') {
              toast.info('Row added (hidden by active filter).');
            }
          }
        }
      }
    },
    [bundle.sheet.id],
  );

  const handleInsertRowAbove = useCallback(
    (rowId: Id) => handleInsertRow(rowId, 'above'),
    [handleInsertRow],
  );

  const handleInsertRowBelow = useCallback(
    (referenceRowId: Id | null) => {
      handleInsertRow(referenceRowId, referenceRowId === null ? 'end' : 'below');
    },
    [handleInsertRow],
  );

  const handleAddRow = useCallback(() => {
    handleInsertRow(null, 'end');
  }, [handleInsertRow]);

  const handleAddKanbanCard = useCallback(
    (laneOptionId: Id | null) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const groupByColId = doc.viewConfig.kanbanGroupByColId;
      // Sparse RowCells: omit the key for the "No value" lane instead of storing null.
      const initialCells =
        groupByColId !== null && laneOptionId !== null
          ? { [groupByColId]: laneOptionId }
          : undefined;
      const plan = buildInsertRowOps(doc, {
        referenceRowId: null,
        placement: 'end',
        ...(initialCells !== undefined ? { initialCells } : {}),
      });
      if (!plan) {
        return;
      }
      useUiStore.getState().stopEditing();
      const res = dispatch({ ops: plan.ops, label: 'Add card' });
      if (res.ok) {
        useUiStore.getState().openDrawer(plan.newRowId);
      }
    },
    [bundle.sheet.id],
  );

  const handleDuplicateRow = useCallback(
    (rowId: Id) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const plan = buildDuplicateRowOps(doc, rowId);
      if (!plan) {
        return;
      }
      useUiStore.getState().stopEditing();
      const res = dispatch({ ops: plan.ops, label: 'Duplicate row' });
      if (res.ok) {
        pendingScrollRowIdRef.current = plan.newRootRowId;
        useUiStore.getState().setActiveCell({
          rowId: plan.newRootRowId,
          columnId: doc.viewConfig.primaryColId,
        });
      }
    },
    [bundle.sheet.id],
  );

  const executeDeleteRows = useCallback(
    (rowIds: readonly Id[]) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const tree = buildDocumentTree(doc.rows);
      const deletedSet = collectSubtreeRowIds(tree, rowIds);
      if (deletedSet.size === 0) {
        return;
      }
      const ops = buildDeleteRowsOps(doc, rowIds);
      if (ops.length === 0) {
        return;
      }

      const uiState = useUiStore.getState();
      const prevActive = uiState.activeCell;
      let nextActiveCell = prevActive;
      if (prevActive !== null && deletedSet.has(prevActive.rowId)) {
        const prevIdx = visibleRows.findIndex((vr) => vr.rowId === prevActive.rowId);
        let fallbackRowId: Id | null = null;
        if (prevIdx >= 0) {
          for (let i = prevIdx + 1; i < visibleRows.length; i++) {
            if (!deletedSet.has(visibleRows[i]!.rowId)) {
              fallbackRowId = visibleRows[i]!.rowId;
              break;
            }
          }
          if (fallbackRowId === null) {
            for (let i = prevIdx - 1; i >= 0; i--) {
              if (!deletedSet.has(visibleRows[i]!.rowId)) {
                fallbackRowId = visibleRows[i]!.rowId;
                break;
              }
            }
          }
        }
        nextActiveCell =
          fallbackRowId !== null ? { rowId: fallbackRowId, columnId: prevActive.columnId } : null;
      }

      const label =
        deletedSet.size === 1 ? 'Delete row' : `Delete ${deletedSet.size} rows`;
      const res = dispatch({ ops, label });
      if (!res.ok) {
        return;
      }

      if (uiState.editingCell !== null && deletedSet.has(uiState.editingCell.rowId)) {
        uiState.stopEditing();
      }
      const remainingSelected: Id[] = [];
      for (const id of uiState.selectedRowIds) {
        if (!deletedSet.has(id)) {
          remainingSelected.push(id);
        }
      }
      uiState.setSelectedRowIds(
        remainingSelected,
        uiState.selectionAnchorRowId !== null && deletedSet.has(uiState.selectionAnchorRowId)
          ? null
          : undefined,
      );
      if (nextActiveCell !== prevActive) {
        uiState.setActiveCell(nextActiveCell);
      }

      const deletedCount = deletedSet.size;
      const deletedCommandId = res.commandId;
      toast(deletedCount === 1 ? 'Deleted 1 row' : `Deleted ${deletedCount} rows`, {
        action: deletedCommandId
          ? {
              label: 'Undo',
              onClick: () => {
                if (useSheetStore.getState().confirmed?.sheet.id !== bundle.sheet.id) {
                  return;
                }
                if (!canUndoCommand(useUndoStore.getState().past, deletedCommandId)) {
                  return;
                }
                useUiStore.getState().stopEditing();
                useUndoStore.getState().undo();
              },
            }
          : undefined,
      });
    },
    [bundle.sheet.id, visibleRows],
  );

  const requestDeleteRows = useCallback(
    (rowIds: readonly Id[]) => {
      const { doc } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const tree = buildDocumentTree(doc.rows);
      const topMost = getTopMostSelectedRowIds(tree, rowIds);
      if (topMost.length === 0) {
        return;
      }
      const descendantCount = countDescendants(tree, topMost);
      if (descendantCount > 0) {
        let singleRowName: string | undefined;
        if (topMost.length === 1) {
          const singleRow = doc.rows.find((row) => row.id === topMost[0]);
          const rawName = singleRow?.cells[doc.viewConfig.primaryColId];
          if (typeof rawName === 'string' && rawName.trim().length > 0) {
            singleRowName = rawName.trim();
          }
        }
        setDeleteDialogTarget({
          rowIds: topMost,
          topMostCount: topMost.length,
          descendantCount,
          ...(singleRowName !== undefined ? { singleRowName } : {}),
        });
        return;
      }
      executeDeleteRows(topMost);
    },
    [bundle.sheet.id, executeDeleteRows],
  );

  const handleDeleteSingleRow = useCallback(
    (rowId: Id) => {
      requestDeleteRows([rowId]);
    },
    [requestDeleteRows],
  );

  const handleBulkDelete = useCallback(() => {
    requestDeleteRows(validSelectedRowIds);
  }, [requestDeleteRows, validSelectedRowIds]);

  const handleConfirmDeleteDialog = useCallback(() => {
    const target = deleteDialogTarget;
    setDeleteDialogTarget(null);
    if (target) {
      executeDeleteRows(target.rowIds);
    }
  }, [deleteDialogTarget, executeDeleteRows]);

  const handleToggleSelectRow = useCallback(
    (rowId: Id, shiftKey: boolean) => {
      const uiState = useUiStore.getState();
      if (shiftKey && uiState.selectionAnchorRowId !== null) {
        const next = computeVisibleRowRangeSelection(
          visibleRows,
          uiState.selectionAnchorRowId,
          rowId,
          validSelectedRowIdSet,
        );
        uiState.setSelectedRowIds(next, rowId);
      } else {
        const next = new Set(validSelectedRowIdSet);
        if (next.has(rowId)) {
          next.delete(rowId);
        } else {
          next.add(rowId);
        }
        uiState.setSelectedRowIds(next, rowId);
      }
    },
    [visibleRows, validSelectedRowIdSet],
  );

  const handleToggleSelectAll = useCallback(() => {
    if (visibleRows.length === 0) {
      return;
    }
    const allVisibleSelected = visibleRows.every((vr) => validSelectedRowIdSet.has(vr.rowId));
    const uiState = useUiStore.getState();
    if (allVisibleSelected) {
      uiState.setSelectedRowIds([], null);
    } else {
      uiState.setSelectedRowIds(
        visibleRows.map((vr) => vr.rowId),
        visibleRows[visibleRows.length - 1]!.rowId,
      );
    }
  }, [visibleRows, validSelectedRowIdSet]);

  const handleClearSelection = useCallback(() => {
    useUiStore.getState().setSelectedRowIds([], null);
  }, []);

  const resolveLatestTargetRowIds = useCallback((doc: SheetBundle): Id[] => {
    const uiState = useUiStore.getState();
    const existingIds = new Set(doc.rows.map((row) => row.id));
    const selected: Id[] = [];
    for (const id of uiState.selectedRowIds) {
      if (existingIds.has(id)) {
        selected.push(id);
      }
    }
    if (selected.length > 0) {
      return selected;
    }
    if (uiState.activeCell !== null && existingIds.has(uiState.activeCell.rowId)) {
      return [uiState.activeCell.rowId];
    }
    return [];
  }, []);

  const handleIndentRows = useCallback(() => {
    if (isHierarchyLocked) {
      toast.info(indentLockTooltip);
      return;
    }
    const { doc, dispatch } = useSheetStore.getState();
    if (!doc || doc.sheet.id !== bundle.sheet.id) {
      return;
    }
    const targetIds = resolveLatestTargetRowIds(doc);
    const ops = buildIndentRowsOps(doc, targetIds);
    if (ops.length === 0) {
      return;
    }
    const moveOp = ops.find((op) => op.type === 'rows.move');
    const movedCount = moveOp && moveOp.type === 'rows.move' ? moveOp.moves.length : 1;
    const label = movedCount === 1 ? 'Indent row' : `Indent ${movedCount} rows`;
    useUiStore.getState().stopEditing();
    dispatch({ ops, label });
  }, [bundle.sheet.id, isHierarchyLocked, indentLockTooltip, resolveLatestTargetRowIds]);

  const handleOutdentRows = useCallback(() => {
    if (isHierarchyLocked) {
      toast.info(outdentLockTooltip);
      return;
    }
    const { doc, dispatch } = useSheetStore.getState();
    if (!doc || doc.sheet.id !== bundle.sheet.id) {
      return;
    }
    const targetIds = resolveLatestTargetRowIds(doc);
    const ops = buildOutdentRowsOps(doc, targetIds);
    if (ops.length === 0) {
      return;
    }
    const tree = buildDocumentTree(doc.rows);
    const outdentedCount = getTopMostSelectedRowIds(tree, targetIds).filter(
      (id) => (tree.parent.get(id) ?? null) !== null,
    ).length;
    const label = outdentedCount <= 1 ? 'Outdent row' : `Outdent ${outdentedCount} rows`;
    useUiStore.getState().stopEditing();
    dispatch({ ops, label });
  }, [bundle.sheet.id, isHierarchyLocked, outdentLockTooltip, resolveLatestTargetRowIds]);

  const handleToggleCollapse = useCallback(
    (rowId: Id) => {
      if (hasActiveFilter) {
        return;
      }
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const ops = buildToggleCollapseOps(doc, rowId);
      if (ops.length === 0) {
        return;
      }
      const updateOp = ops[0]!;
      const collapsing = updateOp.type === 'row.update' && updateOp.patch.collapsed === true;
      const uiState = useUiStore.getState();
      const subtreeIds = collapsing
        ? collectSubtreeRowIds(buildDocumentTree(doc.rows), [rowId])
        : null;

      if (
        subtreeIds &&
        uiState.editingCell !== null &&
        uiState.editingCell.rowId !== rowId &&
        subtreeIds.has(uiState.editingCell.rowId)
      ) {
        uiState.stopEditing();
      }

      const res = dispatch({ ops, label: collapsing ? 'Collapse row' : 'Expand row' });
      if (
        res.ok &&
        subtreeIds &&
        uiState.activeCell !== null &&
        uiState.activeCell.rowId !== rowId &&
        subtreeIds.has(uiState.activeCell.rowId)
      ) {
        uiState.setActiveCell({ rowId, columnId: uiState.activeCell.columnId });
      }
    },
    [bundle.sheet.id, hasActiveFilter],
  );

  const handleExpandAll = useCallback(() => {
    if (hasActiveFilter) {
      return;
    }
    const { doc, dispatch } = useSheetStore.getState();
    if (!doc || doc.sheet.id !== bundle.sheet.id) {
      return;
    }
    const ops = buildExpandAllOps(doc);
    if (ops.length === 0) {
      return;
    }
    dispatch({ ops, label: 'Expand all rows' });
  }, [bundle.sheet.id, hasActiveFilter]);

  const handleCollapseAll = useCallback(() => {
    if (hasActiveFilter) {
      return;
    }
    const { doc, dispatch } = useSheetStore.getState();
    if (!doc || doc.sheet.id !== bundle.sheet.id) {
      return;
    }
    const ops = buildCollapseAllOps(doc);
    if (ops.length === 0) {
      return;
    }
    const uiState = useUiStore.getState();
    uiState.stopEditing();
    const res = dispatch({ ops, label: 'Collapse all rows' });
    if (res.ok && uiState.activeCell !== null) {
      const tree = buildDocumentTree(doc.rows);
      let rootId = uiState.activeCell.rowId;
      let parentId = tree.parent.get(rootId) ?? null;
      while (parentId !== null) {
        rootId = parentId;
        parentId = tree.parent.get(rootId) ?? null;
      }
      if (rootId !== uiState.activeCell.rowId) {
        uiState.setActiveCell({ rowId: rootId, columnId: uiState.activeCell.columnId });
      }
    }
  }, [bundle.sheet.id, hasActiveFilter]);

  const handleReorderRow = useCallback(
    (ops: SheetOp[]) => {
      if (isHierarchyLocked || ops.length === 0) {
        return;
      }
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      useUiStore.getState().stopEditing();
      dispatch({ ops, label: 'Move row' });
    },
    [bundle.sheet.id, isHierarchyLocked],
  );

  const handleBulkSetSingleSelect = useCallback(
    (columnId: Id, optionId: Id | null) => {
      const { doc, result, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const col = doc.columns.find((c) => c.id === columnId);
      if (col?.type !== 'SINGLE_SELECT') {
        return;
      }
      const ops = buildBulkSingleSelectOps(doc, result, validSelectedRowIds, columnId, optionId);
      if (ops.length === 0) {
        const hasEditableRow = validSelectedRowIds.some(
          (id) => !isColumnReadOnlyForRow(doc, result, id, columnId),
        );
        if (!hasEditableRow) {
          toast.info(
            `No editable rows updated — ${col.name} is read-only on selected parent rows.`,
          );
        } else {
          toast.info(
            `No changes — selected editable rows already have this ${col.name} value.`,
          );
        }
        return;
      }

      const optionLabel =
        optionId !== null
          ? (col.config.options.find((opt) => opt.id === optionId)?.label ?? 'value')
          : null;
      const countLabel = `${ops.length} ${ops.length === 1 ? 'row' : 'rows'}`;
      const label =
        optionLabel !== null
          ? `Set ${col.name} to ${optionLabel} (${countLabel})`
          : `Clear ${col.name} (${countLabel})`;
      useUiStore.getState().stopEditing();
      dispatch({ ops, label });
    },
    [bundle.sheet.id, validSelectedRowIds],
  );

  const clearCellFocusForRemovedColumn = useCallback((prevDoc: SheetBundle, columnId: Id) => {
    const uiState = useUiStore.getState();
    if (uiState.editingCell?.columnId === columnId) {
      uiState.stopEditing();
    }
    if (uiState.activeCell?.columnId === columnId) {
      const visibleCols = getOrderedVisibleColumns(prevDoc.columns, prevDoc.viewConfig.primaryColId);
      const removedIdx = visibleCols.findIndex((c) => c.id === columnId);
      const fallbackCol =
        (removedIdx >= 0 ? visibleCols[removedIdx + 1] : undefined) ??
        (removedIdx > 0 ? visibleCols[removedIdx - 1] : undefined) ??
        prevDoc.columns.find((c) => c.id === prevDoc.viewConfig.primaryColId);
      if (fallbackCol && fallbackCol.id !== columnId) {
        uiState.setActiveCell({ rowId: uiState.activeCell.rowId, columnId: fallbackCol.id });
      } else {
        uiState.setActiveCell(null);
      }
    }
  }, []);

  const handleOpenInsertColumn = useCallback(
    (referenceColId: Id, placement: 'left' | 'right') => {
      const { doc } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const refCol = doc.columns.find((c) => c.id === referenceColId);
      useUiStore.getState().stopEditing();
      setAddColumnTarget({
        referenceColId,
        placement,
        ...(refCol ? { referenceColName: refCol.name } : {}),
      });
    },
    [bundle.sheet.id],
  );

  const handleInsertColumnLeft = useCallback(
    (columnId: Id) => handleOpenInsertColumn(columnId, 'left'),
    [handleOpenInsertColumn],
  );

  const handleInsertColumnRight = useCallback(
    (columnId: Id) => handleOpenInsertColumn(columnId, 'right'),
    [handleOpenInsertColumn],
  );

  const handleAddColumnAtEnd = useCallback(() => {
    useUiStore.getState().stopEditing();
    setAddColumnTarget({ referenceColId: null, placement: 'end' });
  }, []);

  const handleConfirmAddColumn = useCallback(
    (
      name: string,
      type: ColumnType,
      target: AddColumnTarget,
      config?: ColumnConfig,
    ): boolean => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return false;
      const outcome = buildInsertColumnOps(doc, {
        name,
        type,
        referenceColId: target.referenceColId,
        placement: target.placement,
        ...(config !== undefined ? { config } : {}),
      });
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return false;
      }
      const res = dispatch({ ops: outcome.value.ops, label: `Add column "${name.trim()}"` });
      if (!res.ok) return false;
      const uiState = useUiStore.getState();
      if (uiState.activeCell) {
        uiState.setActiveCell({
          rowId: uiState.activeCell.rowId,
          columnId: outcome.value.columnId,
        });
      }
      return true;
    },
    [bundle.sheet.id],
  );

  const handleOpenRenameColumn = useCallback((columnId: Id) => {
    useUiStore.getState().stopEditing();
    setRenameColumnId(columnId);
  }, []);

  const handleConfirmRenameColumn = useCallback(
    (columnId: Id, nextName: string): boolean => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return false;
      const outcome = buildRenameColumnOps(doc, columnId, nextName);
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return false;
      }
      if (outcome.value.length === 0) return true;
      const res = dispatch({ ops: outcome.value, label: 'Rename column' });
      return res.ok;
    },
    [bundle.sheet.id],
  );

  const handleOpenChangeColumnType = useCallback((columnId: Id) => {
    useUiStore.getState().stopEditing();
    setChangeTypeColumnId(columnId);
  }, []);

  const handleConfirmChangeColumnType = useCallback(
    (columnId: Id, toType: ColumnType, toConfig?: ColumnConfig): boolean => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return false;
      const col = doc.columns.find((c) => c.id === columnId);
      const outcome = buildChangeColumnTypeOps(doc, columnId, toType, toConfig);
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return false;
      }
      useUiStore.getState().stopEditing();
      const label = col
        ? `Change column "${col.name}" to ${COLUMN_TYPE_LABELS[toType]}`
        : `Change column type to ${COLUMN_TYPE_LABELS[toType]}`;
      const res = dispatch({ ops: outcome.value, label });
      if (res.ok) {
        pruneAdHocFilterIfOverridden();
      }
      return res.ok;
    },
    [bundle.sheet.id, pruneAdHocFilterIfOverridden],
  );

  const handleResizeColumn = useCallback(
    (columnId: Id, width: number) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const col = doc.columns.find((c) => c.id === columnId);
      const outcome = buildResizeColumnOps(doc, columnId, width);
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return;
      }
      if (outcome.value.length === 0) return;
      dispatch({
        ops: outcome.value,
        label: col ? `Resize column "${col.name}"` : 'Resize column',
      });
    },
    [bundle.sheet.id],
  );

  const handleReorderColumn = useCallback(
    (activeColId: Id, overColId: Id) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const col = doc.columns.find((c) => c.id === activeColId);
      const outcome = buildReorderColumnOps(doc, activeColId, overColId);
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return;
      }
      if (outcome.value.length === 0) return;
      useUiStore.getState().stopEditing();
      dispatch({
        ops: outcome.value,
        label: col ? `Reorder column "${col.name}"` : 'Reorder column',
      });
    },
    [bundle.sheet.id],
  );

  const handleHideColumn = useCallback(
    (columnId: Id) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const col = doc.columns.find((c) => c.id === columnId);
      const outcome = buildSetColumnHiddenOps(doc, columnId, true);
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return;
      }
      if (outcome.value.length === 0) return;
      const res = dispatch({
        ops: outcome.value,
        label: col ? `Hide column "${col.name}"` : 'Hide column',
      });
      if (res.ok) {
        clearCellFocusForRemovedColumn(doc, columnId);
        pruneAdHocFilterIfOverridden();
      }
    },
    [bundle.sheet.id, clearCellFocusForRemovedColumn, pruneAdHocFilterIfOverridden],
  );

  const handleShowColumn = useCallback(
    (columnId: Id) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const col = doc.columns.find((c) => c.id === columnId);
      const outcome = buildSetColumnHiddenOps(doc, columnId, false);
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return;
      }
      if (outcome.value.length === 0) return;
      dispatch({
        ops: outcome.value,
        label: col ? `Show column "${col.name}"` : 'Show column',
      });
    },
    [bundle.sheet.id],
  );

  const handleShowAllHiddenColumns = useCallback(() => {
    const { doc, dispatch } = useSheetStore.getState();
    if (!doc || doc.sheet.id !== bundle.sheet.id) return;
    const ops = buildShowAllHiddenColumnsOps(doc);
    if (ops.length === 0) return;
    dispatch({ ops, label: 'Show all hidden columns' });
  }, [bundle.sheet.id]);

  const handleOpenDeleteColumn = useCallback((columnId: Id) => {
    useUiStore.getState().stopEditing();
    setDeleteColumnId(columnId);
  }, []);

  const handleConfirmDeleteColumn = useCallback(
    (columnId: Id) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const col = doc.columns.find((c) => c.id === columnId);
      const outcome = buildDeleteColumnOps(doc, columnId);
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return;
      }
      const res = dispatch({
        ops: outcome.value,
        label: col ? `Delete column "${col.name}"` : 'Delete column',
      });
      if (res.ok) {
        clearCellFocusForRemovedColumn(doc, columnId);
        pruneAdHocFilterIfOverridden();
      }
    },
    [bundle.sheet.id, clearCellFocusForRemovedColumn, pruneAdHocFilterIfOverridden],
  );

  const handleOpenNumberFormat = useCallback((columnId: Id) => {
    useUiStore.getState().stopEditing();
    setNumberFormatColumnId(columnId);
  }, []);

  const handleConfirmNumberFormat = useCallback(
    (columnId: Id, config: UpdateNumberConfigInput): boolean => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return false;
      const col = doc.columns.find((c) => c.id === columnId);
      const outcome = buildUpdateNumberConfigOps(doc, columnId, config);
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return false;
      }
      if (outcome.value.length === 0) return true;
      const res = dispatch({
        ops: outcome.value,
        label: col ? `Format column "${col.name}"` : 'Format column',
      });
      return res.ok;
    },
    [bundle.sheet.id],
  );

  const handleOpenSelectOptions = useCallback((columnId: Id) => {
    useUiStore.getState().stopEditing();
    setSelectOptionsColumnId(columnId);
  }, []);

  const handleConfirmSelectOptions = useCallback(
    (columnId: Id, options: SelectOption[]): boolean => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return false;
      const col = doc.columns.find((c) => c.id === columnId);
      const outcome = buildUpdateSelectOptionsOps(doc, columnId, options);
      if (!outcome.ok) {
        toast.error(outcome.error.message);
        return false;
      }
      if (outcome.value.length === 0) return true;
      const res = dispatch({
        ops: outcome.value,
        label: col ? `Edit options for "${col.name}"` : 'Edit options',
      });
      if (res.ok) {
        pruneAdHocFilterIfOverridden();
      }
      return res.ok;
    },
    [bundle.sheet.id, pruneAdHocFilterIfOverridden],
  );

  const handleOpenSettings = useCallback((tab: SheetSettingsTab = 'scheduling') => {
    useUiStore.getState().stopEditing();
    setSettingsDialog((prev) => ({
      open: true,
      tab,
      openKey: prev.openKey + 1,
    }));
  }, []);

  const handleOpenSettingsDefault = useCallback(() => {
    handleOpenSettings('scheduling');
  }, [handleOpenSettings]);

  const handleOpenMappingTab = useCallback(() => {
    handleOpenSettings('mapping');
  }, [handleOpenSettings]);

  const viewScaffoldPlan = useMemo(
    () =>
      responsiveView.effectiveGating.gated
        ? getViewScaffoldPlan(activeDoc, responsiveView.effectiveGating.activeView)
        : null,
    [activeDoc, responsiveView.effectiveGating],
  );

  const handleScaffoldViewColumns = useCallback(() => {
    const { doc, dispatch } = useSheetStore.getState();
    if (!doc || doc.sheet.id !== bundle.sheet.id) return;
    const gating = getViewGatingState(doc);
    if (!gating.gated) return;
    const outcome = buildScaffoldViewColumnsOps(doc, gating.activeView);
    if (!outcome.ok) {
      toast.error(outcome.error.message);
      return;
    }
    if (outcome.value.ops.length === 0) return;
    useUiStore.getState().stopEditing();
    dispatch({ ops: outcome.value.ops, label: outcome.value.label });
  }, [bundle.sheet.id]);

  const handleSwitchView = useCallback(
    (nextView: ActiveView) => {
      setDismissedGanttBannerSheetId(null);
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const ops = buildSetActiveViewOps(doc, nextView);
      if (ops.length === 0) return;
      useUiStore.getState().stopEditing();
      dispatch({ ops, label: `Switch to ${nextView}`, recordUndo: false });
    },
    [bundle.sheet.id],
  );

  const handleDismissGanttNarrowBanner = useCallback(() => {
    setDismissedGanttBannerSheetId(activeDoc.sheet.id);
  }, [activeDoc.sheet.id]);

  const handleSwitchToGrid = useCallback(() => {
    handleSwitchView('GRID');
  }, [handleSwitchView]);

  const handleChangeGanttZoom = useCallback(
    (nextZoom: GanttZoom) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const ops = buildSetGanttZoomOps(doc, nextZoom);
      if (ops.length === 0) return;
      useUiStore.getState().stopEditing();
      dispatch({ ops, label: `Zoom Gantt to ${nextZoom}`, recordUndo: false });
    },
    [bundle.sheet.id],
  );

  const handleCommitGridPaneWidth = useCallback(
    (nextWidth: number) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const ops = buildSetGridPaneWidthOps(doc, nextWidth);
      if (ops.length === 0) return;
      dispatch({ ops, label: 'Resize split pane', recordUndo: false });
    },
    [bundle.sheet.id],
  );

  const handleJumpToToday = useCallback(() => {
    ganttScrollToTodayRef.current?.();
  }, []);

  const handleToggleAutoSchedule = useCallback(
    (enabled: boolean) => {
      const { doc: beforeDoc, dispatch } = useSheetStore.getState();
      if (!beforeDoc || beforeDoc.sheet.id !== bundle.sheet.id) return;
      const ops = buildToggleAutoScheduleOps(beforeDoc, enabled);
      if (ops.length === 0) return;
      useUiStore.getState().stopEditing();
      const outcome = dispatch({ ops, label: getAutoScheduleToggleLabel(enabled) });
      if (enabled && outcome.ok) {
        const afterDoc = useSheetStore.getState().doc;
        if (afterDoc && afterDoc.sheet.id === bundle.sheet.id) {
          const moved = countRescheduledLeafRows(beforeDoc, afterDoc);
          if (moved > 0) {
            toast.info(
              `Auto-Schedule enabled — rescheduled ${moved} ${moved === 1 ? 'task' : 'tasks'}. Press ${formatModShortcut('Z', isMac)} to undo.`,
            );
          }
        }
      }
    },
    [bundle.sheet.id, isMac],
  );

  const handleToggleCriticalPath = useCallback(
    (showCriticalPath: boolean) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const ops = buildSetShowCriticalPathOps(doc, showCriticalPath);
      if (ops.length === 0) return;
      dispatch({
        ops,
        label: showCriticalPath ? 'Show Critical Path' : 'Hide Critical Path',
        recordUndo: false,
      });
    },
    [bundle.sheet.id],
  );

  const handleToggleShowAlerts = useCallback(
    (showAlerts: boolean) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const ops = buildSetShowAlertsOps(doc, showAlerts);
      if (ops.length === 0) return;
      dispatch({
        ops,
        label: showAlerts ? 'Show visual alerts' : 'Hide visual alerts',
        recordUndo: false,
      });
    },
    [bundle.sheet.id],
  );

  const handleOpenFormattingRules = useCallback(() => {
    setRulesDialogOpen(true);
  }, []);

  const handleCreateConditionalRule = useCallback(
    async (input: ConditionalRuleInput): Promise<boolean> => {
      try {
        const created = await createConditionalRuleApi(bundle.sheet.id, input);
        useSheetStore.getState().upsertConditionalRule(created);
        toast.success('Added conditional formatting rule.');
        return true;
      } catch (err) {
        toast.error(isApiClientError(err) ? err.message : 'Failed to add formatting rule.');
        return false;
      }
    },
    [bundle.sheet.id],
  );

  const handleUpdateConditionalRule = useCallback(
    async (
      ruleId: Id,
      patch: Partial<ConditionalRuleInput> & { position?: string },
    ): Promise<boolean> => {
      try {
        const updated = await updateConditionalRuleApi(bundle.sheet.id, ruleId, patch);
        useSheetStore.getState().upsertConditionalRule(updated);
        return true;
      } catch (err) {
        toast.error(isApiClientError(err) ? err.message : 'Failed to update formatting rule.');
        return false;
      }
    },
    [bundle.sheet.id],
  );

  const handleDeleteConditionalRule = useCallback(
    async (ruleId: Id): Promise<boolean> => {
      try {
        await deleteConditionalRuleApi(bundle.sheet.id, ruleId);
        useSheetStore.getState().removeConditionalRule(bundle.sheet.id, ruleId);
        toast.success('Deleted conditional formatting rule.');
        return true;
      } catch (err) {
        toast.error(isApiClientError(err) ? err.message : 'Failed to delete formatting rule.');
        return false;
      }
    },
    [bundle.sheet.id],
  );

  const handleReorderConditionalRule = useCallback(
    async (fromIndex: number, toIndex: number): Promise<void> => {
      const { doc, upsertConditionalRule, setConditionalRules } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) {
        return;
      }
      const sortedRules = sortConditionalRules(doc.conditionalRules);
      const plan = planRuleReorder(sortedRules, fromIndex, toIndex);
      if (!plan) {
        return;
      }
      try {
        let shouldResync = plan.needsSync;
        for (const update of plan.updates) {
          const updated = await updateConditionalRuleApi(bundle.sheet.id, update.ruleId, {
            position: update.position,
          });
          upsertConditionalRule(updated);
          if (updated.position !== update.position) {
            shouldResync = true;
          }
        }
        if (shouldResync) {
          const fresh = await listConditionalRulesApi(bundle.sheet.id);
          setConditionalRules(bundle.sheet.id, fresh);
        }
      } catch (err) {
        toast.error(isApiClientError(err) ? err.message : 'Failed to reorder formatting rule.');
        try {
          const fresh = await listConditionalRulesApi(bundle.sheet.id);
          setConditionalRules(bundle.sheet.id, fresh);
        } catch {
          // Keep current state if fallback sync also fails.
        }
      }
    },
    [bundle.sheet.id],
  );

  const handleMoveKanbanCard = useCallback(
    (rowId: Id, targetOptionId: Id | null) => {
      const { doc, result, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const plan = planKanbanCardMove({ doc, result, rowId, targetOptionId });
      if (plan.status === 'blocked') {
        toast.error(plan.message);
        return;
      }
      if (plan.status === 'valid') {
        useUiStore.getState().stopEditing();
        dispatch({ ops: plan.ops, label: plan.label });
      }
    },
    [bundle.sheet.id],
  );

  const handleToggleKanbanHideParentRows = useCallback(
    (hideParents: boolean) => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return;
      const ops = buildSetKanbanHideParentRowsOps(doc, hideParents);
      if (ops.length === 0) return;
      dispatch({
        ops,
        label: hideParents ? 'Hide parent rows' : 'Show parent rows',
        recordUndo: false,
      });
    },
    [bundle.sheet.id],
  );

  const handleShowKanbanParentRows = useCallback(() => {
    handleToggleKanbanHideParentRows(false);
  }, [handleToggleKanbanHideParentRows]);

  const handleSaveSettings = useCallback(
    (draft: SheetSettingsDraft): boolean => {
      const { doc, dispatch } = useSheetStore.getState();
      if (!doc || doc.sheet.id !== bundle.sheet.id) return false;
      const outcome = buildSheetSettingsOps(doc, draft);
      if (!outcome.ok) {
        toast.error(outcome.errors[0]?.message ?? 'Please fix invalid settings.');
        return false;
      }
      if (outcome.value.ops.length === 0) {
        return true;
      }
      useUiStore.getState().stopEditing();
      const res = dispatch({
        ops: outcome.value.ops,
        label: outcome.value.label,
        recordUndo: outcome.value.recordUndo,
      });
      return res.ok;
    },
    [bundle.sheet.id],
  );

  return (
    <div ref={sheetContainerRef} className="flex min-h-0 flex-1 flex-col">
      <SheetToolbar
        sheetId={activeDoc.sheet.id}
        sheetName={activeDoc.sheet.name}
        hasPendingOps={hasPending}
        isReloading={isReloadingSheet}
        onReloadSheet={handleReloadSheet}
        onRenameSheet={handleRenameSheet}
        onOpenShortcuts={handleOpenShortcuts}
        fallbackSheet={bundle.sheet}
        fallbackViewConfig={bundle.viewConfig}
        availability={availability}
        effectiveView={responsiveView.effectiveView}
        showGanttOption={responsiveView.showGanttOption}
        isViewGated={responsiveView.effectiveGating.gated}
        isKanbanView={isKanbanView}
        kanbanHideParentRows={activeDoc.viewConfig.kanbanHideParentRows}
        onToggleKanbanHideParentRows={handleToggleKanbanHideParentRows}
        showGanttControls={isGanttSplit}
        ganttZoom={activeDoc.viewConfig.ganttZoom}
        autoScheduleEnabled={activeDoc.sheet.autoScheduleEnabled}
        showCriticalPath={activeDoc.viewConfig.showCriticalPath}
        onChangeGanttZoom={handleChangeGanttZoom}
        onJumpToToday={handleJumpToToday}
        onToggleAutoSchedule={handleToggleAutoSchedule}
        onToggleCriticalPath={handleToggleCriticalPath}
        onSelectView={handleSwitchView}
        onOpenSettings={handleOpenSettingsDefault}
        onAddRow={handleAddRow}
        canIndent={canIndent}
        canOutdent={canOutdent}
        isHierarchyLocked={isHierarchyLocked}
        canExpandAll={canExpandAll}
        canCollapseAll={canCollapseAll}
        isCollapseLocked={hasActiveFilter}
        onIndent={handleIndentRows}
        onOutdent={handleOutdentRows}
        onExpandAll={handleExpandAll}
        onCollapseAll={handleCollapseAll}
        hiddenColumns={hiddenColumns}
        onShowColumn={handleShowColumn}
        onShowAllHiddenColumns={handleShowAllHiddenColumns}
        searchValue={effectiveFilter.search}
        searchInputRef={searchInputRef}
        onSearchChange={handleSearchChange}
        onSearchEscape={handleRestoreGridFocus}
        hierarchyLockFilter={effectiveFilter}
        showAlerts={activeDoc.viewConfig.showAlerts}
        hasEndDateMapping={hasEndDateMapping}
        onToggleShowAlerts={handleToggleShowAlerts}
        enabledRuleCount={enabledRuleCount}
        onOpenFormattingRules={handleOpenFormattingRules}
        exportSlot={
          <ExportMenu
            sheetId={activeDoc.sheet.id}
            sheetName={activeDoc.sheet.name}
            disabled={!isStoreSynced}
            hasPendingOps={hasPending}
          />
        }
        filterControlsSlot={
          <>
            <FilterBuilder
              columns={activeDoc.columns}
              primaryColId={primaryColId}
              filter={effectiveFilter}
              today={today}
              disabled={!isStoreSynced}
              open={filterBuilderOpen}
              onOpenChange={setFilterBuilderOpen}
              onChangeFilter={handleFilterChange}
              onClearAll={handleClearAllFilters}
              onInvalidStateChange={setHasInvalidFilterCondition}
            />
            <SavedFilterMenu
              savedFilters={activeDoc.savedFilters}
              activeSavedFilter={activeSavedFilter}
              effectiveFilter={effectiveFilter}
              columns={activeDoc.columns}
              isDirty={isSavedViewDirty}
              hasInvalidCondition={hasInvalidFilterCondition}
              disabled={!isStoreSynced}
              onSelectSavedFilter={handleSelectSavedFilter}
              onRevertSavedFilter={handleRevertSavedFilter}
              onCreateSavedFilter={handleCreateSavedFilter}
              onUpdateSavedFilter={handleUpdateSavedFilter}
              onRenameSavedFilter={handleRenameSavedFilter}
              onDeleteSavedFilter={handleDeleteSavedFilter}
            />
          </>
        }
        rightSlot={
          !responsiveView.effectiveGating.gated ? (
            <span className="text-muted-foreground hidden shrink-0 text-xs tabular-nums sm:inline">
              {kanbanBoard !== null
                ? `${kanbanBoard.totalCards} ${kanbanBoard.totalCards === 1 ? 'card' : 'cards'}`
                : `${visibleRows.length} ${visibleRows.length === 1 ? 'row' : 'rows'}`}
            </span>
          ) : null
        }
      />

      {responsiveView.effectiveGating.gated ? (
        <ViewGatingEmptyState
          gating={responsiveView.effectiveGating}
          scaffoldLabel={viewScaffoldPlan?.needed ? viewScaffoldPlan.ctaLabel : undefined}
          hasEligibleExistingColumns={
            viewScaffoldPlan?.needed ? viewScaffoldPlan.hasEligibleExistingColumns : false
          }
          onScaffoldColumns={handleScaffoldViewColumns}
          onOpenMapping={handleOpenMappingTab}
          onSwitchToGrid={handleSwitchToGrid}
        />
      ) : isKanbanView && kanbanBoard !== null ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <ActiveFilterBar
            effectiveFilter={effectiveFilter}
            columns={activeDoc.columns}
            activeSavedFilter={activeSavedFilter}
            isSavedViewDirty={isSavedViewDirty}
            isKanbanView
            onClearSearch={handleClearSearchOnly}
            onRemoveCondition={handleRemoveFilterCondition}
            onClearSort={handleClearSortOnly}
            onClearAll={handleClearAllFilters}
            onOpenFilterBuilder={handleOpenFilterBuilder}
          />
          <KanbanView
            doc={activeDoc}
            board={kanbanBoard}
            hasActiveFilter={hasActiveFilter}
            rowAlertsByRowId={rowAlertsByRowId}
            onMoveCard={handleMoveKanbanCard}
            onOpenRowDetails={handleOpenRowDetails}
            onAddRow={handleAddRow}
            onAddCard={handleAddKanbanCard}
            onShowParentRows={handleShowKanbanParentRows}
            onClearFilters={handleClearAllFilters}
          />
        </div>
      ) : (
        <>
          {showGanttNarrowBanner ? (
            <GanttNarrowViewportBanner
              onSwitchToGrid={handleSwitchToGrid}
              onDismiss={handleDismissGanttNarrowBanner}
            />
          ) : null}

          <ActiveFilterBar
            effectiveFilter={effectiveFilter}
            columns={activeDoc.columns}
            activeSavedFilter={activeSavedFilter}
            isSavedViewDirty={isSavedViewDirty}
            isKanbanView={false}
            onClearSearch={handleClearSearchOnly}
            onRemoveCondition={handleRemoveFilterCondition}
            onClearSort={handleClearSortOnly}
            onClearAll={handleClearAllFilters}
            onOpenFilterBuilder={handleOpenFilterBuilder}
          />

          <BulkActionBar
            doc={activeDoc}
            selectedRowIds={validSelectedRowIds}
            canIndent={canIndent}
            canOutdent={canOutdent}
            isHierarchyLocked={isHierarchyLocked}
            indentLockTooltip={indentLockTooltip}
            outdentLockTooltip={outdentLockTooltip}
            onClearSelection={handleClearSelection}
            onBulkSetSingleSelect={handleBulkSetSingleSelect}
            onBulkIndent={handleIndentRows}
            onBulkOutdent={handleOutdentRows}
            onBulkDelete={handleBulkDelete}
          />

          <SheetSplitBody
            doc={activeDoc}
            result={activeResult}
            visibleRows={visibleRows}
            isGanttSplit={isGanttSplit}
            today={today}
            hasActiveFilter={hasActiveFilter}
            isHierarchyLocked={isHierarchyLocked}
            rowAlertsByRowId={rowAlertsByRowId}
            rowFormattingByRowId={rowFormattingByRowId}
            sortSpecs={effectiveFilter.sort}
            validSelectedRowIds={validSelectedRowIdSet}
            activeRowId={activeRowId}
            criticalPathResult={criticalPathResult}
            gridPaneWidth={activeViewConfig.gridPaneWidth}
            pendingScrollRowIdRef={pendingScrollRowIdRef}
            gridFocusRef={gridFocusRef}
            ganttScrollToTodayRef={ganttScrollToTodayRef}
            onHeaderSortClick={handleHeaderSortClick}
            onSetColumnSort={handleSetColumnSort}
            onClearFilters={handleClearAllFilters}
            onToggleSelectRow={handleToggleSelectRow}
            onToggleSelectAll={handleToggleSelectAll}
            onToggleCollapse={handleToggleCollapse}
            onIndentRows={handleIndentRows}
            onOutdentRows={handleOutdentRows}
            onReorderRow={handleReorderRow}
            onInsertRowAbove={handleInsertRowAbove}
            onInsertRowBelow={handleInsertRowBelow}
            onAddRow={handleAddRow}
            onDuplicateRow={handleDuplicateRow}
            onDeleteRow={handleDeleteSingleRow}
            onResizeColumn={handleResizeColumn}
            onReorderColumn={handleReorderColumn}
            onInsertColumnLeft={handleInsertColumnLeft}
            onInsertColumnRight={handleInsertColumnRight}
            onRenameColumn={handleOpenRenameColumn}
            onChangeColumnType={handleOpenChangeColumnType}
            onFormatNumberColumn={handleOpenNumberFormat}
            onEditSelectOptions={handleOpenSelectOptions}
            onHideColumn={handleHideColumn}
            onDeleteColumn={handleOpenDeleteColumn}
            onAddColumn={handleAddColumnAtEnd}
            onOpenRowDetails={handleOpenRowDetails}
            onSelectGanttRow={handleSelectGanttRow}
            onCommitGanttSchedule={handleCommitGanttSchedule}
            onCommitGanttConnect={handleCommitGanttConnect}
            onDeleteGanttDependency={handleDeleteGanttDependency}
            onCommitGridPaneWidth={handleCommitGridPaneWidth}
          />
        </>
      )}

      <SheetSettingsDialog
        doc={activeDoc}
        open={settingsDialog.open}
        openKey={settingsDialog.openKey}
        initialTab={settingsDialog.tab}
        onOpenChange={(open) => setSettingsDialog((prev) => ({ ...prev, open }))}
        onSave={handleSaveSettings}
      />

      <DeleteRowsDialog
        target={deleteDialogTarget}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteDialogTarget(null);
          }
        }}
        onConfirm={handleConfirmDeleteDialog}
      />

      <AddColumnDialog
        doc={activeDoc}
        target={addColumnTarget}
        onOpenChange={(open) => {
          if (!open) setAddColumnTarget(null);
        }}
        onConfirm={handleConfirmAddColumn}
      />

      <RenameColumnDialog
        doc={activeDoc}
        column={renameColumn}
        onOpenChange={(open) => {
          if (!open) setRenameColumnId(null);
        }}
        onConfirm={handleConfirmRenameColumn}
      />

      <ChangeColumnTypeDialog
        doc={activeDoc}
        column={changeTypeColumn}
        onOpenChange={(open) => {
          if (!open) setChangeTypeColumnId(null);
        }}
        onConfirm={handleConfirmChangeColumnType}
      />

      <DeleteColumnDialog
        doc={activeDoc}
        column={deleteColumn}
        conditionalRules={activeDoc.conditionalRules}
        onOpenChange={(open) => {
          if (!open) setDeleteColumnId(null);
        }}
        onConfirm={handleConfirmDeleteColumn}
      />

      <ConditionalRulesDialog
        doc={activeDoc}
        open={rulesDialogOpen}
        today={today}
        onOpenChange={setRulesDialogOpen}
        onCreateRule={handleCreateConditionalRule}
        onUpdateRule={handleUpdateConditionalRule}
        onDeleteRule={handleDeleteConditionalRule}
        onReorderRule={handleReorderConditionalRule}
      />

      <NumberFormatDialog
        doc={activeDoc}
        column={numberFormatColumn}
        onOpenChange={(open) => {
          if (!open) setNumberFormatColumnId(null);
        }}
        onConfirm={handleConfirmNumberFormat}
      />

      <SelectOptionsDialog
        doc={activeDoc}
        column={selectOptionsColumn}
        onOpenChange={(open) => {
          if (!open) setSelectOptionsColumnId(null);
        }}
        onConfirm={handleConfirmSelectOptions}
      />

      <KeyboardShortcutsDialog
        open={shortcutsDialogOpen}
        onOpenChange={setShortcutsDialogOpen}
      />

      <RowDetailDrawer
        doc={activeDoc}
        result={activeResult}
        row={drawerRow}
        onClose={handleCloseDrawer}
        onRestoreGridFocus={handleRestoreGridFocus}
      />
    </div>
  );
}
