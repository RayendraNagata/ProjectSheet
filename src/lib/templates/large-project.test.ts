import { afterEach, describe, expect, it } from 'vitest';
import { computeVisibleDependencyArrows } from '@/components/gantt/gantt-dependency-geometry';
import { computeTimelineRange } from '@/components/gantt/timeline';
import { computeRowAlertsByRowId } from '@/lib/sheet/alerts';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import { validateColumnMapping } from '@/lib/sheet/column-mapping';
import { computeSheetCriticalPath, recalculateDocument } from '@/lib/sheet/engine-adapter';
import { computeSheetFormatting } from '@/lib/sheet/formatting';
import { getVisibleRows } from '@/lib/sheet/visible-rows';
import { closeDb, getDb } from '@/lib/db/client';
import { orderRowsParentsFirst } from '@/lib/db/persist-bundle';
import { applySheetOps, loadBundle } from '@/lib/db/repositories/sheet-repo';
import { sheets } from '@/lib/db/schema';
import { seedLargeSheet } from '@/lib/db/seed-large';
import type { Row } from '@/lib/sheet/types';
import {
  buildLargeProjectBundle,
  LARGE_SHEET_COLUMN_COUNT,
  LARGE_SHEET_DEPENDENCY_COUNT,
  LARGE_SHEET_NAME,
  LARGE_SHEET_ROW_COUNT,
} from './large-project';

const FIXED_REF = '2026-12-24';
const FIXED_NOW = 1_798_000_000_000;
const originalDbPath = process.env.DATABASE_PATH;
const originalSeedDemo = process.env.PROJECTSHEET_SEED_DEMO;

function seqId(prefix = 'lg'): () => string {
  let i = 0;
  return () => `${prefix}-${++i}`;
}

afterEach(() => {
  closeDb();
  if (originalDbPath === undefined) {
    delete process.env.DATABASE_PATH;
  } else {
    process.env.DATABASE_PATH = originalDbPath;
  }
  if (originalSeedDemo === undefined) {
    delete process.env.PROJECTSHEET_SEED_DEMO;
  } else {
    process.env.PROJECTSHEET_SEED_DEMO = originalSeedDemo;
  }
});

