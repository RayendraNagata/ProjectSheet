import { closeDb, getDb, resolveDbPath } from '@/lib/db/client';
import { seedLargeSheet } from '@/lib/db/seed-large';
import { LARGE_SHEET_NAME } from '@/lib/templates/large-project';

const dbPath = resolveDbPath();

try {
  const db = getDb();
  const t0 = performance.now();
  const result = seedLargeSheet(db);
  const elapsedMs = performance.now() - t0;
  const action = result.replaced ? 'Replaced' : 'Seeded';
  console.log(
    `${action} "${LARGE_SHEET_NAME}" (${result.sheetId}) in ${dbPath}: ${result.rows} rows, ${result.columns} columns, ${result.dependencies} dependencies (${elapsedMs.toFixed(1)} ms).`,
  );
} finally {
  closeDb();
}
