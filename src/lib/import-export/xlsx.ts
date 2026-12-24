import 'server-only';
import ExcelJS from 'exceljs';
import { isValidIsoDate } from '@/engine';
import { AppError } from '@/lib/api/errors';
import { formatCellValue } from '@/lib/sheet/cell-values';
import { unsanitizeFormulaString } from '@/lib/sheet/import-helpers';
import type { CellValue, Column, SheetDocument } from '@/lib/sheet/types';
import {
  buildExportModel,
  EXPORT_META_HEADERS,
  sanitizeFormulaString,
} from './export-model';

const META_OUTLINE_KEY = '__meta_outline';
const META_NOTES_KEY = '__meta_notes';
const META_LINKS_KEY = '__meta_links';
const MAX_EXCEL_OUTLINE_LEVEL = 7;
const MAX_EXCEL_INDENT = 15;
const MAX_WORKSHEET_NAME_LENGTH = 31;
const ISO_CURRENCY_REGEX = /^[A-Z]{3}$/;

function sanitizeWorksheetName(name: string): string {
  const cleaned = name
    .replace(/[:\\/?*\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^['\s]+|['\s]+$/g, '')
    .slice(0, MAX_WORKSHEET_NAME_LENGTH)
    .replace(/['\s]+$/g, '');
  return cleaned.length > 0 ? cleaned : 'Sheet1';
}

function isoDateToUtcDate(iso: string): Date | null {
  if (!isValidIsoDate(iso)) {
    return null;
  }
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  return new Date(Date.UTC(year, month - 1, day));
}

function buildNumberFormat(column: Extract<Column, { type: 'NUMBER' }>): string {
  const decimals = Math.min(6, Math.max(0, Math.trunc(column.config.decimals)));
  const decSuffix = decimals > 0 ? `.${'0'.repeat(decimals)}` : '';
  if (column.config.format === 'PERCENT') {
    return `0${decSuffix}%`;
  }
  if (column.config.format === 'CURRENCY') {
    const rawCode = column.config.currencyCode.trim().toUpperCase();
    const currency = ISO_CURRENCY_REGEX.test(rawCode) ? rawCode : 'USD';
    return currency === 'USD' ? `"$"#,##0${decSuffix}` : `[$${currency}] #,##0${decSuffix}`;
  }
  return `#,##0${decSuffix}`;
}

function toExcelCellValue(
  value: CellValue | undefined,
  column: Column,
  predecessorText: string,
): ExcelJS.CellValue {
  if (column.type === 'PREDECESSOR') {
    return predecessorText.length > 0 ? predecessorText : null;
  }
  if (value === undefined) {
    return null;
  }

  switch (column.type) {
    case 'TEXT':
    case 'URL':
      return typeof value === 'string' && value.length > 0 ? sanitizeFormulaString(value) : null;
    case 'SINGLE_SELECT':
    case 'MULTI_SELECT': {
      const label = formatCellValue(value, column);
      return label.length > 0 ? sanitizeFormulaString(label) : null;
    }
    case 'DATE':
      return typeof value === 'string' ? isoDateToUtcDate(value) : null;
    case 'NUMBER':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return null;
      }
      return column.config.format === 'PERCENT' ? value / 100 : value;
    case 'DURATION':
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    case 'PROGRESS':
      return typeof value === 'number' && Number.isFinite(value) ? value / 100 : null;
    case 'CHECKBOX':
      return value === true ? true : null;
    default: {
      const _exhaustive: never = column;
      return _exhaustive;
    }
  }
}

export async function exportSheetToXlsx(doc: SheetDocument): Promise<Uint8Array<ArrayBuffer>> {
  const model = buildExportModel(doc);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ProjectSheet';
  workbook.created = new Date();

  const worksheet = workbook.addWorksheet(sanitizeWorksheetName(doc.sheet.name), {
    views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }],
    properties: {
      outlineProperties: { summaryBelow: false, summaryRight: false },
    },
  });

  // Synthetic keys prevent collisions when user columns are named "Notes", "Links", or "Outline Level".
  const columnDefs: Partial<ExcelJS.Column>[] = [
    ...model.columns.map((col) => ({
      header: sanitizeFormulaString(col.name),
      key: `col_${col.id}`,
      width: Math.min(60, Math.max(10, Math.round(col.width / 7))),
    })),
    { header: EXPORT_META_HEADERS.outlineLevel, key: META_OUTLINE_KEY, width: 14 },
    { header: EXPORT_META_HEADERS.notes, key: META_NOTES_KEY, width: 40 },
    { header: EXPORT_META_HEADERS.links, key: META_LINKS_KEY, width: 36 },
  ];
  worksheet.columns = columnDefs;

  const headerRow = worksheet.getRow(1);
  headerRow.font = { bold: true };
  headerRow.alignment = { vertical: 'middle' };
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF3F4F6' },
    };
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    };
  });

  const outlineColIndex = model.columns.length + 1;
  const notesColIndex = model.columns.length + 2;
  const linksColIndex = model.columns.length + 3;

  for (const entry of model.rows) {
    const record: Record<string, ExcelJS.CellValue> = {};
    for (const col of model.columns) {
      record[`col_${col.id}`] = toExcelCellValue(
        entry.row.cells[col.id],
        col,
        entry.predecessorText,
      );
    }
    record[META_OUTLINE_KEY] = entry.depth + 1;
    record[META_NOTES_KEY] =
      entry.row.notes.length > 0 ? sanitizeFormulaString(entry.row.notes) : null;
    record[META_LINKS_KEY] =
      entry.linksText.length > 0 ? sanitizeFormulaString(entry.linksText) : null;

    const excelRow = worksheet.addRow(record);
    // Excel caps outline levels at 7.
    excelRow.outlineLevel = Math.min(entry.depth, MAX_EXCEL_OUTLINE_LEVEL);

    const primaryCell = excelRow.getCell(1);
    primaryCell.alignment = {
      indent: Math.min(entry.depth, MAX_EXCEL_INDENT),
      vertical: 'middle',
    };
    if (entry.isParent) {
      primaryCell.font = { bold: true };
    }

    for (let i = 0; i < model.columns.length; i++) {
      const col = model.columns[i]!;
      const cell = excelRow.getCell(i + 1);
      if (cell.value === null || cell.value === undefined) {
        continue;
      }
      if (col.type === 'DATE') {
        cell.numFmt = 'yyyy-mm-dd';
      } else if (col.type === 'NUMBER') {
        cell.numFmt = buildNumberFormat(col);
      } else if (col.type === 'DURATION') {
        cell.numFmt = '0"d"';
      } else if (col.type === 'PROGRESS') {
        cell.numFmt = '0%';
      }
    }

    excelRow.getCell(outlineColIndex).numFmt = '0';
    excelRow.getCell(notesColIndex).alignment = { wrapText: true, vertical: 'top' };
    excelRow.getCell(linksColIndex).alignment = { wrapText: true, vertical: 'top' };
  }

  const rawBuffer = await workbook.xlsx.writeBuffer();
  // Copy into a dedicated ArrayBuffer-backed Uint8Array for strict BodyInit typing.
  const view = rawBuffer instanceof Uint8Array ? rawBuffer : new Uint8Array(rawBuffer);
  const out = new Uint8Array(new ArrayBuffer(view.byteLength));
  out.set(view);
  return out;
}

