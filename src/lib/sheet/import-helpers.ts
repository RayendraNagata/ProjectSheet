import { isValidIsoDate } from '@/engine';
import { nKeysBetween } from '@/lib/fractional-index';
import { isValidCellUrl } from './cell-values';
import type { SheetWarning } from './ops';
import type { ColumnType, Id } from './types';

export const IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const IMPORT_MAX_ROWS = 5_000;
export const IMPORT_MAX_COLUMNS = 100;
export const IMPORT_COMMIT_MAX_BODY_BYTES = 24 * 1024 * 1024; // 24 MB JSON ceiling
export const IMPORT_PREDECESSOR_LAG_MIN = -3650;
export const IMPORT_PREDECESSOR_LAG_MAX = 3650;
export const IMPORT_MAX_LINKS_PER_ROW = 50;
export const IMPORT_MAX_NOTES_LENGTH = 100_000;

export const IMPORT_MAPPING_ROLES = [
  'NONE',
  'PRIMARY',
  'START_DATE',
  'END_DATE',
  'DURATION',
  'PERCENT_COMPLETE',
  'PREDECESSOR',
  'STATUS',
  'KANBAN_GROUP_BY',
  'NOTES',
  'LINKS',
] as const;

export type ImportMappingRole = (typeof IMPORT_MAPPING_ROLES)[number];

export const IMPORT_MAPPING_ROLE_LABELS: Record<ImportMappingRole, string> = {
  NONE: 'None',
  PRIMARY: 'Primary (task name)',
  START_DATE: 'Start Date',
  END_DATE: 'End Date',
  DURATION: 'Duration',
  PERCENT_COMPLETE: '% Complete',
  PREDECESSOR: 'Predecessors',
  STATUS: 'Status',
  KANBAN_GROUP_BY: 'Kanban Group By',
  NOTES: 'Row Notes',
  LINKS: 'Row Links',
};

export interface ParsedTable {
  fileName: string;
  headers: string[];
  rows: string[][];
  outlineLevels: number[] | null;
  suggestedTypes: ColumnType[];
  suggestedRoles: ImportMappingRole[];
  detectedOutlineColIndex: number | null;
}

export interface ImportColumnSpec {
  sourceIndex: number;
  include: boolean;
  name: string;
  type: ColumnType;
  role: ImportMappingRole;
}

export type ImportHierarchyConfig =
  | { mode: 'NONE' }
  | { mode: 'XLSX_OUTLINE'; outlineLevels: number[] }
  | { mode: 'COLUMN'; outlineColumnIndex: number };

export interface ImportCommitRequest {
  name: string;
  folderId: Id | null;
  columns: ImportColumnSpec[];
  rows: string[][];
  hierarchy: ImportHierarchyConfig;
}

export interface ImportCommitResponse {
  sheetId: Id;
  warnings: SheetWarning[];
}

export type ImportValidationErrorCode =
  | 'VALIDATION_ERROR'
  | 'PRIMARY_COLUMN_REQUIRED'
  | 'DUPLICATE_COLUMN_NAME'
  | 'PREDECESSOR_COLUMN_EXISTS'
  | 'INVALID_COLUMN_MAPPING';

export type ImportValidationOutcome =
  | { ok: true }
  | { ok: false; code: ImportValidationErrorCode; message: string; issues: string[] };

const FORMULA_UNESCAPE_REGEX = /^[=+\-@\t\r]/;
const OUTLINE_HEADER_REGEX = /^outline[\s_-]*level$/i;
const NOTES_HEADER_REGEX = /^notes?$/i;
const LINKS_HEADER_REGEX = /^links?$/i;
const DIGITS_ONLY_REGEX = /^\s*\d+\s*$/;
const DATE_ISO_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_SLASH_REGEX = /^(\d{4})\/(\d{2})\/(\d{2})$/;
const DATE_ISO_DT_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;
const DURATION_STRICT_REGEX = /^\d+\s*d$/i;
const DURATION_LOOSE_REGEX = /^\d+\s*d?$/i;
const PREDECESSOR_LIST_REGEX =
  /^\s*\d+\s*(?:FS)?(?:\s*[+-]\s*\d+\s*d?)?(?:\s*[,;]\s*\d+\s*(?:FS)?(?:\s*[+-]\s*\d+\s*d?)?)*\s*$/i;
