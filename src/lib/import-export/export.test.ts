import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { describe, expect, it } from 'vitest';
import type { Column, Row, SheetDocument } from '@/lib/sheet/types';
import { buildDemoProjectBundle } from '@/lib/templates/demo-project';
import { exportSheetToCsv } from './csv';
import {
  buildExportContentDisposition,
  sanitizeExportFilename,
  sanitizeFormulaString,
} from './export-model';
import { exportSheetToXlsx } from './xlsx';

function makeDemo(): SheetDocument {
  return buildDemoProjectBundle({
    workspaceId: 'ws-1',
    folderId: 'folder-1',
    position: 'a0',
    referenceDate: '2026-12-24',
    now: 1_700_000_000_000,
  });
}

function makeCustomDoc(
  columns: Column[],
  rows: Row[],
  overrides?: { name?: string; primaryColId?: string },
): SheetDocument {
  const sheetId = 'sheet-custom';
  const now = 1_700_000_000_000;
  return {
    sheet: {
      id: sheetId,
      workspaceId: 'ws-1',
      folderId: null,
      name: overrides?.name ?? 'Custom Export',
      position: 'a0',
      version: 0,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: false,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: 2,
      createdAt: now,
      updatedAt: now,
    },
    viewConfig: {
      sheetId,
      primaryColId: overrides?.primaryColId ?? columns[0]!.id,
      startDateColId: null,
      endDateColId: null,
      durationColId: null,
      percentCompleteColId: null,
      predecessorColId: null,
      statusColId: null,
      kanbanGroupByColId: null,
      doneOptionIds: [],
      statusNotStartedOptionId: null,
      statusInProgressOptionId: null,
      statusDoneOptionId: null,
      activeView: 'GRID',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 640,
      activeSavedFilterId: null,
      updatedAt: now,
    },
    columns,
    rows,
    dependencies: [],
  };
}

