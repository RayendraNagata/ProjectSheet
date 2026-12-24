import type { EngineOutcome, PredecessorSpec, RowId } from './types';

const MIN_LAG = -3650;
const MAX_LAG = 3650;
const REF_PATTERN = /^(\d+)(FS|SS|FF|SF)?(([+-])(\d+)d?)?$/i;

export function parsePredecessorText(
  text: string,
  rowIdByDisplayNumber: (n: number) => RowId | undefined,
): EngineOutcome<PredecessorSpec[]> {
  if (text.trim() === '') {
    return { ok: true, value: [] };
  }

  const parts = text.split(/[,;]/);
  const specs: PredecessorSpec[] = [];
  const seen = new Set<RowId>();

  for (const raw of parts) {
    const token = raw.replace(/\s+/g, '');
    if (token === '') {
      return {
        ok: false,
        error: {
          code: 'INVALID_PREDECESSOR_REF',
          message: `Invalid predecessor reference in "${text}".`,
        },
      };
    }

    const match = REF_PATTERN.exec(token);
    if (!match) {
      return {
        ok: false,
        error: {
          code: 'INVALID_PREDECESSOR_REF',
          message: `Invalid predecessor reference "${token}".`,
        },
      };
    }

    const type = match[2]?.toUpperCase() ?? 'FS';
    if (type !== 'FS') {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_DEPENDENCY_TYPE',
          message: `Dependency type "${type}" is not supported yet (only FS is supported).`,
        },
      };
    }

    const rowNum = Number(match[1]);
    if (!Number.isSafeInteger(rowNum) || rowNum < 1) {
      return {
        ok: false,
        error: {
          code: 'INVALID_PREDECESSOR_REF',
          message: `Invalid row number "${match[1]}".`,
        },
      };
    }

    const predecessorId = rowIdByDisplayNumber(rowNum);
    if (predecessorId === undefined) {
      return {
        ok: false,
        error: {
          code: 'INVALID_PREDECESSOR_REF',
          message: `Row #${rowNum} does not exist.`,
        },
      };
    }

    let lagDays = 0;
    if (match[4] !== undefined && match[5] !== undefined) {
      const magnitude = Number(match[5]);
      lagDays = match[4] === '-' ? (magnitude === 0 ? 0 : -magnitude) : magnitude;
      if (!Number.isSafeInteger(lagDays) || lagDays < MIN_LAG || lagDays > MAX_LAG) {
        return {
          ok: false,
          error: {
            code: 'INVALID_PREDECESSOR_REF',
            message: `Lag "${match[3]}" must be an integer between ${MIN_LAG} and ${MAX_LAG} days.`,
          },
        };
      }
    }

    if (seen.has(predecessorId)) {
      return {
        ok: false,
        error: {
          code: 'DUPLICATE_DEPENDENCY',
          message: `Duplicate predecessor row #${rowNum}.`,
          rowIds: [predecessorId],
        },
      };
    }

    seen.add(predecessorId);
    specs.push({ predecessorId, lagDays });
  }

  return { ok: true, value: specs };
}

export function formatPredecessorText(
  specs: readonly PredecessorSpec[],
  displayNumberByRowId: (id: RowId) => number,
): string {
  const entries = specs
    .map((spec) => ({ num: displayNumberByRowId(spec.predecessorId), lagDays: spec.lagDays }))
    .sort((a, b) => a.num - b.num);

  return entries
    .map(({ num, lagDays }) => {
      if (lagDays === 0) {
        return `${num}FS`;
      }
      if (lagDays > 0) {
        return `${num}FS+${lagDays}d`;
      }
      return `${num}FS${lagDays}d`;
    })
    .join(', ');
}
