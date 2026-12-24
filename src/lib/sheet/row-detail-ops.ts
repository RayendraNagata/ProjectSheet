import type { EngineResult } from '@/engine';
import { compareByPosition } from '@/lib/fractional-index';
import { isValidCellUrl } from './cell-values';
import type { DomainErrorCode, SheetOp } from './ops';
import {
  PREDECESSOR_LAG_MAX,
  PREDECESSOR_LAG_MIN,
  arePredecessorSetsEqual,
  buildDisplayNumberMaps,
  formatPredecessorError,
} from './predecessor-edit';
import type { Column, Id, Row, RowLink, SheetDocument } from './types';

export const ROW_NOTES_MAX = 100_000;
export const ROW_LINKS_MAX = 50;
export const ROW_LINK_LABEL_MAX = 200;

const INVALID_URL_MESSAGE = 'Enter a valid http:, https:, or mailto: URL.';
const LAG_RANGE_MESSAGE = `Lag must be between ${PREDECESSOR_LAG_MIN} and ${PREDECESSOR_LAG_MAX} days`;

export interface RowBreadcrumb {
  rowId: Id;
  displayNumber: number;
  title: string;
}

export interface PredecessorItem {
  dependencyId: Id;
  predecessorRowId: Id;
  displayNumber: number;
  title: string;
  lagDays: number;
}

export interface PredecessorCandidate {
  rowId: Id;
  displayNumber: number;
  title: string;
}

export type RowDetailPlanOutcome<T extends SheetOp = SheetOp> =
  | { ok: true; skipped: true }
  | { ok: true; skipped: false; op: T; label: string }
  | { ok: false; code: DomainErrorCode; message: string };

export function getRowTitle(row: Row, primaryColId: Id): string {
  const raw = row.cells[primaryColId];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return 'Untitled row';
}

export function getRowAncestorBreadcrumbs(
  doc: SheetDocument,
  result: EngineResult | null,
  rowId: Id,
): RowBreadcrumb[] {
  const rowById = new Map<Id, Row>();
  for (const row of doc.rows) {
    rowById.set(row.id, row);
  }
  const start = rowById.get(rowId);
  if (!start || start.parentId === null) {
    return [];
  }

  const { displayNumberByRowId } = buildDisplayNumberMaps(doc, result);
  const visited = new Set<Id>([rowId]);
  const ancestors: RowBreadcrumb[] = [];

  let currentId: Id | null = start.parentId;
  while (currentId !== null && !visited.has(currentId)) {
    visited.add(currentId);
    const parent = rowById.get(currentId);
    if (!parent) {
      break;
    }
    ancestors.push({
      rowId: parent.id,
      displayNumber: displayNumberByRowId.get(parent.id) ?? 0,
      title: getRowTitle(parent, doc.viewConfig.primaryColId),
    });
    currentId = parent.parentId;
  }

  ancestors.reverse();
  return ancestors;
}

export function getDrawerFieldColumns(columns: readonly Column[], primaryColId: Id): Column[] {
  return columns
    .filter((col) => col.id !== primaryColId && col.type !== 'PREDECESSOR')
    .sort(compareByPosition);
}

export function getSafeMarkdownHref(href: string | undefined): string | null {
  if (typeof href !== 'string') {
    return null;
  }
  const trimmed = href.trim();
  return isValidCellUrl(trimmed) ? trimmed : null;
}

export function getLinkDisplayLabel(link: Pick<RowLink, 'url' | 'label'>): string {
  const trimmedLabel = link.label.trim();
  if (trimmedLabel.length > 0) {
    return trimmedLabel;
  }
  try {
    const parsed = new URL(link.url);
    if (parsed.hostname.length > 0) {
      return parsed.hostname;
    }
    if (parsed.protocol === 'mailto:') {
      return link.url.slice('mailto:'.length);
    }
  } catch {
    // Fall back to the raw URL string if malformed.
  }
  return link.url;
}

function validateLinkFields(
  url: string,
  label: string,
): { ok: true; url: string; label: string } | { ok: false; code: DomainErrorCode; message: string } {
  const trimmedUrl = url.trim();
  const trimmedLabel = label.trim();

  if (trimmedUrl === '' || !isValidCellUrl(trimmedUrl)) {
    return { ok: false, code: 'VALIDATION_ERROR', message: INVALID_URL_MESSAGE };
  }
  if (trimmedLabel.length > ROW_LINK_LABEL_MAX) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: `Link label must be at most ${ROW_LINK_LABEL_MAX} characters.`,
    };
  }
  return { ok: true, url: trimmedUrl, label: trimmedLabel };
}

