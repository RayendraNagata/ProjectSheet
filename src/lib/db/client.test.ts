import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GET as healthGet } from '@/app/api/health/route';
import { closeDb, getDb, getSchemaVersion, getSqlite } from '@/lib/db/client';

const EXPECTED_TABLES = [
  'columns',
  'conditional_rules',
  'dependencies',
  'folders',
  'rows',
  'saved_filters',
  'sheets',
  'view_configs',
  'workspaces',
];

const originalDbPath = process.env.DATABASE_PATH;
const tempDirs: string[] = [];

afterEach(() => {
  // Always close SQLite before deleting temp files on Windows to avoid EBUSY locks.
  closeDb();
  if (originalDbPath === undefined) {
    delete process.env.DATABASE_PATH;
  } else {
    process.env.DATABASE_PATH = originalDbPath;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('db client auto-migration', () => {
  it('migrates :memory: DB with all 9 tables, pragmas, FK and CHECK constraints', () => {
    process.env.DATABASE_PATH = ':memory:';
    getDb();
    const sqlite = getSqlite();

    const tables = (
      sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '__drizzle_migrations' ORDER BY name",
        )
        .all() as { name: string }[]
    ).map((r) => r.name);

    expect(tables).toEqual(EXPECTED_TABLES);
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(sqlite.pragma('busy_timeout', { simple: true })).toBe(5000);
    expect(getSchemaVersion()).toBe(1);

    const now = Date.now();
    // FK constraint: folder with missing workspace_id must fail
    expect(() => {
      sqlite
        .prepare(
          'INSERT INTO folders (id, workspace_id, name, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('f1', 'missing-ws', 'Folder', 'a0', now, now);
    }).toThrow(/FOREIGN KEY/);

    // CHECK constraint: sheets.due_soon_days outside 0..365 must fail
    sqlite
      .prepare('INSERT INTO workspaces (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('ws1', 'Workspace', now, now);
    expect(() => {
      sqlite
        .prepare(
          'INSERT INTO sheets (id, workspace_id, name, position, due_soon_days, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run('s1', 'ws1', 'Sheet', 'a0', 999, now, now);
    }).toThrow(/CHECK/);
  });

  it('creates missing parent directories and enables WAL mode for file-backed DB', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'projectsheet-db-'));
    tempDirs.push(tempDir);
    const dbFile = path.join(tempDir, 'nested', 'smartsheet.db');
    process.env.DATABASE_PATH = dbFile;

    getDb();
    const sqlite = getSqlite();

    expect(fs.existsSync(dbFile)).toBe(true);
    expect(sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(getSchemaVersion()).toBe(1);
  });

  it('GET /api/health returns ok and schemaVersion', async () => {
    process.env.DATABASE_PATH = ':memory:';
    const res = await healthGet();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, schemaVersion: 1 });
  });
});
