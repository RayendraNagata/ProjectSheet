import {
  parsePredecessorText,
  type EngineErrorCode,
  type EngineResult,
} from '@/engine';
import type { DomainErrorCode, SheetOp } from './ops';
import { buildDocumentTree } from './tree-ops';
import type { Dependency, Id, SheetDocument } from './types';

export const PREDECESSOR_LAG_MIN = -3650;
export const PREDECESSOR_LAG_MAX = 3650;

export interface DisplayNumberMaps {
  displayNumberByRowId: ReadonlyMap<Id, number>;
  rowIdByDisplayNumber: ReadonlyMap<number, Id>;
}

export interface PredecessorErrorInput {
  code: DomainErrorCode | EngineErrorCode;
  message: string;
  rowIds?: readonly Id[];
  details?: unknown;
}

export interface PlanPredecessorEditParams {
  doc: SheetDocument;
  result: EngineResult | null;
  rowId: Id;
  rawText: string;
  isReadOnly?: boolean;
  columnName?: string;
}

export type PlanPredecessorEditOutcome =
  | { ok: true; skipped: true }
  | {
      ok: true;
      skipped: false;
      op: Extract<SheetOp, { type: 'dependencies.set' }>;
      label: string;
    }
  | { ok: false; code: DomainErrorCode; message: string };

export function buildDisplayNumberMaps(
  doc: SheetDocument,
  result: EngineResult | null,
): DisplayNumberMaps {
  const displayNumberByRowId = new Map<Id, number>();
  const rowIdByDisplayNumber = new Map<number, Id>();

  // Always derive from the full tree so display numbers ignore collapse, filter, and sort.
  if (result !== null) {
    for (const [rowId, computed] of result.rows) {
      displayNumberByRowId.set(rowId, computed.displayNumber);
      rowIdByDisplayNumber.set(computed.displayNumber, rowId);
    }
    return { displayNumberByRowId, rowIdByDisplayNumber };
  }

  const tree = buildDocumentTree(doc.rows);
  for (const [rowId, displayNumber] of tree.displayNumber) {
    displayNumberByRowId.set(rowId, displayNumber);
    rowIdByDisplayNumber.set(displayNumber, rowId);
  }
  return { displayNumberByRowId, rowIdByDisplayNumber };
}

export function arePredecessorSetsEqual(
  dependencies: readonly Dependency[],
  successorRowId: Id,
  nextPredecessors: readonly { predecessorRowId: Id; lagDays: number }[],
): boolean {
  const currentByPred = new Map<Id, number>();
  for (const dep of dependencies) {
    if (dep.successorRowId === successorRowId) {
      currentByPred.set(dep.predecessorRowId, dep.lagDays);
    }
  }
  if (currentByPred.size !== nextPredecessors.length) {
    return false;
  }
  const seen = new Set<Id>();
  for (const next of nextPredecessors) {
    if (seen.has(next.predecessorRowId)) {
      return false;
    }
    seen.add(next.predecessorRowId);
    if (currentByPred.get(next.predecessorRowId) !== next.lagDays) {
      return false;
    }
  }
  return true;
}

function extractErrorRowIds(error: PredecessorErrorInput): readonly Id[] {
  if (error.rowIds !== undefined) {
    return error.rowIds;
  }
  if (
    Array.isArray(error.details) &&
    error.details.every((item): item is Id => typeof item === 'string')
  ) {
    return error.details;
  }
  return [];
}