const CHECKBOX_TOKEN_REGEX = /^(true|false|yes|no|y|n|x|✓)$/i;
const BARE_DOMAIN_REGEX = /^[\w.-]+\.[a-z]{2,}(\/.*)?$/i;
const TEXT_HEADER_BLOCK_SELECT_REGEX =
  /task|name|title|summary|assign|owner|person|email|desc|comment|note|url|link/i;
const SELECT_HEADER_HINT_REGEX = /status|stage|priority|state|category|type|severity|phase/i;

export function unsanitizeFormulaString(value: string): string {
  if (value.length >= 2 && value[0] === "'" && FORMULA_UNESCAPE_REGEX.test(value[1]!)) {
    return value.slice(1);
  }
  return value;
}

export function isRowFieldRole(role: ImportMappingRole): boolean {
  return role === 'NOTES' || role === 'LINKS';
}

export function isRoleCompatibleWithType(role: ImportMappingRole, type: ColumnType): boolean {
  switch (role) {
    case 'NONE':
    case 'NOTES':
    case 'LINKS':
      return true;
    case 'PRIMARY':
      return type === 'TEXT';
    case 'START_DATE':
    case 'END_DATE':
      return type === 'DATE';
    case 'DURATION':
      return type === 'DURATION';
    case 'PERCENT_COMPLETE':
      return type === 'PROGRESS';
    case 'PREDECESSOR':
      return type === 'PREDECESSOR';
    case 'STATUS':
    case 'KANBAN_GROUP_BY':
      return type === 'SINGLE_SELECT';
    default: {
      const _exhaustive: never = role;
      return _exhaustive;
    }
  }
}

export function defaultTypeForRole(role: ImportMappingRole, currentType: ColumnType): ColumnType {
  switch (role) {
    case 'NONE':
      return currentType;
    case 'PRIMARY':
    case 'NOTES':
      return 'TEXT';
    case 'LINKS':
      return 'URL';
    case 'START_DATE':
    case 'END_DATE':
      return 'DATE';
    case 'DURATION':
      return 'DURATION';
    case 'PERCENT_COMPLETE':
      return 'PROGRESS';
    case 'PREDECESSOR':
      return 'PREDECESSOR';
    case 'STATUS':
    case 'KANBAN_GROUP_BY':
      return 'SINGLE_SELECT';
    default: {
      const _exhaustive: never = role;
      return _exhaustive;
    }
  }
}

function isUnambiguousDateString(raw: string): boolean {
  const match = DATE_ISO_REGEX.exec(raw) ?? DATE_SLASH_REGEX.exec(raw) ?? DATE_ISO_DT_REGEX.exec(raw);
  if (!match) {
    return false;
  }
  return isValidIsoDate(`${match[1]}-${match[2]}-${match[3]}`);
}

