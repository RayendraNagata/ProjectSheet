import 'server-only';
import { AppError } from '@/lib/api/errors';
import {
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_ROWS,
  inferImportSuggestions,
  type ParsedTable,
} from '@/lib/sheet/import-helpers';
import { parseCsvBytes } from './csv';
import { parseXlsxBytes } from './xlsx';

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function detectImportFormat(fileName: string, mimeType?: string): 'csv' | 'xlsx' {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.csv')) {
    return 'csv';
  }
  if (lower.endsWith('.xlsx')) {
    return 'xlsx';
  }
  const mime = (mimeType ?? '').trim().toLowerCase().split(';')[0] ?? '';
  if (mime === 'text/csv') {
    return 'csv';
  }
  if (mime === XLSX_MIME) {
    return 'xlsx';
  }
  throw new AppError(
    'IMPORT_PARSE_FAILED',
    'Unsupported file type. Please upload a .csv or .xlsx file.',
  );
}

export async function parseImportFile(input: {
  fileName: string;
  mimeType?: string;
  bytes: Uint8Array;
}): Promise<ParsedTable> {
  if (input.bytes.byteLength > IMPORT_MAX_FILE_BYTES) {
    throw new AppError('PAYLOAD_TOO_LARGE', 'File exceeds the 10 MB maximum size limit.');
  }
  if (input.bytes.byteLength === 0) {
    throw new AppError('IMPORT_PARSE_FAILED', 'The uploaded file is empty.');
  }

  const format = detectImportFormat(input.fileName, input.mimeType);
  let rawRows: string[][];
  let rawOutlineLevels: number[] | null = null;

  if (format === 'csv') {
    rawRows = parseCsvBytes(input.bytes).rawRows;
  } else {
    const parsedXlsx = await parseXlsxBytes(input.bytes);
    rawRows = parsedXlsx.rawRows;
    rawOutlineLevels = parsedXlsx.rawOutlineLevels;
  }

  let maxCols = 0;
  for (const row of rawRows) {
    if (row.length > maxCols) {
      maxCols = row.length;
    }
  }
  if (maxCols === 0 || rawRows.length === 0) {
    throw new AppError('IMPORT_PARSE_FAILED', 'The uploaded file contains no data.');
  }

  const padded = rawRows.map((row) => {
    if (row.length >= maxCols) {
      return row;
    }
    const copy = row.slice();
    while (copy.length < maxCols) {
      copy.push('');
    }
    return copy;
  });

  // Trim trailing completely empty columns only.
  let colCount = maxCols;
  while (colCount > 0 && padded.every((row) => (row[colCount - 1] ?? '').trim() === '')) {
    colCount -= 1;
  }
  if (colCount === 0) {
    throw new AppError('IMPORT_PARSE_FAILED', 'The uploaded file contains no data.');
  }

  const trimmedCols = colCount === maxCols ? padded : padded.map((row) => row.slice(0, colCount));
  const headerRow = trimmedCols[0]!;
  const headers = headerRow.map((h, idx) => {
    const trimmed = h.trim();
    return trimmed.length > 0 ? trimmed : `Column ${idx + 1}`;
  });

  const dataRows = trimmedCols.slice(1);
  const dataOutlines = rawOutlineLevels ? rawOutlineLevels.slice(1) : null;

  // Trim trailing completely empty body rows ONLY; preserve interior empty rows
  // so 1-based predecessor display row numbers stay aligned.
  while (dataRows.length > 0 && dataRows[dataRows.length - 1]!.every((c) => c.trim() === '')) {
    dataRows.pop();
    dataOutlines?.pop();
  }

  if (headers.length > IMPORT_MAX_COLUMNS) {
    throw new AppError(
      'IMPORT_PARSE_FAILED',
      `File has ${headers.length} columns, exceeding the maximum of ${IMPORT_MAX_COLUMNS}.`,
      { maxColumns: IMPORT_MAX_COLUMNS, actualColumns: headers.length },
    );
  }
  if (dataRows.length > IMPORT_MAX_ROWS) {
    throw new AppError(
      'IMPORT_PARSE_FAILED',
      `File has ${dataRows.length} rows, exceeding the maximum of ${IMPORT_MAX_ROWS}.`,
      { maxRows: IMPORT_MAX_ROWS, actualRows: dataRows.length },
    );
  }

  const outlineLevels =
    dataOutlines && dataOutlines.some((level) => level > 0) ? dataOutlines : null;

  const { suggestedTypes, suggestedRoles, detectedOutlineColIndex } = inferImportSuggestions(
    headers,
    dataRows,
  );

  return {
    fileName: input.fileName,
    headers,
    rows: dataRows,
    outlineLevels,
    suggestedTypes,
    suggestedRoles,
    detectedOutlineColIndex,
  };
}