export function planUpdateRowNotes({
  doc,
  rowId,
  notes,
}: {
  doc: SheetDocument;
  rowId: Id;
  notes: string;
}): RowDetailPlanOutcome<Extract<SheetOp, { type: 'row.update' }>> {
  const row = doc.rows.find((r) => r.id === rowId);
  if (!row) {
    return { ok: false, code: 'NOT_FOUND', message: 'Row not found.' };
  }

  const normalized = notes.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  if (normalized.length > ROW_NOTES_MAX) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: `Row notes must be at most ${ROW_NOTES_MAX} characters.`,
    };
  }

  if (normalized === row.notes) {
    return { ok: true, skipped: true };
  }

  return {
    ok: true,
    skipped: false,
    op: { type: 'row.update', rowId, patch: { notes: normalized } },
    label: normalized === '' ? 'Clear notes' : 'Edit notes',
  };
}

export function planAddRowLink({
  doc,
  rowId,
  url,
  label,
  createLinkId,
}: {
  doc: SheetDocument;
  rowId: Id;
  url: string;
  label: string;
  createLinkId?: () => Id;
}): RowDetailPlanOutcome<Extract<SheetOp, { type: 'row.update' }>> {
  const row = doc.rows.find((r) => r.id === rowId);
  if (!row) {
    return { ok: false, code: 'NOT_FOUND', message: 'Row not found.' };
  }
  if (row.links.length >= ROW_LINKS_MAX) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: `A row can have at most ${ROW_LINKS_MAX} reference links.`,
    };
  }

  const validated = validateLinkFields(url, label);
  if (!validated.ok) {
    return validated;
  }

  const id = (createLinkId ?? (() => crypto.randomUUID()))();
  const nextLinks: RowLink[] = [
    ...row.links.map((l) => ({ ...l })),
    { id, url: validated.url, label: validated.label },
  ];

  return {
    ok: true,
    skipped: false,
    op: { type: 'row.update', rowId, patch: { links: nextLinks } },
    label: 'Add link',
  };
}

export function planUpdateRowLink({
  doc,
  rowId,
  linkId,
  url,
  label,
}: {
  doc: SheetDocument;
  rowId: Id;
  linkId: Id;
  url: string;
  label: string;
}): RowDetailPlanOutcome<Extract<SheetOp, { type: 'row.update' }>> {
  const row = doc.rows.find((r) => r.id === rowId);
  if (!row) {
    return { ok: false, code: 'NOT_FOUND', message: 'Row not found.' };
  }
  const existing = row.links.find((l) => l.id === linkId);
  if (!existing) {
    return { ok: false, code: 'NOT_FOUND', message: 'Link not found.' };
  }

  const validated = validateLinkFields(url, label);
  if (!validated.ok) {
    return validated;
  }

  if (existing.url === validated.url && existing.label === validated.label) {
    return { ok: true, skipped: true };
  }

  const nextLinks: RowLink[] = row.links.map((l) =>
    l.id === linkId ? { id: l.id, url: validated.url, label: validated.label } : { ...l },
  );

  return {
    ok: true,
    skipped: false,
    op: { type: 'row.update', rowId, patch: { links: nextLinks } },
    label: 'Edit link',
  };
}

export function planRemoveRowLink({
  doc,
  rowId,
  linkId,
}: {
  doc: SheetDocument;
  rowId: Id;
  linkId: Id;
}): RowDetailPlanOutcome<Extract<SheetOp, { type: 'row.update' }>> {
  const row = doc.rows.find((r) => r.id === rowId);
  if (!row) {
    return { ok: false, code: 'NOT_FOUND', message: 'Row not found.' };
  }
  if (!row.links.some((l) => l.id === linkId)) {
    return { ok: true, skipped: true };
  }

  const nextLinks: RowLink[] = row.links.filter((l) => l.id !== linkId).map((l) => ({ ...l }));

  return {
    ok: true,
    skipped: false,
    op: { type: 'row.update', rowId, patch: { links: nextLinks } },
    label: 'Remove link',
  };
}