function parseNumeric(raw: string): number | null {
  const cleaned = raw.trim().replace(/[\s,]+|\p{Sc}/gu, '').replace(/%$/, '');
  if (cleaned === '') {
    return null;
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function isUrlLike(raw: string): boolean {
  if (isValidCellUrl(raw)) {
    return true;
  }
  if (!BARE_DOMAIN_REGEX.test(raw)) {
    return false;
  }
  const domain = raw.split('/')[0] ?? '';
  if (domain.includes('..') || domain.startsWith('.')) {
    return false;
  }
  return isValidCellUrl(`https://${raw}`);
}

function lastMatchingHeaderIndex(
  headers: readonly string[],
  predicate: (header: string, index: number) => boolean,
): number | null {
  for (let i = headers.length - 1; i >= 0; i--) {
    if (predicate(headers[i]!.trim(), i)) {
      return i;
    }
  }
  return null;
}

function ratioAtLeast(values: readonly string[], test: (v: string) => boolean, minRatio: number): boolean {
  if (values.length === 0) {
    return false;
  }
  let matched = 0;
  for (const v of values) {
    if (test(v)) {
      matched += 1;
    }
  }
  return matched / values.length >= minRatio;
}

export function inferImportSuggestions(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): {
  suggestedTypes: ColumnType[];
  suggestedRoles: ImportMappingRole[];
  detectedOutlineColIndex: number | null;
} {
  const colValues: string[][] = headers.map(() => []);
  for (const row of rows) {
    for (let c = 0; c < headers.length; c++) {
      const val = (row[c] ?? '').trim();
      if (val.length > 0) {
        colValues[c]!.push(val);
      }
    }
  }

  const detectedOutlineColIndex = lastMatchingHeaderIndex(
    headers,
    (h, idx) =>
      OUTLINE_HEADER_REGEX.test(h) &&
      colValues[idx]!.every((v) => DIGITS_ONLY_REGEX.test(v)),
  );
  const detectedNotesIndex = lastMatchingHeaderIndex(headers, (h) => NOTES_HEADER_REGEX.test(h));
  const detectedLinksIndex = lastMatchingHeaderIndex(headers, (h) => LINKS_HEADER_REGEX.test(h));

  const suggestedTypes: ColumnType[] = headers.map(() => 'TEXT');
  let hasPredecessorSuggestion = false;

  for (let c = 0; c < headers.length; c++) {
    const header = headers[c]!.trim();
    const values = colValues[c]!;

    if (c === detectedOutlineColIndex) {
      suggestedTypes[c] = 'NUMBER';
      continue;
    }
    if (c === detectedNotesIndex) {
      suggestedTypes[c] = 'TEXT';
      continue;
    }
    if (c === detectedLinksIndex) {
      suggestedTypes[c] = 'URL';
      continue;
    }

    const headerLower = header.toLowerCase();

    // 1. Predecessor (at most one per sheet)
    if (
      !hasPredecessorSuggestion &&
      (/predecessor/i.test(headerLower) ||
        (values.length > 0 &&
          values.some((v) => /fs/i.test(v)) &&
          ratioAtLeast(values, (v) => PREDECESSOR_LIST_REGEX.test(v), 0.8)))
    ) {
      suggestedTypes[c] = 'PREDECESSOR';
      hasPredecessorSuggestion = true;
      continue;
    }

    if (values.length === 0) {
      suggestedTypes[c] = 'TEXT';
      continue;
    }

    // 2. Date (unambiguous ISO/slash formats only)
    if (ratioAtLeast(values, isUnambiguousDateString, 0.8)) {
      suggestedTypes[c] = 'DATE';
      continue;
    }

    // 3. Duration
    if (
      values.every((v) => DURATION_STRICT_REGEX.test(v)) ||
      (/duration|days/i.test(headerLower) &&
        ratioAtLeast(values, (v) => DURATION_LOOSE_REGEX.test(v), 0.8))
    ) {
      suggestedTypes[c] = 'DURATION';
      continue;
    }

    // 4. Progress
    const isProgressHeader = /%|percent|progress|complete/i.test(headerLower);
    const isProgressVal = (v: string): boolean => {
      const n = parseNumeric(v);
      return n !== null && n >= 0 && n <= 100;
    };
    if (
      (isProgressHeader && ratioAtLeast(values, isProgressVal, 0.8)) ||
      ratioAtLeast(values, (v) => v.endsWith('%') && isProgressVal(v), 0.8)
    ) {
      suggestedTypes[c] = 'PROGRESS';
      continue;
    }

    // 5. Checkbox
    const isCheckboxHeader = /done|check|flag|complete|active/i.test(headerLower);
    if (
      values.every((v) => CHECKBOX_TOKEN_REGEX.test(v)) ||
      (isCheckboxHeader && values.every((v) => v === '0' || v === '1' || CHECKBOX_TOKEN_REGEX.test(v)))
    ) {
      suggestedTypes[c] = 'CHECKBOX';
      continue;
    }

    // 6. URL
    if (ratioAtLeast(values, isUrlLike, 0.8)) {
      suggestedTypes[c] = 'URL';
      continue;
    }

    // 7. Number
    if (ratioAtLeast(values, (v) => parseNumeric(v) !== null, 0.8)) {
      suggestedTypes[c] = 'NUMBER';
      continue;
    }

    // 8. Single Select (avoid misclassifying primary / people / free-text columns)
    if (c !== 0 && !TEXT_HEADER_BLOCK_SELECT_REGEX.test(headerLower)) {
      const uniqueLower = new Set<string>();
      let maxLen = 0;
      for (const v of values) {
        uniqueLower.add(v.toLowerCase());
        if (v.length > maxLen) {
          maxLen = v.length;
        }
      }
      const uniqueCount = uniqueLower.size;
      const matchesHint = SELECT_HEADER_HINT_REGEX.test(headerLower);
      if (
        (matchesHint && uniqueCount >= 1 && uniqueCount <= 12 && maxLen <= 40) ||
        (values.length >= 5 &&
          uniqueCount >= 2 &&
          uniqueCount <= 8 &&
          uniqueCount / values.length <= 0.35 &&
          maxLen <= 32)
      ) {
        suggestedTypes[c] = 'SINGLE_SELECT';
        continue;
      }
    }

    suggestedTypes[c] = 'TEXT';
  }

  const suggestedRoles: ImportMappingRole[] = headers.map(() => 'NONE');
  const isMetaIndex = (idx: number): boolean =>
    idx === detectedOutlineColIndex || idx === detectedNotesIndex || idx === detectedLinksIndex;

  if (detectedNotesIndex !== null) {
    suggestedRoles[detectedNotesIndex] = 'NOTES';
  }
  if (detectedLinksIndex !== null) {
    suggestedRoles[detectedLinksIndex] = 'LINKS';
  }

  // Primary: column 0 if non-meta, else first non-meta column; forced to TEXT.
  const primaryIdx =
    headers.length > 0 && !isMetaIndex(0)
      ? 0
      : headers.findIndex((_, idx) => !isMetaIndex(idx));
  if (primaryIdx >= 0) {
    suggestedTypes[primaryIdx] = 'TEXT';
    suggestedRoles[primaryIdx] = 'PRIMARY';
  }

  const dateIndices: number[] = [];
  for (let c = 0; c < headers.length; c++) {
    if (!isMetaIndex(c) && suggestedRoles[c] === 'NONE' && suggestedTypes[c] === 'DATE') {
      dateIndices.push(c);
    }
  }

  let startIdx = dateIndices.find((c) => /start|begin/i.test(headers[c]!));
  if (startIdx === undefined && dateIndices.length >= 2) {
    startIdx = dateIndices[0];
  }
  if (startIdx !== undefined) {
    suggestedRoles[startIdx] = 'START_DATE';
  }

  const remainingDates = dateIndices.filter((c) => c !== startIdx);
  let endIdx = remainingDates.find((c) => /end|finish|due|target/i.test(headers[c]!));
  if (endIdx === undefined && startIdx !== undefined && remainingDates.length >= 1) {
    endIdx = remainingDates[0];
  }
  if (endIdx !== undefined) {
    suggestedRoles[endIdx] = 'END_DATE';
  }

  const durationIdx = suggestedTypes.findIndex(
    (t, c) => !isMetaIndex(c) && suggestedRoles[c] === 'NONE' && t === 'DURATION',
  );
  if (durationIdx >= 0) {
    suggestedRoles[durationIdx] = 'DURATION';
  }

  const progressIdx = suggestedTypes.findIndex(
    (t, c) => !isMetaIndex(c) && suggestedRoles[c] === 'NONE' && t === 'PROGRESS',
  );
  if (progressIdx >= 0) {
    suggestedRoles[progressIdx] = 'PERCENT_COMPLETE';
  }

  const predIdx = suggestedTypes.findIndex(
    (t, c) => !isMetaIndex(c) && suggestedRoles[c] === 'NONE' && t === 'PREDECESSOR',
  );
  if (predIdx >= 0) {
    suggestedRoles[predIdx] = 'PREDECESSOR';
  }

  const statusIdx = suggestedTypes.findIndex(
    (t, c) =>
      !isMetaIndex(c) &&
      suggestedRoles[c] === 'NONE' &&
      t === 'SINGLE_SELECT' &&
      /status|state/i.test(headers[c]!),
  );
  if (statusIdx >= 0) {
    suggestedRoles[statusIdx] = 'STATUS';
  } else {
    const stageIdx = suggestedTypes.findIndex(
      (t, c) =>
        !isMetaIndex(c) &&
        suggestedRoles[c] === 'NONE' &&
        t === 'SINGLE_SELECT' &&
        /stage/i.test(headers[c]!),
    );
    if (stageIdx >= 0) {
      suggestedRoles[stageIdx] = 'KANBAN_GROUP_BY';
    }
  }

  return { suggestedTypes, suggestedRoles, detectedOutlineColIndex };
}

export function stripFileExtension(fileName: string): string {
  const trimmed = fileName.trim().replace(/\.(csv|xlsx)$/i, '').trim();
  if (trimmed.length === 0) {
    return 'Imported Sheet';
  }
  return trimmed.slice(0, 120).trim() || 'Imported Sheet';
}

export function deduplicateColumnNames(specs: readonly ImportColumnSpec[]): ImportColumnSpec[] {
  const used = new Set<string>();
  return specs.map((spec) => {
    if (!spec.include || isRowFieldRole(spec.role)) {
      return spec;
    }
    const base = (spec.name.trim() || `Column ${spec.sourceIndex + 1}`).slice(0, 100);
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate.toLowerCase())) {
      const tail = ` (${suffix})`;
      candidate = `${base.slice(0, Math.max(1, 100 - tail.length)).trim()}${tail}`;
      suffix += 1;
    }
    used.add(candidate.toLowerCase());
    return candidate === spec.name ? spec : { ...spec, name: candidate };
  });
}

