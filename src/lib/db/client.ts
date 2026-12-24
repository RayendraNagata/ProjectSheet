import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';
import { seedIfEmpty } from './seed';

export type AppDb = BetterSQLite3Database<typeof schema>;

interface DbHandle {
  db: AppDb;
  sqlite: Database.Database;
  dbPath: string;
}

const globalForDb = globalThis as typeof globalThis & { __projectsheetDb?: DbHandle };

export function resolveDbPath(): string {
  return process.env.DATABASE_PATH ?? './data/smartsheet.db';
}

function ensureHandle(options?: { seed?: boolean }): DbHandle {
  const dbPath = resolveDbPath();
  const existing = globalForDb.__projectsheetDb;

  if (existing && existing.dbPath === dbPath && existing.sqlite.open) {
    return existing;
  }

  if (existing) {
    closeDb();
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(/*turbopackIgnore: true*/ dbPath)), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  try {
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('busy_timeout = 5000');

    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: path.resolve(process.cwd(), 'drizzle') });
    if (options?.seed !== false) {
      seedIfEmpty(db);
    }

    const handle: DbHandle = { db, sqlite, dbPath };
    globalForDb.__projectsheetDb = handle;
    return handle;
  } catch (err) {
    // Release file handle immediately so Windows does not leave the DB locked.
    if (sqlite.open) {
      sqlite.close();
    }
    throw err;
  }
}

export function getDb(options?: { seed?: boolean }): AppDb {
  return ensureHandle(options).db;
}

export function getSqlite(): Database.Database {
  return ensureHandle().sqlite;
}

export function closeDb(): void {
  const existing = globalForDb.__projectsheetDb;
  if (existing) {
    if (existing.sqlite.open) {
      existing.sqlite.close();
    }
    delete globalForDb.__projectsheetDb;
  }
}

export function getSchemaVersion(): number {
  const row = getSqlite().prepare('SELECT COUNT(*) AS count FROM "__drizzle_migrations"').get() as
    { count: number } | undefined;
  return row?.count ?? 0;
}
