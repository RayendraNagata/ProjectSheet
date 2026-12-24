import { describe, expect, it } from 'vitest';
import type { ComputedRow, EngineResult } from '@/engine';
import { buildDemoProjectBundle } from '@/lib/templates/demo-project';
import {
  computeRowAlertsByRowId,
  EMPTY_ROW_ALERTS,
  getRowAlert,
  hasAlertEndDateMapping,
} from './alerts';
import { recalculateDocument } from './engine-adapter';
import type { Column, ColumnMapping, Row, SheetBundle } from './types';

const SHEET_ID = 'sheet-1';
const TODAY = '2026-12-24';

const COL_PRIMARY = 'col-primary';
const COL_END = 'col-end';
const COL_PCT = 'col-pct';
const COL_STATUS = 'col-status';
const COL_KANBAN = 'col-kanban';
const OPT_TODO = 'opt-todo';
const OPT_DONE = 'opt-done';
const OPT_STAGE_DONE = 'opt-stage-done';

function makeMapping(overrides?: Partial<ColumnMapping>): ColumnMapping {
  return {
    primaryColId: COL_PRIMARY,
    startDateColId: null,
    endDateColId: COL_END,
    durationColId: null,
    percentCompleteColId: COL_PCT,
    predecessorColId: null,
    statusColId: COL_STATUS,
    kanbanGroupByColId: COL_STATUS,
    doneOptionIds: [OPT_DONE],
    statusNotStartedOptionId: null,
    statusInProgressOptionId: null,
    statusDoneOptionId: null,
    ...overrides,
  };
}

function makeRow(id: string, cells: Row['cells']): Row {
  return {
    id,
    sheetId: SHEET_ID,
    parentId: null,
    position: 'a0',
    cells,
    notes: '',
    links: [],
    collapsed: false,
    createdAt: 0,
    updatedAt: 0,
  };
}

function makeEngineResult(entries: Array<[string, Partial<ComputedRow>]>): EngineResult {
  const rows = new Map<string, ComputedRow>();
  for (const [id, partial] of entries) {
    rows.set(id, {
      id,
      depth: 0,
      isParent: false,
      displayNumber: 1,
      start: null,
      end: null,
      duration: null,
      percentComplete: null,
      statusOptionId: null,
      isMilestone: false,
      autoScheduled: false,
      ...partial,
    });
  }
  return {
    rows,
    order: entries.map(([id]) => id),
    changedRowIds: [],
    warnings: [],
  };
}

function makeBundle(overrides?: {
  columns?: Column[];
  rows?: Row[];
  showAlerts?: boolean;
  dueSoonDays?: number;
  viewConfig?: Partial<SheetBundle['viewConfig']>;
}): SheetBundle {
  const columns: Column[] = overrides?.columns ?? [
    {
      id: COL_PRIMARY,
      sheetId: SHEET_ID,
      name: 'Task',
      type: 'TEXT',
      config: {},
      position: 'a0',
      width: 200,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: COL_END,
      sheetId: SHEET_ID,
      name: 'End Date',
      type: 'DATE',
      config: {},
      position: 'a1',
      width: 120,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: COL_PCT,
      sheetId: SHEET_ID,
      name: '% Complete',
      type: 'PROGRESS',
      config: {},
      position: 'a2',
      width: 100,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: COL_STATUS,
      sheetId: SHEET_ID,
      name: 'Status',
      type: 'SINGLE_SELECT',
      config: {
        options: [
          { id: OPT_TODO, label: 'To Do', color: 'gray' },
          { id: OPT_DONE, label: 'Done', color: 'green' },
        ],
      },
      position: 'a3',
      width: 120,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: COL_KANBAN,
      sheetId: SHEET_ID,
      name: 'Stage',
      type: 'SINGLE_SELECT',
      config: {
        options: [{ id: OPT_STAGE_DONE, label: 'Shipped', color: 'green' }],
      },
      position: 'a4',
      width: 120,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    },
  ];

  return {
    sheet: {
      id: SHEET_ID,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Alerts Test',
      position: 'a0',
      version: 0,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: overrides?.dueSoonDays ?? 2,
      createdAt: 0,
      updatedAt: 0,
    },
    viewConfig: {
      sheetId: SHEET_ID,
      ...makeMapping(),
      activeView: 'GRID',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: overrides?.showAlerts ?? true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 640,
      activeSavedFilterId: null,
      updatedAt: 0,
      ...overrides?.viewConfig,
    },
    columns,
    rows: overrides?.rows ?? [],
    dependencies: [],
    savedFilters: [],
    conditionalRules: [],
  };
}