export function getPredecessorItems(
  doc: SheetDocument,
  result: EngineResult | null,
  successorRowId: Id,
): PredecessorItem[] {
  const rowById = new Map<Id, Row>();
  for (const row of doc.rows) {
    rowById.set(row.id, row);
  }
  const { displayNumberByRowId } = buildDisplayNumberMaps(doc, result);

  const items: PredecessorItem[] = [];
  for (const dep of doc.dependencies) {
    if (dep.successorRowId !== successorRowId) {
      continue;
    }
    const predRow = rowById.get(dep.predecessorRowId);
    if (!predRow) {
      continue;
    }
    items.push({
      dependencyId: dep.id,
      predecessorRowId: dep.predecessorRowId,
      displayNumber: displayNumberByRowId.get(dep.predecessorRowId) ?? 0,
      title: getRowTitle(predRow, doc.viewConfig.primaryColId),
      lagDays: dep.lagDays,
    });
  }

  items.sort((a, b) => a.displayNumber - b.displayNumber);
  return items;
}

export function getPredecessorCandidates(
  doc: SheetDocument,
  result: EngineResult | null,
  successorRowId: Id,
): PredecessorCandidate[] {
  const existingPredIds = new Set<Id>();
  for (const dep of doc.dependencies) {
    if (dep.successorRowId === successorRowId) {
      existingPredIds.add(dep.predecessorRowId);
    }
  }

  const rowById = new Map<Id, Row>();
  for (const row of doc.rows) {
    rowById.set(row.id, row);
  }
  const { rowIdByDisplayNumber } = buildDisplayNumberMaps(doc, result);

  const candidates: PredecessorCandidate[] = [];
  const entries = [...rowIdByDisplayNumber.entries()].sort((a, b) => a[0] - b[0]);
  for (const [displayNumber, rowId] of entries) {
    if (rowId === successorRowId || existingPredIds.has(rowId)) {
      continue;
    }
    const row = rowById.get(rowId);
    if (!row) {
      continue;
    }
    candidates.push({
      rowId,
      displayNumber,
      title: getRowTitle(row, doc.viewConfig.primaryColId),
    });
  }
  return candidates;
}

function validateLagDays(
  lagDays: number,
): { ok: true } | { ok: false; code: DomainErrorCode; message: string } {
  if (!Number.isInteger(lagDays) || lagDays < PREDECESSOR_LAG_MIN || lagDays > PREDECESSOR_LAG_MAX) {
    return { ok: false, code: 'INVALID_PREDECESSOR_REF', message: LAG_RANGE_MESSAGE };
  }
  return { ok: true };
}

function checkPredecessorWritable(
  doc: SheetDocument,
  result: EngineResult | null,
  successorRowId: Id,
  isReadOnly?: boolean,
):
  | { ok: true; displayNumberByRowId: ReadonlyMap<Id, number> }
  | { ok: false; code: DomainErrorCode; message: string } {
  if (!doc.rows.some((r) => r.id === successorRowId)) {
    return { ok: false, code: 'NOT_FOUND', message: 'Row not found.' };
  }
  const { displayNumberByRowId } = buildDisplayNumberMaps(doc, result);
  const isParent = doc.rows.some((r) => r.parentId === successorRowId);
  if (isReadOnly === true || isParent) {
    return {
      ok: false,
      code: 'PARENT_CANNOT_BE_SUCCESSOR',
      message: formatPredecessorError(
        { code: 'PARENT_CANNOT_BE_SUCCESSOR', message: '', rowIds: [successorRowId] },
        displayNumberByRowId,
      ),
    };
  }
  return { ok: true, displayNumberByRowId };
}

function getExistingPredecessorTargets(doc: SheetDocument, successorRowId: Id) {
  return doc.dependencies
    .filter((dep) => dep.successorRowId === successorRowId)
    .map((dep) => ({ predecessorRowId: dep.predecessorRowId, lagDays: dep.lagDays }));
}

