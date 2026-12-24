import { create } from 'zustand';
import type { Condition, FilterDefinition, SortSpec } from '@/lib/sheet/conditions';
import type { Id } from '@/lib/sheet/types';

export interface CellCoords {
  rowId: Id;
  columnId: Id;
}

export interface CellRange {
  start: CellCoords;
  end: CellCoords;
}

export interface EditingCellState {
  rowId: Id;
  columnId: Id;
  initialInput?: string;
}

export const DEFAULT_AD_HOC_FILTER: FilterDefinition = {
  search: '',
  match: 'ALL',
  conditions: [],
  sort: [],
};

export interface UiStoreState {
  activeCell: CellCoords | null;
  selectedRowIds: ReadonlySet<Id>;
  selectionAnchorRowId: Id | null;
  selectedCellRange: CellRange | null;
  editingCell: EditingCellState | null;
  drawerRowId: Id | null;
  adHocFilter: FilterDefinition;
  hasAdHocFilterOverride: boolean;
  ganttScrollLeft: number;
  ganttScrollInitialized: boolean;
  setActiveCell: (cell: CellCoords | null) => void;
  setSelectedRowIds: (rowIds: Iterable<Id>, anchorRowId?: Id | null) => void;
  toggleRowSelection: (rowId: Id) => void;
  clearSelection: () => void;
  setSelectedCellRange: (range: CellRange | null) => void;
  startEditing: (rowId: Id, columnId: Id, initialInput?: string) => void;
  stopEditing: () => void;
  openDrawer: (rowId: Id) => void;
  closeDrawer: () => void;
  setSearch: (search: string) => void;
  setAdHocFilter: (filter: FilterDefinition) => void;
  setConditions: (conditions: Condition[], match?: 'ALL' | 'ANY') => void;
  setSort: (sort: SortSpec[]) => void;
  clearAdHocFilter: () => void;
  setGanttScrollLeft: (scrollLeft: number) => void;
  resetForSheet: () => void;
}

function emptyFilter(): FilterDefinition {
  return {
    search: DEFAULT_AD_HOC_FILTER.search,
    match: DEFAULT_AD_HOC_FILTER.match,
    conditions: [],
    sort: [],
  };
}

function createInitialUiData() {
  return {
    activeCell: null as CellCoords | null,
    selectedRowIds: new Set<Id>() as ReadonlySet<Id>,
    selectionAnchorRowId: null as Id | null,
    selectedCellRange: null as CellRange | null,
    editingCell: null as EditingCellState | null,
    drawerRowId: null as Id | null,
    adHocFilter: emptyFilter(),
    hasAdHocFilterOverride: false,
    ganttScrollLeft: 0,
    ganttScrollInitialized: false,
  };
}

export function createUiStore() {
  return create<UiStoreState>((set) => ({
    ...createInitialUiData(),

    setActiveCell: (cell) => {
      set({ activeCell: cell });
    },

    setSelectedRowIds: (rowIds, anchorRowId) => {
      const next = new Set(rowIds);
      set((s) => ({
        selectedRowIds: next,
        selectionAnchorRowId:
          anchorRowId !== undefined ? anchorRowId : next.size === 0 ? null : s.selectionAnchorRowId,
      }));
    },

    toggleRowSelection: (rowId) => {
      set((s) => {
        const next = new Set(s.selectedRowIds);
        if (next.has(rowId)) {
          next.delete(rowId);
        } else {
          next.add(rowId);
        }
        return {
          selectedRowIds: next,
          selectionAnchorRowId: rowId,
        };
      });
    },

    clearSelection: () => {
      set({
        selectedRowIds: new Set<Id>(),
        selectionAnchorRowId: null,
        selectedCellRange: null,
      });
    },

    setSelectedCellRange: (range) => {
      set({ selectedCellRange: range });
    },

    startEditing: (rowId, columnId, initialInput) => {
      set({
        activeCell: { rowId, columnId },
        editingCell:
          initialInput !== undefined ? { rowId, columnId, initialInput } : { rowId, columnId },
      });
    },

    stopEditing: () => {
      set({ editingCell: null });
    },

    openDrawer: (rowId) => {
      set({ drawerRowId: rowId });
    },

    closeDrawer: () => {
      set({ drawerRowId: null });
    },

    setSearch: (search) => {
      set((s) => ({
        adHocFilter: { ...s.adHocFilter, search },
        hasAdHocFilterOverride: true,
      }));
    },

    setAdHocFilter: (filter) => {
      set({
        adHocFilter: {
          search: filter.search,
          match: filter.match,
          conditions: [...filter.conditions],
          sort: [...filter.sort],
        },
        hasAdHocFilterOverride: true,
      });
    },

    setConditions: (conditions, match) => {
      set((s) => ({
        adHocFilter: {
          ...s.adHocFilter,
          conditions: [...conditions],
          ...(match !== undefined ? { match } : {}),
        },
        hasAdHocFilterOverride: true,
      }));
    },

    setSort: (sort) => {
      set((s) => ({
        adHocFilter: { ...s.adHocFilter, sort: [...sort] },
        hasAdHocFilterOverride: true,
      }));
    },

    clearAdHocFilter: () => {
      set({ adHocFilter: emptyFilter(), hasAdHocFilterOverride: false });
    },

    setGanttScrollLeft: (scrollLeft) => {
      set({ ganttScrollLeft: scrollLeft, ganttScrollInitialized: true });
    },

    resetForSheet: () => {
      set(createInitialUiData());
    },
  }));
}

export const useUiStore = createUiStore();