describe('alerts', () => {
  it('evaluates exact overdue / due-soon boundaries and sanitizes dueSoonDays', () => {
    const mapping = makeMapping();

    expect(getRowAlert(makeRow('r1', { [COL_END]: '2026-12-23' }), null, mapping, TODAY, 2)).toBe(
      'OVERDUE',
    );
    expect(getRowAlert(makeRow('r2', { [COL_END]: '2026-12-24' }), null, mapping, TODAY, 2)).toBe(
      'DUE_SOON',
    );
    expect(getRowAlert(makeRow('r3', { [COL_END]: '2026-12-25' }), null, mapping, TODAY, 2)).toBe(
      'DUE_SOON',
    );
    expect(getRowAlert(makeRow('r4', { [COL_END]: '2026-12-26' }), null, mapping, TODAY, 2)).toBe(
      'DUE_SOON',
    );
    expect(getRowAlert(makeRow('r5', { [COL_END]: '2026-12-27' }), null, mapping, TODAY, 2)).toBeNull();

    // dueSoonDays = 0 matches today only
    expect(getRowAlert(makeRow('z1', { [COL_END]: '2026-12-23' }), null, mapping, TODAY, 0)).toBe(
      'OVERDUE',
    );
    expect(getRowAlert(makeRow('z2', { [COL_END]: '2026-12-24' }), null, mapping, TODAY, 0)).toBe(
      'DUE_SOON',
    );
    expect(getRowAlert(makeRow('z3', { [COL_END]: '2026-12-25' }), null, mapping, TODAY, 0)).toBeNull();

    // Defensive sanitization for negative / fractional / NaN dueSoonDays
    expect(getRowAlert(makeRow('s1', { [COL_END]: '2026-12-24' }), null, mapping, TODAY, -3)).toBe(
      'DUE_SOON',
    );
    expect(getRowAlert(makeRow('s2', { [COL_END]: '2026-12-25' }), null, mapping, TODAY, -3)).toBeNull();
    expect(getRowAlert(makeRow('s3', { [COL_END]: '2026-12-26' }), null, mapping, TODAY, 2.9)).toBe(
      'DUE_SOON',
    );
    expect(getRowAlert(makeRow('s4', { [COL_END]: '2026-12-27' }), null, mapping, TODAY, 2.9)).toBeNull();
    expect(getRowAlert(makeRow('s5', { [COL_END]: '2026-12-24' }), null, mapping, TODAY, Number.NaN)).toBe(
      'DUE_SOON',
    );
    expect(getRowAlert(makeRow('s6', { [COL_END]: '2026-12-25' }), null, mapping, TODAY, Number.NaN)).toBeNull();
  });

  it('prioritizes COMPLETE over OVERDUE/DUE_SOON for percent >= 100 and doneOptionIds (incl. dateless rows)', () => {
    const mapping = makeMapping({
      kanbanGroupByColId: COL_KANBAN,
      doneOptionIds: [OPT_DONE, OPT_STAGE_DONE],
    });

    // % Complete >= 100 overrides overdue
    expect(
      getRowAlert(
        makeRow('p1', { [COL_END]: '2026-12-01', [COL_PCT]: 100 }),
        null,
        mapping,
        TODAY,
        2,
      ),
    ).toBe('COMPLETE');

    // NUMBER (PERCENT) mapped as percentCompleteColId also triggers COMPLETE
    const bundlePercentNum = makeBundle({
      columns: [
        {
          id: COL_PRIMARY,
          sheetId: SHEET_ID,
          name: 'Task',
          type: 'TEXT',
          config: {},
          position: 'a0',
          width: 200,
          hidden: false,
          createdAt: 0,
          updatedAt: 0,
        },
        {
          id: COL_END,
          sheetId: SHEET_ID,
          name: 'End Date',
          type: 'DATE',
          config: {},
          position: 'a1',
          width: 120,
          hidden: false,
          createdAt: 0,
          updatedAt: 0,
        },
        {
          id: COL_PCT,
          sheetId: SHEET_ID,
          name: 'Completion',
          type: 'NUMBER',
          config: { format: 'PERCENT', decimals: 0, currencyCode: 'USD' },
          position: 'a2',
          width: 100,
          hidden: false,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      rows: [makeRow('np1', { [COL_END]: '2026-12-01', [COL_PCT]: 100 })],
      viewConfig: { statusColId: null, kanbanGroupByColId: null, doneOptionIds: [] },
    });
    expect(computeRowAlertsByRowId(bundlePercentNum, null, TODAY).get('np1')).toBe('COMPLETE');

    // doneOptionIds via statusColId
    expect(
      getRowAlert(
        makeRow('st1', { [COL_END]: '2026-12-24', [COL_STATUS]: OPT_DONE, [COL_PCT]: 20 }),
        null,
        mapping,
        TODAY,
        2,
      ),
    ).toBe('COMPLETE');

    // doneOptionIds via distinct kanbanGroupByColId
    expect(
      getRowAlert(
        makeRow('kb1', { [COL_END]: '2026-12-01', [COL_KANBAN]: OPT_STAGE_DONE }),
        null,
        mapping,
        TODAY,
        2,
      ),
    ).toBe('COMPLETE');

    // Completed row with no end date still shows COMPLETE while mapping.endDateColId is mapped;
    // incomplete dateless row returns null.
    expect(getRowAlert(makeRow('dl1', { [COL_PCT]: 100 }), null, mapping, TODAY, 2)).toBe('COMPLETE');
    expect(getRowAlert(makeRow('dl2', { [COL_PCT]: 50 }), null, mapping, TODAY, 2)).toBeNull();
  });

  it('treats EngineResult fields as authoritative when present (never falling back to stale cells)', () => {
    const mapping = makeMapping();
    const row = makeRow('auth-1', {
      [COL_END]: '2026-12-01', // stale overdue date
      [COL_PCT]: 100, // stale 100%
      [COL_STATUS]: OPT_DONE, // stale done status
    });

    // Computed end=null, percentComplete=null, statusOptionId=null must override stale cells.
    const clearedResult = makeEngineResult([
      ['auth-1', { end: null, percentComplete: null, statusOptionId: null }],
    ]);
    expect(getRowAlert(row, clearedResult, mapping, TODAY, 2)).toBeNull();

    // Parent rollup computed as overdue overrides empty parent cells.
    const parentRow = makeRow('parent-1', {});
    const parentResult = makeEngineResult([
      [
        'parent-1',
        { isParent: true, end: '2026-12-20', percentComplete: 40, statusOptionId: OPT_TODO },
      ],
    ]);
    expect(getRowAlert(parentRow, parentResult, mapping, TODAY, 2)).toBe('OVERDUE');
  });

  it('returns null / EMPTY_ROW_ALERTS when endDateColId is unmapped, invalid, showAlerts is false, or today is invalid', () => {
    const unmapped = makeBundle({
      rows: [makeRow('r1', { [COL_END]: '2026-12-01', [COL_PCT]: 100 })],
      viewConfig: { endDateColId: null },
    });
    expect(hasAlertEndDateMapping(unmapped)).toBe(false);
    expect(computeRowAlertsByRowId(unmapped, null, TODAY)).toBe(EMPTY_ROW_ALERTS);

    const wrongType = makeBundle({
      rows: [makeRow('r1', { [COL_PRIMARY]: '2026-12-01' })],
      viewConfig: { endDateColId: COL_PRIMARY },
    });
    expect(hasAlertEndDateMapping(wrongType)).toBe(false);
    expect(computeRowAlertsByRowId(wrongType, null, TODAY)).toBe(EMPTY_ROW_ALERTS);

    const hiddenAlerts = makeBundle({
      rows: [makeRow('r1', { [COL_END]: '2026-12-01' })],
      showAlerts: false,
    });
    expect(hasAlertEndDateMapping(hiddenAlerts)).toBe(true);
    expect(computeRowAlertsByRowId(hiddenAlerts, null, TODAY)).toBe(EMPTY_ROW_ALERTS);

    const invalidToday = makeBundle({
      rows: [makeRow('r1', { [COL_END]: '2026-12-01' })],
    });
    expect(computeRowAlertsByRowId(invalidToday, null, 'invalid-date')).toBe(EMPTY_ROW_ALERTS);
  });

  it('AC-ALERT-01: flags demo seed overdue, due-soon, and complete tasks across weekday and weekend dates', () => {
    for (const refDate of ['2026-12-23', '2026-12-26'] as const) {
      const demo = buildDemoProjectBundle({
        workspaceId: 'ws-1',
        folderId: null,
        position: 'a0',
        referenceDate: refDate,
      });
      const rec = recalculateDocument(demo);
      expect(rec.ok).toBe(true);
      if (!rec.ok) return;

      const alerts = computeRowAlertsByRowId(demo, rec.value.result, refDate);
      const primaryColId = demo.viewConfig.primaryColId;
      const findAlertByName = (name: string) => {
        const row = demo.rows.find((r) => r.cells[primaryColId] === name);
        expect(row, `Demo row "${name}" should exist`).toBeDefined();
        return alerts.get(row!.id) ?? null;
      };

      expect(findAlertByName('Technical Spec')).toBe('OVERDUE');
      expect(findAlertByName('Visual Style Guide')).toBe('DUE_SOON');
      expect(findAlertByName('Requirement Gathering')).toBe('COMPLETE');
      expect(findAlertByName('Go-Live')).toBeNull();
    }
  });
});
