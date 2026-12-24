import { describe, expect, it } from 'vitest';
import type { EngineResult } from '@/engine';
import { defaultColumnConfig } from './cell-values';
import {
  getColumnMappedSlots,
  getFeatureAvailability,
  getReadOnlyColumnIds,
  MAPPING_SLOT_LABELS,
  reconcileColumnMapping,
  resolveStatusRollupConfig,
  validateColumnMapping,
} from './column-mapping';
import type { Column, ColumnMapping, SelectOption, SheetDocument } from './types';

const NOW = 1_700_000_000_000;

const STATUS_OPTS: SelectOption[] = [
  { id: 'st-todo', label: 'Not Started', color: 'gray' },
  { id: 'st-prog', label: 'In Progress', color: 'blue' },
  { id: 'st-done', label: 'Done', color: 'green' },
];

const KANBAN_OPTS: SelectOption[] = [
  { id: 'kb-open', label: 'Open', color: 'gray' },
  { id: 'kb-closed', label: 'Closed', color: 'green' },
];

function makeCol<T extends Column['type']>(
  id: string,
  type: T,
  config?: Extract<Column, { type: T }>['config'],
): Extract<Column, { type: T }> {
  return {
    id,
    sheetId: 'sheet-1',
    name: id,
    type,
    config: config ?? defaultColumnConfig(type),
    position: id,
    width: 160,
    hidden: false,
    createdAt: NOW,
    updatedAt: NOW,
  } as Extract<Column, { type: T }>;
}

function makeFullColumns(): Column[] {
  return [
    makeCol('primary', 'TEXT'),
    makeCol('start', 'DATE'),
    makeCol('end', 'DATE'),
    makeCol('dur', 'DURATION'),
    makeCol('pct', 'PROGRESS'),
    makeCol('pred', 'PREDECESSOR'),
    makeCol('status', 'SINGLE_SELECT', { options: STATUS_OPTS }),
    makeCol('kanban', 'SINGLE_SELECT', { options: KANBAN_OPTS }),
  ];
}

function makeFullMapping(overrides: Partial<ColumnMapping> = {}): ColumnMapping {
  return {
    primaryColId: 'primary',
    startDateColId: 'start',
    endDateColId: 'end',
    durationColId: 'dur',
    percentCompleteColId: 'pct',
    predecessorColId: 'pred',
    statusColId: 'status',
    kanbanGroupByColId: 'status',
    doneOptionIds: ['st-done'],
    statusNotStartedOptionId: 'st-todo',
    statusInProgressOptionId: 'st-prog',
    statusDoneOptionId: 'st-done',
    ...overrides,
  };
}

function makeDoc(
  columns: Column[],
  mapping: ColumnMapping,
  autoStatusRollupEnabled = true,
): SheetDocument {
  return {
    sheet: {
      id: 'sheet-1',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Test',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled,
      dueSoonDays: 2,
      createdAt: NOW,
      updatedAt: NOW,
    },
    viewConfig: {
      sheetId: 'sheet-1',
      ...mapping,
      activeView: 'GRID',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 640,
      activeSavedFilterId: null,
      updatedAt: NOW,
    },
    columns,
    rows: [],
    dependencies: [],
  };
}

