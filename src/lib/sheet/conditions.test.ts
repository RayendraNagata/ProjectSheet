import { describe, expect, it } from 'vitest';
import {
  ALLOWED_OPERATORS_BY_COLUMN_TYPE,
  createConditionEvalContext,
  evaluateCondition,
  evaluateConditions,
  getAllowedOperators,
  isOperatorAllowedForColumn,
  isValidCondition,
  type Condition,
} from './conditions';
import type { Column, Dependency, Row, RowCells } from './types';

const NOW = 1_700_000_000_000;
const SHEET_ID = 'sheet-1';
const TODAY = '2026-12-24';

const COL_TEXT: Column = {
  id: 'c-text',
  sheetId: SHEET_ID,
  name: 'Title',
  type: 'TEXT',
  config: {},
  position: 'a0',
  width: 200,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_URL: Column = {
  id: 'c-url',
  sheetId: SHEET_ID,
  name: 'Link',
  type: 'URL',
  config: {},
  position: 'a1',
  width: 180,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_NUM: Column = {
  id: 'c-num',
  sheetId: SHEET_ID,
  name: 'Budget',
  type: 'NUMBER',
  config: { format: 'PLAIN', decimals: 0, currencyCode: 'USD' },
  position: 'a2',
  width: 120,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_DUR: Column = {
  id: 'c-dur',
  sheetId: SHEET_ID,
  name: 'Duration',
  type: 'DURATION',
  config: {},
  position: 'a3',
  width: 100,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_PROG: Column = {
  id: 'c-prog',
  sheetId: SHEET_ID,
  name: 'Progress',
  type: 'PROGRESS',
  config: {},
  position: 'a4',
  width: 100,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_CHK: Column = {
  id: 'c-chk',
  sheetId: SHEET_ID,
  name: 'Done',
  type: 'CHECKBOX',
  config: {},
  position: 'a5',
  width: 80,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_SS: Column = {
  id: 'c-ss',
  sheetId: SHEET_ID,
  name: 'Priority',
  type: 'SINGLE_SELECT',
  config: {
    options: [
      { id: 'opt-low', label: 'Low', color: 'green' },
      { id: 'opt-med', label: 'Medium', color: 'amber' },
      { id: 'opt-high', label: 'High', color: 'red' },
    ],
  },
  position: 'a6',
  width: 120,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_MS: Column = {
  id: 'c-ms',
  sheetId: SHEET_ID,
  name: 'Tags',
  type: 'MULTI_SELECT',
  config: {
    options: [
      { id: 'tag-fe', label: 'Frontend', color: 'blue' },
      { id: 'tag-be', label: 'Backend', color: 'purple' },
      { id: 'tag-qa', label: 'QA', color: 'teal' },
    ],
  },
  position: 'a7',
  width: 160,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_DATE: Column = {
  id: 'c-date',
  sheetId: SHEET_ID,
  name: 'Due',
  type: 'DATE',
  config: {},
  position: 'a8',
  width: 120,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};
const COL_PRED: Column = {
  id: 'c-pred',
  sheetId: SHEET_ID,
  name: 'Predecessors',
  type: 'PREDECESSOR',
  config: {},
  position: 'a9',
  width: 120,
  hidden: false,
  createdAt: NOW,
  updatedAt: NOW,
};

const ALL_COLUMNS: Column[] = [
  COL_TEXT,
  COL_URL,
  COL_NUM,
  COL_DUR,
  COL_PROG,
  COL_CHK,
  COL_SS,
  COL_MS,
  COL_DATE,
  COL_PRED,
];

function makeRow(id: string, cells: RowCells = {}): Row {
  return {
    id,
    sheetId: SHEET_ID,
    parentId: null,
    position: 'a0',
    cells,
    notes: '',
    links: [],
    collapsed: false,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeCtx(dependencies: Dependency[] = [], today = TODAY) {
  return createConditionEvalContext({ columns: ALL_COLUMNS, dependencies }, today);
}

describe('conditions', () => {
  it('exposes exact allowed operators per column type and validates conditions', () => {
    expect(getAllowedOperators('TEXT')).toEqual(ALLOWED_OPERATORS_BY_COLUMN_TYPE.TEXT);
    expect(isOperatorAllowedForColumn('DATE', 'WITHIN_NEXT_DAYS')).toBe(true);
    expect(isOperatorAllowedForColumn('TEXT', 'GT')).toBe(false);
    expect(isOperatorAllowedForColumn('PREDECESSOR', 'CONTAINS')).toBe(false);

    expect(isValidCondition({ columnId: COL_TEXT.id, operator: 'CONTAINS', value: 'abc' }, COL_TEXT)).toBe(true);
    expect(isValidCondition({ columnId: COL_TEXT.id, operator: 'CONTAINS', value: 123 }, COL_TEXT)).toBe(false);
    expect(isValidCondition({ columnId: COL_NUM.id, operator: 'EQUALS', value: 10 }, COL_NUM)).toBe(true);
    expect(isValidCondition({ columnId: COL_NUM.id, operator: 'EQUALS', value: Number.NaN }, COL_NUM)).toBe(false);
    expect(isValidCondition({ columnId: COL_NUM.id, operator: 'NOT_EQUALS', value: 0 }, COL_NUM)).toBe(true);
    expect(isValidCondition({ columnId: COL_DATE.id, operator: 'EQUALS', value: '2026-12-24' }, COL_DATE)).toBe(true);
    expect(isValidCondition({ columnId: COL_DATE.id, operator: 'EQUALS', value: '2026-99-99' }, COL_DATE)).toBe(false);
    expect(isValidCondition({ columnId: COL_DATE.id, operator: 'NOT_EQUALS', value: '2026-12-24' }, COL_DATE)).toBe(false);
    expect(isValidCondition({ columnId: COL_DATE.id, operator: 'IS_TODAY', value: null }, COL_DATE)).toBe(true);
    expect(isValidCondition({ columnId: COL_DATE.id, operator: 'IS_TODAY', value: '2026-12-24' }, COL_DATE)).toBe(false);
    expect(isValidCondition({ columnId: COL_DATE.id, operator: 'WITHIN_NEXT_DAYS', value: 3 }, COL_DATE)).toBe(true);
    expect(isValidCondition({ columnId: COL_DATE.id, operator: 'WITHIN_NEXT_DAYS', value: -1 }, COL_DATE)).toBe(false);
    expect(isValidCondition({ columnId: COL_DATE.id, operator: 'WITHIN_PAST_DAYS', value: 1.5 }, COL_DATE)).toBe(false);
    expect(isValidCondition({ columnId: COL_SS.id, operator: 'IS_ANY_OF', value: ['opt-high'] }, COL_SS)).toBe(true);
    expect(isValidCondition({ columnId: COL_SS.id, operator: 'IS_ANY_OF', value: 'opt-high' }, COL_SS)).toBe(false);
    expect(isValidCondition({ columnId: COL_CHK.id, operator: 'IS_CHECKED', value: null }, COL_CHK)).toBe(true);
    expect(isValidCondition({ columnId: COL_CHK.id, operator: 'IS_CHECKED', value: true }, COL_CHK)).toBe(false);
    expect(isValidCondition({ columnId: 'missing', operator: 'IS_EMPTY', value: null }, undefined)).toBe(false);
  });

  it('evaluates TEXT and URL operators case-insensitively including empty cells', () => {
    const ctx = makeCtx();
    const row = makeRow('r1', {
      [COL_TEXT.id]: 'Design System',
      [COL_URL.id]: 'https://Example.COM/Docs',
    });
    const empty = makeRow('r2');

    expect(evaluateCondition(row, { columnId: COL_TEXT.id, operator: 'EQUALS', value: 'design system' }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_TEXT.id, operator: 'EQUALS', value: 'other' }, ctx)).toBe(false);
    expect(evaluateCondition(empty, { columnId: COL_TEXT.id, operator: 'NOT_EQUALS', value: 'foo' }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_TEXT.id, operator: 'NOT_EQUALS', value: 'DESIGN SYSTEM' }, ctx)).toBe(false);
    expect(evaluateCondition(row, { columnId: COL_TEXT.id, operator: 'CONTAINS', value: 'SYS' }, ctx)).toBe(true);
    expect(evaluateCondition(empty, { columnId: COL_TEXT.id, operator: 'CONTAINS', value: 'sys' }, ctx)).toBe(false);
    expect(evaluateCondition(empty, { columnId: COL_TEXT.id, operator: 'NOT_CONTAINS', value: 'sys' }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_TEXT.id, operator: 'NOT_CONTAINS', value: 'sys' }, ctx)).toBe(false);
    expect(evaluateCondition(empty, { columnId: COL_TEXT.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(makeRow('r3', { [COL_TEXT.id]: '' }), { columnId: COL_TEXT.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_TEXT.id, operator: 'IS_NOT_EMPTY', value: null }, ctx)).toBe(true);

    expect(evaluateCondition(row, { columnId: COL_URL.id, operator: 'CONTAINS', value: 'example.com' }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_URL.id, operator: 'EQUALS', value: 'https://example.com/docs' }, ctx)).toBe(true);
    expect(evaluateCondition(empty, { columnId: COL_URL.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(true);
  });

  it('evaluates NUMBER, DURATION, and PROGRESS operators (empty returns false except NOT_EQUALS/IS_EMPTY)', () => {
    const ctx = makeCtx();
    const row = makeRow('r1', { [COL_NUM.id]: 50, [COL_DUR.id]: 5, [COL_PROG.id]: 80 });
    const empty = makeRow('r2');

    expect(evaluateCondition(row, { columnId: COL_NUM.id, operator: 'EQUALS', value: 50 }, ctx)).toBe(true);
    expect(evaluateCondition(empty, { columnId: COL_NUM.id, operator: 'EQUALS', value: 0 }, ctx)).toBe(false);
    expect(evaluateCondition(empty, { columnId: COL_NUM.id, operator: 'NOT_EQUALS', value: 50 }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_NUM.id, operator: 'NOT_EQUALS', value: 50 }, ctx)).toBe(false);
    expect(evaluateCondition(row, { columnId: COL_NUM.id, operator: 'GT', value: 49 }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_NUM.id, operator: 'GT', value: 50 }, ctx)).toBe(false);
    expect(evaluateCondition(row, { columnId: COL_DUR.id, operator: 'GTE', value: 5 }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_DUR.id, operator: 'LT', value: 6 }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_PROG.id, operator: 'LTE', value: 80 }, ctx)).toBe(true);
    expect(evaluateCondition(empty, { columnId: COL_NUM.id, operator: 'GT', value: -10 }, ctx)).toBe(false);
    expect(evaluateCondition(empty, { columnId: COL_DUR.id, operator: 'LT', value: 10 }, ctx)).toBe(false);
    expect(evaluateCondition(empty, { columnId: COL_PROG.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(row, { columnId: COL_PROG.id, operator: 'IS_NOT_EMPTY', value: null }, ctx)).toBe(true);
  });

  it('evaluates CHECKBOX, SINGLE_SELECT, and MULTI_SELECT operators', () => {
    const ctx = makeCtx();
    const checked = makeRow('r1', { [COL_CHK.id]: true, [COL_SS.id]: 'opt-high', [COL_MS.id]: ['tag-fe', 'tag-qa'] });
    const unchecked = makeRow('r2', { [COL_CHK.id]: false, [COL_MS.id]: [] });
    const empty = makeRow('r3');

    // CHECKBOX
    expect(evaluateCondition(checked, { columnId: COL_CHK.id, operator: 'IS_CHECKED', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(unchecked, { columnId: COL_CHK.id, operator: 'IS_CHECKED', value: null }, ctx)).toBe(false);
    expect(evaluateCondition(empty, { columnId: COL_CHK.id, operator: 'IS_NOT_CHECKED', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(checked, { columnId: COL_CHK.id, operator: 'IS_NOT_CHECKED', value: null }, ctx)).toBe(false);

    // SINGLE_SELECT
    expect(evaluateCondition(checked, { columnId: COL_SS.id, operator: 'IS_ANY_OF', value: ['opt-med', 'opt-high'] }, ctx)).toBe(true);
    expect(evaluateCondition(empty, { columnId: COL_SS.id, operator: 'IS_ANY_OF', value: ['opt-high'] }, ctx)).toBe(false);
    expect(evaluateCondition(checked, { columnId: COL_SS.id, operator: 'IS_NONE_OF', value: ['opt-low'] }, ctx)).toBe(true);
    expect(evaluateCondition(checked, { columnId: COL_SS.id, operator: 'IS_NONE_OF', value: ['opt-high'] }, ctx)).toBe(false);
    expect(evaluateCondition(empty, { columnId: COL_SS.id, operator: 'IS_NONE_OF', value: ['opt-high'] }, ctx)).toBe(true);
    expect(evaluateCondition(empty, { columnId: COL_SS.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(checked, { columnId: COL_SS.id, operator: 'IS_NOT_EMPTY', value: null }, ctx)).toBe(true);

    // MULTI_SELECT
    expect(evaluateCondition(checked, { columnId: COL_MS.id, operator: 'HAS_ANY_OF', value: ['tag-be', 'tag-qa'] }, ctx)).toBe(true);
    expect(evaluateCondition(checked, { columnId: COL_MS.id, operator: 'HAS_ANY_OF', value: [] }, ctx)).toBe(false);
    expect(evaluateCondition(checked, { columnId: COL_MS.id, operator: 'HAS_ALL_OF', value: ['tag-fe', 'tag-qa'] }, ctx)).toBe(true);
    expect(evaluateCondition(checked, { columnId: COL_MS.id, operator: 'HAS_ALL_OF', value: ['tag-fe', 'tag-be'] }, ctx)).toBe(false);
    expect(evaluateCondition(checked, { columnId: COL_MS.id, operator: 'HAS_ALL_OF', value: [] }, ctx)).toBe(false);
    expect(evaluateCondition(checked, { columnId: COL_MS.id, operator: 'HAS_NONE_OF', value: ['tag-be'] }, ctx)).toBe(true);
    expect(evaluateCondition(checked, { columnId: COL_MS.id, operator: 'HAS_NONE_OF', value: ['tag-fe'] }, ctx)).toBe(false);
    expect(evaluateCondition(empty, { columnId: COL_MS.id, operator: 'HAS_NONE_OF', value: ['tag-fe'] }, ctx)).toBe(true);
    expect(evaluateCondition(unchecked, { columnId: COL_MS.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(empty, { columnId: COL_MS.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(checked, { columnId: COL_MS.id, operator: 'IS_NOT_EMPTY', value: null }, ctx)).toBe(true);
  });

  it('evaluates DATE operators using explicit IsoDate today and guards invalid today', () => {
    const ctx = makeCtx([], TODAY); // 2026-12-24
    const rMinus3 = makeRow('m3', { [COL_DATE.id]: '2026-12-21' });
    const rMinus2 = makeRow('m2', { [COL_DATE.id]: '2026-12-22' });
    const rMinus1 = makeRow('m1', { [COL_DATE.id]: '2026-12-23' });
    const rToday = makeRow('t0', { [COL_DATE.id]: '2026-12-24' });
    const rPlus1 = makeRow('p1', { [COL_DATE.id]: '2026-12-25' });
    const rPlus2 = makeRow('p2', { [COL_DATE.id]: '2026-12-26' });
    const rPlus3 = makeRow('p3', { [COL_DATE.id]: '2026-12-27' });
    const rEmpty = makeRow('empty');
    const rBad = makeRow('bad', { [COL_DATE.id]: '2026-02-31' });

    // EQUALS & comparisons
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'EQUALS', value: TODAY }, ctx)).toBe(true);
    expect(evaluateCondition(rEmpty, { columnId: COL_DATE.id, operator: 'EQUALS', value: TODAY }, ctx)).toBe(false);
    expect(evaluateCondition(rBad, { columnId: COL_DATE.id, operator: 'EQUALS', value: '2026-02-31' }, ctx)).toBe(false);
    expect(evaluateCondition(rMinus1, { columnId: COL_DATE.id, operator: 'BEFORE', value: TODAY }, ctx)).toBe(true);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'BEFORE', value: TODAY }, ctx)).toBe(false);
    expect(evaluateCondition(rPlus1, { columnId: COL_DATE.id, operator: 'AFTER', value: TODAY }, ctx)).toBe(true);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'ON_OR_BEFORE', value: TODAY }, ctx)).toBe(true);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'ON_OR_AFTER', value: TODAY }, ctx)).toBe(true);
    expect(evaluateCondition(rBad, { columnId: COL_DATE.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'IS_NOT_EMPTY', value: null }, ctx)).toBe(true);

    // Relative date ops
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'IS_TODAY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(rMinus1, { columnId: COL_DATE.id, operator: 'IS_TODAY', value: null }, ctx)).toBe(false);
    expect(evaluateCondition(rMinus1, { columnId: COL_DATE.id, operator: 'IS_PAST', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'IS_PAST', value: null }, ctx)).toBe(false);
    expect(evaluateCondition(rPlus1, { columnId: COL_DATE.id, operator: 'IS_FUTURE', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'IS_FUTURE', value: null }, ctx)).toBe(false);

    // WITHIN_NEXT_DAYS(2): [2026-12-24, 2026-12-26]
    expect(evaluateCondition(rMinus1, { columnId: COL_DATE.id, operator: 'WITHIN_NEXT_DAYS', value: 2 }, ctx)).toBe(false);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'WITHIN_NEXT_DAYS', value: 2 }, ctx)).toBe(true);
    expect(evaluateCondition(rPlus2, { columnId: COL_DATE.id, operator: 'WITHIN_NEXT_DAYS', value: 2 }, ctx)).toBe(true);
    expect(evaluateCondition(rPlus3, { columnId: COL_DATE.id, operator: 'WITHIN_NEXT_DAYS', value: 2 }, ctx)).toBe(false);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'WITHIN_NEXT_DAYS', value: 0 }, ctx)).toBe(true);
    expect(evaluateCondition(rPlus1, { columnId: COL_DATE.id, operator: 'WITHIN_NEXT_DAYS', value: 0 }, ctx)).toBe(false);

    // WITHIN_PAST_DAYS(2): [2026-12-22, 2026-12-24]
    expect(evaluateCondition(rMinus3, { columnId: COL_DATE.id, operator: 'WITHIN_PAST_DAYS', value: 2 }, ctx)).toBe(false);
    expect(evaluateCondition(rMinus2, { columnId: COL_DATE.id, operator: 'WITHIN_PAST_DAYS', value: 2 }, ctx)).toBe(true);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'WITHIN_PAST_DAYS', value: 2 }, ctx)).toBe(true);
    expect(evaluateCondition(rPlus1, { columnId: COL_DATE.id, operator: 'WITHIN_PAST_DAYS', value: 2 }, ctx)).toBe(false);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'WITHIN_PAST_DAYS', value: 0 }, ctx)).toBe(true);
    expect(evaluateCondition(rMinus1, { columnId: COL_DATE.id, operator: 'WITHIN_PAST_DAYS', value: 0 }, ctx)).toBe(false);

    // Invalid today disables relative operators safely.
    const badTodayCtx = makeCtx([], 'not-a-date');
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'IS_TODAY', value: null }, badTodayCtx)).toBe(false);
    expect(evaluateCondition(rMinus1, { columnId: COL_DATE.id, operator: 'IS_PAST', value: null }, badTodayCtx)).toBe(false);
    expect(evaluateCondition(rPlus1, { columnId: COL_DATE.id, operator: 'IS_FUTURE', value: null }, badTodayCtx)).toBe(false);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'WITHIN_NEXT_DAYS', value: 5 }, badTodayCtx)).toBe(false);
    expect(evaluateCondition(rToday, { columnId: COL_DATE.id, operator: 'WITHIN_PAST_DAYS', value: 5 }, badTodayCtx)).toBe(false);
  });

  it('evaluates PREDECESSOR strictly from doc.dependencies and handles evaluateConditions ALL/ANY', () => {
    const deps: Dependency[] = [
      {
        id: 'd1',
        sheetId: SHEET_ID,
        predecessorRowId: 'r1',
        successorRowId: 'r2',
        type: 'FS',
        lagDays: 0,
        createdAt: NOW,
      },
    ];
    const ctx = makeCtx(deps);
    // r1 has a stray cell value that MUST be ignored for PREDECESSOR.
    const r1 = makeRow('r1', { [COL_PRED.id]: '99FS', [COL_TEXT.id]: 'Alpha', [COL_NUM.id]: 10 });
    const r2 = makeRow('r2', { [COL_TEXT.id]: 'Beta', [COL_NUM.id]: 20 });

    expect(evaluateCondition(r1, { columnId: COL_PRED.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(r1, { columnId: COL_PRED.id, operator: 'IS_NOT_EMPTY', value: null }, ctx)).toBe(false);
    expect(evaluateCondition(r2, { columnId: COL_PRED.id, operator: 'IS_NOT_EMPTY', value: null }, ctx)).toBe(true);
    expect(evaluateCondition(r2, { columnId: COL_PRED.id, operator: 'IS_EMPTY', value: null }, ctx)).toBe(false);

    const conds: Condition[] = [
      { columnId: COL_TEXT.id, operator: 'CONTAINS', value: 'alp' },
      { columnId: COL_NUM.id, operator: 'GT', value: 15 },
    ];
    expect(evaluateConditions(r1, [], 'ALL', ctx)).toBe(true);
    expect(evaluateConditions(r1, conds, 'ALL', ctx)).toBe(false);
    expect(evaluateConditions(r1, conds, 'ANY', ctx)).toBe(true);
    expect(evaluateConditions(r1, [{ columnId: 'unknown', operator: 'IS_EMPTY', value: null }], 'ALL', ctx)).toBe(false);
    expect(evaluateConditions(r1, [{ columnId: COL_TEXT.id, operator: 'GT', value: 5 }], 'ALL', ctx)).toBe(false);
  });
});
