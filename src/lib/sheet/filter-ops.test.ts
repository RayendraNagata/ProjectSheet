import { describe, expect, it } from 'vitest';
import { buildDemoProjectBundle } from '@/lib/templates/demo-project';
import type { Condition, FilterDefinition } from './conditions';
import {
  addSortSpec,
  areFilterDefinitionsEqual,
  buildSetActiveSavedFilterOps,
  createDefaultCondition,
  createEmptyFilterDefinition,
  formatConditionSummary,
  getColumnSortState,
  getConditionValueKind,
  getDefaultConditionValue,
  getHierarchyLockReason,
  getHierarchyLockTooltip,
  getOperatorOptionsForColumn,
  isSavedFilterDirty,
  MAX_FILTER_CONDITIONS,
  MAX_SORT_KEYS,
  normalizeConditionOnColumnChange,
  normalizeConditionOnOperatorChange,
  pruneFilterDefinitionForColumns,
  removeSortSpec,
  setColumnSort,
  summarizeActiveFilter,
  toggleHeaderSort,
  updateSortSpec,
  validateFilterDefinition,
} from './filter-ops';
import { COLUMN_TYPES, type Column, type SavedFilter } from './types';
import { getVisibleRows } from './visible-rows';

const SHEET_ID = 'sheet-1';
const TODAY = '2026-12-24';

function makeColumn<T extends Column['type']>(
  id: string,
  name: string,
  type: T,
  config: Extract<Column, { type: T }>['config'],
): Extract<Column, { type: T }> {
  return {
    id,
    sheetId: SHEET_ID,
    name,
    type,
    config,
    position: 'a0',
    width: 160,
    hidden: false,
    createdAt: 0,
    updatedAt: 0,
  } as Extract<Column, { type: T }>;
}

const colText = makeColumn('c-text', 'Task Name', 'TEXT', {});
const colUrl = makeColumn('c-url', 'Link', 'URL', {});
const colNum = makeColumn('c-num', 'Budget', 'NUMBER', {
  format: 'CURRENCY',
  decimals: 2,
  currencyCode: 'USD',
});
const colDur = makeColumn('c-dur', 'Duration', 'DURATION', {});
const colProg = makeColumn('c-prog', 'Progress', 'PROGRESS', {});
const colCheck = makeColumn('c-check', 'Done', 'CHECKBOX', {});
const colSingle = makeColumn('c-single', 'Status', 'SINGLE_SELECT', {
  options: [
    { id: 'opt-todo', label: 'Not Started', color: 'gray' },
    { id: 'opt-ip', label: 'In Progress', color: 'blue' },
    { id: 'opt-done', label: 'Done', color: 'green' },
  ],
});
const colSingleEmpty = makeColumn('c-single-empty', 'Empty Select', 'SINGLE_SELECT', {
  options: [],
});
const colMulti = makeColumn('c-multi', 'Tags', 'MULTI_SELECT', {
  options: [
    { id: 'tag-fe', label: 'Frontend', color: 'blue' },
    { id: 'tag-be', label: 'Backend', color: 'purple' },
  ],
});
const colDate = makeColumn('c-date', 'End Date', 'DATE', {});
const colPred = makeColumn('c-pred', 'Predecessors', 'PREDECESSOR', {});

const ALL_COLUMNS: Column[] = [
  colText,
  colUrl,
  colNum,
  colDur,
  colProg,
  colCheck,
  colSingle,
  colMulti,
  colDate,
  colPred,
];

