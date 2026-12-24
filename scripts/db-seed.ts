import { closeDb, getDb, resolveDbPath } from '@/lib/db/client';
import { seedIfEmpty } from '@/lib/db/seed';

const dbPath = resolveDbPath();

try {
  // Skip auto-seed inside getDb() so the CLI reports accurately whether this run inserted demo data.
  const db = getDb({ seed: false });
  const seeded = seedIfEmpty(db, { force: true });
  console.log(
    seeded
      ? `Seeded demo workspace into ${dbPath}.`
      : `Skipped seeding ${dbPath} (workspace already exists).`,
  );
} finally {
  closeDb();
}