describe('validateColumnMapping', () => {
  it('accepts a valid full mapping with PROGRESS or NUMBER (PERCENT)', () => {
    const cols = makeFullColumns();
    expect(
      validateColumnMapping(makeFullMapping(), cols, { autoStatusRollupEnabled: true }),
    ).toEqual({ ok: true });

    const withNumPct = cols.map((c) =>
      c.id === 'pct'
        ? makeCol('pct', 'NUMBER', { format: 'PERCENT', decimals: 0, currencyCode: 'USD' })
        : c,
    );
    expect(
      validateColumnMapping(makeFullMapping(), withNumPct, { autoStatusRollupEnabled: true }),
    ).toEqual({ ok: true });
  });

  it('allows non-distinct status*OptionId values when valid (not restricted by DATA_MODEL §7.2)', () => {
    const cols = [
      makeCol('primary', 'TEXT'),
      makeCol('status', 'SINGLE_SELECT', {
        options: [
          { id: 'open', label: 'Open', color: 'gray' },
          { id: 'done', label: 'Done', color: 'green' },
        ],
      }),
    ];
    const mapping = makeFullMapping({
      startDateColId: null,
      endDateColId: null,
      durationColId: null,
      percentCompleteColId: null,
      predecessorColId: null,
      statusColId: 'status',
      kanbanGroupByColId: 'status',
      doneOptionIds: ['done'],
      statusNotStartedOptionId: 'open',
      statusInProgressOptionId: 'open',
      statusDoneOptionId: 'done',
    });
    expect(validateColumnMapping(mapping, cols, { autoStatusRollupEnabled: true })).toEqual({
      ok: true,
    });
  });

  it('rejects missing or non-TEXT primaryColId', () => {
    const cols = makeFullColumns();
    expect(
      validateColumnMapping(makeFullMapping({ primaryColId: 'missing' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'primaryColId' });
    expect(
      validateColumnMapping(makeFullMapping({ primaryColId: 'start' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'primaryColId' });
  });

  it('rejects invalid start/end date mappings including same column', () => {
    const cols = makeFullColumns();
    expect(
      validateColumnMapping(makeFullMapping({ startDateColId: 'primary' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'startDateColId' });
    expect(
      validateColumnMapping(makeFullMapping({ endDateColId: 'missing' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'endDateColId' });
    expect(
      validateColumnMapping(makeFullMapping({ startDateColId: 'start', endDateColId: 'start' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'endDateColId' });
  });

  it('rejects invalid duration and percentComplete columns (incl. PLAIN/CURRENCY NUMBER)', () => {
    const cols = [
      ...makeFullColumns(),
      makeCol('numPlain', 'NUMBER', { format: 'PLAIN', decimals: 0, currencyCode: 'USD' }),
      makeCol('numCurr', 'NUMBER', { format: 'CURRENCY', decimals: 2, currencyCode: 'USD' }),
    ];
    expect(
      validateColumnMapping(makeFullMapping({ durationColId: 'start' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'durationColId' });
    expect(
      validateColumnMapping(makeFullMapping({ percentCompleteColId: 'numPlain' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'percentCompleteColId' });
    expect(
      validateColumnMapping(makeFullMapping({ percentCompleteColId: 'numCurr' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'percentCompleteColId' });
  });

  it('enforces PREDECESSOR column invariants', () => {
    const cols = makeFullColumns();
    expect(
      validateColumnMapping(makeFullMapping({ predecessorColId: 'primary' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'predecessorColId' });
    expect(
      validateColumnMapping(makeFullMapping({ predecessorColId: null }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'predecessorColId' });
    expect(
      validateColumnMapping(makeFullMapping(), [...cols, makeCol('pred2', 'PREDECESSOR')]),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'predecessorColId' });
  });

  it('rejects invalid status, kanban, doneOptionIds, and status*OptionId mappings', () => {
    const cols = [...makeFullColumns(), makeCol('tags', 'MULTI_SELECT', { options: [] })];

    expect(validateColumnMapping(makeFullMapping({ statusColId: 'tags' }), cols)).toMatchObject({
      ok: false,
      code: 'INVALID_COLUMN_MAPPING',
      field: 'statusColId',
    });
    expect(
      validateColumnMapping(makeFullMapping({ kanbanGroupByColId: 'tags' }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'kanbanGroupByColId' });

    // Valid doneOptionIds from kanbanGroupByColId when distinct from statusColId
    expect(
      validateColumnMapping(
        makeFullMapping({
          kanbanGroupByColId: 'kanban',
          doneOptionIds: ['st-done', 'kb-closed'],
        }),
        cols,
      ),
    ).toEqual({ ok: true });

    expect(
      validateColumnMapping(makeFullMapping({ doneOptionIds: ['st-done', 'unknown'] }), cols),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'doneOptionIds' });

    expect(
      validateColumnMapping(
        makeFullMapping({ statusColId: null, kanbanGroupByColId: null, doneOptionIds: ['st-done'] }),
        cols,
      ),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING', field: 'doneOptionIds' });

    expect(
      validateColumnMapping(
        makeFullMapping({ statusNotStartedOptionId: 'kb-open' }),
        cols,
      ),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_COLUMN_MAPPING',
      field: 'statusNotStartedOptionId',
    });

    expect(
      validateColumnMapping(
        makeFullMapping({ statusDoneOptionId: 'st-done', doneOptionIds: [] }),
        cols,
      ),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_COLUMN_MAPPING',
      field: 'statusDoneOptionId',
    });

    expect(
      validateColumnMapping(
        makeFullMapping({ statusInProgressOptionId: null }),
        cols,
        { autoStatusRollupEnabled: true },
      ),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_COLUMN_MAPPING',
      field: 'statusInProgressOptionId',
    });
  });
});

describe('reconcileColumnMapping', () => {
  it('returns the exact mapping reference when already valid', () => {
    const cols = makeFullColumns();
    const mapping = makeFullMapping();
    const result = reconcileColumnMapping(mapping, cols, true);
    expect(result.changed).toBe(false);
    expect(result.mapping).toBe(mapping);
    expect(result.autoStatusRollupEnabled).toBe(true);
    expect(result.warnings).toEqual([]);
  });

  it('clears deleted/retyped columns and emits MAPPING_CLEARED without mutating inputs', () => {
    const mapping = Object.freeze(makeFullMapping({ doneOptionIds: Object.freeze(['st-done']) as unknown as string[] }));
    const cols = makeFullColumns()
      .filter((c) => c.id !== 'start') // deleted start date
      .map((c) =>
        c.id === 'pct'
          ? makeCol('pct', 'NUMBER', { format: 'PLAIN', decimals: 0, currencyCode: 'USD' })
          : c.id === 'dur'
            ? makeCol('dur', 'TEXT')
            : c,
      );

    const result = reconcileColumnMapping(mapping, cols, true);
    expect(result.changed).toBe(true);
    expect(result.mapping.startDateColId).toBeNull();
    expect(result.mapping.durationColId).toBeNull();
    expect(result.mapping.percentCompleteColId).toBeNull();
    expect(result.mapping.endDateColId).toBe('end');
    expect(result.warnings.map((w) => [w.code, w.columnId])).toEqual([
      ['MAPPING_CLEARED', 'start'],
      ['MAPPING_CLEARED', 'dur'],
      ['MAPPING_CLEARED', 'pct'],
    ]);
    expect(result.warnings[0]?.message).toBe(
      `${MAPPING_SLOT_LABELS.startDateColId} mapping was cleared because the column was removed or changed type.`,
    );
    expect(getColumnMappedSlots(mapping, 'status')).toEqual([
      'statusColId',
      'kanbanGroupByColId',
    ]);
    expect(getColumnMappedSlots(mapping, 'start')).toEqual(['startDateColId']);
    expect(getColumnMappedSlots(mapping, 'nonexistent')).toEqual([]);
    expect(mapping.startDateColId).toBe('start');
  });

  it('clears duplicate endDateColId matching startDateColId', () => {
    const cols = makeFullColumns();
    const result = reconcileColumnMapping(
      makeFullMapping({ startDateColId: 'start', endDateColId: 'start' }),
      cols,
      false,
    );
    expect(result.changed).toBe(true);
    expect(result.mapping.endDateColId).toBeNull();
    expect(result.warnings).toMatchObject([{ code: 'MAPPING_CLEARED', columnId: 'start' }]);
  });

  it('enforces the PREDECESSOR column invariant during reconciliation', () => {
    const cols = makeFullColumns();
    const unbound = reconcileColumnMapping(
      makeFullMapping({ predecessorColId: null }),
      cols,
      false,
    );
    expect(unbound.changed).toBe(true);
    expect(unbound.mapping.predecessorColId).toBe('pred');

    const stale = reconcileColumnMapping(
      makeFullMapping({ predecessorColId: 'old-pred' }),
      cols,
      false,
    );
    expect(stale.changed).toBe(true);
    expect(stale.mapping.predecessorColId).toBe('pred');
    expect(stale.warnings).toMatchObject([{ code: 'MAPPING_CLEARED', columnId: 'old-pred' }]);
  });

  it('strips removed select options and disables Auto-Status Rollup with warning', () => {
    const cols = makeFullColumns().map((c) =>
      c.id === 'status'
        ? makeCol('status', 'SINGLE_SELECT', {
            options: [
              { id: 'st-todo', label: 'Not Started', color: 'gray' },
              { id: 'st-prog', label: 'In Progress', color: 'blue' },
            ],
          })
        : c,
    );

    const result = reconcileColumnMapping(
      makeFullMapping({ doneOptionIds: ['st-done', 'st-done', 'ghost'] }),
      cols,
      true,
    );
    expect(result.changed).toBe(true);
    expect(result.mapping.doneOptionIds).toEqual([]);
    expect(result.mapping.statusDoneOptionId).toBeNull();
    expect(result.mapping.statusNotStartedOptionId).toBe('st-todo');
    expect(result.autoStatusRollupEnabled).toBe(false);
    expect(result.warnings).toMatchObject([{ code: 'STATUS_ROLLUP_DISABLED' }]);
  });
});

describe('getFeatureAvailability, resolveStatusRollupConfig, getReadOnlyColumnIds', () => {
  it('computes feature availability and status rollup config', () => {
    const cols = makeFullColumns();
    const doc = makeDoc(cols, makeFullMapping(), false);
    expect(getFeatureAvailability(doc)).toEqual({
      gantt: true,
      kanban: true,
      statusRollup: true,
      criticalPath: true,
    });
    expect(resolveStatusRollupConfig(doc)).toBeNull();

    const enabledDoc = makeDoc(cols, makeFullMapping(), true);
    expect(resolveStatusRollupConfig(enabledDoc)).toEqual({
      notStartedOptionId: 'st-todo',
      inProgressOptionId: 'st-prog',
      doneOptionId: 'st-done',
    });

    const partialDoc = makeDoc(
      cols,
      makeFullMapping({ endDateColId: null, kanbanGroupByColId: null, statusDoneOptionId: null }),
      true,
    );
    expect(getFeatureAvailability(partialDoc)).toEqual({
      gantt: false,
      kanban: false,
      statusRollup: false,
      criticalPath: false,
    });
    expect(resolveStatusRollupConfig(partialDoc)).toBeNull();
  });

  it('returns read-only column IDs for parents only (status only when Auto-Status Rollup is active)', () => {
    const cols = makeFullColumns();
    const fakeResult: EngineResult = {
      rows: new Map([
        [
          'p1',
          {
            id: 'p1',
            start: '2027-01-04',
            end: '2027-01-08',
            duration: 5,
            percentComplete: 0,
            statusOptionId: 'st-todo',
            isParent: true,
            isMilestone: false,
            depth: 0,
            displayNumber: 1,
            autoScheduled: false,
          },
        ],
        [
          'l1',
          {
            id: 'l1',
            start: '2027-01-04',
            end: '2027-01-08',
            duration: 5,
            percentComplete: 0,
            statusOptionId: 'st-todo',
            isParent: false,
            isMilestone: false,
            depth: 1,
            displayNumber: 2,
            autoScheduled: false,
          },
        ],
      ]),
      order: ['p1', 'l1'],
      changedRowIds: [],
      warnings: [],
    };

    const onDoc = makeDoc(cols, makeFullMapping(), true);
    expect(getReadOnlyColumnIds('p1', onDoc, fakeResult)).toEqual(
      new Set(['start', 'end', 'dur', 'pct', 'pred', 'status']),
    );
    expect(getReadOnlyColumnIds('l1', onDoc, fakeResult)).toEqual(new Set());
    expect(getReadOnlyColumnIds('unknown', onDoc, fakeResult)).toEqual(new Set());

    const offDoc = makeDoc(cols, makeFullMapping(), false);
    expect(getReadOnlyColumnIds('p1', offDoc, fakeResult)).toEqual(
      new Set(['start', 'end', 'dur', 'pct', 'pred']),
    );
  });
});