export function planAddPredecessor({
  doc,
  result,
  successorRowId,
  predecessorRowId,
  lagDays,
  isReadOnly,
}: {
  doc: SheetDocument;
  result: EngineResult | null;
  successorRowId: Id;
  predecessorRowId: Id;
  lagDays: number;
  isReadOnly?: boolean;
}): RowDetailPlanOutcome<Extract<SheetOp, { type: 'dependencies.set' }>> {
  const writable = checkPredecessorWritable(doc, result, successorRowId, isReadOnly);
  if (!writable.ok) {
    return writable;
  }
  const lagCheck = validateLagDays(lagDays);
  if (!lagCheck.ok) {
    return lagCheck;
  }
  if (!doc.rows.some((r) => r.id === predecessorRowId)) {
    return {
      ok: false,
      code: 'UNKNOWN_ROW',
      message: formatPredecessorError(
        { code: 'UNKNOWN_ROW', message: '', rowIds: [predecessorRowId] },
        writable.displayNumberByRowId,
      ),
    };
  }
  if (predecessorRowId === successorRowId) {
    return {
      ok: false,
      code: 'SELF_DEPENDENCY',
      message: formatPredecessorError(
        { code: 'SELF_DEPENDENCY', message: '', rowIds: [successorRowId] },
        writable.displayNumberByRowId,
      ),
    };
  }

  const existing = getExistingPredecessorTargets(doc, successorRowId);
  if (existing.some((item) => item.predecessorRowId === predecessorRowId)) {
    return {
      ok: false,
      code: 'DUPLICATE_DEPENDENCY',
      message: formatPredecessorError(
        { code: 'DUPLICATE_DEPENDENCY', message: '', rowIds: [predecessorRowId, successorRowId] },
        writable.displayNumberByRowId,
      ),
    };
  }

  const nextPredecessors = [...existing, { predecessorRowId, lagDays }];
  if (arePredecessorSetsEqual(doc.dependencies, successorRowId, nextPredecessors)) {
    return { ok: true, skipped: true };
  }

  return {
    ok: true,
    skipped: false,
    op: {
      type: 'dependencies.set',
      successorRowId,
      predecessors: nextPredecessors,
    },
    label: 'Add predecessor',
  };
}

export function planUpdatePredecessorLag({
  doc,
  result,
  successorRowId,
  predecessorRowId,
  lagDays,
  isReadOnly,
}: {
  doc: SheetDocument;
  result: EngineResult | null;
  successorRowId: Id;
  predecessorRowId: Id;
  lagDays: number;
  isReadOnly?: boolean;
}): RowDetailPlanOutcome<Extract<SheetOp, { type: 'dependencies.set' }>> {
  const writable = checkPredecessorWritable(doc, result, successorRowId, isReadOnly);
  if (!writable.ok) {
    return writable;
  }
  const lagCheck = validateLagDays(lagDays);
  if (!lagCheck.ok) {
    return lagCheck;
  }

  const existing = getExistingPredecessorTargets(doc, successorRowId);
  if (!existing.some((item) => item.predecessorRowId === predecessorRowId)) {
    return { ok: false, code: 'NOT_FOUND', message: 'Predecessor link not found.' };
  }

  const nextPredecessors = existing.map((item) =>
    item.predecessorRowId === predecessorRowId ? { predecessorRowId, lagDays } : item,
  );
  if (arePredecessorSetsEqual(doc.dependencies, successorRowId, nextPredecessors)) {
    return { ok: true, skipped: true };
  }

  return {
    ok: true,
    skipped: false,
    op: {
      type: 'dependencies.set',
      successorRowId,
      predecessors: nextPredecessors,
    },
    label: 'Edit predecessor lag',
  };
}

export function planRemovePredecessor({
  doc,
  result,
  successorRowId,
  predecessorRowId,
  isReadOnly,
}: {
  doc: SheetDocument;
  result: EngineResult | null;
  successorRowId: Id;
  predecessorRowId: Id;
  isReadOnly?: boolean;
}): RowDetailPlanOutcome<Extract<SheetOp, { type: 'dependencies.set' }>> {
  const writable = checkPredecessorWritable(doc, result, successorRowId, isReadOnly);
  if (!writable.ok) {
    return writable;
  }

  const existing = getExistingPredecessorTargets(doc, successorRowId);
  const nextPredecessors = existing.filter((item) => item.predecessorRowId !== predecessorRowId);
  if (arePredecessorSetsEqual(doc.dependencies, successorRowId, nextPredecessors)) {
    return { ok: true, skipped: true };
  }

  return {
    ok: true,
    skipped: false,
    op: {
      type: 'dependencies.set',
      successorRowId,
      predecessors: nextPredecessors,
    },
    label: 'Remove predecessor',
  };
}