export function buildInitialImportDraft(
  parsed: ParsedTable,
  folderId: Id | null,
): ImportCommitRequest {
  const rawColumns: ImportColumnSpec[] = parsed.headers.map((header, idx) => {
    const isOutlineCol = parsed.detectedOutlineColIndex === idx;
    const role = isOutlineCol ? 'NONE' : (parsed.suggestedRoles[idx] ?? 'NONE');
    const type = parsed.suggestedTypes[idx] ?? 'TEXT';
    return {
      sourceIndex: idx,
      include: !isOutlineCol,
      name: (header.trim() || `Column ${idx + 1}`).slice(0, 100),
      type,
      role,
    };
  });

  const hierarchy: ImportHierarchyConfig =
    parsed.detectedOutlineColIndex !== null
      ? { mode: 'COLUMN', outlineColumnIndex: parsed.detectedOutlineColIndex }
      : parsed.outlineLevels !== null
        ? { mode: 'XLSX_OUTLINE', outlineLevels: [...parsed.outlineLevels] }
        : { mode: 'NONE' };

  return {
    name: stripFileExtension(parsed.fileName),
    folderId,
    columns: deduplicateColumnNames(rawColumns),
    rows: parsed.rows,
    hierarchy,
  };
}

export function updateDraftColumnInclude(
  columns: readonly ImportColumnSpec[],
  sourceIndex: number,
  include: boolean,
): ImportColumnSpec[] {
  return columns.map((col) => {
    if (col.sourceIndex !== sourceIndex) {
      return col;
    }
    if (!include && col.role === 'PRIMARY') {
      return col;
    }
    if (!include) {
      return { ...col, include: false, role: 'NONE' };
    }
    return { ...col, include: true };
  });
}