export function formatPredecessorError(
  error: PredecessorErrorInput,
  displayNumberByRowId: ReadonlyMap<Id, number>,
): string {
  const rowIds = extractErrorRowIds(error);

  switch (error.code) {
    case 'UNSUPPORTED_DEPENDENCY_TYPE':
      return 'Only Finish-to-Start (FS) dependencies are supported';

    case 'CYCLE_DEPENDENCY': {
      if (rowIds.length > 0) {
        const nums: number[] = [];
        for (const id of rowIds) {
          const num = displayNumberByRowId.get(id);
          if (num === undefined) {
            return 'Circular dependency detected';
          }
          nums.push(num);
        }
        return `Circular dependency: ${nums.join(' → ')}`;
      }
      return 'Circular dependency detected';
    }

    case 'SELF_DEPENDENCY': {
      const id = rowIds[0];
      const num = id !== undefined ? displayNumberByRowId.get(id) : undefined;
      return num !== undefined ? `Row ${num} cannot depend on itself` : 'A row cannot depend on itself';
    }

    case 'DUPLICATE_DEPENDENCY': {
      // predecessor-text.ts emits [predecessorId]; graph.ts emits [predecessorId, successorId].
      const predId = rowIds[0];
      const predNum = predId !== undefined ? displayNumberByRowId.get(predId) : undefined;
      return predNum !== undefined ? `Duplicate predecessor: row ${predNum}` : 'Duplicate predecessor row';
    }

    case 'PARENT_CANNOT_BE_SUCCESSOR': {
      const id = rowIds[0];
      const num = id !== undefined ? displayNumberByRowId.get(id) : undefined;
      return num !== undefined
        ? `Parent row ${num} cannot have predecessors`
        : 'Parent rows cannot have predecessors';
    }

    case 'DEPENDENCY_ANCESTOR_DESCENDANT': {
      // graph.ts emits [predecessorId, successorId].
      const predId = rowIds[0];
      const succId = rowIds[1];
      const predNum = predId !== undefined ? displayNumberByRowId.get(predId) : undefined;
      const succNum = succId !== undefined ? displayNumberByRowId.get(succId) : undefined;
      if (predNum !== undefined && succNum !== undefined) {
        return `Row ${succNum} cannot depend on row ${predNum} (parent/child relationship)`;
      }
      return 'A row cannot depend on its own ancestor or descendant';
    }

    case 'INVALID_PREDECESSOR_REF':
    case 'VALIDATION_ERROR':
      return /\bLag\b.*between -3650 and 3650/i.test(error.message)
        ? `Lag must be between ${PREDECESSOR_LAG_MIN} and ${PREDECESSOR_LAG_MAX} days`
        : error.message;

    case 'UNKNOWN_ROW':
      return 'One or more referenced rows no longer exist';

    case 'READ_ONLY_CELL':
      return 'Parent rows cannot have predecessors';

    default:
      return error.message;
  }
}

export function planPredecessorEdit({
  doc,
  result,
  rowId,
  rawText,
  isReadOnly = false,
  columnName = 'Predecessors',
}: PlanPredecessorEditParams): PlanPredecessorEditOutcome {
  if (!doc.rows.some((row) => row.id === rowId)) {
    return { ok: false, code: 'NOT_FOUND', message: 'Row not found.' };
  }

  const { displayNumberByRowId, rowIdByDisplayNumber } = buildDisplayNumberMaps(doc, result);
  const isParent = doc.rows.some((row) => row.parentId === rowId);
  if (isReadOnly || isParent) {
    return {
      ok: false,
      code: 'PARENT_CANNOT_BE_SUCCESSOR',
      message: formatPredecessorError(
        { code: 'PARENT_CANNOT_BE_SUCCESSOR', message: '', rowIds: [rowId] },
        displayNumberByRowId,
      ),
    };
  }

  const parsed = parsePredecessorText(rawText, (n) => rowIdByDisplayNumber.get(n));
  if (!parsed.ok) {
    return {
      ok: false,
      code: parsed.error.code,
      message: formatPredecessorError(parsed.error, displayNumberByRowId),
    };
  }

  for (const spec of parsed.value) {
    if (
      !Number.isInteger(spec.lagDays) ||
      spec.lagDays < PREDECESSOR_LAG_MIN ||
      spec.lagDays > PREDECESSOR_LAG_MAX
    ) {
      return {
        ok: false,
        code: 'INVALID_PREDECESSOR_REF',
        message: `Lag must be between ${PREDECESSOR_LAG_MIN} and ${PREDECESSOR_LAG_MAX} days`,
      };
    }
  }

  const predecessors = parsed.value.map((spec) => ({
    predecessorRowId: spec.predecessorId,
    lagDays: spec.lagDays,
  }));

  if (arePredecessorSetsEqual(doc.dependencies, rowId, predecessors)) {
    return { ok: true, skipped: true };
  }

  return {
    ok: true,
    skipped: false,
    op: {
      type: 'dependencies.set',
      successorRowId: rowId,
      predecessors,
    },
    label: predecessors.length === 0 ? `Clear ${columnName}` : `Edit ${columnName}`,
  };
}
