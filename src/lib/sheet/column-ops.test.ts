import { describe, expect, it } from 'vitest';
import { compareByPosition } from '@/lib/fractional-index';
import { applyOps } from './apply-ops';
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
  clampColumnWidth,
  COLUMN_TYPE_LABELS,
  createSelectOption,
  DEFAULT_COLUMN_WIDTH,
  getHiddenColumns,
  getOrderedNonPrimaryColumns,
  getRemovedReferencedStatusOptionIds,
  hasPredecessorColumn,
  instantiateSelectOptionPreset,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  nextSelectOptionColor,
  parseQuickSelectOptions,
  pickUniqueColumnName,
  previewColumnTypeChangeDetails,
  reorderSelectOptions,
  SELECT_OPTION_PRESETS,
  validateColumnNameInput,
} from './column-ops';
import {
  COLOR_TOKENS,
  COLUMN_TYPES,
  type Column,
  type SheetDocument,
} from './types';

function makeDoc(columnsOverride?: Column[], autoStatusRollupEnabled = false): SheetDocument {
  const now = 1_700_000_000_000;
  const sheetId = 'sheet-1';
  const columns: Column[] = columnsOverride ?? [
    {
      id: 'col-primary',
      sheetId,
      name: 'Task Name',
      type: 'TEXT',
      config: {},
      position: 'a0',
      width: 240,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'col-status',
      sheetId,
      name: 'Status',
      type: 'SINGLE_SELECT',
      config: {
        options: [
          { id: 'opt-todo', label: 'Not Started', color: 'gray' },
          { id: 'opt-prog', label: 'In Progress', color: 'blue' },
          { id: 'opt-done', label: 'Done', color: 'green' },
        ],
      },
      position: 'a1',
      width: 140,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'col-num',
      sheetId,
      name: 'Budget',
      type: 'NUMBER',
      config: { format: 'PLAIN', decimals: 0, currencyCode: 'USD' },
      position: 'a2',
      width: 120,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'col-hidden',
      sheetId,
      name: 'Notes Col',
      type: 'TEXT',
      config: {},
      position: 'a3',
      width: 160,
      hidden: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'col-end',
      sheetId,
      name: 'End Date',
      type: 'DATE',
      config: {},
      position: 'a4',
      width: 130,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  return {
    sheet: {
      id: sheetId,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Test Sheet',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled,
      dueSoonDays: 2,
      createdAt: now,
      updatedAt: now,
    },
    viewConfig: {
      sheetId,
      primaryColId: 'col-primary',
      startDateColId: null,
      endDateColId: 'col-end',
      durationColId: null,
      percentCompleteColId: null,
      predecessorColId: null,
      statusColId: 'col-status',
      kanbanGroupByColId: 'col-status',
      doneOptionIds: ['opt-done'],
      statusNotStartedOptionId: 'opt-todo',
      statusInProgressOptionId: 'opt-prog',
      statusDoneOptionId: 'opt-done',
      activeView: 'GRID',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 640,
      activeSavedFilterId: null,
      updatedAt: now,
    },
    columns,
    rows: [],
    dependencies: [],
  };
}

describe('column-ops', () => {
  it('defines labels for all 10 column types', () => {
    for (const t of COLUMN_TYPES) {
      expect(COLUMN_TYPE_LABELS[t].length).toBeGreaterThan(0);
    }
  });

  it('clamps column widths safely', () => {
    expect(clampColumnWidth(10)).toBe(MIN_COLUMN_WIDTH);
    expect(clampColumnWidth(2000)).toBe(MAX_COLUMN_WIDTH);
    expect(clampColumnWidth(155.6)).toBe(156);
    expect(clampColumnWidth(Number.NaN)).toBe(DEFAULT_COLUMN_WIDTH);
    expect(clampColumnWidth(Number.POSITIVE_INFINITY)).toBe(DEFAULT_COLUMN_WIDTH);
  });

  it('validates column name length and case-insensitive uniqueness', () => {
    const doc = makeDoc();
    expect(validateColumnNameInput('   ', doc.columns)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(validateColumnNameInput('a'.repeat(101), doc.columns)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(validateColumnNameInput('  status  ', doc.columns)).toMatchObject({
      ok: false,
      error: { code: 'DUPLICATE_COLUMN_NAME' },
    });
    expect(validateColumnNameInput('Status', doc.columns, 'col-status')).toEqual({
      ok: true,
      value: 'Status',
    });
    expect(validateColumnNameInput('  Owner  ', doc.columns)).toEqual({
      ok: true,
      value: 'Owner',
    });
  });

  describe('buildInsertColumnOps', () => {
    it('inserts right of primary, left/right of non-primary, and at end with default width & config', () => {
      const doc = makeDoc();

      const rightOfPrimary = buildInsertColumnOps(doc, {
        name: 'Priority',
        type: 'SINGLE_SELECT',
        referenceColId: 'col-primary',
        placement: 'right',
        createColumnId: () => 'new-1',
      });
      expect(rightOfPrimary.ok).toBe(true);
      if (!rightOfPrimary.ok) return;
      const applied1 = applyOps(doc, rightOfPrimary.value.ops);
      expect(applied1.ok).toBe(true);
      if (!applied1.ok) return;
      const nonPrimary1 = getOrderedNonPrimaryColumns(applied1.value.doc.columns, 'col-primary');
      expect(nonPrimary1[0]).toMatchObject({
        id: 'new-1',
        name: 'Priority',
        type: 'SINGLE_SELECT',
        width: DEFAULT_COLUMN_WIDTH,
        hidden: false,
        config: { options: [] },
      });

      const leftOfNum = buildInsertColumnOps(doc, {
        name: 'Cost',
        type: 'NUMBER',
        referenceColId: 'col-num',
        placement: 'left',
        createColumnId: () => 'new-2',
      });
      expect(leftOfNum.ok).toBe(true);
      if (!leftOfNum.ok) return;
      const applied2 = applyOps(doc, leftOfNum.value.ops);
      expect(applied2.ok).toBe(true);
      if (!applied2.ok) return;
      expect(
        getOrderedNonPrimaryColumns(applied2.value.doc.columns, 'col-primary').map((c) => c.id),
      ).toEqual(['col-status', 'new-2', 'col-num', 'col-hidden', 'col-end']);

      const atEnd = buildInsertColumnOps(doc, {
        name: 'Done',
        type: 'CHECKBOX',
        referenceColId: null,
        placement: 'end',
        createColumnId: () => 'new-3',
      });
      expect(atEnd.ok).toBe(true);
      if (!atEnd.ok) return;
      const applied3 = applyOps(doc, atEnd.value.ops);
      expect(applied3.ok).toBe(true);
      if (!applied3.ok) return;
      expect(
        getOrderedNonPrimaryColumns(applied3.value.doc.columns, 'col-primary').at(-1)?.id,
      ).toBe('new-3');
    });

    it('inserts right of primary when there are no non-primary columns', () => {
      const base = makeDoc();
      const doc = makeDoc([base.columns[0]!]);
      const res = buildInsertColumnOps(doc, {
        name: 'First Extra',
        type: 'TEXT',
        referenceColId: 'col-primary',
        placement: 'right',
        createColumnId: () => 'extra-1',
      });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      const applied = applyOps(doc, res.value.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.doc.columns.map((c) => c.id)).toEqual(['col-primary', 'extra-1']);
    });

    it('blocks inserting left of primary, unknown ref, duplicate name, and second PREDECESSOR', () => {
      const doc = makeDoc();

      expect(
        buildInsertColumnOps(doc, {
          name: 'Bad',
          type: 'TEXT',
          referenceColId: 'col-primary',
          placement: 'left',
        }),
      ).toMatchObject({ ok: false, error: { code: 'PRIMARY_COLUMN_REQUIRED' } });

      expect(
        buildInsertColumnOps(doc, {
          name: 'Bad',
          type: 'TEXT',
          referenceColId: 'missing',
          placement: 'right',
        }),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

      expect(
        buildInsertColumnOps(doc, {
          name: 'budget',
          type: 'NUMBER',
          referenceColId: 'col-num',
          placement: 'right',
        }),
      ).toMatchObject({ ok: false, error: { code: 'DUPLICATE_COLUMN_NAME' } });

      const firstPred = buildInsertColumnOps(doc, {
        name: 'Predecessors',
        type: 'PREDECESSOR',
        referenceColId: null,
        placement: 'end',
        createColumnId: () => 'col-pred',
      });
      expect(firstPred.ok).toBe(true);
      if (!firstPred.ok) return;
      const withPred = applyOps(doc, firstPred.value.ops);
      expect(withPred.ok).toBe(true);
      if (!withPred.ok) return;
      expect(hasPredecessorColumn(withPred.value.doc.columns)).toBe(true);
      expect(withPred.value.doc.viewConfig.predecessorColId).toBe('col-pred');

      expect(
        buildInsertColumnOps(withPred.value.doc, {
          name: 'Predecessors 2',
          type: 'PREDECESSOR',
          referenceColId: null,
          placement: 'end',
        }),
      ).toMatchObject({ ok: false, error: { code: 'PREDECESSOR_COLUMN_EXISTS' } });
    });

    it('rebalances degenerate duplicate keys when inserting between tied positions', () => {
      const base = makeDoc();
      // Both tied at 'a1'; compareByPosition breaks ties by id: 'col-num' < 'col-status'.
      const tied = base.columns.map((col) =>
        col.id === 'col-status' || col.id === 'col-num' ? { ...col, position: 'a1' } : col,
      );
      const doc = makeDoc(tied);
      const res = buildInsertColumnOps(doc, {
        name: 'Between',
        type: 'TEXT',
        referenceColId: 'col-status',
        placement: 'left',
        createColumnId: () => 'col-between',
      });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value.ops.length).toBeGreaterThan(1);
      const applied = applyOps(doc, res.value.ops);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      const ordered = getOrderedNonPrimaryColumns(applied.value.doc.columns, 'col-primary');
      expect(ordered.map((c) => c.id)).toEqual([
        'col-num',
        'col-between',
        'col-status',
        'col-hidden',
        'col-end',
      ]);
      // Ensure strictly increasing keys after rebalance.
      for (let i = 1; i < ordered.length; i++) {
        expect(ordered[i - 1]!.position < ordered[i]!.position).toBe(true);
      }
    });
  });

  describe('rename, resize, hide/show, delete', () => {
    it('renames columns incl. primary and skips no-op', () => {
      const doc = makeDoc();
      expect(buildRenameColumnOps(doc, 'col-primary', 'Task Name')).toEqual({
        ok: true,
        value: [],
      });
      expect(buildRenameColumnOps(doc, 'col-primary', ' Item ')).toEqual({
        ok: true,
        value: [{ type: 'column.update', columnId: 'col-primary', patch: { name: 'Item' } }],
      });
      expect(buildRenameColumnOps(doc, 'col-num', 'status')).toMatchObject({
        ok: false,
        error: { code: 'DUPLICATE_COLUMN_NAME' },
      });
    });

    it('resizes with clamping and skips no-op', () => {
      const doc = makeDoc();
      expect(buildResizeColumnOps(doc, 'col-num', 120)).toEqual({ ok: true, value: [] });
      expect(buildResizeColumnOps(doc, 'col-num', 10)).toEqual({
        ok: true,
        value: [{ type: 'column.update', columnId: 'col-num', patch: { width: 48 } }],
      });
      expect(buildResizeColumnOps(doc, 'col-num', 2500)).toEqual({
        ok: true,
        value: [{ type: 'column.update', columnId: 'col-num', patch: { width: 1200 } }],
      });
    });

    it('hides/shows columns, lists hidden, builds show-all, and protects primary', () => {
      const doc = makeDoc();
      expect(buildSetColumnHiddenOps(doc, 'col-primary', true)).toMatchObject({
        ok: false,
        error: { code: 'PRIMARY_COLUMN_REQUIRED' },
      });
      expect(buildSetColumnHiddenOps(doc, 'col-num', true)).toEqual({
        ok: true,
        value: [{ type: 'column.update', columnId: 'col-num', patch: { hidden: true } }],
      });
      expect(buildSetColumnHiddenOps(doc, 'col-hidden', true)).toEqual({ ok: true, value: [] });
      expect(getHiddenColumns(doc.columns, 'col-primary').map((c) => c.id)).toEqual(['col-hidden']);
      expect(buildShowAllHiddenColumnsOps(doc)).toEqual([
        { type: 'column.update', columnId: 'col-hidden', patch: { hidden: false } },
      ]);
    });

    it('deletes non-primary columns and protects primary', () => {
      const doc = makeDoc();
      expect(buildDeleteColumnOps(doc, 'col-primary')).toMatchObject({
        ok: false,
        error: { code: 'PRIMARY_COLUMN_REQUIRED' },
      });
      expect(buildDeleteColumnOps(doc, 'col-num')).toEqual({
        ok: true,
        value: [{ type: 'column.delete', columnId: 'col-num' }],
      });
    });
  });

  describe('buildReorderColumnOps', () => {
    it('emits a single column.update write and keeps hidden columns intact', () => {
      const doc = makeDoc();
      const res = buildReorderColumnOps(doc, 'col-end', 'col-status');
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value).toHaveLength(1);
      expect(res.value[0]).toMatchObject({
        type: 'column.update',
        columnId: 'col-end',
      });
      const applied = applyOps(doc, res.value);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      const nonPrimary = [...applied.value.doc.columns]
        .filter((c) => c.id !== 'col-primary')
        .sort(compareByPosition);
      expect(nonPrimary.map((c) => c.id)).toEqual([
        'col-end',
        'col-status',
        'col-num',
        'col-hidden',
      ]);

      // Drag right across a hidden column.
      const moveRight = buildReorderColumnOps(doc, 'col-status', 'col-end');
      expect(moveRight.ok).toBe(true);
      if (!moveRight.ok) return;
      expect(moveRight.value).toHaveLength(1);
      const appliedRight = applyOps(doc, moveRight.value);
      expect(appliedRight.ok).toBe(true);
      if (!appliedRight.ok) return;
      expect(
        getOrderedNonPrimaryColumns(appliedRight.value.doc.columns, 'col-primary').map((c) => c.id),
      ).toEqual(['col-num', 'col-hidden', 'col-end', 'col-status']);
    });

    it('rejects primary column reorder and handles degenerate duplicate keys', () => {
      const doc = makeDoc();
      expect(buildReorderColumnOps(doc, 'col-primary', 'col-num')).toMatchObject({
        ok: false,
        error: { code: 'PRIMARY_COLUMN_REQUIRED' },
      });
      expect(buildReorderColumnOps(doc, 'col-num', 'col-primary')).toMatchObject({
        ok: false,
        error: { code: 'PRIMARY_COLUMN_REQUIRED' },
      });
      expect(buildReorderColumnOps(doc, 'col-num', 'col-num')).toEqual({ ok: true, value: [] });

      // Tied at 'a1' with id tie-breaker order: 'col-hidden', 'col-num', 'col-status'.
      const tied = doc.columns.map((c) =>
        c.id === 'col-status' || c.id === 'col-num' || c.id === 'col-hidden'
          ? { ...c, position: 'a1' }
          : c,
      );
      const tiedDoc = makeDoc(tied);
      const rebalanced = buildReorderColumnOps(tiedDoc, 'col-end', 'col-status');
      expect(rebalanced.ok).toBe(true);
      if (!rebalanced.ok) return;
      expect(rebalanced.value.length).toBeGreaterThan(1);
      const applied = applyOps(tiedDoc, rebalanced.value);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(
        getOrderedNonPrimaryColumns(applied.value.doc.columns, 'col-primary')
          .filter((c) => !c.hidden)
          .map((c) => c.id),
      ).toEqual(['col-num', 'col-end', 'col-status']);
    });
  });

  describe('number config and select option helpers', () => {
    it('validates NUMBER format, decimals, and ISO 4217 currencyCode', () => {
      const doc = makeDoc();
      expect(
        buildUpdateNumberConfigOps(doc, 'col-num', {
          format: 'PLAIN',
          decimals: 0,
          currencyCode: 'usd',
        }),
      ).toEqual({ ok: true, value: [] });

      expect(
        buildUpdateNumberConfigOps(doc, 'col-num', {
          format: 'CURRENCY',
          decimals: 2,
          currencyCode: ' eur ',
        }),
      ).toEqual({
        ok: true,
        value: [
          {
            type: 'column.update',
            columnId: 'col-num',
            patch: { config: { format: 'CURRENCY', decimals: 2, currencyCode: 'EUR' } },
          },
        ],
      });

      expect(
        buildUpdateNumberConfigOps(doc, 'col-num', {
          format: 'CURRENCY',
          decimals: 7,
          currencyCode: 'USD',
        }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

      expect(
        buildUpdateNumberConfigOps(doc, 'col-num', {
          format: 'CURRENCY',
          decimals: 2,
          currencyCode: 'US$',
        }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

      expect(
        buildUpdateNumberConfigOps(doc, 'col-primary', {
          format: 'PERCENT',
          decimals: 0,
          currencyCode: 'USD',
        }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });

    it('creates, rotates colors, reorders, validates, and checks rollup impact for select options', () => {
      const created = createSelectOption('  Blocked  ', 'red', () => 'opt-blocked');
      expect(created).toEqual({
        ok: true,
        value: { id: 'opt-blocked', label: 'Blocked', color: 'red' },
      });
      expect(createSelectOption('   ', 'red')).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' },
      });
      expect(createSelectOption('x'.repeat(101), 'red')).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' },
      });

      expect(nextSelectOptionColor([])).toBe(COLOR_TOKENS[0]);
      expect(
        nextSelectOptionColor(
          COLOR_TOKENS.map((c, i) => ({ id: `o${i}`, label: `O${i}`, color: c })),
        ),
      ).toBe(COLOR_TOKENS[0]);

      const doc = makeDoc(undefined, true);
      const statusCol = doc.columns.find((c) => c.id === 'col-status')!;
      if (statusCol.type !== 'SINGLE_SELECT') throw new Error('expected SINGLE_SELECT');

      const reordered = reorderSelectOptions(statusCol.config.options, 2, 0);
      expect(reordered.map((o) => o.id)).toEqual(['opt-done', 'opt-todo', 'opt-prog']);

      expect(buildUpdateSelectOptionsOps(doc, 'col-status', statusCol.config.options)).toEqual({
        ok: true,
        value: [],
      });

      const dupCheck = buildUpdateSelectOptionsOps(doc, 'col-status', [
        { id: 'opt-todo', label: 'A', color: 'gray' },
        { id: 'opt-todo', label: 'B', color: 'blue' },
      ]);
      expect(dupCheck).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

      const removed = getRemovedReferencedStatusOptionIds(
        doc,
        'col-status',
        statusCol.config.options.filter((o) => o.id !== 'opt-done'),
      );
      expect(removed).toEqual({
        removedDoneIds: ['opt-done'],
        disablesAutoStatusRollup: true,
      });

      const updateRes = buildUpdateSelectOptionsOps(doc, 'col-status', [
        ...reordered,
        { id: 'opt-blocked', label: ' Blocked ', color: 'red' },
      ]);
      expect(updateRes.ok).toBe(true);
      if (!updateRes.ok) return;
      expect(updateRes.value).toEqual([
        {
          type: 'column.update',
          columnId: 'col-status',
          patch: {
            config: {
              options: [
                ...reordered,
                { id: 'opt-blocked', label: 'Blocked', color: 'red' },
              ],
            },
          },
        },
      ]);
    });
  });

  describe('previewColumnTypeChangeDetails and buildChangeColumnTypeOps', () => {
    it('blocks primary retype, same-type, non-TEXT -> PREDECESSOR, second PREDECESSOR, and invalid currency', () => {
      const doc = makeDoc();
      expect(previewColumnTypeChangeDetails(doc, 'col-primary', 'NUMBER')).toMatchObject({
        ok: false,
        error: { code: 'PRIMARY_COLUMN_REQUIRED' },
      });
      expect(previewColumnTypeChangeDetails(doc, 'col-num', 'NUMBER')).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' },
      });
      expect(previewColumnTypeChangeDetails(doc, 'col-num', 'PREDECESSOR')).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' },
      });
      expect(
        previewColumnTypeChangeDetails(doc, 'col-hidden', 'NUMBER', {
          format: 'CURRENCY',
          decimals: 2,
          currencyCode: 'US$',
        }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

      const withPred = makeDoc([
        ...doc.columns,
        {
          id: 'col-pred',
          sheetId: 'sheet-1',
          name: 'Predecessors',
          type: 'PREDECESSOR',
          config: {},
          position: 'a5',
          width: 140,
          hidden: false,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
        },
      ]);
      expect(previewColumnTypeChangeDetails(withPred, 'col-hidden', 'PREDECESSOR')).toMatchObject({
        ok: false,
        error: { code: 'PREDECESSOR_COLUMN_EXISTS' },
      });
    });

    it('AC-COL-02: previews TEXT ("5", "abc", "12%") -> NUMBER and emits exact changeType op', () => {
      const base = makeDoc();
      const doc: SheetDocument = {
        ...base,
        rows: [
          {
            id: 'r1',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a0',
            cells: { 'col-hidden': '5' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
          {
            id: 'r2',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a1',
            cells: { 'col-hidden': 'abc' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
          {
            id: 'r3',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a2',
            cells: { 'col-hidden': '12%' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
        ],
      };

      const preview = previewColumnTypeChangeDetails(doc, 'col-hidden', 'NUMBER', {
        format: 'PLAIN',
        decimals: 0,
        currencyCode: 'USD',
      });
      expect(preview.ok).toBe(true);
      if (!preview.ok) return;
      expect(preview.value.convertedCount).toBe(2);
      expect(preview.value.droppedCount).toBe(1);
      expect(preview.value.plan.values).toEqual({ r1: 5, r3: 12 });
      expect(preview.value.sampleRows).toEqual([
        { rowId: 'r1', beforeText: '5', afterText: '5', status: 'converted' },
        { rowId: 'r3', beforeText: '12%', afterText: '12', status: 'converted' },
        { rowId: 'r2', beforeText: 'abc', afterText: null, status: 'dropped' },
      ]);

      const ops = buildChangeColumnTypeOps(doc, 'col-hidden', 'NUMBER', {
        format: 'PLAIN',
        decimals: 0,
        currencyCode: 'USD',
      });
      expect(ops.ok).toBe(true);
      if (!ops.ok) return;
      expect(ops.value).toHaveLength(1);
      expect(ops.value[0]).toMatchObject({
        type: 'column.changeType',
        columnId: 'col-hidden',
        toType: 'NUMBER',
        values: { r1: 5, r3: 12 },
      });
    });

    it('preserves options on SINGLE_SELECT <-> MULTI_SELECT and caps/dedups >100-char auto-created labels', () => {
      const base = makeDoc();
      const doc: SheetDocument = {
        ...base,
        rows: [
          {
            id: 'r1',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a0',
            cells: { 'col-status': 'opt-done' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
        ],
      };

      const toMulti = previewColumnTypeChangeDetails(doc, 'col-status', 'MULTI_SELECT');
      expect(toMulti.ok).toBe(true);
      if (!toMulti.ok) return;
      expect(toMulti.value.preservesSelectOptions).toBe(true);
      expect(toMulti.value.newOptionCount).toBe(0);
      expect(toMulti.value.plan.values).toEqual({ r1: ['opt-done'] });
      expect(toMulti.value.clearedMappingSlots).toEqual(['statusColId', 'kanbanGroupByColId']);

      const prefix = 'A'.repeat(100);
      const longDoc: SheetDocument = {
        ...base,
        rows: [
          {
            id: 'r1',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a0',
            cells: { 'col-hidden': `${prefix}-one` },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
          {
            id: 'r2',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a1',
            cells: { 'col-hidden': `${prefix}-two` },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
        ],
      };
      let nextOpt = 0;
      const toSingle = previewColumnTypeChangeDetails(longDoc, 'col-hidden', 'SINGLE_SELECT', undefined, {
        createOptionId: () => `new-opt-${++nextOpt}`,
      });
      expect(toSingle.ok).toBe(true);
      if (!toSingle.ok) return;
      expect(toSingle.value.newOptionCount).toBe(1);
      expect(toSingle.value.plan.values).toEqual({ r1: 'new-opt-1', r2: 'new-opt-1' });
      const opts = (toSingle.value.plan.toConfig as { options: { label: string }[] }).options;
      expect(opts[0]?.label).toHaveLength(100);
    });

    it('reports TEXT -> PREDECESSOR counts (incl. dropped refs, skipped parents, pre-existing deps) and PREDECESSOR -> *', () => {
      const base = makeDoc();
      const doc: SheetDocument = {
        ...base,
        rows: [
          {
            id: 'r-parent',
            sheetId: 'sheet-1',
            parentId: null,
            position: 'a0',
            cells: { 'col-hidden': '2FS' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
          {
            id: 'r-c1',
            sheetId: 'sheet-1',
            parentId: 'r-parent',
            position: 'a0',
            cells: {},
            notes: '',
            links: [],
            collapsed: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
          {
            id: 'r-c2',
            sheetId: 'sheet-1',
            parentId: 'r-parent',
            position: 'a1',
            cells: { 'col-hidden': '2FS+1d, badref' },
            notes: '',
            links: [],
            collapsed: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
        ],
        dependencies: [
          {
            id: 'dep-existing',
            sheetId: 'sheet-1',
            predecessorRowId: 'r-c1',
            successorRowId: 'r-c2',
            type: 'FS',
            lagDays: 0,
            createdAt: 1_700_000_000_000,
          },
        ],
      };

      let depSeq = 0;
      const toPred = previewColumnTypeChangeDetails(doc, 'col-hidden', 'PREDECESSOR', undefined, {
        createDependencyId: () => `dep-new-${++depSeq}`,
      });
      expect(toPred.ok).toBe(true);
      if (!toPred.ok) return;
      expect(toPred.value.createdDependencyCount).toBe(1);
      expect(toPred.value.removedDependencyCount).toBe(1);
      expect(toPred.value.droppedRefCount).toBe(2); // parent row '2FS' + 'badref'
      expect(toPred.value.skippedParentRowCount).toBe(1);

      const predDoc: SheetDocument = {
        ...doc,
        columns: doc.columns.map((c) =>
          c.id === 'col-hidden'
            ? { ...c, type: 'PREDECESSOR', config: {} }
            : c,
        ),
        viewConfig: { ...doc.viewConfig, predecessorColId: 'col-hidden' },
      };

      const toText = previewColumnTypeChangeDetails(predDoc, 'col-hidden', 'TEXT');
      expect(toText.ok).toBe(true);
      if (!toText.ok) return;
      expect(toText.value.removedDependencyCount).toBe(1);
      expect(toText.value.createdDependencyCount).toBe(0);
      expect(toText.value.plan.values).toEqual({ 'r-c2': '2FS' });
      expect(toText.value.clearedMappingSlots).toEqual(['predecessorColId']);

      const toNum = previewColumnTypeChangeDetails(predDoc, 'col-hidden', 'NUMBER');
      expect(toNum.ok).toBe(true);
      if (!toNum.ok) return;
      expect(toNum.value.removedDependencyCount).toBe(1);
      expect(toNum.value.convertedCount).toBe(0);
      expect(toNum.value.droppedCount).toBe(1);
    });

    it('computes mapping slot clears and Auto-Status Rollup impact accurately', () => {
      const base = makeDoc(undefined, true);
      const doc: SheetDocument = {
        ...base,
        columns: [
          ...base.columns,
          {
            id: 'col-pct',
            sheetId: 'sheet-1',
            name: '% Complete',
            type: 'PROGRESS',
            config: {},
            position: 'a5',
            width: 120,
            hidden: false,
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_000_000,
          },
        ],
        viewConfig: { ...base.viewConfig, percentCompleteColId: 'col-pct' },
      };

      const dateToText = previewColumnTypeChangeDetails(doc, 'col-end', 'TEXT');
      expect(dateToText.ok).toBe(true);
      if (!dateToText.ok) return;
      expect(dateToText.value.clearedMappingSlots).toEqual(['endDateColId']);
      expect(dateToText.value.disablesAutoStatusRollup).toBe(false);

      const pctToPercent = previewColumnTypeChangeDetails(doc, 'col-pct', 'NUMBER', {
        format: 'PERCENT',
        decimals: 0,
        currencyCode: 'USD',
      });
      expect(pctToPercent.ok).toBe(true);
      if (!pctToPercent.ok) return;
      expect(pctToPercent.value.clearedMappingSlots).toEqual([]);

      const pctToPlain = previewColumnTypeChangeDetails(doc, 'col-pct', 'NUMBER', {
        format: 'PLAIN',
        decimals: 0,
        currencyCode: 'USD',
      });
      expect(pctToPlain.ok).toBe(true);
      if (!pctToPlain.ok) return;
      expect(pctToPlain.value.clearedMappingSlots).toEqual(['percentCompleteColId']);

      const statusToText = previewColumnTypeChangeDetails(doc, 'col-status', 'TEXT');
      expect(statusToText.ok).toBe(true);
      if (!statusToText.ok) return;
      expect(statusToText.value.clearedMappingSlots).toEqual(['statusColId', 'kanbanGroupByColId']);
      expect(statusToText.value.disablesAutoStatusRollup).toBe(true);
    });
  });

  describe('Batch 1 select presets, quick parser & insert config', () => {
    it('pickUniqueColumnName disambiguates case-insensitively', () => {
      const doc = makeDoc();
      expect(pickUniqueColumnName('Start Date', doc.columns)).toBe('Start Date');
      expect(pickUniqueColumnName('status', doc.columns)).toBe('status 2');

      const withStatus2 = makeDoc([
        ...doc.columns,
        {
          id: 'col-status-2',
          sheetId: 'sheet-1',
          name: 'Status 2',
          type: 'TEXT',
          config: {},
          position: 'a9',
          width: 120,
          hidden: false,
          createdAt: 0,
          updatedAt: 0,
        },
      ]);
      expect(pickUniqueColumnName('Status', withStatus2.columns)).toBe('Status 3');
    });

    it('instantiateSelectOptionPreset creates valid ColorToken options with deterministic IDs', () => {
      let i = 0;
      const opts = instantiateSelectOptionPreset('status', () => `s-${++i}`);
      expect(opts).toEqual([
        { id: 's-1', label: 'Not Started', color: 'gray' },
        { id: 's-2', label: 'In Progress', color: 'blue' },
        { id: 's-3', label: 'Blocked', color: 'red' },
        { id: 's-4', label: 'Done', color: 'green' },
      ]);
      expect(SELECT_OPTION_PRESETS.priority.options.map((o) => o.label)).toEqual([
        'Low',
        'Medium',
        'High',
      ]);
      for (const opt of opts) {
        expect(COLOR_TOKENS).toContain(opt.color);
      }
    });

    it('parseQuickSelectOptions trims, skips empties, dedupes case-insensitively, and cycles colors', () => {
      let i = 0;
      const existing = [{ id: 'e-1', label: 'Open', color: 'gray' as const }];
      const parsed = parseQuickSelectOptions(' open , In Progress,\n,Review, in progress, Done ', existing, () => `q-${++i}`);
      expect(parsed.map((o) => o.label)).toEqual(['In Progress', 'Review', 'Done']);
      expect(parsed.map((o) => o.id)).toEqual(['q-1', 'q-2', 'q-3']);
      expect(parsed.map((o) => o.color)).toEqual([
        COLOR_TOKENS[1],
        COLOR_TOKENS[2],
        COLOR_TOKENS[3],
      ]);
    });

    it('parseQuickSelectOptions clamps overly long labels to 100 chars', () => {
      const long = 'x'.repeat(150);
      const parsed = parseQuickSelectOptions(long, [], () => 'q-long');
      expect(parsed).toHaveLength(1);
      expect(parsed[0]!.label).toHaveLength(100);
    });

    it('buildInsertColumnOps persists valid select config and rejects invalid option IDs/labels', () => {
      const doc = makeDoc();
      const okRes = buildInsertColumnOps(doc, {
        name: 'Priority',
        type: 'SINGLE_SELECT',
        referenceColId: null,
        placement: 'end',
        config: {
          options: [
            { id: 'p-1', label: '  Low  ', color: 'gray' },
            { id: 'p-2', label: 'High', color: 'red' },
          ],
        },
        createColumnId: () => 'col-priority',
      });
      expect(okRes.ok).toBe(true);
      if (!okRes.ok) return;
      const insertOp = okRes.value.ops.find((op) => op.type === 'column.insert');
      expect(insertOp).toBeDefined();
      if (insertOp?.type === 'column.insert') {
        expect(insertOp.column.config).toEqual({
          options: [
            { id: 'p-1', label: 'Low', color: 'gray' },
            { id: 'p-2', label: 'High', color: 'red' },
          ],
        });
      }

      const applied = applyOps(doc, okRes.value.ops);
      expect(applied.ok).toBe(true);

      const dupExistingOptId = buildInsertColumnOps(doc, {
        name: 'Bad Select',
        type: 'MULTI_SELECT',
        referenceColId: null,
        placement: 'end',
        config: {
          options: [{ id: 'opt-todo', label: 'Conflict', color: 'gray' }],
        },
      });
      expect(dupExistingOptId.ok).toBe(false);

      const emptyLabel = buildInsertColumnOps(doc, {
        name: 'Empty Opt',
        type: 'SINGLE_SELECT',
        referenceColId: null,
        placement: 'end',
        config: {
          options: [{ id: 'new-1', label: '   ', color: 'blue' }],
        },
      });
      expect(emptyLabel.ok).toBe(false);
    });
  });
});
