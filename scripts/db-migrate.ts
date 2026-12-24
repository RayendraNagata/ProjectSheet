import { closeDb, getDb, getSchemaVersion, resolveDbPath } from '@/lib/db/client';

try {
  getDb();
  const schemaVersion = getSchemaVersion();
  console.log(`Migrated ${resolveDbPath()} (applied migrations: ${schemaVersion}).`);
} finally {
  closeDb();
}
