import 'server-only';
import Papa from 'papaparse';
import { AppError } from '@/lib/api/errors';
import { unsanitizeFormulaString } from '@/lib/sheet/import-helpers';
import type { SheetDocument } from '@/lib/sheet/types';
import {
  buildExportModel,
  EXPORT_META_HEADERS,
  formatCsvCellValue,
  sanitizeFormulaString,
} from './export-model';

export function exportSheetToCsv(doc: SheetDocument): string {
  const model = buildExportModel(doc);
  const fields = [
    ...model.columns.map((col) => sanitizeFormulaString(col.name)),
    EXPORT_META_HEADERS.outlineLevel,
    EXPORT_META_HEADERS.notes,
    EXPORT_META_HEADERS.links,
  ];
  const data = model.rows.map((entry) => [
    ...model.columns.map((col) =>
      formatCsvCellValue(entry.row.cells[col.id], col, entry.predecessorText),
    ),
    String(entry.depth + 1),
    sanitizeFormulaString(entry.row.notes),
    sanitizeFormulaString(entry.linksText),
  ]);

  // Standard UTF-8 without BOM so parsers read exact header names without \uFEFF artifacts.
  return Papa.unparse({ fields, data }, { newline: '\r\n' });
}

export function parseCsvBytes(bytes: Uint8Array): { rawRows: string[][] } {
  const decoded = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  if (decoded.trim().length === 0) {
    throw new AppError('IMPORT_PARSE_FAILED', 'The uploaded CSV file is empty.');
  }

  const parsed = Papa.parse<string[]>(decoded, { skipEmptyLines: false });
  const fatalError = parsed.errors.find(
    (err) => err.code !== 'TooFewFields' && err.code !== 'TooManyFields',
  );
  if (fatalError || parsed.data.length === 0) {
    throw new AppError(
      'IMPORT_PARSE_FAILED',
      fatalError
        ? `Could not parse CSV file: ${fatalError.message}`
        : 'The uploaded CSV file contains no rows.',
    );
  }

  const rawRows = parsed.data.map((row) =>
    Array.isArray(row) ? row.map((cell) => unsanitizeFormulaString(String(cell ?? ''))) : [],
  );
  return { rawRows };
}
