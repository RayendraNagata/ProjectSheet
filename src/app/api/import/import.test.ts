import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import type { ErrorEnvelope } from '@/lib/api/errors';
import { closeDb, getDb } from '@/lib/db/client';
import { loadSheetDocument } from '@/lib/db/repositories/sheet-repo';
import { getWorkspaceTree } from '@/lib/db/repositories/workspace-repo';
import { exportSheetToXlsx } from '@/lib/import-export/xlsx';
import { buildTree } from '@/engine';
import { formatCellValue } from '@/lib/sheet/cell-values';
import { toEngineInput } from '@/lib/sheet/engine-adapter';
import {
  IMPORT_MAX_FILE_BYTES,
  buildInitialImportDraft,
  type ImportCommitResponse,
  type ParsedTable,
} from '@/lib/sheet/import-helpers';
import type { Column, Id, Row, SheetDocument } from '@/lib/sheet/types';
import { POST as commitPost } from './commit/route';
import { POST as parsePost } from './parse/route';

const originalDbPath = process.env.DATABASE_PATH;
const originalSeedDemo = process.env.PROJECTSHEET_SEED_DEMO;

function setupSeededDemo(): { sheetId: Id; folderId: Id } {
  process.env.DATABASE_PATH = ':memory:';
  delete process.env.PROJECTSHEET_SEED_DEMO;
  const db = getDb();
  const folder = getWorkspaceTree(db).folders[0]!;
  return { sheetId: folder.sheets[0]!.id, folderId: folder.id };
}

function makeFormDataRequest(file: File): Request {
  const formData = new FormData();
  formData.append('file', file);
  return new Request('http://127.0.0.1/api/import/parse', {
    method: 'POST',
    body: formData,
  });
}

