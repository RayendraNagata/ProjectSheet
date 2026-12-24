import { describe, expect, it } from 'vitest';
import { applyOpsAndRecalculate } from './apply-ops';
import { defaultColumnConfig } from './cell-values';
import { applyPatch, diffDocuments } from './diff';
import type { Column, Row, SheetBundle, SheetDocument } from './types';

const NOW = 1_700_000_000_000;

function makeCol<T extends Column['type']>(id: string, type: T): Column {
  return {
    id,
    sheetId: 'sheet-1',
    name: id,
    type,
    config: defaultColumnConfig(type),
    position: id,
    width: 160,
    hidden: false,
    createdAt: NOW,
    updatedAt: NOW,
  } as Column;
}

function makeRow(id: string, position: string, cells: Row['cells']): Row {
  return {
    id,
    sheetId: 'sheet-1',
    parentId: null,
    position,
    cells,
    notes: '',
    links: [],
    collapsed: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeDoc(): SheetDocument {
  return {
    sheet: {
      id: 'sheet-1',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Diff Test',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: 2,
      createdAt: NOW,
      updatedAt: NOW,
    },
    viewConfig: {
      sheetId: 'sheet-1',
      primaryColId: 'primary',
      startDateColId: 'start',
      endDateColId: 'end',
      durationColId: 'dur',
      percentCompleteColId: null,
      predecessorColId: null,
      statusColId: null,
      kanbanGroupByColId: null,
      doneOptionIds: [],
      statusNotStartedOptionId: null,
      statusInProgressOptionId: null,
      statusDoneOptionId: null,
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
    columns: [
      makeCol('primary', 'TEXT'),
      makeCol('start', 'DATE'),
      makeCol('end', 'DATE'),
      makeCol('dur', 'DURATION'),
    ],
    rows: [
      makeRow('r1', 'a0', { primary: 'A', start: '2027-01-04', end: '2027-01-06', dur: 3 }),
      makeRow('r2', 'a1', { primary: 'B', start: '2027-01-07', end: '2027-01-08', dur: 2 }),
    ],
    dependencies: [],
  };
}

describe('diffDocuments & applyPatch', () => {
  it('returns empty patch for identical documents and preserves reference on applyPatch', () => {
    const doc = makeDoc();
    expect(diffDocuments(doc, doc)).toEqual({});
    expect(applyPatch(doc, {})).toBe(doc);
  });

  it('diffs and patches sheet, viewConfig, columns, rows, and dependencies with structural sharing', () => {
    const before = makeDoc();
    const res = applyOpsAndRecalculate(
      before,
      [
        { type: 'sheet.updateSettings', patch: { dueSoonDays: 5 } },
        { type: 'viewConfig.update', patch: { activeView: 'GANTT' } },
        { type: 'column.insert', column: { id: 'note', name: 'Note', type: 'TEXT', config: {}, position: 'z0', width: 200, hidden: false } },
        { type: 'cell.set', rowId: 'r2', columnId: 'primary', value: 'B updated' },
        { type: 'dependencies.set', successorRowId: 'r2', predecessors: [{ predecessorRowId: 'r1', lagDays: 1 }] },
      ],
      { now: NOW + 50, createDependencyId: () => 'dep-1' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const after = res.value.doc;
    const patch = diffDocuments(before, after);

    expect(patch.sheet?.dueSoonDays).toBe(5);
    expect(patch.viewConfig?.activeView).toBe('GANTT');
    expect(patch.columns?.upserted.map((c) => c.id)).toEqual(['note']);
    expect(patch.rows?.upserted.map((r) => r.id)).toEqual(['r2']);
    expect(patch.dependencies?.upserted.map((d) => d.id)).toEqual(['dep-1']);

    const patched = applyPatch(before, patch);
    expect(patched).toEqual(after);
    // Untouched row r1 and primary column keep exact reference identity
    expect(patched.rows[0]).toBe(before.rows[0]);
    expect(patched.columns[0]).toBe(before.columns[0]);
  });

  it('handles entity deletions and SheetBundle savedFilters / conditionalRules patches', () => {
    const base: SheetBundle = {
      ...makeDoc(),
      savedFilters: [
        {
          id: 'f1',
          sheetId: 'sheet-1',
          name: 'Filter 1',
          position: 'a0',
          definition: { search: '', match: 'ALL', conditions: [], sort: [] },
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      conditionalRules: [],
    };

    const patched = applyPatch(base, {
      rows: { upserted: [], deleted: ['r2'] },
      savedFilters: { upserted: [], deleted: ['f1'] },
      conditionalRules: {
        upserted: [
          {
            id: 'cr1',
            sheetId: 'sheet-1',
            position: 'a0',
            enabled: true,
            condition: { columnId: 'primary', operator: 'IS_NOT_EMPTY', value: null },
            target: 'ROW',
            targetColumnId: null,
            style: { background: 'red', textColor: null, bold: false, strikethrough: false },
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
        deleted: [],
      },
    });

    expect(patched.rows.map((r) => r.id)).toEqual(['r1']);
    expect(patched.savedFilters).toEqual([]);
    expect(patched.conditionalRules.map((c) => c.id)).toEqual(['cr1']);
  });
});
