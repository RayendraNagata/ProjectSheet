import { describe, expect, it } from 'vitest';
import { applyOpsAndRecalculate } from './apply-ops';
import {
  areResolvedRowFormattingsEqual,
  computeSheetFormatting,
  countRulesReferencingColumn,
  createDefaultConditionalRuleInput,
  EMPTY_SHEET_FORMATTING,
  formatRuleSummary,
  getEffectiveCellFormatting,
  mergeHighlightStyles,
  planRuleReorder,
  sortConditionalRules,
  validateConditionalRule,
} from './formatting';
import type { ConditionalRule } from './types';
import { buildDemoProjectBundle } from '@/lib/templates/demo-project';

function makeDemo() {
  return buildDemoProjectBundle({
    workspaceId: 'ws-1',
    folderId: 'folder-1',
    position: 'a0',
    referenceDate: '2026-12-24',
    now: 1_700_000_000_000,
  });
}

function makeRule(
  overrides: Partial<ConditionalRule> & Pick<ConditionalRule, 'id' | 'sheetId' | 'position' | 'condition'>,
): ConditionalRule {
  return {
    enabled: true,
    target: 'ROW',
    targetColumnId: null,
    style: { background: 'red', textColor: null, bold: false, strikethrough: false },
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('formatting', () => {
  it('AC-ALERT-02: demo High priority rule highlights matching rows and updates live on Priority change', () => {
    const bundle = makeDemo();
    const priorityCol = bundle.columns.find((c) => c.name === 'Priority')!;
    if (priorityCol.type !== 'SINGLE_SELECT') throw new Error('Expected Priority SINGLE_SELECT');
    const highOpt = priorityCol.config.options.find((o) => o.label === 'High')!;
    const lowOpt = priorityCol.config.options.find((o) => o.label === 'Low')!;

    const initial = computeSheetFormatting(bundle, bundle.conditionalRules, '2026-12-24');
    const highRow = bundle.rows.find((r) => r.cells[priorityCol.id] === highOpt.id)!;
    const lowRow = bundle.rows.find((r) => r.cells[priorityCol.id] === lowOpt.id)!;

    expect(initial.get(highRow.id)?.rowStyle?.background).toBe('red');
    expect(initial.get(lowRow.id)).toBeUndefined();

    // Change High -> Low: highlight clears immediately.
    const toLow = applyOpsAndRecalculate(bundle, [
      { type: 'cell.set', rowId: highRow.id, columnId: priorityCol.id, value: lowOpt.id },
    ]);
    expect(toLow.ok).toBe(true);
    if (!toLow.ok) return;
    const afterToLow = computeSheetFormatting(toLow.value.doc, bundle.conditionalRules, '2026-12-24');
    expect(afterToLow.get(highRow.id)).toBeUndefined();

    // Change Low -> High: highlight turns on immediately.
    const toHigh = applyOpsAndRecalculate(toLow.value.doc, [
      { type: 'cell.set', rowId: lowRow.id, columnId: priorityCol.id, value: highOpt.id },
    ]);
    expect(toHigh.ok).toBe(true);
    if (!toHigh.ok) return;
    const afterToHigh = computeSheetFormatting(
      toHigh.value.doc,
      bundle.conditionalRules,
      '2026-12-24',
    );
    expect(afterToHigh.get(lowRow.id)?.rowStyle?.background).toBe('red');
  });

  it('returns EMPTY_SHEET_FORMATTING when no rules are enabled', () => {
    const bundle = makeDemo();
    const disabled = bundle.conditionalRules.map((r) => ({ ...r, enabled: false }));
    expect(computeSheetFormatting(bundle, disabled, '2026-12-24')).toBe(EMPTY_SHEET_FORMATTING);
    expect(computeSheetFormatting(bundle, [], '2026-12-24')).toBe(EMPTY_SHEET_FORMATTING);
  });

  it('applies exact precedence: position then id tie-break, first ROW wins, CELL merges over ROW', () => {
    const bundle = makeDemo();
    const primaryColId = bundle.viewConfig.primaryColId;
    const assigneeCol = bundle.columns.find((c) => c.name === 'Assigned To')!;
    const targetRow = bundle.rows.find((r) => r.parentId !== null)!;

    const rules: ConditionalRule[] = [
      // Same position 'a0': id 'r-a' beats 'r-b' for ROW style.
      makeRule({
        id: 'r-b',
        sheetId: bundle.sheet.id,
        position: 'a0',
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'ROW',
        style: { background: 'green', textColor: 'green', bold: false, strikethrough: true },
      }),
      makeRule({
        id: 'r-a',
        sheetId: bundle.sheet.id,
        position: 'a0',
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'ROW',
        style: { background: 'red', textColor: 'red', bold: true, strikethrough: false },
      }),
      // Disabled CELL rule must be skipped.
      makeRule({
        id: 'r-disabled',
        sheetId: bundle.sheet.id,
        position: 'a1',
        enabled: false,
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'CELL',
        targetColumnId: assigneeCol.id,
        style: { background: 'pink', textColor: 'pink', bold: false, strikethrough: true },
      }),
      // First enabled CELL rule for assignee sets background amber and inherits textColor/bold from ROW.
      makeRule({
        id: 'r-cell-1',
        sheetId: bundle.sheet.id,
        position: 'a2',
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'CELL',
        targetColumnId: assigneeCol.id,
        style: { background: 'amber', textColor: null, bold: false, strikethrough: false },
      }),
      // Second CELL rule for assignee loses to r-cell-1.
      makeRule({
        id: 'r-cell-2',
        sheetId: bundle.sheet.id,
        position: 'a3',
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'CELL',
        targetColumnId: assigneeCol.id,
        style: { background: 'blue', textColor: 'blue', bold: false, strikethrough: true },
      }),
      // CELL rule targeting primary column explicitly overrides textColor + strikethrough and inherits background.
      makeRule({
        id: 'r-cell-primary',
        sheetId: bundle.sheet.id,
        position: 'a4',
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'CELL',
        targetColumnId: primaryColId,
        style: { background: null, textColor: 'indigo', bold: false, strikethrough: true },
      }),
    ];

    const resolved = computeSheetFormatting(bundle, rules, '2026-12-24').get(targetRow.id)!;
    expect(resolved.rowStyle).toEqual({
      background: 'red',
      textColor: 'red',
      bold: true,
      strikethrough: false,
    });
    expect(resolved.cellStyles.get(assigneeCol.id)).toEqual({
      background: 'amber',
      textColor: 'red',
      bold: true,
      strikethrough: false,
    });
    expect(resolved.cellStyles.get(primaryColId)).toEqual({
      background: 'red',
      textColor: 'indigo',
      bold: true,
      strikethrough: true,
    });
    expect(getEffectiveCellFormatting(resolved, assigneeCol.id)?.background).toBe('amber');
    expect(getEffectiveCellFormatting(resolved, 'other-col')?.background).toBe('red');
    expect(getEffectiveCellFormatting(null, primaryColId)).toBeNull();
  });

  it('merges highlight styles property-by-property', () => {
    expect(mergeHighlightStyles(null, null)).toBeNull();
    const row = { background: 'red' as const, textColor: 'red' as const, bold: false, strikethrough: false };
    const cell = { background: null, textColor: 'blue' as const, bold: true, strikethrough: false };
    expect(mergeHighlightStyles(row, cell)).toEqual({
      background: 'red',
      textColor: 'blue',
      bold: true,
      strikethrough: false,
    });
    expect(mergeHighlightStyles(null, cell)).toBe(cell);
    expect(mergeHighlightStyles(row, null)).toBe(row);
  });

  it('safely skips rules referencing deleted columns or incompatible operators', () => {
    const bundle = makeDemo();
    const durationCol = bundle.columns.find((c) => c.type === 'DURATION')!;
    const rules: ConditionalRule[] = [
      makeRule({
        id: 'deleted-cond',
        sheetId: bundle.sheet.id,
        position: 'a0',
        condition: { columnId: 'gone', operator: 'IS_NOT_EMPTY', value: null },
      }),
      makeRule({
        id: 'deleted-target',
        sheetId: bundle.sheet.id,
        position: 'a1',
        condition: { columnId: bundle.viewConfig.primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'CELL',
        targetColumnId: 'gone-target',
      }),
      makeRule({
        id: 'bad-op',
        sheetId: bundle.sheet.id,
        position: 'a2',
        condition: { columnId: durationCol.id, operator: 'CONTAINS', value: '5' },
      }),
    ];

    expect(computeSheetFormatting(bundle, rules, '2026-12-24')).toBe(EMPTY_SHEET_FORMATTING);
  });

  it('validates conditional rules strictly', () => {
    const bundle = makeDemo();
    const primaryColId = bundle.viewConfig.primaryColId;
    const durationCol = bundle.columns.find((c) => c.type === 'DURATION')!;

    expect(
      validateConditionalRule(
        {
          condition: { columnId: primaryColId, operator: 'CONTAINS', value: 'Design' },
          target: 'ROW',
          targetColumnId: null,
          style: { background: 'blue', textColor: null, bold: false, strikethrough: false },
        },
        bundle.columns,
      ).ok,
    ).toBe(true);

    // Empty style rejected.
    const emptyStyle = validateConditionalRule(
      {
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'ROW',
        targetColumnId: null,
        style: { background: null, textColor: null, bold: false, strikethrough: false },
      },
      bundle.columns,
    );
    expect(emptyStyle.ok).toBe(false);

    // CELL without targetColumnId rejected.
    const missingTarget = validateConditionalRule(
      {
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'CELL',
        targetColumnId: null,
        style: { background: 'green', textColor: null, bold: false, strikethrough: false },
      },
      bundle.columns,
    );
    expect(missingTarget.ok).toBe(false);

    // ROW with targetColumnId rejected.
    const rowWithTarget = validateConditionalRule(
      {
        condition: { columnId: primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'ROW',
        targetColumnId: durationCol.id,
        style: { background: 'green', textColor: null, bold: false, strikethrough: false },
      },
      bundle.columns,
    );
    expect(rowWithTarget.ok).toBe(false);

    // Incompatible operator rejected.
    const badOp = validateConditionalRule(
      {
        condition: { columnId: durationCol.id, operator: 'CONTAINS', value: '3' },
        target: 'ROW',
        targetColumnId: null,
        style: { background: 'amber', textColor: null, bold: true, strikethrough: false },
      },
      bundle.columns,
    );
    expect(badOp.ok).toBe(false);

    // Unknown column rejected.
    const missingCol = validateConditionalRule(
      {
        condition: { columnId: 'missing', operator: 'IS_EMPTY', value: null },
        target: 'ROW',
        targetColumnId: null,
        style: { background: 'red', textColor: null, bold: false, strikethrough: false },
      },
      bundle.columns,
    );
    expect(missingCol.ok).toBe(false);
  });

  it('plans rule reordering and detects degenerate position ties', () => {
    const bundle = makeDemo();
    const cond = { columnId: bundle.viewConfig.primaryColId, operator: 'IS_NOT_EMPTY' as const, value: null };
    const r1 = makeRule({ id: 'r1', sheetId: bundle.sheet.id, position: 'a0', condition: cond });
    const r2 = makeRule({ id: 'r2', sheetId: bundle.sheet.id, position: 'a1', condition: cond });
    const r3 = makeRule({ id: 'r3', sheetId: bundle.sheet.id, position: 'a2', condition: cond });
    const sorted = sortConditionalRules([r3, r1, r2]);
    expect(sorted.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);

    // No-op & out of bounds.
    expect(planRuleReorder(sorted, 1, 1)).toBeNull();
    expect(planRuleReorder(sorted, -1, 1)).toBeNull();
    expect(planRuleReorder(sorted, 0, 3)).toBeNull();

    // Move bottom rule to top.
    const moveUp = planRuleReorder(sorted, 2, 0);
    expect(moveUp).not.toBeNull();
    expect(moveUp!.needsSync).toBe(false);
    expect(moveUp!.updates).toHaveLength(1);
    expect(moveUp!.updates[0]!.ruleId).toBe('r3');
    expect(moveUp!.updates[0]!.position < 'a0').toBe(true);

    // Move top rule to middle.
    const moveMid = planRuleReorder(sorted, 0, 1);
    expect(moveMid).not.toBeNull();
    expect(moveMid!.updates[0]!.position > 'a1').toBe(true);
    expect(moveMid!.updates[0]!.position < 'a2').toBe(true);

    // Degenerate tie triggers full rebalance with needsSync = true.
    const tied = [
      makeRule({ id: 'a', sheetId: bundle.sheet.id, position: 'a0', condition: cond }),
      makeRule({ id: 'b', sheetId: bundle.sheet.id, position: 'a0', condition: cond }),
      makeRule({ id: 'c', sheetId: bundle.sheet.id, position: 'a0', condition: cond }),
    ];
    const rebalanced = planRuleReorder(tied, 2, 1);
    expect(rebalanced).not.toBeNull();
    expect(rebalanced!.needsSync).toBe(true);
    expect(rebalanced!.updates.length).toBeGreaterThan(1);
  });

  it('provides defaults, summaries, and column-reference counts', () => {
    const bundle = makeDemo();
    const colsById = new Map(bundle.columns.map((c) => [c.id, c]));
    const def = createDefaultConditionalRuleInput(
      bundle.columns,
      bundle.viewConfig.primaryColId,
      '2026-12-24',
    );
    expect(def).not.toBeNull();
    expect(validateConditionalRule(def!, bundle.columns).ok).toBe(true);
    expect(createDefaultConditionalRuleInput([], bundle.viewConfig.primaryColId, '2026-12-24')).toBeNull();

    const rowSummary = formatRuleSummary(bundle.conditionalRules[0]!, colsById);
    expect(rowSummary.targetText).toBe('Entire row');
    expect(rowSummary.conditionText).toContain('Priority');

    const priorityCol = bundle.columns.find((c) => c.name === 'Priority')!;
    const assigneeCol = bundle.columns.find((c) => c.name === 'Assigned To')!;
    expect(countRulesReferencingColumn(bundle.conditionalRules, priorityCol.id)).toBe(1);
    expect(countRulesReferencingColumn(bundle.conditionalRules, assigneeCol.id)).toBe(0);

    const cellRule = makeRule({
      id: 'cell-1',
      sheetId: bundle.sheet.id,
      position: 'a5',
      condition: { columnId: priorityCol.id, operator: 'IS_NOT_EMPTY', value: null },
      target: 'CELL',
      targetColumnId: assigneeCol.id,
    });
    expect(countRulesReferencingColumn([cellRule], assigneeCol.id)).toBe(1);
    expect(formatRuleSummary(cellRule, colsById).targetText).toBe('Cell: Assigned To');
  });

  it('compares resolved row formatting structurally and shares empty cellStyles map', () => {
    const bundle = makeDemo();
    const map1 = computeSheetFormatting(bundle, bundle.conditionalRules, '2026-12-24');
    const map2 = computeSheetFormatting(bundle, bundle.conditionalRules, '2026-12-24');

    const entries = [...map1.entries()];
    expect(entries.length).toBeGreaterThan(0);
    const [rowId, fmt1] = entries[0]!;
    const fmt2 = map2.get(rowId)!;

    expect(fmt1).not.toBe(fmt2);
    expect(areResolvedRowFormattingsEqual(fmt1, fmt2)).toBe(true);
    expect(fmt1.cellStyles).toBe(fmt2.cellStyles); // shared EMPTY_CELL_STYLES

    expect(areResolvedRowFormattingsEqual(null, null)).toBe(true);
    expect(areResolvedRowFormattingsEqual(fmt1, null)).toBe(false);
    expect(areResolvedRowFormattingsEqual(null, fmt1)).toBe(false);
    expect(
      areResolvedRowFormattingsEqual(fmt1, {
        rowStyle: { ...fmt1.rowStyle!, bold: true },
        cellStyles: fmt1.cellStyles,
      }),
    ).toBe(false);
    expect(
      areResolvedRowFormattingsEqual(fmt1, {
        rowStyle: fmt1.rowStyle,
        cellStyles: new Map([['col-x', { background: 'blue', textColor: null, bold: false, strikethrough: false }]]),
      }),
    ).toBe(false);
  });
});