describe('filter-ops', () => {
  it('returns valid operator options and value kinds for all 10 column types', () => {
    for (const colType of COLUMN_TYPES) {
      const options = getOperatorOptionsForColumn(colType);
      expect(options.length).toBeGreaterThan(0);
      for (const opt of options) {
        expect(opt.label.length).toBeGreaterThan(0);
        expect(opt.valueKind).toBe(getConditionValueKind(colType, opt.operator));
      }
    }

    expect(getConditionValueKind('TEXT', 'CONTAINS')).toBe('text');
    expect(getConditionValueKind('NUMBER', 'GTE')).toBe('number');
    expect(getConditionValueKind('CHECKBOX', 'IS_CHECKED')).toBe('none');
    expect(getConditionValueKind('SINGLE_SELECT', 'IS_ANY_OF')).toBe('select_options');
    expect(getConditionValueKind('MULTI_SELECT', 'HAS_ALL_OF')).toBe('select_options');
    expect(getConditionValueKind('DATE', 'BEFORE')).toBe('date');
    expect(getConditionValueKind('DATE', 'WITHIN_NEXT_DAYS')).toBe('days');
    expect(getConditionValueKind('DATE', 'IS_TODAY')).toBe('none');
    expect(getConditionValueKind('PREDECESSOR', 'IS_EMPTY')).toBe('none');
  });

  it('initializes safe default conditions and normalizes on column/operator changes', () => {
    expect(createDefaultCondition(colText, TODAY)).toEqual({
      columnId: colText.id,
      operator: 'CONTAINS',
      value: '',
    });
    expect(createDefaultCondition(colDate, TODAY)).toEqual({
      columnId: colDate.id,
      operator: 'IS_NOT_EMPTY',
      value: null,
    });
    expect(createDefaultCondition(colCheck, TODAY)).toEqual({
      columnId: colCheck.id,
      operator: 'IS_CHECKED',
      value: null,
    });
    expect(createDefaultCondition(colSingle, TODAY)).toEqual({
      columnId: colSingle.id,
      operator: 'IS_ANY_OF',
      value: ['opt-todo'],
    });
    expect(createDefaultCondition(colSingleEmpty, TODAY)).toEqual({
      columnId: colSingleEmpty.id,
      operator: 'IS_NOT_EMPTY',
      value: null,
    });
    expect(createDefaultCondition(colMulti, TODAY)).toEqual({
      columnId: colMulti.id,
      operator: 'HAS_ANY_OF',
      value: ['tag-fe'],
    });

    expect(getDefaultConditionValue(colNum, 'GT', TODAY)).toBe(0);
    expect(getDefaultConditionValue(colDate, 'BEFORE', TODAY)).toBe(TODAY);
    expect(getDefaultConditionValue(colDate, 'WITHIN_NEXT_DAYS', TODAY)).toBe(7);

    // Column change always resets to target column's safe default.
    const fromText: Condition = { columnId: colText.id, operator: 'CONTAINS', value: 'spec' };
    expect(normalizeConditionOnColumnChange(fromText, colNum, TODAY)).toEqual({
      columnId: colNum.id,
      operator: 'IS_NOT_EMPTY',
      value: null,
    });

    // Same value kind preserves existing value.
    const dateBefore: Condition = { columnId: colDate.id, operator: 'BEFORE', value: '2026-12-31' };
    expect(normalizeConditionOnOperatorChange(dateBefore, colDate, 'AFTER', TODAY)).toEqual({
      columnId: colDate.id,
      operator: 'AFTER',
      value: '2026-12-31',
    });

    // Different value kind resets to operator's safe default.
    expect(
      normalizeConditionOnOperatorChange(dateBefore, colDate, 'WITHIN_NEXT_DAYS', TODAY),
    ).toEqual({
      columnId: colDate.id,
      operator: 'WITHIN_NEXT_DAYS',
      value: 7,
    });
    expect(normalizeConditionOnOperatorChange(dateBefore, colDate, 'IS_TODAY', TODAY)).toEqual({
      columnId: colDate.id,
      operator: 'IS_TODAY',
      value: null,
    });
  });

  it('validates filter definitions against sheet columns, types, limits, and duplicate sort keys', () => {
    const valid: FilterDefinition = {
      search: 'design',
      match: 'ALL',
      conditions: [
        { columnId: colText.id, operator: 'CONTAINS', value: 'ui' },
        { columnId: colSingle.id, operator: 'IS_ANY_OF', value: ['opt-ip'] },
        { columnId: colDate.id, operator: 'WITHIN_NEXT_DAYS', value: 5 },
      ],
      sort: [{ columnId: colDate.id, direction: 'ASC' }],
    };
    expect(validateFilterDefinition(valid, ALL_COLUMNS)).toEqual({ ok: true });

    const unknownCol = validateFilterDefinition(
      {
        ...createEmptyFilterDefinition(),
        conditions: [{ columnId: 'missing', operator: 'CONTAINS', value: 'x' }],
      },
      ALL_COLUMNS,
    );
    expect(unknownCol.ok).toBe(false);

    const incompatibleOp = validateFilterDefinition(
      {
        ...createEmptyFilterDefinition(),
        conditions: [{ columnId: colNum.id, operator: 'CONTAINS', value: '12' }],
      },
      ALL_COLUMNS,
    );
    expect(incompatibleOp.ok).toBe(false);

    const badValue = validateFilterDefinition(
      {
        ...createEmptyFilterDefinition(),
        conditions: [{ columnId: colDate.id, operator: 'WITHIN_NEXT_DAYS', value: -1 }],
      },
      ALL_COLUMNS,
    );
    expect(badValue.ok).toBe(false);

    const dupSort = validateFilterDefinition(
      {
        ...createEmptyFilterDefinition(),
        sort: [
          { columnId: colText.id, direction: 'ASC' },
          { columnId: colText.id, direction: 'DESC' },
        ],
      },
      ALL_COLUMNS,
    );
    expect(dupSort.ok).toBe(false);

    const tooManyConds = validateFilterDefinition(
      {
        ...createEmptyFilterDefinition(),
        conditions: Array.from({ length: MAX_FILTER_CONDITIONS + 1 }, () =>
          createDefaultCondition(colText, TODAY),
        ),
      },
      ALL_COLUMNS,
    );
    expect(tooManyConds.ok).toBe(false);

    const tooManySorts = validateFilterDefinition(
      {
        ...createEmptyFilterDefinition(),
        sort: [
          { columnId: colText.id, direction: 'ASC' },
          { columnId: colUrl.id, direction: 'ASC' },
          { columnId: colNum.id, direction: 'ASC' },
          { columnId: colDate.id, direction: 'ASC' },
        ],
      },
      ALL_COLUMNS,
    );
    expect(tooManySorts.ok).toBe(false);
  });

  it('prunes deleted columns, invalidated operators after type change, and deleted select options', () => {
    const def: FilterDefinition = {
      search: 'alpha',
      match: 'ALL',
      conditions: [
        { columnId: colText.id, operator: 'CONTAINS', value: 'keep' },
        { columnId: 'deleted-col', operator: 'CONTAINS', value: 'drop' },
        { columnId: colNum.id, operator: 'CONTAINS', value: 'type-changed' },
        { columnId: colSingle.id, operator: 'IS_ANY_OF', value: ['opt-ip', 'opt-deleted'] },
      ],
      sort: [
        { columnId: colText.id, direction: 'ASC' },
        { columnId: 'deleted-col', direction: 'DESC' },
        { columnId: colText.id, direction: 'DESC' },
      ],
    };

    const pruned = pruneFilterDefinitionForColumns(def, ALL_COLUMNS);
    expect(pruned.conditions).toEqual([
      { columnId: colText.id, operator: 'CONTAINS', value: 'keep' },
      { columnId: colSingle.id, operator: 'IS_ANY_OF', value: ['opt-ip'] },
    ]);
    expect(pruned.sort).toEqual([{ columnId: colText.id, direction: 'ASC' }]);

    // Unchanged definitions preserve object identity.
    expect(pruneFilterDefinitionForColumns(pruned, ALL_COLUMNS)).toBe(pruned);
  });

  it('handles header sort cycling, Shift+Click multi-sort capped at 3, and column menu sorting', () => {
    // Single-key: ASC -> DESC -> clear
    expect(toggleHeaderSort([], colText.id, false)).toEqual({
      sort: [{ columnId: colText.id, direction: 'ASC' }],
      capped: false,
    });
    expect(toggleHeaderSort([{ columnId: colText.id, direction: 'ASC' }], colText.id, false)).toEqual({
      sort: [{ columnId: colText.id, direction: 'DESC' }],
      capped: false,
    });
    expect(toggleHeaderSort([{ columnId: colText.id, direction: 'DESC' }], colText.id, false)).toEqual({
      sort: [],
      capped: false,
    });

    // Multi-key up to 3, then cap on 4th
    let sort = toggleHeaderSort([], colText.id, true).sort;
    sort = toggleHeaderSort(sort, colNum.id, true).sort;
    sort = toggleHeaderSort(sort, colDate.id, true).sort;
    expect(sort).toHaveLength(MAX_SORT_KEYS);
    expect(getColumnSortState(sort, colNum.id)).toEqual({ direction: 'ASC', priority: 2 });

    const fourth = toggleHeaderSort(sort, colUrl.id, true);
    expect(fourth.capped).toBe(true);
    expect(fourth.sort).toHaveLength(MAX_SORT_KEYS);

    // Flipping existing multi-sort key ASC -> DESC -> removed
    const flipped = toggleHeaderSort(sort, colNum.id, true).sort;
    expect(getColumnSortState(flipped, colNum.id)).toEqual({ direction: 'DESC', priority: 2 });
    const removed = toggleHeaderSort(flipped, colNum.id, true).sort;
    expect(getColumnSortState(removed, colNum.id)).toBeNull();

    // Menu helpers & sort editor helpers
    expect(setColumnSort(sort, colNum.id, 'DESC')[1]).toEqual({
      columnId: colNum.id,
      direction: 'DESC',
    });
    expect(setColumnSort(sort, colNum.id, null)).toHaveLength(2);
    expect(setColumnSort(sort, colUrl.id, 'ASC')).toEqual([
      { columnId: colUrl.id, direction: 'ASC' },
    ]);

    const added = addSortSpec([], [colText, colNum]);
    expect(added).toEqual([{ columnId: colText.id, direction: 'ASC' }]);
    expect(updateSortSpec(added, 0, { direction: 'DESC' })).toEqual([
      { columnId: colText.id, direction: 'DESC' },
    ]);
    expect(removeSortSpec(added, 0)).toEqual([]);
  });

  it('compares definitions, detects dirty saved views, builds activeSavedFilterId ops, and formats summaries', () => {
    const demo = buildDemoProjectBundle({
      workspaceId: 'ws-1',
      folderId: null,
      position: 'a0',
      referenceDate: TODAY,
    });
    const saved: SavedFilter = demo.savedFilters[0]!;

    expect(areFilterDefinitionsEqual(saved.definition, { ...saved.definition })).toBe(true);
    expect(isSavedFilterDirty(saved.definition, saved)).toBe(false);
    expect(isSavedFilterDirty({ ...saved.definition, search: 'wire' }, saved)).toBe(true);
    expect(isSavedFilterDirty(saved.definition, null)).toBe(false);

    expect(buildSetActiveSavedFilterOps(demo, null)).toEqual([]);
    expect(buildSetActiveSavedFilterOps(demo, saved.id)).toEqual([
      { type: 'viewConfig.update', patch: { activeSavedFilterId: saved.id } },
    ]);

    const colsById = new Map(ALL_COLUMNS.map((c) => [c.id, c]));
    expect(
      formatConditionSummary(
        { columnId: colSingle.id, operator: 'IS_ANY_OF', value: ['opt-ip'] },
        colsById,
      ),
    ).toBe('Status is any of In Progress');
    expect(
      formatConditionSummary(
        { columnId: colDate.id, operator: 'WITHIN_NEXT_DAYS', value: 1 },
        colsById,
      ),
    ).toBe('End Date within next 1 day');

    const activeFilter: FilterDefinition = {
      search: 'wire',
      match: 'ALL',
      conditions: [{ columnId: colSingle.id, operator: 'IS_ANY_OF', value: ['opt-ip'] }],
      sort: [{ columnId: colDate.id, direction: 'ASC' }],
    };
    expect(getHierarchyLockReason(activeFilter)).toBe('search, filter, and sort');
    expect(getHierarchyLockTooltip('Indent', activeFilter)).toBe(
      'Indent is disabled while search, filter, and sort are active',
    );
    expect(getHierarchyLockTooltip('Row reordering', { ...createEmptyFilterDefinition(), search: 'x' })).toBe(
      'Row reordering is disabled while search is active',
    );

    const summary = summarizeActiveFilter(activeFilter, ALL_COLUMNS);
    expect(summary.totalActiveCount).toBe(3);
    expect(summary.isHierarchyLocked).toBe(true);
    expect(summary.sortSummaries).toEqual([
      { columnId: colDate.id, columnName: 'End Date', direction: 'ASC' },
    ]);
  });

  it('AC-FILT-01: demo "In Progress" saved filter returns matching rows plus muted ancestors', () => {
    const demo = buildDemoProjectBundle({
      workspaceId: 'ws-1',
      folderId: null,
      position: 'a0',
      referenceDate: TODAY,
    });
    const inProgressFilter = demo.savedFilters.find((f) => f.name === 'In Progress');
    expect(inProgressFilter).toBeDefined();

    const visible = getVisibleRows(demo, {
      filter: inProgressFilter!.definition,
      today: TODAY,
    });
    const statusColId = demo.viewConfig.statusColId!;
    const inProgressOptId = demo.viewConfig.statusInProgressOptionId!;
    const rowsById = new Map(demo.rows.map((r) => [r.id, r]));

    expect(visible.length).toBeGreaterThan(0);
    const contextRows = visible.filter((vr) => vr.isContext);
    const matchedRows = visible.filter((vr) => !vr.isContext);

    expect(matchedRows.length).toBeGreaterThan(0);
    for (const vr of matchedRows) {
      expect(rowsById.get(vr.rowId)?.cells[statusColId]).toBe(inProgressOptId);
    }

    // Every matched child with a parent has its ancestor visible (either matched or muted context).
    const visibleIds = new Set(visible.map((vr) => vr.rowId));
    for (const vr of matchedRows) {
      const parentId = rowsById.get(vr.rowId)?.parentId ?? null;
      if (parentId !== null) {
        expect(visibleIds.has(parentId)).toBe(true);
      }
    }
    expect(contextRows.every((vr) => vr.isParent)).toBe(true);
  });
});
