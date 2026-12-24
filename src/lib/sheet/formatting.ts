import {
  compareByPosition,
  keyBetween,
  needsRebalance,
  rebalance,
} from '@/lib/fractional-index';
import {
  createConditionEvalContext,
  evaluateCondition,
  isOperatorAllowedForColumn,
  isValidCondition,
  type Condition,
  type ConditionEvalContext,
  type HighlightStyle,
} from './conditions';
import { createDefaultCondition, formatConditionSummary } from './filter-ops';
import {
  COLOR_TOKENS,
  type ColorToken,
  type Column,
  type ConditionalRule,
  type Id,
  type IsoDate,
  type Row,
  type SheetDocument,
} from './types';

export interface ResolvedRowFormatting {
  rowStyle: HighlightStyle | null;
  cellStyles: ReadonlyMap<Id, HighlightStyle>;
}

export const EMPTY_SHEET_FORMATTING: ReadonlyMap<Id, ResolvedRowFormatting> = new Map();
const EMPTY_CELL_STYLES: ReadonlyMap<Id, HighlightStyle> = new Map();

function areHighlightStylesEqual(a: HighlightStyle | null, b: HighlightStyle | null): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  return (
    a.background === b.background &&
    a.textColor === b.textColor &&
    a.bold === b.bold &&
    a.strikethrough === b.strikethrough
  );
}

export function areResolvedRowFormattingsEqual(
  a: ResolvedRowFormatting | null,
  b: ResolvedRowFormatting | null,
): boolean {
  if (a === b) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  if (!areHighlightStylesEqual(a.rowStyle, b.rowStyle)) {
    return false;
  }
  if (a.cellStyles === b.cellStyles) {
    return true;
  }
  if (a.cellStyles.size !== b.cellStyles.size) {
    return false;
  }
  for (const [colId, styleA] of a.cellStyles) {
    const styleB = b.cellStyles.get(colId);
    if (styleB === undefined || !areHighlightStylesEqual(styleA, styleB)) {
      return false;
    }
  }
  return true;
}

export interface ConditionalRuleInput {
  condition: Condition;
  target: 'ROW' | 'CELL';
  targetColumnId: Id | null;
  style: HighlightStyle;
  enabled?: boolean;
}

export interface RuleValidationError {
  path: string;
  message: string;
}

export type RuleValidationResult =
  | { ok: true }
  | { ok: false; errors: RuleValidationError[] };

export interface RuleReorderPlan {
  updates: { ruleId: Id; position: string }[];
  needsSync: boolean;
}

const COLOR_TOKEN_SET: ReadonlySet<string> = new Set(COLOR_TOKENS);

function isValidColorTokenOrNull(value: unknown): value is ColorToken | null {
  return value === null || (typeof value === 'string' && COLOR_TOKEN_SET.has(value));
}

export function hasHighlightStyleEffect(style: HighlightStyle): boolean {
  return style.background !== null || style.textColor !== null || style.bold || style.strikethrough;
}

export function sortConditionalRules(rules: readonly ConditionalRule[]): ConditionalRule[] {
  return [...rules].sort(compareByPosition);
}

export function createDefaultHighlightStyle(): HighlightStyle {
  return {
    background: 'amber',
    textColor: null,
    bold: false,
    strikethrough: false,
  };
}

export function createDefaultConditionalRuleInput(
  columns: readonly Column[],
  primaryColId: Id,
  today: IsoDate,
): ConditionalRuleInput | null {
  if (columns.length === 0) {
    return null;
  }
  const preferredCol =
    columns.find((col) => col.type === 'SINGLE_SELECT') ??
    columns.find((col) => col.id === primaryColId) ??
    columns[0]!;
  return {
    condition: createDefaultCondition(preferredCol, today),
    target: 'ROW',
    targetColumnId: null,
    style: createDefaultHighlightStyle(),
    enabled: true,
  };
}

/**
 * Property-level merge: explicit cell properties override the row style,
 * while unset cell properties (null / false) inherit from the row style.
 */
