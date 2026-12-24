import fs from 'node:fs';
import { closeDb, getDb, getSchemaVersion, resolveDbPath } from '@/lib/db/client';

const dbPath = resolveDbPath();

try {
  closeDb();
  if (dbPath !== ':memory:') {
    for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
      fs.rmSync(file, { force: true });
    }
  }
  getDb();
  const schemaVersion = getSchemaVersion();
  const seedMsg =
    process.env.PROJECTSHEET_SEED_DEMO === 'false'
      ? 'demo seeding disabled via PROJECTSHEET_SEED_DEMO=false'
      : 'demo workspace seeded';
  console.log(`Reset ${dbPath} (migrations: ${schemaVersion}, ${seedMsg}).`);
} finally {
  closeDb();
}