function makeCommitRequest(body: unknown): Request {
  return new Request('http://127.0.0.1/api/import/commit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

interface SnapshotRow {
  taskName: string;
  parentTaskName: string | null;
  depth: number;
  status: string;
  assignedTo: string;
  startDate: string;
  endDate: string;
  duration: number | null;
  percentComplete: number | null;
  priority: string;
  notes: string;
  links: string[];
}

function snapshotDocument(doc: SheetDocument): {
  rows: SnapshotRow[];
  deps: string[];
  colSummary: string[];
} {
  const tree = buildTree(toEngineInput(doc).rows);
  if (!tree.ok) {
    throw new Error(`Tree build failed: ${tree.error.message}`);
  }
  const colByName = new Map<string, Column>();
  for (const col of doc.columns) {
    colByName.set(col.name, col);
  }
  const primaryCol = colByName.get('Task Name')!;
  const statusCol = colByName.get('Status')!;
  const assignedCol = colByName.get('Assigned To')!;
  const startCol = colByName.get('Start Date')!;
  const endCol = colByName.get('End Date')!;
  const durCol = colByName.get('Duration')!;
  const pctCol = colByName.get('% Complete')!;
  const prioCol = colByName.get('Priority')!;

  const rowById = new Map<Id, Row>();
  for (const row of doc.rows) {
    rowById.set(row.id, row);
  }
  const nameOf = (id: Id | null): string | null => {
    if (id === null) return null;
    const val = rowById.get(id)?.cells[primaryCol.id];
    return typeof val === 'string' ? val : null;
  };

  const rows: SnapshotRow[] = tree.value.order.map((rowId) => {
    const row = rowById.get(rowId)!;
    const dur = row.cells[durCol.id];
    const pct = row.cells[pctCol.id];
    return {
      taskName: nameOf(row.id) ?? '',
      parentTaskName: nameOf(row.parentId),
      depth: tree.value.depth.get(row.id) ?? 0,
      status: formatCellValue(row.cells[statusCol.id], statusCol),
      assignedTo: formatCellValue(row.cells[assignedCol.id], assignedCol),
      startDate: formatCellValue(row.cells[startCol.id], startCol),
      endDate: formatCellValue(row.cells[endCol.id], endCol),
      duration: typeof dur === 'number' ? dur : null,
      percentComplete: typeof pct === 'number' ? pct : null,
      priority: formatCellValue(row.cells[prioCol.id], prioCol),
      notes: row.notes,
      links: row.links.map((l) => l.url),
    };
  });

  const deps = doc.dependencies
    .map((d) => `${nameOf(d.predecessorRowId)}->${nameOf(d.successorRowId)}:${d.lagDays}`)
    .sort();

  const colSummary = [...doc.columns]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((c) => `${c.name}:${c.type}`);

  return { rows, deps, colSummary };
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

describe('POST /api/import/parse & POST /api/import/commit', () => {
  it('AC-IO-02: round-trips the seeded demo project through XLSX export -> parse -> commit with full fidelity', async () => {
    const { sheetId: originalSheetId, folderId } = setupSeededDemo();
    const originalDoc = loadSheetDocument(originalSheetId)!;
    expect(originalDoc).not.toBeNull();

    const xlsxBytes = await exportSheetToXlsx(originalDoc);
    const file = new File([xlsxBytes], 'Website Redesign — Project Plan.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const parseRes = await parsePost(makeFormDataRequest(file));
    expect(parseRes.status).toBe(200);
    const parsed = (await parseRes.json()) as ParsedTable;

    expect(parsed.headers).toHaveLength(12);
    expect(parsed.headers[0]).toBe('Task Name');
    expect(parsed.headers.slice(-3)).toEqual(['Outline Level', 'Notes', 'Links']);
    expect(parsed.rows).toHaveLength(29);
    expect(parsed.outlineLevels).not.toBeNull();
    expect(parsed.detectedOutlineColIndex).toBe(9);
    expect(parsed.suggestedTypes.slice(0, 9)).toEqual([
      'TEXT',
      'SINGLE_SELECT',
      'TEXT',
      'DATE',
      'DATE',
      'DURATION',
      'PREDECESSOR',
      'PROGRESS',
      'SINGLE_SELECT',
    ]);
    expect(parsed.suggestedRoles).toEqual([
      'PRIMARY',
      'STATUS',
      'NONE',
      'START_DATE',
      'END_DATE',
      'DURATION',
      'PREDECESSOR',
      'PERCENT_COMPLETE',
      'NONE',
      'NONE',
      'NOTES',
      'LINKS',
    ]);

    // 1) Commit using detected Outline Level column
    const draft = buildInitialImportDraft(parsed, folderId);
    const commitRes = await commitPost(makeCommitRequest(draft));
    expect(commitRes.status).toBe(201);
    const committed = (await commitRes.json()) as ImportCommitResponse;
    expect(committed.warnings.filter((w) => w.code === 'VALUES_DROPPED')).toEqual([]);

    const importedDoc = loadSheetDocument(committed.sheetId)!;
    expect(importedDoc).not.toBeNull();
    expect(importedDoc.viewConfig.activeView).toBe('GANTT');

    const origSnap = snapshotDocument(originalDoc);
    const impSnap = snapshotDocument(importedDoc);

    expect(impSnap.colSummary).toEqual(origSnap.colSummary);
    expect(impSnap.rows).toHaveLength(origSnap.rows.length);
    expect(impSnap.rows).toEqual(origSnap.rows);
    expect(impSnap.deps).toEqual(origSnap.deps);

    // Explicit milestone duration === 0 verification
    const milestones = impSnap.rows.filter((r) => r.duration === 0);
    expect(milestones.map((m) => m.taskName)).toEqual([
      'Analysis Sign-off',
      'Design Review',
      'Go-Live',
    ]);

    // 2) Also verify XLSX_OUTLINE mode yields identical tree structure & dependencies
    const outlineDraft = {
      ...draft,
      name: 'Roundtrip Outline Mode',
      hierarchy: { mode: 'XLSX_OUTLINE' as const, outlineLevels: parsed.outlineLevels! },
    };
    const commitRes2 = await commitPost(makeCommitRequest(outlineDraft));
    expect(commitRes2.status).toBe(201);
    const committed2 = (await commitRes2.json()) as ImportCommitResponse;
    const importedDoc2 = loadSheetDocument(committed2.sheetId)!;
    const impSnap2 = snapshotDocument(importedDoc2);

    expect(impSnap2.rows.map((r) => ({ n: r.taskName, p: r.parentTaskName, d: r.depth }))).toEqual(
      origSnap.rows.map((r) => ({ n: r.taskName, p: r.parentTaskName, d: r.depth })),
    );
    expect(impSnap2.deps).toEqual(origSnap.deps);
  });

  it('imports CSV preserving interior empty rows, unescaping formulas, dropping invalid values/lags, and setting GRID view', async () => {
    setupSeededDemo();
    const csv = [
      'Task,Budget,Due Date,Site,Predecessors,Links',
      "'=SUM(A1),100,2026-06-01,https://example.com,,https://a.example.com",
      ',,,,,', // interior empty row (display row 2) MUST stay so row 3 refs resolve correctly
      'Task Three,not-a-num,03/04/2026,javascript:alert(1),"1FS, 1FS+5000d, 99FS, 3FS",not-a-url',
    ].join('\r\n');

    const file = new File([csv], 'tasks.csv', { type: 'text/csv' });
    const parseRes = await parsePost(makeFormDataRequest(file));
    expect(parseRes.status).toBe(200);
    const parsed = (await parseRes.json()) as ParsedTable;
    expect(parsed.rows).toHaveLength(3); // interior empty row preserved
    expect(parsed.rows[0]![0]).toBe('=SUM(A1)');

    const commitRes = await commitPost(
      makeCommitRequest({
        name: 'CSV Import Test',
        folderId: null,
        columns: [
          { sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'PRIMARY' },
          { sourceIndex: 1, include: true, name: 'Budget', type: 'NUMBER', role: 'NONE' },
          { sourceIndex: 2, include: true, name: 'Due Date', type: 'DATE', role: 'END_DATE' },
          { sourceIndex: 3, include: true, name: 'Site', type: 'URL', role: 'NONE' },
          { sourceIndex: 4, include: true, name: 'Predecessors', type: 'PREDECESSOR', role: 'PREDECESSOR' },
          { sourceIndex: 5, include: true, name: 'Links', type: 'URL', role: 'LINKS' },
        ],
        rows: parsed.rows,
        hierarchy: { mode: 'NONE' },
      }),
    );
    expect(commitRes.status).toBe(201);
    const committed = (await commitRes.json()) as ImportCommitResponse;
    const dropped = committed.warnings.filter((w) => w.code === 'VALUES_DROPPED');
    expect(dropped.reduce((sum, w) => sum + (w.count ?? 0), 0)).toBe(7);
    // 1 bad number + 1 ambiguous date + 1 javascript: URL + 3 bad pred refs (5000d, 99FS, self 3FS) + 1 bad link = 7

    const doc = loadSheetDocument(committed.sheetId)!;
    expect(doc.viewConfig.activeView).toBe('GRID'); // only End Date mapped, no Start Date
    expect(doc.rows).toHaveLength(3);
    const taskColId = doc.columns.find((c) => c.name === 'Task')!.id;
    expect(doc.rows.some((r) => r.cells[taskColId] === '=SUM(A1)')).toBe(true);
    expect(doc.dependencies).toHaveLength(1);
    expect(doc.dependencies[0]!.lagDays).toBe(0);
  });

  it('handles XLSX percent cells, milestone 0d, formulas, rich text, and jumping outline levels', async () => {
    setupSeededDemo();
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(['Task', 'Progress', 'Duration', 'Score']);
    const r2 = ws.addRow([
      { richText: [{ text: 'Phase ' }, { text: 'One' }] },
      0.5,
      3,
      { formula: '1+2', result: 3 },
    ]);
    r2.getCell(2).numFmt = '0%';
    r2.getCell(3).numFmt = '0"d"';
    r2.outlineLevel = 0;

    const r3 = ws.addRow(['Milestone Zero', 0, 0, 10]);
    r3.getCell(2).numFmt = '0%';
    r3.getCell(3).numFmt = '0"d"';
    r3.outlineLevel = 3; // jump from 0 -> 3, clamped to depth 1

    const buf = await wb.xlsx.writeBuffer();
    const u8 = new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
    const file = new File([u8], 'edge-cases.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const parseRes = await parsePost(makeFormDataRequest(file));
    expect(parseRes.status).toBe(200);
    const parsed = (await parseRes.json()) as ParsedTable;

    expect(parsed.rows[0]).toEqual(['Phase One', '50%', '3d', '3']);
    expect(parsed.rows[1]).toEqual(['Milestone Zero', '0%', '0d', '10']);
    expect(parsed.outlineLevels).toEqual([0, 3]);

    const commitRes = await commitPost(
      makeCommitRequest({
        name: 'Edge XLSX',
        folderId: null,
        columns: [
          { sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'PRIMARY' },
          { sourceIndex: 1, include: true, name: 'Progress', type: 'PROGRESS', role: 'PERCENT_COMPLETE' },
          { sourceIndex: 2, include: true, name: 'Duration', type: 'DURATION', role: 'DURATION' },
          { sourceIndex: 3, include: true, name: 'Score', type: 'NUMBER', role: 'NONE' },
        ],
        rows: parsed.rows,
        hierarchy: { mode: 'XLSX_OUTLINE', outlineLevels: parsed.outlineLevels! },
      }),
    );
    expect(commitRes.status).toBe(201);
    const committed = (await commitRes.json()) as ImportCommitResponse;
    const doc = loadSheetDocument(committed.sheetId)!;
    const durColId = doc.columns.find((c) => c.name === 'Duration')!.id;
    const pctColId = doc.columns.find((c) => c.name === 'Progress')!.id;
    const taskColId = doc.columns.find((c) => c.name === 'Task')!.id;

    const parent = doc.rows.find((r) => r.cells[taskColId] === 'Phase One')!;
    const child = doc.rows.find((r) => r.cells[taskColId] === 'Milestone Zero')!;
    expect(child.parentId).toBe(parent.id);
    expect(child.cells[durColId]).toBe(0);
    expect(child.cells[pctColId]).toBe(0);
  });

  it('rejects oversize uploads with 413 PAYLOAD_TOO_LARGE', async () => {
    setupSeededDemo();
    const oversized = new Uint8Array(IMPORT_MAX_FILE_BYTES + 1);
    oversized[0] = 65; // 'A'
    const file = new File([oversized], 'huge.csv', { type: 'text/csv' });

    const res = await parsePost(makeFormDataRequest(file));
    expect(res.status).toBe(413);
    expect(((await res.json()) as ErrorEnvelope).error.code).toBe('PAYLOAD_TOO_LARGE');

    // Also verify Content-Length fast-fail path
    const headerRes = await parsePost(
      new Request('http://127.0.0.1/api/import/parse', {
        method: 'POST',
        headers: { 'content-length': String(IMPORT_MAX_FILE_BYTES + 1024 * 1024) },
      }),
    );
    expect(headerRes.status).toBe(413);
    expect(((await headerRes.json()) as ErrorEnvelope).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects invalid, empty, corrupt, unsupported, and overflow files with 422 IMPORT_PARSE_FAILED', async () => {
    setupSeededDemo();

    const emptyRes = await parsePost(makeFormDataRequest(new File([], 'empty.csv', { type: 'text/csv' })));
    expect(emptyRes.status).toBe(422);
    expect(((await emptyRes.json()) as ErrorEnvelope).error.code).toBe('IMPORT_PARSE_FAILED');

    const badExtRes = await parsePost(
      makeFormDataRequest(new File(['hello'], 'notes.txt', { type: 'text/plain' })),
    );
    expect(badExtRes.status).toBe(422);
    expect(((await badExtRes.json()) as ErrorEnvelope).error.code).toBe('IMPORT_PARSE_FAILED');

    const corruptXlsxRes = await parsePost(
      makeFormDataRequest(
        new File([new Uint8Array([1, 2, 3, 4])], 'bad.xlsx', {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      ),
    );
    expect(corruptXlsxRes.status).toBe(422);
    expect(((await corruptXlsxRes.json()) as ErrorEnvelope).error.code).toBe('IMPORT_PARSE_FAILED');

    const tooManyRowsCsv = ['Task', ...Array.from({ length: 5001 }, (_, i) => `R${i}`)].join('\n');
    const rowOverflowRes = await parsePost(
      makeFormDataRequest(new File([tooManyRowsCsv], 'many-rows.csv', { type: 'text/csv' })),
    );
    expect(rowOverflowRes.status).toBe(422);
    expect(((await rowOverflowRes.json()) as ErrorEnvelope).error.code).toBe('IMPORT_PARSE_FAILED');

    const tooManyColsCsv = Array.from({ length: 101 }, (_, i) => `C${i}`).join(',') + '\n' + 'x';
    const colOverflowRes = await parsePost(
      makeFormDataRequest(new File([tooManyColsCsv], 'many-cols.csv', { type: 'text/csv' })),
    );
    expect(colOverflowRes.status).toBe(422);
    expect(((await colOverflowRes.json()) as ErrorEnvelope).error.code).toBe('IMPORT_PARSE_FAILED');

    const missingFileRes = await parsePost(
      new Request('http://127.0.0.1/api/import/parse', { method: 'POST', body: new FormData() }),
    );
    expect(missingFileRes.status).toBe(400);
    expect(((await missingFileRes.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400/404/422 on invalid commit requests', async () => {
    setupSeededDemo();

    const badJsonRes = await commitPost(makeCommitRequest({ name: '', folderId: null }));
    expect(badJsonRes.status).toBe(400);
    expect(((await badJsonRes.json()) as ErrorEnvelope).error.code).toBe('VALIDATION_ERROR');

    const unknownFolderRes = await commitPost(
      makeCommitRequest({
        name: 'Orphan',
        folderId: '00000000-0000-0000-0000-000000000000',
        columns: [{ sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'PRIMARY' }],
        rows: [['A']],
        hierarchy: { mode: 'NONE' },
      }),
    );
    expect(unknownFolderRes.status).toBe(404);
    expect(((await unknownFolderRes.json()) as ErrorEnvelope).error.code).toBe('NOT_FOUND');

    const dupColsRes = await commitPost(
      makeCommitRequest({
        name: 'Dupes',
        folderId: null,
        columns: [
          { sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'PRIMARY' },
          { sourceIndex: 1, include: true, name: 'task', type: 'TEXT', role: 'NONE' },
        ],
        rows: [['A', 'B']],
        hierarchy: { mode: 'NONE' },
      }),
    );
    expect(dupColsRes.status).toBe(422);
    expect(((await dupColsRes.json()) as ErrorEnvelope).error.code).toBe('DUPLICATE_COLUMN_NAME');

    const noPrimaryRes = await commitPost(
      makeCommitRequest({
        name: 'NoPrimary',
        folderId: null,
        columns: [{ sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'NONE' }],
        rows: [['A']],
        hierarchy: { mode: 'NONE' },
      }),
    );
    expect(noPrimaryRes.status).toBe(422);
    expect(((await noPrimaryRes.json()) as ErrorEnvelope).error.code).toBe(
      'PRIMARY_COLUMN_REQUIRED',
    );
  });
});