describe('import-export CSV & XLSX', () => {
  it('AC-IO-01: exports the demo project as parseable CSV with primary-first columns, hidden columns, hierarchy levels, and predecessor text', () => {
    const doc = makeDemo();
    // Hide Priority and move it ahead of primary to verify primary stays first & hidden columns remain exported.
    const priorityCol = doc.columns.find((c) => c.name === 'Priority')!;
    const modifiedDoc: SheetDocument = {
      ...doc,
      columns: doc.columns.map((c) =>
        c.id === priorityCol.id ? { ...c, hidden: true, position: '00' } : c,
      ),
    };

    const csv = exportSheetToCsv(modifiedDoc);
    expect(csv.startsWith('\uFEFF')).toBe(false);

    const parsed = Papa.parse<string[]>(csv, { skipEmptyLines: true });
    expect(parsed.errors).toEqual([]);
    const [headers, ...dataRows] = parsed.data;
    expect(headers).toBeDefined();
    expect(headers![0]).toBe('Task Name');
    expect(headers).toContain('Priority');
    expect(headers!.slice(-3)).toEqual(['Outline Level', 'Notes', 'Links']);
    expect(dataRows).toHaveLength(29);

    const outlineIdx = headers!.indexOf('Outline Level');
    const predIdx = headers!.indexOf('Predecessors');
    const notesIdx = headers!.indexOf('Notes');
    const linksIdx = headers!.indexOf('Links');
    const startIdx = headers!.indexOf('Start Date');

    // First row is section "1. Analysis" (depth 0 => Outline Level 1).
    expect(dataRows[0]![0]).toBe('1. Analysis');
    expect(dataRows[0]![outlineIdx]).toBe('1');

    // Second row is "Requirement Gathering" (depth 1 => Outline Level 2) with ISO date, notes, and links.
    expect(dataRows[1]![0]).toBe('Requirement Gathering');
    expect(dataRows[1]![outlineIdx]).toBe('2');
    expect(dataRows[1]![startIdx]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(dataRows[1]![notesIdx]).toContain('## Scope');
    expect(dataRows[1]![linksIdx]).toBe('https://docs.example.com/redesign-brief');

    // Fifth row is "Functional Spec" (depth 2 => Outline Level 3) with predecessor text.
    expect(dataRows[4]![0]).toBe('Functional Spec');
    expect(dataRows[4]![outlineIdx]).toBe('3');
    expect(dataRows[4]![predIdx]).toBe('3FS');

    // Demo includes +2d lag and -1d lead dependencies.
    const predValues = dataRows.map((r) => r[predIdx] ?? '');
    expect(predValues.some((v) => v.includes('+2d'))).toBe(true);
    expect(predValues.some((v) => v.includes('-1d'))).toBe(true);
  });

  it('AC-IO-01: exports the demo project as XLSX with outline levels, indent, frozen panes, real dates, and numeric formats', async () => {
    const doc = makeDemo();
    const bytes = await exportSheetToXlsx(doc);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

    const ws = workbook.worksheets[0]!;
    expect(ws).toBeDefined();
    expect(ws.views[0]).toMatchObject({ state: 'frozen', xSplit: 1, ySplit: 1 });
    expect(ws.properties.outlineProperties?.summaryBelow).toBe(false);

    // Header row bold.
    const headerRow = ws.getRow(1);
    expect(headerRow.font?.bold).toBe(true);
    const headers: string[] = [];
    for (let c = 1; c <= ws.columnCount; c++) {
      headers.push(String(headerRow.getCell(c).value ?? ''));
    }
    expect(headers[0]).toBe('Task Name');
    expect(headers.slice(-3)).toEqual(['Outline Level', 'Notes', 'Links']);

    // Column widths within [10, 60].
    for (let c = 1; c <= ws.columnCount; c++) {
      const w = ws.getColumn(c).width;
      expect(typeof w).toBe('number');
      expect(w!).toBeGreaterThanOrEqual(10);
      expect(w!).toBeLessThanOrEqual(60);
    }

    const startColIdx = headers.indexOf('Start Date') + 1;
    const durColIdx = headers.indexOf('Duration') + 1;
    const pctColIdx = headers.indexOf('% Complete') + 1;
    const predColIdx = headers.indexOf('Predecessors') + 1;
    const outlineColIdx = headers.indexOf('Outline Level') + 1;

    // Row 2 = "1. Analysis" (parent, depth 0; OOXML omits default indent="0").
    const r2 = ws.getRow(2);
    expect(r2.outlineLevel).toBe(0);
    expect(r2.getCell(1).alignment?.indent ?? 0).toBe(0);
    expect(r2.getCell(1).font?.bold).toBe(true);
    expect(r2.getCell(outlineColIdx).value).toBe(1);

    // Row 3 = "Requirement Gathering" (leaf, depth 1, 100%, real UTC Date).
    const r3 = ws.getRow(3);
    expect(r3.outlineLevel).toBe(1);
    expect(r3.getCell(1).alignment?.indent).toBe(1);
    expect(r3.getCell(outlineColIdx).value).toBe(2);
    expect(r3.getCell(startColIdx).value).toBeInstanceOf(Date);
    expect(r3.getCell(startColIdx).numFmt).toBe('yyyy-mm-dd');
    expect(r3.getCell(durColIdx).value).toBe(3);
    expect(r3.getCell(durColIdx).numFmt).toBe('0"d"');
    expect(r3.getCell(pctColIdx).value).toBe(1);
    expect(r3.getCell(pctColIdx).numFmt).toBe('0%');

    // Row 6 = "Functional Spec" (depth 2, predecessor "3FS").
    const r6 = ws.getRow(6);
    expect(r6.outlineLevel).toBe(2);
    expect(r6.getCell(1).alignment?.indent).toBe(2);
    expect(r6.getCell(outlineColIdx).value).toBe(3);
    expect(r6.getCell(predColIdx).value).toBe('3FS');
  });

  it('mitigates CSV/XLSX formula injection (=, +, -, @, tab, CR) while keeping negative numbers numeric', async () => {
    const now = 1_700_000_000_000;
    const sheetId = 'sheet-custom';
    const cols: Column[] = [
      { id: 'c-name', sheetId, name: '=Header', type: 'TEXT', config: {}, position: 'a0', width: 200, hidden: false, createdAt: now, updatedAt: now },
      { id: 'c-plain', sheetId, name: 'Plain', type: 'NUMBER', config: { format: 'PLAIN', decimals: 2, currencyCode: 'USD' }, position: 'a1', width: 120, hidden: false, createdAt: now, updatedAt: now },
      { id: 'c-pct', sheetId, name: 'Margin', type: 'NUMBER', config: { format: 'PERCENT', decimals: 1, currencyCode: 'USD' }, position: 'a2', width: 120, hidden: false, createdAt: now, updatedAt: now },
      { id: 'c-cur', sheetId, name: 'Budget', type: 'NUMBER', config: { format: 'CURRENCY', decimals: 2, currencyCode: 'EUR' }, position: 'a3', width: 120, hidden: false, createdAt: now, updatedAt: now },
      { id: 'c-chk', sheetId, name: 'Done', type: 'CHECKBOX', config: {}, position: 'a4', width: 80, hidden: false, createdAt: now, updatedAt: now },
      { id: 'c-sel', sheetId, name: 'Tag', type: 'SINGLE_SELECT', config: { options: [{ id: 'opt-1', label: '@danger', color: 'red' }] }, position: 'a5', width: 120, hidden: false, createdAt: now, updatedAt: now },
    ];
    const rows: Row[] = [
      {
        id: 'r1',
        sheetId,
        parentId: null,
        position: 'a0',
        cells: {
          'c-name': '=SUM(A1)',
          'c-plain': -42.5,
          'c-pct': 12.5,
          'c-cur': 100.25,
          'c-chk': true,
          'c-sel': 'opt-1',
        },
        notes: '+1+1',
        links: [{ id: 'l1', url: 'https://example.com', label: 'ok' }],
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'r2',
        sheetId,
        parentId: null,
        position: 'a1',
        cells: { 'c-name': '-2+3' },
        notes: '\ttabbed',
        links: [],
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'r3',
        sheetId,
        parentId: null,
        position: 'a2',
        cells: { 'c-name': '\rcr' },
        notes: '@cmd',
        links: [],
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const doc = makeCustomDoc(cols, rows);

    // Helper checks
    expect(sanitizeFormulaString('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(sanitizeFormulaString('+1')).toBe("'+1");
    expect(sanitizeFormulaString('-1')).toBe("'-1");
    expect(sanitizeFormulaString('@SUM')).toBe("'@SUM");
    expect(sanitizeFormulaString('\tcmd')).toBe("'\tcmd");
    expect(sanitizeFormulaString('\rcmd')).toBe("'\rcmd");
    expect(sanitizeFormulaString('safe text')).toBe('safe text');

    // CSV verification
    const csv = exportSheetToCsv(doc);
    const parsed = Papa.parse<string[]>(csv, { skipEmptyLines: false });
    const [headers, row1, row2, row3] = parsed.data;
    expect(headers![0]).toBe("'=Header");
    expect(row1![0]).toBe("'=SUM(A1)");
    expect(row1![1]).toBe('-42.50');
    expect(row1![5]).toBe("'@danger");
    expect(row1![7]).toBe("'+1+1");
    expect(row2![0]).toBe("'-2+3");
    expect(row2![7]).toBe("'\ttabbed");
    expect(row3![0]).toBe("'\rcr");
    expect(row3![7]).toBe("'@cmd");

    // XLSX verification
    const bytes = await exportSheetToXlsx(doc);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const ws = wb.worksheets[0]!;
    expect(ws.getRow(1).getCell(1).value).toBe("'=Header");
    expect(ws.getRow(2).getCell(1).value).toBe("'=SUM(A1)");
    expect(ws.getRow(2).getCell(2).value).toBe(-42.5);
    expect(ws.getRow(2).getCell(2).numFmt).toBe('#,##0.00');
    expect(ws.getRow(2).getCell(3).value).toBe(0.125);
    expect(ws.getRow(2).getCell(3).numFmt).toBe('0.0%');
    expect(ws.getRow(2).getCell(4).value).toBe(100.25);
    expect(ws.getRow(2).getCell(4).numFmt).toBe('[$EUR] #,##0.00');
    expect(ws.getRow(2).getCell(5).value).toBe(true);
    expect(ws.getRow(2).getCell(6).value).toBe("'@danger");
    expect(ws.getRow(2).getCell(8).value).toBe("'+1+1");
  });

  it('prevents column key collisions when user columns are named Notes, Links, or Outline Level', async () => {
    const now = 1_700_000_000_000;
    const sheetId = 'sheet-custom';
    const cols: Column[] = [
      { id: 'c1', sheetId, name: 'Task', type: 'TEXT', config: {}, position: 'a0', width: 160, hidden: false, createdAt: now, updatedAt: now },
      { id: 'c2', sheetId, name: 'Outline Level', type: 'TEXT', config: {}, position: 'a1', width: 120, hidden: false, createdAt: now, updatedAt: now },
      { id: 'c3', sheetId, name: 'Notes', type: 'TEXT', config: {}, position: 'a2', width: 120, hidden: false, createdAt: now, updatedAt: now },
      { id: 'c4', sheetId, name: 'Links', type: 'TEXT', config: {}, position: 'a3', width: 120, hidden: false, createdAt: now, updatedAt: now },
    ];
    const rows: Row[] = [
      {
        id: 'r1',
        sheetId,
        parentId: null,
        position: 'a0',
        cells: {
          c1: 'Alpha',
          c2: 'User outline text',
          c3: 'User notes cell',
          c4: 'User links cell',
        },
        notes: 'Row metadata note',
        links: [{ id: 'l1', url: 'https://meta.example.com', label: 'Meta' }],
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const doc = makeCustomDoc(cols, rows);
    const bytes = await exportSheetToXlsx(doc);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const ws = wb.worksheets[0]!;
    const r2 = ws.getRow(2);

    expect(ws.columnCount).toBe(7);
    expect(r2.getCell(1).value).toBe('Alpha');
    expect(r2.getCell(2).value).toBe('User outline text');
    expect(r2.getCell(3).value).toBe('User notes cell');
    expect(r2.getCell(4).value).toBe('User links cell');
    expect(r2.getCell(5).value).toBe(1);
    expect(r2.getCell(6).value).toBe('Row metadata note');
    expect(r2.getCell(7).value).toBe('https://meta.example.com');
  });

  it('clamps XLSX outlineLevel to 7 on deep hierarchies while preserving exact Outline Level value', async () => {
    const now = 1_700_000_000_000;
    const sheetId = 'sheet-custom';
    const cols: Column[] = [
      { id: 'c1', sheetId, name: 'Task', type: 'TEXT', config: {}, position: 'a0', width: 200, hidden: false, createdAt: now, updatedAt: now },
    ];
    const rows: Row[] = [];
    for (let i = 0; i < 10; i++) {
      rows.push({
        id: `r${i}`,
        sheetId,
        parentId: i === 0 ? null : `r${i - 1}`,
        position: 'a0',
        cells: { c1: `Level ${i}` },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      });
    }
    const doc = makeCustomDoc(cols, rows);
    const bytes = await exportSheetToXlsx(doc);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const ws = wb.worksheets[0]!;

    // Last row is depth 9 => Excel outlineLevel capped at 7, Outline Level column = 10.
    const lastRow = ws.getRow(11);
    expect(lastRow.outlineLevel).toBe(7);
    expect(lastRow.getCell(2).value).toBe(10);
  });

  it('sanitizes filenames and Content-Disposition headers safely', () => {
    expect(sanitizeExportFilename('Q1/Q2: Plan*?"<>|')).toBe('Q1 Q2 Plan');
    expect(sanitizeExportFilename('   ...   ')).toBe('sheet');
    const header = buildExportContentDisposition('Website Redesign — Plan', 'xlsx');
    expect(header).toContain('attachment; filename="Website Redesign - Plan.xlsx"');
    expect(header).toContain("filename*=UTF-8''Website%20Redesign%20%E2%80%94%20Plan.xlsx");
  });
});