export function mergeHighlightStyles(
  rowStyle: HighlightStyle | null,
  cellStyle: HighlightStyle | null,
): HighlightStyle | null {
  if (!rowStyle) {
    return cellStyle;
  }
  if (!cellStyle) {
    return rowStyle;
  }
  return {
    background: cellStyle.background ?? rowStyle.background,
    textColor: cellStyle.textColor ?? rowStyle.textColor,
    bold: rowStyle.bold || cellStyle.bold,
    strikethrough: rowStyle.strikethrough || cellStyle.strikethrough,
  };
}

export function validateConditionalRule(
  input: ConditionalRuleInput,
  columns: readonly Column[],
): RuleValidationResult {
  const errors: RuleValidationError[] = [];
  const columnsById = new Map<Id, Column>();
  for (const col of columns) {
    columnsById.set(col.id, col);
  }

  const condCol = columnsById.get(input.condition.columnId);
  if (!condCol) {
    errors.push({
      path: 'condition.columnId',
      message: 'Condition references an unknown or deleted column.',
    });
  } else if (!isOperatorAllowedForColumn(condCol.type, input.condition.operator)) {
    errors.push({
      path: 'condition.operator',
      message: `Operator "${input.condition.operator}" is not supported for column "${condCol.name}" (${condCol.type}).`,
    });
  } else if (!isValidCondition(input.condition, condCol)) {
    errors.push({
      path: 'condition.value',
      message: `Condition value is invalid for column "${condCol.name}".`,
    });
  }

  if (input.target === 'CELL') {
    if (input.targetColumnId === null) {
      errors.push({
        path: 'targetColumnId',
        message: 'CELL target requires targetColumnId.',
      });
    } else if (!columnsById.has(input.targetColumnId)) {
      errors.push({
        path: 'targetColumnId',
        message: 'Target column does not belong to this sheet.',
      });
    }
  } else if (input.targetColumnId !== null) {
    errors.push({
      path: 'targetColumnId',
      message: 'ROW target requires targetColumnId to be null.',
    });
  }

  if (!isValidColorTokenOrNull(input.style.background)) {
    errors.push({
      path: 'style.background',
      message: 'Invalid background color token.',
    });
  }
  if (!isValidColorTokenOrNull(input.style.textColor)) {
    errors.push({
      path: 'style.textColor',
      message: 'Invalid text color token.',
    });
  }
  if (typeof input.style.bold !== 'boolean' || typeof input.style.strikethrough !== 'boolean') {
    errors.push({
      path: 'style',
      message: 'Bold and strikethrough must be booleans.',
    });
  } else if (!hasHighlightStyleEffect(input.style)) {
    errors.push({
      path: 'style',
      message:
        'Choose at least one formatting style (background, text color, bold, or strikethrough).',
    });
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

export function resolveRowFormatting(
  row: Row,
  sortedEnabledRules: readonly ConditionalRule[],
  ctx: ConditionEvalContext,
): ResolvedRowFormatting | null {
  let rowStyle: HighlightStyle | null = null;
  let rawCellStyles: Map<Id, HighlightStyle> | null = null;

  for (const rule of sortedEnabledRules) {
    if (!rule.enabled) {
      continue;
    }

    if (rule.target === 'ROW') {
      if (rowStyle !== null) {
        continue;
      }
      if (evaluateCondition(row, rule.condition, ctx)) {
        rowStyle = rule.style;
      }
      continue;
    }

    if (rule.targetColumnId === null || !ctx.columnsById.has(rule.targetColumnId)) {
      continue;
    }
    if (rawCellStyles?.has(rule.targetColumnId)) {
      continue;
    }
    if (evaluateCondition(row, rule.condition, ctx)) {
      if (rawCellStyles === null) {
        rawCellStyles = new Map<Id, HighlightStyle>();
      }
      rawCellStyles.set(rule.targetColumnId, rule.style);
    }
  }

  if (rowStyle === null && rawCellStyles === null) {
    return null;
  }

  if (rawCellStyles === null) {
    return { rowStyle, cellStyles: EMPTY_CELL_STYLES };
  }

  const cellStyles = new Map<Id, HighlightStyle>();
  for (const [colId, cellStyle] of rawCellStyles) {
    const merged = mergeHighlightStyles(rowStyle, cellStyle);
    if (merged !== null) {
      cellStyles.set(colId, merged);
    }
  }

  return { rowStyle, cellStyles };
}

export function computeSheetFormatting(
  doc: Pick<SheetDocument, 'columns' | 'rows' | 'dependencies'>,
  rules: readonly ConditionalRule[],
  today: IsoDate,
): ReadonlyMap<Id, ResolvedRowFormatting> {
  const sortedEnabled = sortConditionalRules(rules.filter((rule) => rule.enabled));
  if (sortedEnabled.length === 0 || doc.rows.length === 0) {
    return EMPTY_SHEET_FORMATTING;
  }

  let needsDependencies = false;
  for (const rule of sortedEnabled) {
    const condCol = doc.columns.find((col) => col.id === rule.condition.columnId);
    if (condCol?.type === 'PREDECESSOR') {
      needsDependencies = true;
      break;
    }
  }

  const ctx = createConditionEvalContext(doc, today, {
    includeDependencies: needsDependencies,
  });
  const result = new Map<Id, ResolvedRowFormatting>();
  for (const row of doc.rows) {
    const resolved = resolveRowFormatting(row, sortedEnabled, ctx);
    if (resolved !== null) {
      result.set(row.id, resolved);
    }
  }
  return result.size === 0 ? EMPTY_SHEET_FORMATTING : result;
}

export function getEffectiveCellFormatting(
  rowFormatting: ResolvedRowFormatting | null,
  columnId: Id,
): HighlightStyle | null {
  if (!rowFormatting) {
    return null;
  }
  return rowFormatting.cellStyles.get(columnId) ?? rowFormatting.rowStyle ?? null;
}

export function planRuleReorder(
  sortedRules: readonly ConditionalRule[],
  fromIndex: number,
  toIndex: number,
): RuleReorderPlan | null {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= sortedRules.length ||
    toIndex >= sortedRules.length ||
    fromIndex === toIndex
  ) {
    return null;
  }

  const nextOrder = [...sortedRules];
  const [moved] = nextOrder.splice(fromIndex, 1);
  if (!moved) {
    return null;
  }
  nextOrder.splice(toIndex, 0, moved);

  const prev = toIndex > 0 ? nextOrder[toIndex - 1]!.position : null;
  const next = toIndex < nextOrder.length - 1 ? nextOrder[toIndex + 1]!.position : null;

  // Degenerate tie or inverted position keys: rebalance the full rule list cleanly.
  if (prev !== null && next !== null && prev >= next) {
    const keys = rebalance(nextOrder.length);
    const updates: { ruleId: Id; position: string }[] = [];
    for (let i = 0; i < nextOrder.length; i++) {
      const rule = nextOrder[i]!;
      const key = keys[i]!;
      if (rule.position !== key) {
        updates.push({ ruleId: rule.id, position: key });
      }
    }
    return updates.length === 0 ? null : { updates, needsSync: true };
  }

  const position = keyBetween(prev, next);
  return {
    updates: [{ ruleId: moved.id, position }],
    needsSync: needsRebalance(position),
  };
}

export function formatRuleSummary(
  rule: ConditionalRule,
  columnsById: ReadonlyMap<Id, Column>,
): { conditionText: string; targetText: string } {
  const conditionText = formatConditionSummary(rule.condition, columnsById);
  if (rule.target === 'ROW') {
    return { conditionText, targetText: 'Entire row' };
  }
  const targetCol = rule.targetColumnId !== null ? columnsById.get(rule.targetColumnId) : undefined;
  return {
    conditionText,
    targetText: targetCol ? `Cell: ${targetCol.name}` : 'Cell: Deleted column',
  };
}

export function countRulesReferencingColumn(
  rules: readonly ConditionalRule[],
  columnId: Id,
): number {
  let count = 0;
  for (const rule of rules) {
    if (rule.condition.columnId === columnId || rule.targetColumnId === columnId) {
      count += 1;
    }
  }
  return count;
}
