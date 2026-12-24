import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import { diffDocuments } from '@/lib/sheet/diff';
import { TEMPLATE_IDS } from '@/lib/templates';
import { closeDb, getDb } from '../client';
import {
  columns,
  conditionalRules,
  dependencies,
  rows,
  savedFilters,
  sheets,
} from '../schema';
import {
  createSavedFilter,
  deleteSavedFilter,
  listSavedFilters,
  updateSavedFilter,
} from './filter-repo';
import {
  createConditionalRule,
  deleteConditionalRule,
  listConditionalRules,
  updateConditionalRule,
} from './rule-repo';
import {
  createSheetFromTemplate,
  deleteSheet,
  loadBundle,
  persistPatch,
  updateSheetMetadata,
} from './sheet-repo';
import {
  createFolder,
  deleteFolder,
  getWorkspaceTree,
  updateFolder,
} from './workspace-repo';

const originalDbPath = process.env.DATABASE_PATH;
const originalSeedDemo = process.env.PROJECTSHEET_SEED_DEMO;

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

describe('repositories (:memory: integration)', () => {
  it('loads the seeded demo bundle via workspace tree and persists an ops patch', () => {
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.PROJECTSHEET_SEED_DEMO;
    const db = getDb();

    const tree = getWorkspaceTree(db);
    expect(tree.workspace.name).toBe('My Workspace');
    expect(tree.folders).toHaveLength(1);
    expect(tree.folders[0]?.sheets).toHaveLength(3);

    const demoId = tree.folders[0]!.sheets[0]!.id;
    const bundle = loadBundle(demoId, db);
    expect(bundle).not.toBeNull();
    if (!bundle) return;

    expect(bundle.rows).toHaveLength(29);
    expect(bundle.columns).toHaveLength(9);
    expect(bundle.savedFilters).toHaveLength(1);
    expect(bundle.conditionalRules).toHaveLength(1);
    expect(bundle.sheet.version).toBe(0);

    const taskRow = bundle.rows.find((r) => r.parentId !== null)!;
    const applied = applyOpsAndRecalculate(bundle, [
      { type: 'cell.set', rowId: taskRow.id, columnId: bundle.viewConfig.primaryColId, value: 'Renamed Task' },
    ]);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const patch = diffDocuments(bundle, applied.value.doc);
    const saved = persistPatch(demoId, bundle.sheet.version, patch, db);
    expect(saved.version).toBe(1);
    expect(saved.warnings).toEqual([]);

    const reloaded = loadBundle(demoId, db)!;
    expect(reloaded.sheet.version).toBe(1);
    expect(reloaded.rows.find((r) => r.id === taskRow.id)?.cells[bundle.viewConfig.primaryColId]).toBe(
      'Renamed Task',
    );
  });

  it('cleans up conditional_rules (condition.columnId AND targetColumnId) and saved_filters BEFORE deleting columns', () => {
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.PROJECTSHEET_SEED_DEMO;
    const db = getDb();

    const demoId = getWorkspaceTree(db).folders[0]!.sheets[0]!.id;
    const bundle = loadBundle(demoId, db)!;
    const priorityCol = bundle.columns.find((c) => c.name === 'Priority')!;
    const statusCol = bundle.columns.find((c) => c.name === 'Status')!;
    const assigneeCol = bundle.columns.find((c) => c.name === 'Assigned To')!;

    // Add a CELL-targeted rule whose condition is on primary but targetColumnId is Assigned To
    const cellRule = createConditionalRule(
      demoId,
      {
        condition: { columnId: bundle.viewConfig.primaryColId, operator: 'IS_NOT_EMPTY', value: null },
        target: 'CELL',
        targetColumnId: assigneeCol.id,
        style: { background: 'amber', textColor: null, bold: true, strikethrough: false },
      },
      db,
    );

    const applied = applyOpsAndRecalculate(bundle, [
      { type: 'column.delete', columnId: priorityCol.id },
      { type: 'column.delete', columnId: statusCol.id },
      { type: 'column.delete', columnId: assigneeCol.id },
    ]);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const patch = diffDocuments(bundle, applied.value.doc);
    const saved = persistPatch(demoId, bundle.sheet.version, patch, db);

    expect(saved.warnings.some((w) => w.code === 'RULES_REMOVED' && w.count === 2)).toBe(true);
    expect(saved.cleanupPatch.conditionalRules?.deleted).toHaveLength(2);
    expect(saved.cleanupPatch.conditionalRules?.deleted).toContain(cellRule.id);
    expect(saved.cleanupPatch.savedFilters?.upserted).toHaveLength(1);
    expect(saved.cleanupPatch.savedFilters?.upserted[0]?.definition.conditions).toEqual([]);

    const reloaded = loadBundle(demoId, db)!;
    expect(reloaded.conditionalRules).toEqual([]);
    expect(reloaded.savedFilters[0]?.definition.conditions).toEqual([]);
  });

  it('rejects stale version with 409 VERSION_CONFLICT and rolls back atomically on error', () => {
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.PROJECTSHEET_SEED_DEMO;
    const db = getDb();

    const demoId = getWorkspaceTree(db).folders[0]!.sheets[0]!.id;
    const bundle = loadBundle(demoId, db)!;

    // Stale version -> 409
    try {
      persistPatch(demoId, 99, {}, db);
      expect.unreachable('Should have thrown VERSION_CONFLICT');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('VERSION_CONFLICT');
      expect((err as AppError).status).toBe(409);
    }

    // Invalid FK inside rows.upserted must roll back sheet version bump & column inserts
    const badRow = { ...bundle.rows[0]!, id: 'bad-row', parentId: 'missing-parent-id' };
    expect(() =>
      persistPatch(
        demoId,
        0,
        {
          rows: { upserted: [badRow], deleted: [] },
        },
        db,
      ),
    ).toThrow();

    const reloaded = loadBundle(demoId, db)!;
    expect(reloaded.sheet.version).toBe(0);
    expect(reloaded.rows.some((r) => r.id === 'bad-row')).toBe(false);
  });

  it('handles folder/sheet CRUD across all 4 templates with cascade deletes (no orphans)', () => {
    process.env.DATABASE_PATH = ':memory:';
    process.env.PROJECTSHEET_SEED_DEMO = 'false';
    const db = getDb();

    const folder = createFolder({ name: 'Projects' }, db);
    const renamed = updateFolder(folder.id, { name: 'Client Work' }, db);
    expect(renamed.name).toBe('Client Work');

    const createdIds: string[] = [];
    for (const templateId of TEMPLATE_IDS) {
      const { sheetId } = createSheetFromTemplate(
        { name: `Sheet ${templateId}`, folderId: folder.id, templateId },
        db,
      );
      createdIds.push(sheetId);
      expect(loadBundle(sheetId, db)).not.toBeNull();
    }

    // Move first sheet to root and rename
    const moved = updateSheetMetadata(createdIds[0]!, { name: 'Root Blank', folderId: null }, db);
    expect(moved.folderId).toBeNull();
    expect(moved.name).toBe('Root Blank');

    // Delete folder -> cascades remaining 3 sheets and all their rows/columns/deps
    deleteFolder(folder.id, db);
    expect(db.select().from(sheets).all().map((s) => s.id)).toEqual([createdIds[0]]);

    // Delete last sheet -> zero rows/columns/deps/filters/rules remain
    deleteSheet(createdIds[0]!, db);
    expect(db.select().from(sheets).all()).toEqual([]);
    expect(db.select().from(rows).all()).toEqual([]);
    expect(db.select().from(columns).all()).toEqual([]);
    expect(db.select().from(dependencies).all()).toEqual([]);
    expect(db.select().from(savedFilters).all()).toEqual([]);
    expect(db.select().from(conditionalRules).all()).toEqual([]);

    expect(() => deleteSheet('missing', db)).toThrow(AppError);
    expect(() => deleteFolder('missing', db)).toThrow(AppError);
  });

  it('handles savedFilter and conditionalRule CRUD with validation', () => {
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.PROJECTSHEET_SEED_DEMO;
    const db = getDb();

    const demoId = getWorkspaceTree(db).folders[0]!.sheets[0]!.id;
    const primaryColId = loadBundle(demoId, db)!.viewConfig.primaryColId;

    const filter = createSavedFilter(
      demoId,
      {
        name: 'My Filter',
        definition: { search: 'spec', match: 'ALL', conditions: [], sort: [] },
      },
      db,
    );
    expect(listSavedFilters(demoId, db)).toHaveLength(2);
    const updatedFilter = updateSavedFilter(demoId, filter.id, { name: 'Spec Only' }, db);
    expect(updatedFilter.name).toBe('Spec Only');
    deleteSavedFilter(demoId, filter.id, db);
    expect(listSavedFilters(demoId, db)).toHaveLength(1);
    expect(() => deleteSavedFilter(demoId, filter.id, db)).toThrow(AppError);

    const rule = createConditionalRule(
      demoId,
      {
        condition: { columnId: primaryColId, operator: 'CONTAINS', value: 'Launch' },
        target: 'ROW',
        targetColumnId: null,
        style: { background: 'green', textColor: null, bold: true, strikethrough: false },
      },
      db,
    );
    expect(listConditionalRules(demoId, db)).toHaveLength(2);
    const updatedRule = updateConditionalRule(demoId, rule.id, { enabled: false }, db);
    expect(updatedRule.enabled).toBe(false);
    deleteConditionalRule(demoId, rule.id, db);
    expect(listConditionalRules(demoId, db)).toHaveLength(1);
    expect(() => deleteConditionalRule(demoId, rule.id, db)).toThrow(AppError);
  });
});