export function updateDraftColumnRole(
  columns: readonly ImportColumnSpec[],
  sourceIndex: number,
  role: ImportMappingRole,
): ImportColumnSpec[] {
  return columns.map((col) => {
    if (col.sourceIndex === sourceIndex) {
      const nextType = isRoleCompatibleWithType(role, col.type)
        ? col.type
        : defaultTypeForRole(role, col.type);
      return {
        ...col,
        include: role === 'NONE' ? col.include : true,
        type: nextType,
        role,
      };
    }
    if (role !== 'NONE' && col.role === role) {
      return { ...col, role: 'NONE' };
    }
    return col;
  });
}

export function updateDraftColumnType(
  columns: readonly ImportColumnSpec[],
  sourceIndex: number,
  type: ColumnType,
): ImportColumnSpec[] {
  const target = columns.find((col) => col.sourceIndex === sourceIndex);
  if (!target) {
    return [...columns];
  }
  if (target.role === 'PRIMARY' && type !== 'TEXT') {
    return [...columns];
  }

  return columns.map((col) => {
    if (col.sourceIndex === sourceIndex) {
      let nextRole = col.role;
      if (type === 'PREDECESSOR') {
        nextRole = 'PREDECESSOR';
      } else if (!isRoleCompatibleWithType(col.role, type)) {
        nextRole = 'NONE';
      }
      return { ...col, type, role: nextRole };
    }
    if (type === 'PREDECESSOR' && col.role === 'PREDECESSOR') {
      return { ...col, role: 'NONE' };
    }
    return col;
  });
}

