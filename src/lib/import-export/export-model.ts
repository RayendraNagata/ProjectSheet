import 'server-only';
import {
  buildTree,
  formatPredecessorText,
  type PredecessorSpec,
} from '@/engine';
import { compareByPosition } from '@/lib/fractional-index';
import { formatCellValue } from '@/lib/sheet/cell-values';
import { recalculateDocument, toEngineInput } from '@/lib/sheet/engine-adapter';
import type { CellValue, Column, Id, Row, SheetDocument } from '@/lib/sheet/types';

export const FORMULA_INJECTION_REGEX = /^[=+\-@\t\r]/;
const UNSAFE_FILENAME_CHARS_REGEX = /[<>:"/\\|?*\x00-\x1f]/g;
const MAX_EXPORT_FILENAME_LENGTH = 80;

export const EXPORT_META_HEADERS = {
  outlineLevel: 'Outline Level',
  notes: 'Notes',
  links: 'Links',
} as const;

export interface ExportRowData {
  row: Row;
  depth: number;
  displayNumber: number;
  isParent: boolean;
  predecessorText: string;
  linksText: string;
}

export interface ExportModel {
  columns: Column[];
  rows: ExportRowData[];
}

export function sanitizeFormulaString(value: string): string {
  if (value.length > 0 && FORMULA_INJECTION_REGEX.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function sanitizeExportFilename(sheetName: string): string {
  const cleaned = sheetName
    .replace(UNSAFE_FILENAME_CHARS_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, MAX_EXPORT_FILENAME_LENGTH)
    .replace(/[.\s]+$/g, '');
  return cleaned.length > 0 ? cleaned : 'sheet';
}

export function buildExportContentDisposition(
  sheetName: string,
  extension: 'csv' | 'xlsx',
): string {
  const base = sanitizeExportFilename(sheetName);
  const asciiBase =
    base
      .replace(/[^\x20-\x7E]|["\\]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-\s]+|[-\s]+$/g, '') || 'sheet';
  const encoded = encodeURIComponent(`${base}.${extension}`);
  return `attachment; filename="${asciiBase}.${extension}"; filename*=UTF-8''${encoded}`;
}

function getOrderedExportColumns(doc: SheetDocument): Column[] {
  const primary = doc.columns.find((col) => col.id === doc.viewConfig.primaryColId);
  const rest = doc.columns
    .filter((col) => col.id !== doc.viewConfig.primaryColId)
    .sort(compareByPosition);
  return primary ? [primary, ...rest] : rest;
}

export function buildExportModel(doc: SheetDocument): ExportModel {
  const rec = recalculateDocument(doc);
  const activeDoc = rec.ok ? rec.value.doc : doc;
  const rowsById = new Map<Id, Row>();
  for (const row of activeDoc.rows) {
    rowsById.set(row.id, row);
  }

  let orderedEntries: { row: Row; depth: number; displayNumber: number; isParent: boolean }[] = [];
  if (rec.ok) {
    const { order, rows: computedById } = rec.value.result;
    for (const rowId of order) {
      const row = rowsById.get(rowId);
      const computed = computedById.get(rowId);
      if (row && computed) {
        orderedEntries.push({
          row,
          depth: computed.depth,
          displayNumber: computed.displayNumber,
          isParent: computed.isParent,
        });
      }
    }
  } else {
    const treeOutcome = buildTree(toEngineInput(activeDoc).rows);
    if (treeOutcome.ok) {
      const tree = treeOutcome.value;
      for (const rowId of tree.order) {
        const row = rowsById.get(rowId);
        if (row) {
          orderedEntries.push({
            row,
            depth: tree.depth.get(rowId) ?? 0,
            displayNumber: tree.displayNumber.get(rowId) ?? orderedEntries.length + 1,
            isParent: (tree.children.get(rowId)?.length ?? 0) > 0,
          });
        }
      }
    } else {
      orderedEntries = [...activeDoc.rows].sort(compareByPosition).map((row, idx) => ({
        row,
        depth: 0,
        displayNumber: idx + 1,
        isParent: false,
      }));
    }
  }

  const displayNumberByRowId = new Map<Id, number>();
  for (const entry of orderedEntries) {
    displayNumberByRowId.set(entry.row.id, entry.displayNumber);
  }

  const depsBySuccessor = new Map<Id, PredecessorSpec[]>();
  for (const dep of activeDoc.dependencies) {
    if (!displayNumberByRowId.has(dep.predecessorRowId)) {
      continue;
    }
    const spec: PredecessorSpec = {
      predecessorId: dep.predecessorRowId,
      lagDays: dep.lagDays,
    };
    const bucket = depsBySuccessor.get(dep.successorRowId);
    if (bucket) {
      bucket.push(spec);
    } else {
      depsBySuccessor.set(dep.successorRowId, [spec]);
    }
  }

  const rows: ExportRowData[] = orderedEntries.map((entry) => {
    const specs = depsBySuccessor.get(entry.row.id);
    const predecessorText =
      specs && specs.length > 0
        ? formatPredecessorText(specs, (id) => displayNumberByRowId.get(id) ?? 0)
        : '';
    return {
      ...entry,
      predecessorText,
      linksText: entry.row.links.map((link) => link.url).join('\n'),
    };
  });

  return {
    columns: getOrderedExportColumns(activeDoc),
    rows,
  };
}

export function formatCsvCellValue(
  value: CellValue | undefined,
  column: Column,
  predecessorText: string,
): string {
  if (column.type === 'PREDECESSOR') {
    return predecessorText;
  }
  if (value === undefined) {
    return '';
  }

  switch (column.type) {
    case 'TEXT':
    case 'URL':
      return typeof value === 'string' ? sanitizeFormulaString(value) : '';
    case 'DATE':
      return typeof value === 'string' ? value : '';
    case 'DURATION':
      return typeof value === 'number' ? `${value}d` : '';
    case 'PROGRESS':
      return typeof value === 'number' ? `${value}%` : '';
    case 'CHECKBOX':
      return value === true ? 'true' : '';
    case 'SINGLE_SELECT':
    case 'MULTI_SELECT':
      return sanitizeFormulaString(formatCellValue(value, column));
    case 'NUMBER':
      // Deterministic locale keeps negative numbers formatted cleanly without formula quoting.
      return formatCellValue(value, column, { locale: 'en-US' });
    default: {
      const _exhaustive: never = column;
      return _exhaustive;
    }
  }
}