describe('large 500-row project generator (P4.07)', () => {
  it('generates exact 500 rows, 12 columns, 600 dependencies, 4 levels, zero warnings, and idempotent recalculation', () => {
    const bundle = buildLargeProjectBundle({
      workspaceId: 'ws-1',
      folderId: null,
      position: 'a0',
      referenceDate: FIXED_REF,
      now: FIXED_NOW,
      createId: seqId(),
    });

    expect(bundle.sheet.name).toBe(LARGE_SHEET_NAME);
    expect(bundle.rows).toHaveLength(LARGE_SHEET_ROW_COUNT);
    expect(bundle.columns).toHaveLength(LARGE_SHEET_COLUMN_COUNT);
    expect(bundle.dependencies).toHaveLength(LARGE_SHEET_DEPENDENCY_COUNT);
    expect(bundle.savedFilters).toHaveLength(2);
    expect(bundle.conditionalRules).toHaveLength(2);

    expect(
      validateColumnMapping(bundle.viewConfig, bundle.columns, {
        autoStatusRollupEnabled: bundle.sheet.autoStatusRollupEnabled,
      }),
    ).toEqual({ ok: true });

    const rec = recalculateDocument(bundle);
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;

    expect(rec.value.warnings).toEqual([]);
    expect(rec.value.doc).toBe(bundle);
    expect(rec.value.result.changedRowIds).toEqual([]);

    const depths = [...rec.value.result.rows.values()].map((r) => r.depth);
    expect(Math.min(...depths)).toBe(0);
    expect(Math.max(...depths)).toBe(3); // 4 levels: 0, 1, 2, 3

    const parentCount = [...rec.value.result.rows.values()].filter((r) => r.isParent).length;
    const milestoneCount = [...rec.value.result.rows.values()].filter((r) => r.isMilestone).length;
    expect(parentCount).toBe(85);
    expect(milestoneCount).toBeGreaterThanOrEqual(10);

    expect(bundle.dependencies.some((d) => d.lagDays > 0)).toBe(true);
    expect(bundle.dependencies.some((d) => d.lagDays < 0)).toBe(true);

    const alerts = computeRowAlertsByRowId(bundle, rec.value.result, FIXED_REF);
    const alertValues = new Set(alerts.values());
    expect(alertValues.has('OVERDUE')).toBe(true);
    expect(alertValues.has('DUE_SOON')).toBe(true);
    expect(alertValues.has('COMPLETE')).toBe(true);

    // Pure pipeline smoke checks (generous CI safety ceiling; strict budgets measured in docs/PERFORMANCE.md).
    const assigneeCol = bundle.columns.find((c) => c.name === 'Assigned To')!;
    const leaf = bundle.rows.find((r) => !rec.value.result.rows.get(r.id)?.isParent)!;

    const tCell = performance.now();
    const cellEdit = applyOpsAndRecalculate(bundle, [
      { type: 'cell.set', rowId: leaf.id, columnId: assigneeCol.id, value: 'Perf Tester' },
    ]);
    expect(performance.now() - tCell).toBeLessThan(500);
    expect(cellEdit.ok).toBe(true);
    if (!cellEdit.ok) return;

    const visible = getVisibleRows(bundle, { today: FIXED_REF });
    expect(visible).toHaveLength(500);

    const formatting = computeSheetFormatting(bundle, bundle.conditionalRules, FIXED_REF);
    expect(formatting.size).toBeGreaterThan(0);

    const cp = computeSheetCriticalPath(
      { ...bundle, viewConfig: { ...bundle.viewConfig, showCriticalPath: true } },
      rec.value.result,
    );
    expect(cp).not.toBeNull();

    const range = computeTimelineRange([], FIXED_REF, 'WEEK');
    const virtualSlice = Array.from({ length: 35 }, (_, i) => ({ index: i }));
    const arrows = computeVisibleDependencyArrows({
      dependencies: bundle.dependencies,
      result: rec.value.result,
      visibleRows: visible,
      virtualItems: virtualSlice,
      range,
    });
    expect(arrows.length).toBeGreaterThan(0);
    expect(arrows.length).toBeLessThan(bundle.dependencies.length);
  });

  it('seeds SQLite idempotently without disturbing demo sheets and supports fast ops round-trip', () => {
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.PROJECTSHEET_SEED_DEMO;

    const db = getDb();
    const initialDemoNames = db
      .select({ name: sheets.name })
      .from(sheets)
      .all()
      .map((s) => s.name);
    expect(initialDemoNames).toHaveLength(3);

    const first = seedLargeSheet(db, { referenceDate: FIXED_REF, now: FIXED_NOW });
    expect(first.replaced).toBe(false);
    expect(first.rows).toBe(LARGE_SHEET_ROW_COUNT);
    expect(first.columns).toBe(LARGE_SHEET_COLUMN_COUNT);
    expect(first.dependencies).toBe(LARGE_SHEET_DEPENDENCY_COUNT);

    const loaded = loadBundle(first.sheetId, db);
    expect(loaded).not.toBeNull();
    expect(loaded!.rows).toHaveLength(500);
    expect(loaded!.columns).toHaveLength(12);
    expect(loaded!.dependencies).toHaveLength(600);

    const assigneeCol = loaded!.columns.find((c) => c.name === 'Assigned To')!;
    const parentIds = new Set(loaded!.rows.map((r) => r.parentId).filter((p) => p !== null));
    const leaf = loaded!.rows.find((r) => !parentIds.has(r.id))!;

    const res = applySheetOps(
      first.sheetId,
      {
        baseVersion: loaded!.sheet.version,
        ops: [{ type: 'cell.set', rowId: leaf.id, columnId: assigneeCol.id, value: 'Updated User' }],
      },
      db,
      FIXED_NOW + 1000,
    );
    expect(res.version).toBe(1);
    expect(res.patch.rows?.upserted).toHaveLength(1);

    // Second seed replaces the perf sheet in place while keeping demo sheets untouched.
    const second = seedLargeSheet(db, { referenceDate: FIXED_REF, now: FIXED_NOW + 2000 });
    expect(second.replaced).toBe(true);
    expect(second.sheetId).not.toBe(first.sheetId);

    const allSheets = db.select({ name: sheets.name }).from(sheets).all();
    expect(allSheets).toHaveLength(4);
    for (const demoName of initialDemoNames) {
      expect(allSheets.some((s) => s.name === demoName)).toBe(true);
    }
    expect(allSheets.filter((s) => s.name === LARGE_SHEET_NAME)).toHaveLength(1);
  });

  it('orders rows parents-first in O(N), keeps rows with external parents, and rejects cycles', () => {
    const makeRow = (id: string, parentId: string | null): Row => ({
      id,
      sheetId: 's-1',
      parentId,
      position: 'a0',
      cells: {},
      notes: '',
      links: [],
      collapsed: false,
      createdAt: 0,
      updatedAt: 0,
    });

    // External parent 'existing-parent' is not in this batch and must NOT be dropped.
    const ordered = orderRowsParentsFirst([
      makeRow('grandchild', 'child'),
      makeRow('child', 'root'),
      makeRow('external-child', 'existing-parent'),
      makeRow('root', null),
    ]);
    const idx = (id: string) => ordered.findIndex((r) => r.id === id);
    expect(ordered).toHaveLength(4);
    expect(idx('root')).toBeLessThan(idx('child'));
    expect(idx('child')).toBeLessThan(idx('grandchild'));
    expect(idx('external-child')).toBeGreaterThanOrEqual(0);

    expect(() =>
      orderRowsParentsFirst([makeRow('a', 'b'), makeRow('b', 'a')]),
    ).toThrow('Cannot persist rows with unresolved or cyclic parent_id references.');
  });
});