export function validateImportSpec(req: ImportCommitRequest): ImportValidationOutcome {
  const issues: string[] = [];
  let primaryCode: ImportValidationErrorCode | null = null;

  const setCode = (code: ImportValidationErrorCode): void => {
    if (primaryCode === null) {
      primaryCode = code;
    }
  };

  const trimmedName = req.name.trim();
  if (trimmedName.length === 0 || trimmedName.length > 120) {
    setCode('VALIDATION_ERROR');
    issues.push('Sheet name must be between 1 and 120 characters.');
  }

  if (req.rows.length > IMPORT_MAX_ROWS) {
    setCode('VALIDATION_ERROR');
    issues.push(`Import cannot exceed ${IMPORT_MAX_ROWS} rows.`);
  }

  if (req.columns.length === 0 || req.columns.length > IMPORT_MAX_COLUMNS) {
    setCode('VALIDATION_ERROR');
    issues.push(`Import must define between 1 and ${IMPORT_MAX_COLUMNS} columns.`);
  }

  const seenSourceIndices = new Set<number>();
  for (const col of req.columns) {
    if (seenSourceIndices.has(col.sourceIndex)) {
      setCode('VALIDATION_ERROR');
      issues.push(`Duplicate sourceIndex ${col.sourceIndex}.`);
    }
    seenSourceIndices.add(col.sourceIndex);
  }

  const includedCols = req.columns.filter((col) => col.include);
  const dataCols = includedCols.filter((col) => !isRowFieldRole(col.role));

  if (dataCols.length === 0) {
    setCode('PRIMARY_COLUMN_REQUIRED');
    issues.push('Include at least one data column.');
  }

  const primaryCols = includedCols.filter((col) => col.role === 'PRIMARY');
  if (primaryCols.length !== 1) {
    setCode('PRIMARY_COLUMN_REQUIRED');
    issues.push('Exactly one included column must be mapped as Primary.');
  } else if (primaryCols[0]!.type !== 'TEXT') {
    setCode('INVALID_COLUMN_MAPPING');
    issues.push('The Primary column must have type TEXT.');
  }

  const seenNames = new Set<string>();
  for (const col of dataCols) {
    const colName = col.name.trim();
    if (colName.length === 0 || colName.length > 100) {
      setCode('VALIDATION_ERROR');
      issues.push('Every included column name must be between 1 and 100 characters.');
      continue;
    }
    const key = colName.toLowerCase();
    if (seenNames.has(key)) {
      setCode('DUPLICATE_COLUMN_NAME');
      issues.push(`Duplicate column name "${colName}".`);
    }
    seenNames.add(key);
  }

  const predTypeCols = dataCols.filter((col) => col.type === 'PREDECESSOR');
  if (predTypeCols.length > 1) {
    setCode('PREDECESSOR_COLUMN_EXISTS');
    issues.push('Only one PREDECESSOR column can be imported per sheet.');
  }

  const roleCounts = new Map<ImportMappingRole, number>();
  for (const col of includedCols) {
    if (col.role === 'NONE') {
      continue;
    }
    roleCounts.set(col.role, (roleCounts.get(col.role) ?? 0) + 1);
    if (!isRoleCompatibleWithType(col.role, col.type)) {
      setCode('INVALID_COLUMN_MAPPING');
      issues.push(
        `Column "${col.name || col.sourceIndex + 1}" type ${col.type} is incompatible with role ${IMPORT_MAPPING_ROLE_LABELS[col.role]}.`,
      );
    }
  }

  for (const [role, count] of roleCounts) {
    if (count > 1) {
      setCode('INVALID_COLUMN_MAPPING');
      issues.push(`Role ${IMPORT_MAPPING_ROLE_LABELS[role]} can only be assigned to one column.`);
    }
  }

  if (req.hierarchy.mode === 'XLSX_OUTLINE') {
    if (req.hierarchy.outlineLevels.length !== req.rows.length) {
      setCode('VALIDATION_ERROR');
      issues.push('XLSX outlineLevels length must match row count.');
    }
  } else if (req.hierarchy.mode === 'COLUMN') {
    if (
      req.hierarchy.outlineColumnIndex < 0 ||
      req.hierarchy.outlineColumnIndex >= req.columns.length
    ) {
      setCode('VALIDATION_ERROR');
      issues.push('Selected outline level column is out of bounds.');
    }
  }

  if (issues.length > 0 && primaryCode !== null) {
    return {
      ok: false,
      code: primaryCode,
      message: issues[0]!,
      issues,
    };
  }

  return { ok: true };
}

