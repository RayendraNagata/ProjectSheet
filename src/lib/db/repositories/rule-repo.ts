import 'server-only';
import { and, asc, eq } from 'drizzle-orm';
import { AppError } from '@/lib/api/errors';
import { keyBetween, needsRebalance, rebalance } from '@/lib/fractional-index';
import type { Condition, HighlightStyle } from '@/lib/sheet/conditions';
import { validateConditionalRule, type ConditionalRuleInput } from '@/lib/sheet/formatting';
import type { Column, ConditionalRule, Id } from '@/lib/sheet/types';
import { getDb, type AppDb } from '../client';
import { columns, conditionalRules, sheets } from '../schema';
import type { DbTx } from './sheet-repo';

function validateRuleForSheet(
  tx: DbTx,
  sheetId: Id,
  input: ConditionalRuleInput,
): void {
  const sheetCols = tx
    .select()
    .from(columns)
    .where(eq(columns.sheetId, sheetId))
    .orderBy(asc(columns.position), asc(columns.id))
    .all() as Column[];
  const outcome = validateConditionalRule(input, sheetCols);
  if (!outcome.ok) {
    throw new AppError(
      'VALIDATION_ERROR',
      outcome.errors[0]?.message ?? 'Invalid conditional rule.',
      { errors: outcome.errors },
    );
  }
}

function rebalanceRulesIfNeeded(tx: DbTx, sheetId: Id, now: number): void {
  const ordered = tx
    .select({ id: conditionalRules.id, position: conditionalRules.position })
    .from(conditionalRules)
    .where(eq(conditionalRules.sheetId, sheetId))
    .orderBy(asc(conditionalRules.position), asc(conditionalRules.id))
    .all();
  if (!ordered.some((r) => needsRebalance(r.position))) {
    return;
  }
  const keys = rebalance(ordered.length);
  for (let i = 0; i < ordered.length; i++) {
    const r = ordered[i]!;
    const key = keys[i]!;
    if (r.position !== key) {
      tx.update(conditionalRules)
        .set({ position: key, updatedAt: now })
        .where(eq(conditionalRules.id, r.id))
        .run();
    }
  }
}

export function listConditionalRules(sheetId: Id, db: AppDb = getDb()): ConditionalRule[] {
  const sheet = db.select({ id: sheets.id }).from(sheets).where(eq(sheets.id, sheetId)).get();
  if (!sheet) {
    throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
  }
  return db
    .select()
    .from(conditionalRules)
    .where(eq(conditionalRules.sheetId, sheetId))
    .orderBy(asc(conditionalRules.position), asc(conditionalRules.id))
    .all();
}

export function createConditionalRule(
  sheetId: Id,
  input: {
    condition: Condition;
    target: 'ROW' | 'CELL';
    targetColumnId: Id | null;
    style: HighlightStyle;
    enabled?: boolean;
  },
  db: AppDb = getDb(),
): ConditionalRule {
  const now = Date.now();
  return db.transaction((tx) => {
    const sheet = tx.select({ id: sheets.id }).from(sheets).where(eq(sheets.id, sheetId)).get();
    if (!sheet) {
      throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
    }
    validateRuleForSheet(tx, sheetId, input);

    const existing = tx
      .select({ position: conditionalRules.position })
      .from(conditionalRules)
      .where(eq(conditionalRules.sheetId, sheetId))
      .orderBy(asc(conditionalRules.position), asc(conditionalRules.id))
      .all();
    const lastPos = existing.length > 0 ? existing[existing.length - 1]!.position : null;
    const position = keyBetween(lastPos, null);

    const row: ConditionalRule = {
      id: crypto.randomUUID(),
      sheetId,
      position,
      enabled: input.enabled ?? true,
      condition: input.condition,
      target: input.target,
      targetColumnId: input.targetColumnId,
      style: input.style,
      createdAt: now,
      updatedAt: now,
    };
    tx.insert(conditionalRules).values(row).run();
    if (needsRebalance(position)) {
      rebalanceRulesIfNeeded(tx, sheetId, now);
      return tx.select().from(conditionalRules).where(eq(conditionalRules.id, row.id)).get()!;
    }
    return row;
  });
}

export function updateConditionalRule(
  sheetId: Id,
  ruleId: Id,
  patch: {
    condition?: Condition;
    target?: 'ROW' | 'CELL';
    targetColumnId?: Id | null;
    style?: HighlightStyle;
    enabled?: boolean;
    position?: string;
  },
  db: AppDb = getDb(),
): ConditionalRule {
  const now = Date.now();
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(conditionalRules)
      .where(and(eq(conditionalRules.id, ruleId), eq(conditionalRules.sheetId, sheetId)))
      .get();
    if (!existing) {
      throw new AppError('NOT_FOUND', `Conditional rule "${ruleId}" not found.`);
    }

    const nextTarget = patch.target ?? existing.target;
    const nextTargetColumnId =
      patch.targetColumnId !== undefined ? patch.targetColumnId : existing.targetColumnId;
    const nextCondition = patch.condition ?? existing.condition;
    const nextStyle = patch.style ?? existing.style;
    const nextEnabled = patch.enabled ?? existing.enabled;

    validateRuleForSheet(tx, sheetId, {
      condition: nextCondition,
      target: nextTarget,
      targetColumnId: nextTargetColumnId,
      style: nextStyle,
      enabled: nextEnabled,
    });

    tx.update(conditionalRules)
      .set({
        condition: nextCondition,
        target: nextTarget,
        targetColumnId: nextTargetColumnId,
        style: nextStyle,
        enabled: nextEnabled,
        ...(patch.position !== undefined ? { position: patch.position } : {}),
        updatedAt: now,
      })
      .where(eq(conditionalRules.id, ruleId))
      .run();

    if (patch.position !== undefined && needsRebalance(patch.position)) {
      rebalanceRulesIfNeeded(tx, sheetId, now);
    }

    return tx.select().from(conditionalRules).where(eq(conditionalRules.id, ruleId)).get()!;
  });
}

export function deleteConditionalRule(sheetId: Id, ruleId: Id, db: AppDb = getDb()): void {
  const res = db
    .delete(conditionalRules)
    .where(and(eq(conditionalRules.id, ruleId), eq(conditionalRules.sheetId, sheetId)))
    .run();
  if (res.changes === 0) {
    throw new AppError('NOT_FOUND', `Conditional rule "${ruleId}" not found.`);
  }
}
