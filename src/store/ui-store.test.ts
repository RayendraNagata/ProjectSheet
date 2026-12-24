import { describe, expect, it } from 'vitest';
import { createUiStore, DEFAULT_AD_HOC_FILTER } from './ui-store';

describe('ui-store', () => {
  it('manages active cell, row selection, cell range, editing, drawer, filter, and gantt scroll', () => {
    const store = createUiStore();

    // Active cell & editing
    store.getState().setActiveCell({ rowId: 'r1', columnId: 'c1' });
    expect(store.getState().activeCell).toEqual({ rowId: 'r1', columnId: 'c1' });

    store.getState().startEditing('r2', 'c3', 'Hello');
    expect(store.getState().activeCell).toEqual({ rowId: 'r2', columnId: 'c3' });
    expect(store.getState().editingCell).toEqual({
      rowId: 'r2',
      columnId: 'c3',
      initialInput: 'Hello',
    });

    store.getState().stopEditing();
    expect(store.getState().editingCell).toBeNull();

    // Row selection & anchor
    store.getState().setSelectedRowIds(['r1', 'r2'], 'r1');
    expect([...store.getState().selectedRowIds]).toEqual(['r1', 'r2']);
    expect(store.getState().selectionAnchorRowId).toBe('r1');

    store.getState().toggleRowSelection('r1');
    expect([...store.getState().selectedRowIds]).toEqual(['r2']);
    expect(store.getState().selectionAnchorRowId).toBe('r1');

    store.getState().toggleRowSelection('r3');
    expect([...store.getState().selectedRowIds]).toEqual(['r2', 'r3']);
    expect(store.getState().selectionAnchorRowId).toBe('r3');

    store.getState().setSelectedCellRange({
      start: { rowId: 'r1', columnId: 'c1' },
      end: { rowId: 'r2', columnId: 'c2' },
    });
    expect(store.getState().selectedCellRange).toEqual({
      start: { rowId: 'r1', columnId: 'c1' },
      end: { rowId: 'r2', columnId: 'c2' },
    });

    store.getState().clearSelection();
    expect(store.getState().selectedRowIds.size).toBe(0);
    expect(store.getState().selectionAnchorRowId).toBeNull();
    expect(store.getState().selectedCellRange).toBeNull();

    // Drawer
    store.getState().openDrawer('r2');
    expect(store.getState().drawerRowId).toBe('r2');
    store.getState().closeDrawer();
    expect(store.getState().drawerRowId).toBeNull();

    // Ad-hoc filter / search / sort
    expect(store.getState().hasAdHocFilterOverride).toBe(false);
    store.getState().setSearch('design');
    expect(store.getState().hasAdHocFilterOverride).toBe(true);
    store.getState().setConditions([{ columnId: 'c1', operator: 'CONTAINS', value: 'UI' }], 'ANY');
    store.getState().setSort([{ columnId: 'c2', direction: 'DESC' }]);
    expect(store.getState().adHocFilter).toEqual({
      search: 'design',
      match: 'ANY',
      conditions: [{ columnId: 'c1', operator: 'CONTAINS', value: 'UI' }],
      sort: [{ columnId: 'c2', direction: 'DESC' }],
    });

    store.getState().clearAdHocFilter();
    expect(store.getState().adHocFilter).toEqual(DEFAULT_AD_HOC_FILTER);
    expect(store.getState().hasAdHocFilterOverride).toBe(false);

    // Full set + Gantt scroll
    store.getState().setAdHocFilter({
      search: 'launch',
      match: 'ALL',
      conditions: [],
      sort: [{ columnId: 'c1', direction: 'ASC' }],
    });
    expect(store.getState().hasAdHocFilterOverride).toBe(true);
    expect(store.getState().ganttScrollInitialized).toBe(false);
    store.getState().setGanttScrollLeft(420);
    expect(store.getState().ganttScrollLeft).toBe(420);
    expect(store.getState().ganttScrollInitialized).toBe(true);

    // Explicit scroll to 0 must remain distinguishable from uninitialized state.
    store.getState().setGanttScrollLeft(0);
    expect(store.getState().ganttScrollLeft).toBe(0);
    expect(store.getState().ganttScrollInitialized).toBe(true);

    // Reset clears everything back to defaults
    store.getState().openDrawer('r9');
    store.getState().toggleRowSelection('r9');
    store.getState().startEditing('r9', 'c9');
    store.getState().resetForSheet();

    expect(store.getState().activeCell).toBeNull();
    expect(store.getState().selectedRowIds.size).toBe(0);
    expect(store.getState().selectionAnchorRowId).toBeNull();
    expect(store.getState().selectedCellRange).toBeNull();
    expect(store.getState().editingCell).toBeNull();
    expect(store.getState().drawerRowId).toBeNull();
    expect(store.getState().adHocFilter).toEqual(DEFAULT_AD_HOC_FILTER);
    expect(store.getState().ganttScrollLeft).toBe(0);
    expect(store.getState().ganttScrollInitialized).toBe(false);
  });
});