export function buildImportHierarchy(
  rowIds: readonly Id[],
  hierarchy: ImportHierarchyConfig,
  rows: readonly (readonly string[])[],
): { parentIds: (Id | null)[]; depths: number[]; positions: string[] } {
  const count = rowIds.length;
  if (count === 0) {
    return { parentIds: [], depths: [], positions: [] };
  }

  if (hierarchy.mode === 'NONE') {
    return {
      parentIds: Array<Id | null>(count).fill(null),
      depths: Array<number>(count).fill(0),
      positions: nKeysBetween(null, null, count),
    };
  }

  const rawDepths: number[] = Array<number>(count).fill(0);
  if (hierarchy.mode === 'XLSX_OUTLINE') {
    for (let i = 0; i < count; i++) {
      const lvl = hierarchy.outlineLevels[i];
      rawDepths[i] = typeof lvl === 'number' && Number.isFinite(lvl) && lvl > 0 ? Math.trunc(lvl) : 0;
    }
  } else {
    const parsedLevels: (number | null)[] = Array<number | null>(count).fill(null);
    let minValid: number | null = null;
    for (let i = 0; i < count; i++) {
      const cell = rows[i]?.[hierarchy.outlineColumnIndex] ?? '';
      if (DIGITS_ONLY_REGEX.test(cell)) {
        const val = Number.parseInt(cell.trim(), 10);
        if (Number.isSafeInteger(val) && val >= 0) {
          parsedLevels[i] = val;
          if (minValid === null || val < minValid) {
            minValid = val;
          }
        }
      }
    }
    const base = minValid ?? 0;
    for (let i = 0; i < count; i++) {
      const v = parsedLevels[i] ?? null;
      rawDepths[i] = v === null ? 0 : Math.max(0, v - base);
    }
  }

  const parentIds: (Id | null)[] = Array<Id | null>(count).fill(null);
  const depths: number[] = Array<number>(count).fill(0);
  const stack: Id[] = [];

  for (let i = 0; i < count; i++) {
    const depth = Math.min(rawDepths[i]!, stack.length);
    const parentId = depth === 0 ? null : stack[depth - 1]!;
    parentIds[i] = parentId;
    depths[i] = depth;
    stack.length = depth;
    stack.push(rowIds[i]!);
  }

  const siblingIndicesByParent = new Map<Id | null, number[]>();
  for (let i = 0; i < count; i++) {
    const parentId = parentIds[i]!;
    const bucket = siblingIndicesByParent.get(parentId);
    if (bucket) {
      bucket.push(i);
    } else {
      siblingIndicesByParent.set(parentId, [i]);
    }
  }

  const positions: string[] = Array<string>(count).fill('');
  for (const [, indices] of siblingIndicesByParent) {
    const keys = nKeysBetween(null, null, indices.length);
    for (let k = 0; k < indices.length; k++) {
      positions[indices[k]!] = keys[k]!;
    }
  }

  return { parentIds, depths, positions };
}
