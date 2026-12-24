import { describe, expect, it } from 'vitest';
import {
  COLOR_TOKENS,
  type Column,
  type Dependency,
  type Row,
  type SelectOption,
  type SheetDocument,
} from './types';
import { defaultColumnConfig } from './cell-values';
import {
  convertCellValue,
  planColumnTypeConversion,
  previewColumnTypeChange,
  type ConversionContext,
} from './type-conversion';

const NOW = 1_700_000_000_000;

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

function makeRow(
  id: string,
  position: string,
  cells: Row['cells'],
  parentId: string | null = null,
): Row {
  return {
    id,
    sheetId: 'sheet-1',
    parentId,
    position,
    cells,
    notes: '',
    links: [],
    collapsed: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeDoc(params: {
  columns: Column[];
  rows: Row[];
  dependencies?: Dependency[];
  primaryColId?: string;
}): SheetDocument {
  const primaryColId = params.primaryColId ?? params.columns[0]!.id;
  return {
    sheet: {
      id: 'sheet-1',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Test Sheet',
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
      primaryColId,
      startDateColId: null,
      endDateColId: null,
      durationColId: null,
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
    columns: params.columns,
    rows: params.rows,
    dependencies: params.dependencies ?? [],
  };
}

function seqId(prefix: string): () => string {
  let i = 0;
  return () => `${prefix}-${++i}`;
}

const OPTS: SelectOption[] = [
  { id: 'opt-1', label: 'Alpha', color: 'gray' },
  { id: 'opt-2', label: 'Beta', color: 'red' },
];

describe('convertCellValue — all target types (DATA_MODEL §10)', () => {
  it('converts every source type to TEXT', () => {
    expect(convertCellValue(1250.5, makeCol('n', 'NUMBER'), 'TEXT', {}, {})).toBe('1250.5');
    expect(convertCellValue(5, makeCol('d', 'DURATION'), 'TEXT', {}, {})).toBe('5d');
    expect(convertCellValue(40, makeCol('p', 'PROGRESS'), 'TEXT', {}, {})).toBe('40%');
    expect(convertCellValue(true, makeCol('c', 'CHECKBOX'), 'TEXT', {}, {})).toBe('true');
    expect(convertCellValue('2027-01-11', makeCol('dt', 'DATE'), 'TEXT', {}, {})).toBe(
      '2027-01-11',
    );
    expect(convertCellValue('https://example.com', makeCol('u', 'URL'), 'TEXT', {}, {})).toBe(
      'https://example.com',
    );
    expect(
      convertCellValue('opt-2', makeCol('s', 'SINGLE_SELECT', { options: OPTS }), 'TEXT', {}, {}),
    ).toBe('Beta');
    expect(
      convertCellValue(
        ['opt-2', 'opt-1'],
        makeCol('m', 'MULTI_SELECT', { options: OPTS }),
        'TEXT',
        {},
        {},
      ),
    ).toBe('Alpha, Beta');
    expect(
      convertCellValue('', makeCol('pr', 'PREDECESSOR'), 'TEXT', {}, {
        predecessorText: '3FS, 5FS+2d',
      }),
    ).toBe('3FS, 5FS+2d');
    expect(convertCellValue('', makeCol('pr', 'PREDECESSOR'), 'TEXT', {}, {})).toBeUndefined();
  });

  it('converts supported types to NUMBER and drops incompatible values', () => {
    const textCol = makeCol('t', 'TEXT');
    const numCfg = defaultColumnConfig('NUMBER');
    expect(convertCellValue('5', textCol, 'NUMBER', numCfg, {})).toBe(5);
    expect(convertCellValue('12%', textCol, 'NUMBER', numCfg, {})).toBe(12);
    expect(convertCellValue('$1,250.50', textCol, 'NUMBER', numCfg, {})).toBe(1250.5);
    expect(convertCellValue('€ 1,000', textCol, 'NUMBER', numCfg, {})).toBe(1000);
    expect(convertCellValue(' -42.5 ', textCol, 'NUMBER', numCfg, {})).toBe(-42.5);
    expect(convertCellValue('abc', textCol, 'NUMBER', numCfg, {})).toBeUndefined();
    expect(convertCellValue('', textCol, 'NUMBER', numCfg, {})).toBeUndefined();
    expect(convertCellValue('$', textCol, 'NUMBER', numCfg, {})).toBeUndefined();
    expect(convertCellValue('   %', textCol, 'NUMBER', numCfg, {})).toBeUndefined();
    expect(convertCellValue(7, makeCol('d', 'DURATION'), 'NUMBER', numCfg, {})).toBe(7);
    expect(convertCellValue(65, makeCol('p', 'PROGRESS'), 'NUMBER', numCfg, {})).toBe(65);
    expect(convertCellValue(true, makeCol('c', 'CHECKBOX'), 'NUMBER', numCfg, {})).toBe(1);
    expect(
      convertCellValue('2027-01-11', makeCol('dt', 'DATE'), 'NUMBER', numCfg, {}),
    ).toBeUndefined();
    expect(
      convertCellValue('https://example.com', makeCol('u', 'URL'), 'NUMBER', numCfg, {}),
    ).toBeUndefined();
    expect(
      convertCellValue(
        'opt-1',
        makeCol('s', 'SINGLE_SELECT', { options: OPTS }),
        'NUMBER',
        numCfg,
        {},
      ),
    ).toBeUndefined();
  });

  it('converts supported types to CHECKBOX', () => {
    const textCol = makeCol('t', 'TEXT');
    for (const truthy of ['true', 'TRUE', 'yes', 'Y', '1', 'x', 'X', '✓', '  Yes ']) {
      expect(convertCellValue(truthy, textCol, 'CHECKBOX', {}, {})).toBe(true);
    }
    for (const falsy of ['false', 'no', '0', 'abc', '']) {
      expect(convertCellValue(falsy, textCol, 'CHECKBOX', {}, {})).toBeUndefined();
    }
    expect(convertCellValue(5, makeCol('n', 'NUMBER'), 'CHECKBOX', {}, {})).toBe(true);
    expect(convertCellValue(-1, makeCol('n', 'NUMBER'), 'CHECKBOX', {}, {})).toBe(true);
    expect(convertCellValue(0, makeCol('n', 'NUMBER'), 'CHECKBOX', {}, {})).toBeUndefined();
    expect(convertCellValue('2027-01-11', makeCol('dt', 'DATE'), 'CHECKBOX', {}, {})).toBeUndefined();
  });

  it('converts TEXT to URL with bare-domain prefixing and keeps valid mailto untouched', () => {
    const textCol = makeCol('t', 'TEXT');
    expect(convertCellValue('https://example.com/a', textCol, 'URL', {}, {})).toBe(
      'https://example.com/a',
    );
    expect(convertCellValue('mailto:dev@example.com', textCol, 'URL', {}, {})).toBe(
      'mailto:dev@example.com',
    );
    expect(convertCellValue('example.com/path', textCol, 'URL', {}, {})).toBe(
      'https://example.com/path',
    );
    expect(convertCellValue('javascript:alert(1)', textCol, 'URL', {}, {})).toBeUndefined();
    expect(convertCellValue('not a url', textCol, 'URL', {}, {})).toBeUndefined();
    expect(convertCellValue('bad..domain.com', textCol, 'URL', {}, {})).toBeUndefined();
    expect(convertCellValue(123, makeCol('n', 'NUMBER'), 'URL', {}, {})).toBeUndefined();
  });

  it('converts to SINGLE_SELECT, matching case-insensitively and creating options with rotating colors', () => {
    const working: SelectOption[] = [{ id: 'opt-1', label: 'Alpha', color: 'gray' }];
    const ctx: ConversionContext = { options: working, createOptionId: seqId('new') };
    const textCol = makeCol('t', 'TEXT');

    expect(convertCellValue('alpha', textCol, 'SINGLE_SELECT', { options: [] }, ctx)).toBe('opt-1');
    expect(convertCellValue('Gamma', textCol, 'SINGLE_SELECT', { options: [] }, ctx)).toBe('new-1');
    expect(convertCellValue(42, makeCol('n', 'NUMBER'), 'SINGLE_SELECT', { options: [] }, ctx)).toBe(
      'new-2',
    );
    expect(
      convertCellValue(
        'https://example.com',
        makeCol('u', 'URL'),
        'SINGLE_SELECT',
        { options: [] },
        ctx,
      ),
    ).toBe('new-3');
    expect(
      convertCellValue(true, makeCol('c', 'CHECKBOX'), 'SINGLE_SELECT', { options: [] }, ctx),
    ).toBe('new-4');
    expect(
      convertCellValue('2027-01-11', makeCol('dt', 'DATE'), 'SINGLE_SELECT', { options: [] }, ctx),
    ).toBeUndefined();

    expect(working[1]).toEqual({ id: 'new-1', label: 'Gamma', color: COLOR_TOKENS[1] });
    expect(working[2]).toEqual({ id: 'new-2', label: '42', color: COLOR_TOKENS[2] });
    expect(working[4]).toEqual({ id: 'new-4', label: 'Checked', color: COLOR_TOKENS[4] });

    const multiCtx: ConversionContext = { options: OPTS.map((o) => ({ ...o })) };
    expect(
      convertCellValue(
        ['opt-2', 'opt-1'],
        makeCol('m', 'MULTI_SELECT', { options: OPTS }),
        'SINGLE_SELECT',
        { options: OPTS },
        multiCtx,
      ),
    ).toBe('opt-2');
  });

  it('converts TEXT and SINGLE_SELECT to MULTI_SELECT', () => {
    const working: SelectOption[] = [{ id: 'opt-1', label: 'Alpha', color: 'gray' }];
    const ctx: ConversionContext = { options: working, createOptionId: seqId('m') };
    const textCol = makeCol('t', 'TEXT');

    expect(
      convertCellValue(' Beta ; alpha , Beta , Gamma ', textCol, 'MULTI_SELECT', { options: [] }, ctx),
    ).toEqual(['opt-1', 'm-1', 'm-2']);
    expect(convertCellValue(' , ; ', textCol, 'MULTI_SELECT', { options: [] }, ctx)).toBeUndefined();

    const singleCtx: ConversionContext = { options: OPTS.map((o) => ({ ...o })) };
    expect(
      convertCellValue(
        'opt-2',
        makeCol('s', 'SINGLE_SELECT', { options: OPTS }),
        'MULTI_SELECT',
        { options: OPTS },
        singleCtx,
      ),
    ).toEqual(['opt-2']);
    expect(
      convertCellValue(true, makeCol('c', 'CHECKBOX'), 'MULTI_SELECT', { options: [] }, singleCtx),
    ).toBeUndefined();
  });

  it('converts unambiguous TEXT dates to DATE and drops ambiguous or invalid ones', () => {
    const textCol = makeCol('t', 'TEXT');
    expect(convertCellValue('2027-01-11', textCol, 'DATE', {}, {})).toBe('2027-01-11');
    expect(convertCellValue('2027/01/11', textCol, 'DATE', {}, {})).toBe('2027-01-11');
    expect(convertCellValue('2027-01-11T09:30:00Z', textCol, 'DATE', {}, {})).toBe('2027-01-11');
    expect(convertCellValue('2027-01-11 09:30:00+07:00', textCol, 'DATE', {}, {})).toBe(
      '2027-01-11',
    );
    expect(convertCellValue('03/04/2027', textCol, 'DATE', {}, {})).toBeUndefined();
    expect(convertCellValue('2027-02-29', textCol, 'DATE', {}, {})).toBeUndefined();
    expect(convertCellValue('1899-12-31', textCol, 'DATE', {}, {})).toBeUndefined();
    expect(convertCellValue(20270111, makeCol('n', 'NUMBER'), 'DATE', {}, {})).toBeUndefined();
  });

  it('converts supported types to DURATION', () => {
    const textCol = makeCol('t', 'TEXT');
    expect(convertCellValue(4.6, makeCol('n', 'NUMBER'), 'DURATION', {}, {})).toBe(5);
    expect(convertCellValue(0, makeCol('n', 'NUMBER'), 'DURATION', {}, {})).toBe(0);
    expect(convertCellValue(-1, makeCol('n', 'NUMBER'), 'DURATION', {}, {})).toBeUndefined();
    expect(convertCellValue(10000, makeCol('n', 'NUMBER'), 'DURATION', {}, {})).toBeUndefined();
    expect(convertCellValue(50, makeCol('p', 'PROGRESS'), 'DURATION', {}, {})).toBe(50);
    expect(convertCellValue('5', textCol, 'DURATION', {}, {})).toBe(5);
    expect(convertCellValue(' 12d ', textCol, 'DURATION', {}, {})).toBe(12);
    expect(convertCellValue('0D', textCol, 'DURATION', {}, {})).toBe(0);
    expect(convertCellValue('-3d', textCol, 'DURATION', {}, {})).toBeUndefined();
    expect(convertCellValue('abc', textCol, 'DURATION', {}, {})).toBeUndefined();
    expect(convertCellValue('10000d', textCol, 'DURATION', {}, {})).toBeUndefined();
    expect(convertCellValue(true, makeCol('c', 'CHECKBOX'), 'DURATION', {}, {})).toBeUndefined();
  });

  it('converts supported types to PROGRESS with clamping and rounding', () => {
    const textCol = makeCol('t', 'TEXT');
    expect(convertCellValue(-10, makeCol('n', 'NUMBER'), 'PROGRESS', {}, {})).toBe(0);
    expect(convertCellValue(40.4, makeCol('n', 'NUMBER'), 'PROGRESS', {}, {})).toBe(40);
    expect(convertCellValue(150, makeCol('n', 'NUMBER'), 'PROGRESS', {}, {})).toBe(100);
    expect(convertCellValue(120, makeCol('d', 'DURATION'), 'PROGRESS', {}, {})).toBe(100);
    expect(convertCellValue(25, makeCol('d', 'DURATION'), 'PROGRESS', {}, {})).toBe(25);
    expect(convertCellValue('45%', textCol, 'PROGRESS', {}, {})).toBe(45);
    expect(convertCellValue('120%', textCol, 'PROGRESS', {}, {})).toBe(100);
    expect(convertCellValue('-5', textCol, 'PROGRESS', {}, {})).toBe(0);
    expect(convertCellValue('abc', textCol, 'PROGRESS', {}, {})).toBeUndefined();
    expect(convertCellValue(true, makeCol('c', 'CHECKBOX'), 'PROGRESS', {}, {})).toBe(100);
    expect(
      convertCellValue('2027-01-11', makeCol('dt', 'DATE'), 'PROGRESS', {}, {}),
    ).toBeUndefined();
  });

  it('always returns undefined for PREDECESSOR target and identity for same-type', () => {
    expect(convertCellValue('1FS', makeCol('t', 'TEXT'), 'PREDECESSOR', {}, {})).toBeUndefined();
    const numCol = makeCol('n', 'NUMBER', { format: 'PLAIN', decimals: 0, currencyCode: 'USD' });
    expect(
      convertCellValue(
        50,
        numCol,
        'NUMBER',
        { format: 'PERCENT', decimals: 2, currencyCode: 'USD' },
        {},
      ),
    ).toBe(50);
  });
});

describe('planColumnTypeConversion & previewColumnTypeChange', () => {
  it('AC-COL-02: TEXT ["5", "abc", "12%"] -> NUMBER previews 2 convert, 1 empty and yields 5, absent, 12', () => {
    const doc = makeDoc({
      columns: [makeCol('primary', 'TEXT'), makeCol('val', 'TEXT')],
      rows: [
        makeRow('r1', 'a0', { primary: 'A', val: '5' }),
        makeRow('r2', 'a1', { primary: 'B', val: 'abc' }),
        makeRow('r3', 'a2', { primary: 'C', val: '12%' }),
      ],
    });

    const preview = previewColumnTypeChange(doc, 'val', 'NUMBER');
    expect(preview).toEqual({
      ok: true,
      value: {
        convertedCount: 2,
        droppedCount: 1,
        emptyCount: 0,
        newOptions: [],
        droppedRefCount: 0,
      },
    });

    const plan = planColumnTypeConversion(doc, 'val', 'NUMBER');
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.value.values).toEqual({ r1: 5, r3: 12 });
      expect(plan.value.dependencies).toBeUndefined();
    }
  });

  it('preserves options on SINGLE_SELECT <-> MULTI_SELECT without mutating source', () => {
    const doc = makeDoc({
      columns: [makeCol('primary', 'TEXT'), makeCol('s', 'SINGLE_SELECT', { options: OPTS })],
      rows: [
        makeRow('r1', 'a0', { primary: 'A', s: 'opt-2' }),
        makeRow('r2', 'a1', { primary: 'B' }),
      ],
    });

    const plan = planColumnTypeConversion(doc, 's', 'MULTI_SELECT');
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.value.toConfig).toEqual({ options: OPTS });
      expect(plan.value.values).toEqual({ r1: ['opt-2'] });
      expect(plan.value.preview).toEqual({
        convertedCount: 1,
        droppedCount: 0,
        emptyCount: 1,
        newOptions: [],
        droppedRefCount: 0,
      });
    }
  });

  it('converts TEXT -> PREDECESSOR deterministically in tree.order with validation and ref drop counts', () => {
    const doc = makeDoc({
      columns: [makeCol('primary', 'TEXT'), makeCol('pred', 'TEXT')],
      rows: [
        makeRow('r1', 'a0', { primary: 'Section' }), // display #1 (parent)
        makeRow('r2', 'a0', { primary: 'Task A', pred: '3FS' }, 'r1'), // display #2
        makeRow('r3', 'a1', { primary: 'Task B', pred: '2FS, bogus' }, 'r1'), // display #3 (2FS cycles with r2->3FS)
        makeRow('r4', 'a2', { primary: 'Task C', pred: '2FS+2d, 1SS' }, 'r1'), // display #4 (valid 2FS+2d, drop 1SS)
        makeRow('r5', 'a3', { primary: 'Task D', pred: '5FS' }, 'r1'), // display #5 (self-loop)
        makeRow('r6', 'a4', { primary: 'Task E' }, 'r1'), // display #6 (empty)
      ],
    });
    // Patch parent r1 with invalid predecessor text so parent-as-successor is tested
    doc.rows[0]!.cells.pred = '6FS';

    const plan = planColumnTypeConversion(doc, 'pred', 'PREDECESSOR', {}, {
      createDependencyId: seqId('dep'),
      now: NOW,
    });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.value.values).toEqual({});
      expect(plan.value.dependencies).toEqual([
        {
          id: 'dep-1',
          sheetId: 'sheet-1',
          predecessorRowId: 'r3',
          successorRowId: 'r2',
          type: 'FS',
          lagDays: 0,
          createdAt: NOW,
        },
        {
          id: 'dep-2',
          sheetId: 'sheet-1',
          predecessorRowId: 'r2',
          successorRowId: 'r4',
          type: 'FS',
          lagDays: 2,
          createdAt: NOW,
        },
      ]);
      expect(plan.value.preview).toEqual({
        convertedCount: 2, // r2, r4
        droppedCount: 3, // r1 (parent), r3 (cycle + bogus), r5 (self-loop)
        emptyCount: 1, // r6
        newOptions: [],
        droppedRefCount: 5, // r1: 6FS, r3: 2FS + bogus, r4: 1SS, r5: 5FS
      });
    }
  });

  it('drops non-TEXT values when converting to PREDECESSOR', () => {
    const doc = makeDoc({
      columns: [makeCol('primary', 'TEXT'), makeCol('n', 'NUMBER')],
      rows: [
        makeRow('r1', 'a0', { primary: 'A', n: 5 }),
        makeRow('r2', 'a1', { primary: 'B' }),
      ],
    });

    const plan = planColumnTypeConversion(doc, 'n', 'PREDECESSOR');
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.value.values).toEqual({});
      expect(plan.value.dependencies).toEqual([]);
      expect(plan.value.preview).toEqual({
        convertedCount: 0,
        droppedCount: 1,
        emptyCount: 1,
        newOptions: [],
        droppedRefCount: 0,
      });
    }
  });

  it('converts PREDECESSOR -> TEXT writing canonical text and clearing dependencies', () => {
    const doc = makeDoc({
      columns: [makeCol('primary', 'TEXT'), makeCol('pred', 'PREDECESSOR')],
      rows: [
        makeRow('r1', 'a0', { primary: 'A' }),
        makeRow('r2', 'a1', { primary: 'B' }),
        makeRow('r3', 'a2', { primary: 'C' }),
      ],
      dependencies: [
        {
          id: 'd1',
          sheetId: 'sheet-1',
          predecessorRowId: 'r1',
          successorRowId: 'r3',
          type: 'FS',
          lagDays: 2,
          createdAt: NOW,
        },
        {
          id: 'd2',
          sheetId: 'sheet-1',
          predecessorRowId: 'r2',
          successorRowId: 'r3',
          type: 'FS',
          lagDays: -1,
          createdAt: NOW,
        },
      ],
    });

    const toText = planColumnTypeConversion(doc, 'pred', 'TEXT');
    expect(toText.ok).toBe(true);
    if (toText.ok) {
      expect(toText.value.values).toEqual({ r3: '1FS+2d, 2FS-1d' });
      expect(toText.value.dependencies).toEqual([]);
      expect(toText.value.preview.convertedCount).toBe(1);
      expect(toText.value.preview.emptyCount).toBe(2);
    }

    const toNum = planColumnTypeConversion(doc, 'pred', 'NUMBER');
    expect(toNum.ok).toBe(true);
    if (toNum.ok) {
      expect(toNum.value.values).toEqual({});
      expect(toNum.value.dependencies).toEqual([]);
      expect(toNum.value.preview.droppedCount).toBe(1);
      expect(toNum.value.preview.emptyCount).toBe(2);
    }
  });

  it('enforces NOT_FOUND, PRIMARY_COLUMN_REQUIRED, and PREDECESSOR_COLUMN_EXISTS guards', () => {
    const doc = makeDoc({
      columns: [
        makeCol('primary', 'TEXT'),
        makeCol('other', 'TEXT'),
        makeCol('pred', 'PREDECESSOR'),
      ],
      rows: [makeRow('r1', 'a0', { primary: 'A', other: '1' })],
    });

    expect(planColumnTypeConversion(doc, 'missing', 'NUMBER')).toMatchObject({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(planColumnTypeConversion(doc, 'primary', 'NUMBER')).toMatchObject({
      ok: false,
      code: 'PRIMARY_COLUMN_REQUIRED',
    });
    expect(planColumnTypeConversion(doc, 'primary', 'TEXT')).toMatchObject({ ok: true });
    expect(planColumnTypeConversion(doc, 'other', 'PREDECESSOR')).toMatchObject({
      ok: false,
      code: 'PREDECESSOR_COLUMN_EXISTS',
    });
  });

  it('preserves stored values on same-type config changes', () => {
    const doc = makeDoc({
      columns: [
        makeCol('primary', 'TEXT'),
        makeCol('n', 'NUMBER', { format: 'PLAIN', decimals: 0, currencyCode: 'USD' }),
      ],
      rows: [
        makeRow('r1', 'a0', { primary: 'A', n: 50 }),
        makeRow('r2', 'a1', { primary: 'B' }),
      ],
    });

    const plan = planColumnTypeConversion(doc, 'n', 'NUMBER', {
      format: 'PERCENT',
      decimals: 1,
      currencyCode: 'USD',
    });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.value.values).toEqual({ r1: 50 });
      expect(plan.value.preview).toEqual({
        convertedCount: 1,
        droppedCount: 0,
        emptyCount: 1,
        newOptions: [],
        droppedRefCount: 0,
      });
    }
  });

  it('does not mutate doc, rows, columns, options, or explicit toConfig', () => {
    const existingOpts: SelectOption[] = [{ id: 'opt-1', label: 'Alpha', color: 'gray' }];
    Object.freeze(existingOpts[0]);
    Object.freeze(existingOpts);

    const toConfig = Object.freeze({ options: existingOpts });
    const doc = makeDoc({
      columns: [makeCol('primary', 'TEXT'), makeCol('t', 'TEXT')],
      rows: [
        makeRow('r1', 'a0', { primary: 'A', t: 'alpha' }),
        makeRow('r2', 'a1', { primary: 'B', t: 'NewOpt' }),
      ],
    });
    Object.freeze(doc.columns);
    Object.freeze(doc.rows[0]!.cells);
    Object.freeze(doc.rows[1]!.cells);
    Object.freeze(doc.rows);
    Object.freeze(doc.dependencies);
    Object.freeze(doc);

    const plan = planColumnTypeConversion(doc, 't', 'SINGLE_SELECT', toConfig, {
      createOptionId: seqId('opt-new'),
    });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.value.preview.newOptions).toHaveLength(1);
      expect(existingOpts).toHaveLength(1);
      expect(toConfig.options).toHaveLength(1);
    }
  });
});