const DURATION_NUMFMT_REGEX = /^[#0,]+"d"$/i;
const QUOTED_FMT_SEGMENT_REGEX = /"[^"]*"|\\./g;

function isPercentNumFmt(numFmt: string | undefined): boolean {
  if (!numFmt) {
    return false;
  }
  return numFmt.replace(QUOTED_FMT_SEGMENT_REGEX, '').includes('%');
}

function isDurationNumFmt(numFmt: string | undefined): boolean {
  return numFmt === '0"d"' || (numFmt !== undefined && DURATION_NUMFMT_REGEX.test(numFmt));
}

function formatUtcDateIso(d: Date): string {
  const year = String(d.getUTCFullYear()).padStart(4, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function stringifyExcelCell(
  value: ExcelJS.CellValue,
  numFmt: string | undefined,
): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : formatUtcDateIso(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return '';
    }
    const normalized = Object.is(value, -0) ? 0 : value;
    if (isPercentNumFmt(numFmt)) {
      const scaled = Number((normalized * 100).toPrecision(12));
      return `${Object.is(scaled, -0) ? 0 : scaled}%`;
    }
    if (isDurationNumFmt(numFmt)) {
      return `${Math.round(normalized)}d`;
    }
    return String(normalized);
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'string') {
    return unsanitizeFormulaString(value);
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return unsanitizeFormulaString(value.richText.map((part) => part.text).join(''));
    }
    if ('formula' in value || 'sharedFormula' in value) {
      const cached = (value as { result?: ExcelJS.CellValue }).result;
      return stringifyExcelCell(cached ?? null, numFmt);
    }
    if ('hyperlink' in value && typeof value.hyperlink === 'string') {
      const rawText = typeof value.text === 'string' ? value.text.trim() : '';
      if (
        rawText.length === 0 ||
        rawText === value.hyperlink ||
        `https://${rawText}` === value.hyperlink ||
        `http://${rawText}` === value.hyperlink
      ) {
        return value.hyperlink;
      }
      return unsanitizeFormulaString(rawText);
    }
    if ('error' in value) {
      return '';
    }
  }
  return '';
}

export async function parseXlsxBytes(
  bytes: Uint8Array,
): Promise<{ rawRows: string[][]; rawOutlineLevels: number[] }> {
  const workbook = new ExcelJS.Workbook();
  try {
    const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    await workbook.xlsx.load(arrayBuffer as ArrayBuffer);
  } catch {
    throw new AppError(
      'IMPORT_PARSE_FAILED',
      'Could not parse the XLSX file. Ensure it is a valid .xlsx workbook.',
    );
  }

  const worksheet = workbook.worksheets[0];
  if (!worksheet || worksheet.rowCount === 0) {
    throw new AppError('IMPORT_PARSE_FAILED', 'The uploaded workbook contains no data.');
  }

  // Scan actual cell counts per row so styled-but-empty trailing columns don't inflate colCount.
  let maxCol = worksheet.columnCount;
  for (let r = 1; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    if (row.cellCount > maxCol) {
      maxCol = row.cellCount;
    }
  }

  const rawRows: string[][] = [];
  const rawOutlineLevels: number[] = [];

  // Iterate densely 1..rowCount so interior empty rows stay intact for 1-based predecessor refs.
  for (let r = 1; r <= worksheet.rowCount; r++) {
    const row = worksheet.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= maxCol; c++) {
      const cell = row.getCell(c);
      cells.push(stringifyExcelCell(cell.value, cell.numFmt));
    }
    rawRows.push(cells);
    const level =
      typeof row.outlineLevel === 'number' && Number.isFinite(row.outlineLevel) && row.outlineLevel > 0
        ? Math.trunc(row.outlineLevel)
        : 0;
    rawOutlineLevels.push(level);
  }

  return { rawRows, rawOutlineLevels };
}
