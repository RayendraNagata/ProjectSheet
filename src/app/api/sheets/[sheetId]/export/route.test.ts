import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { afterEach, describe, expect, it } from 'vitest';
import type { ErrorEnvelope } from '@/lib/api/errors';
import { closeDb, getDb } from '@/lib/db/client';
import { getWorkspaceTree } from '@/lib/db/repositories/workspace-repo';
import { GET as exportGet } from './route';

const originalDbPath = process.env.DATABASE_PATH;
const originalSeedDemo = process.env.PROJECTSHEET_SEED_DEMO;

function setupSeededDemo(): string {
  process.env.DATABASE_PATH = ':memory:';
  delete process.env.PROJECTSHEET_SEED_DEMO;
  const db = getDb();
  return getWorkspaceTree(db).folders[0]!.sheets[0]!.id;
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

describe('GET /api/sheets/[sheetId]/export', () => {
  it('returns 200 CSV with proper headers and parseable content', async () => {
    const sheetId = setupSeededDemo();
    const res = await exportGet(
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/export?format=csv`),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-disposition')).toContain('.csv');

    const body = await res.text();
    const parsed = Papa.parse<string[]>(body, { skipEmptyLines: true });
    expect(parsed.errors).toEqual([]);
    expect(parsed.data).toHaveLength(30); // 1 header + 29 rows
  });

  it('returns 200 XLSX with proper headers and readable workbook', async () => {
    const sheetId = setupSeededDemo();
    const res = await exportGet(
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/export?format=xlsx`),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-disposition')).toContain('.xlsx');

    const ab = await res.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(ab);
    expect(wb.worksheets[0]?.rowCount).toBe(30);
  });

  it('returns 400 VALIDATION_ERROR for missing or invalid format', async () => {
    const sheetId = setupSeededDemo();

    const missingRes = await exportGet(
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/export`),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(missingRes.status).toBe(400);
    expect(((await missingRes.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    const invalidRes = await exportGet(
      new Request(`http://127.0.0.1/api/sheets/${sheetId}/export?format=pdf`),
      { params: Promise.resolve({ sheetId }) },
    );
    expect(invalidRes.status).toBe(400);
    expect(((await invalidRes.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 NOT_FOUND for unknown sheetId', async () => {
    setupSeededDemo();
    const res = await exportGet(
      new Request('http://127.0.0.1/api/sheets/missing/export?format=csv'),
      { params: Promise.resolve({ sheetId: 'missing' }) },
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorEnvelope).error.code).toBe('NOT_FOUND');
  });
});
