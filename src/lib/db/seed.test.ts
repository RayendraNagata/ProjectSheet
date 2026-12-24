import { afterEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from './client';
import {
  conditionalRules,
  dependencies,
  folders,
  rows,
  savedFilters,
  sheets,
  workspaces,
} from './schema';
import { seedIfEmpty } from './seed';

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

describe('db seed (AC-WS-01)', () => {
  it('auto-seeds My Workspace -> Demo Projects with 3 sheets on fresh DB and stays idempotent', () => {
    process.env.DATABASE_PATH = ':memory:';
    delete process.env.PROJECTSHEET_SEED_DEMO;

    const db = getDb();

    const wsRows = db.select().from(workspaces).all();
    const folderRows = db.select().from(folders).all();
    const sheetRows = db.select().from(sheets).all();
    const filterRows = db.select().from(savedFilters).all();
    const ruleRows = db.select().from(conditionalRules).all();
    const rowCount = db.select().from(rows).all().length;
    const depCount = db.select().from(dependencies).all().length;

    expect(wsRows).toHaveLength(1);
    expect(wsRows[0]?.name).toBe('My Workspace');
    expect(folderRows).toHaveLength(1);
    expect(folderRows[0]?.name).toBe('Demo Projects');
    expect(sheetRows.map((s) => s.name)).toEqual([
      'Website Redesign — Project Plan',
      'Task Tracker',
      'Team Board',
    ]);
    expect(filterRows).toHaveLength(1);
    expect(ruleRows).toHaveLength(1);
    expect(rowCount).toBe(49); // 29 demo plan + 10 task tracker + 10 team board
    expect(depCount).toBeGreaterThan(15);

    // Second call must be a no-op
    expect(seedIfEmpty(db)).toBe(false);
    expect(db.select().from(workspaces).all()).toHaveLength(1);
    expect(db.select().from(sheets).all()).toHaveLength(3);
    expect(db.select().from(rows).all()).toHaveLength(rowCount);
  });

  it('honors PROJECTSHEET_SEED_DEMO=false and allows explicit force seeding', () => {
    process.env.DATABASE_PATH = ':memory:';
    process.env.PROJECTSHEET_SEED_DEMO = 'false';

    const db = getDb();
    expect(db.select().from(workspaces).all()).toHaveLength(0);
    expect(seedIfEmpty(db)).toBe(false);
    expect(db.select().from(workspaces).all()).toHaveLength(0);

    expect(seedIfEmpty(db, { force: true, referenceDate: '2027-01-06' })).toBe(true);
    expect(db.select().from(workspaces).all()).toHaveLength(1);
    expect(db.select().from(sheets).all()).toHaveLength(3);
  });
});
