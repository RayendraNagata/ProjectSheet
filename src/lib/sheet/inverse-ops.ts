import { buildTree, type EngineRow } from '@/engine';
import { applyOps, applyOpsAndRecalculate } from './apply-ops';
import type { DependencySnapshot, RowSnapshot, SheetOp } from './ops';
import type {
  CellValue,
  Column,
  ColumnConfig,
  ColumnMapping,
  Dependency,
  Id,
  Row,
  SheetDocument,
  ViewConfig,
} from './types';

function readSchedule(row: Row, vc: ViewConfig) {
  const rawStart = vc.startDateColId !== null ? row.cells[vc.startDateColId] : undefined;
  const rawEnd = vc.endDateColId !== null ? row.cells[vc.endDateColId] : undefined;
  const rawDur = vc.durationColId !== null ? row.cells[vc.durationColId] : undefined;
  return {
    start: typeof rawStart === 'string' ? rawStart : null,
    end: typeof rawEnd === 'string' ? rawEnd : null,
    duration: typeof rawDur === 'number' ? rawDur : null,
  };
}

function getPredecessorsFor(
  dependencies: readonly Dependency[],
  successorRowId: Id,
): { predecessorRowId: Id; lagDays: number }[] {
  return dependencies
    .filter((dep) => dep.successorRowId === successorRowId)
    .map((dep) => ({ predecessorRowId: dep.predecessorRowId, lagDays: dep.lagDays }));
}

function didSuccessorsLagChange(
  beforeDeps: readonly Dependency[],
  afterDeps: readonly Dependency[],
  successorRowId: Id,
): boolean {
  const before = getPredecessorsFor(beforeDeps, successorRowId).sort((a, b) =>
    a.predecessorRowId.localeCompare(b.predecessorRowId),
  );
  const after = getPredecessorsFor(afterDeps, successorRowId).sort((a, b) =>
    a.predecessorRowId.localeCompare(b.predecessorRowId),
  );
  if (before.length !== after.length) {
    return true;
  }
  return before.some(
    (item, idx) =>
      item.predecessorRowId !== after[idx]!.predecessorRowId ||
      item.lagDays !== after[idx]!.lagDays,
  );
}

function cloneConfig(type: Column['type'], config: ColumnConfig): ColumnConfig {
  if (type === 'SINGLE_SELECT' || type === 'MULTI_SELECT') {
    const opts =
      'options' in config && Array.isArray(config.options)
        ? config.options.map((opt) => ({ ...opt }))
        : [];
    return { options: opts };
  }
  return { ...config } as ColumnConfig;
}

function rowToSnapshot(row: Row): RowSnapshot {
  return {
    id: row.id,
    parentId: row.parentId,
    position: row.position,
    cells: { ...row.cells },
    notes: row.notes,
    links: row.links.map((l) => ({ ...l })),
    collapsed: row.collapsed,
  };
}

function depToSnapshot(dep: Dependency): DependencySnapshot {
  return {
    id: dep.id,
    predecessorRowId: dep.predecessorRowId,
    successorRowId: dep.successorRowId,
    lagDays: dep.lagDays,
  };
}

function diffMappingPatch(
  before: ViewConfig,
  after: ViewConfig,
): Partial<Omit<ViewConfig, 'sheetId' | 'updatedAt'>> | null {
  const patch: Partial<Omit<ViewConfig, 'sheetId' | 'updatedAt'>> = {};
  let hasChange = false;

  if (before.primaryColId !== after.primaryColId) {
    patch.primaryColId = before.primaryColId;
    hasChange = true;
  }

  const nullableKeys: Exclude<keyof ColumnMapping, 'primaryColId' | 'doneOptionIds'>[] = [
    'startDateColId',
    'endDateColId',
    'durationColId',
    'percentCompleteColId',
    'predecessorColId',
    'statusColId',
    'kanbanGroupByColId',
    'statusNotStartedOptionId',
    'statusInProgressOptionId',
    'statusDoneOptionId',
  ];
  for (const key of nullableKeys) {
    if (before[key] !== after[key]) {
      patch[key] = before[key];
      hasChange = true;
    }
  }

  const sameDone =
    before.doneOptionIds.length === after.doneOptionIds.length &&
    before.doneOptionIds.every((id, i) => id === after.doneOptionIds[i]);
  if (!sameDone) {
    patch.doneOptionIds = [...before.doneOptionIds];
    hasChange = true;
  }

  return hasChange ? patch : null;
}

function buildReconcileRestoreOps(before: SheetDocument, after: SheetDocument): SheetOp[] {
  const ops: SheetOp[] = [];
  const mappingPatch = diffMappingPatch(before.viewConfig, after.viewConfig);
  if (mappingPatch) {
    ops.push({ type: 'viewConfig.update', patch: mappingPatch });
  }
  if (before.sheet.autoStatusRollupEnabled !== after.sheet.autoStatusRollupEnabled) {
    ops.push({
      type: 'sheet.updateSettings',
      patch: { autoStatusRollupEnabled: before.sheet.autoStatusRollupEnabled },
    });
  }
  return ops;
}

function invertSingleOp(stepBefore: SheetDocument, stepAfter: SheetDocument, op: SheetOp): SheetOp[] {
  switch (op.type) {
    case 'cell.set': {
      const beforeRow = stepBefore.rows.find((r) => r.id === op.rowId);
      if (!beforeRow) {
        return [];
      }
      const vc = stepBefore.viewConfig;
      const isSchedule =
        op.columnId === vc.startDateColId ||
        op.columnId === vc.endDateColId ||
        op.columnId === vc.durationColId;
      if (isSchedule) {
        const prev = readSchedule(beforeRow, vc);
        const ops: SheetOp[] = [
          { type: 'row.setSchedule', rowId: op.rowId, ...prev },
        ];
        // Restore lags AFTER row.setSchedule so schedule restoration cannot re-shift or clamp lags.
        if (didSuccessorsLagChange(stepBefore.dependencies, stepAfter.dependencies, op.rowId)) {
          ops.push({
            type: 'dependencies.set',
            successorRowId: op.rowId,
            predecessors: getPredecessorsFor(stepBefore.dependencies, op.rowId),
          });
        }
        return ops;
      }
      return [
        {
          type: 'cell.set',
          rowId: op.rowId,
          columnId: op.columnId,
          value: beforeRow.cells[op.columnId] ?? null,
        },
      ];
    }

    case 'row.setSchedule': {
      const beforeRow = stepBefore.rows.find((r) => r.id === op.rowId);
      if (!beforeRow) {
        return [];
      }
      const prev = readSchedule(beforeRow, stepBefore.viewConfig);
      const ops: SheetOp[] = [
        { type: 'row.setSchedule', rowId: op.rowId, ...prev },
      ];
      // Restore lags AFTER row.setSchedule so schedule restoration cannot re-shift or clamp lags.
      if (didSuccessorsLagChange(stepBefore.dependencies, stepAfter.dependencies, op.rowId)) {
        ops.push({
          type: 'dependencies.set',
          successorRowId: op.rowId,
          predecessors: getPredecessorsFor(stepBefore.dependencies, op.rowId),
        });
      }
      return ops;
    }

    case 'rows.insert': {
      const insertedIds = new Set(op.rows.map((r) => r.id));
      const topIds = op.rows
        .filter((r) => r.parentId === null || !insertedIds.has(r.parentId))
        .map((r) => r.id);
      const ops: SheetOp[] = [{ type: 'rows.delete', rowIds: topIds }];

      // Remove any inserted dependencies that only touch pre-existing rows (rows.delete won't cascade them).
      const touchedExistingSuccessors = new Set<Id>();
      for (const dep of op.dependencies) {
        if (!insertedIds.has(dep.predecessorRowId) && !insertedIds.has(dep.successorRowId)) {
          touchedExistingSuccessors.add(dep.successorRowId);
        }
      }
      for (const succId of touchedExistingSuccessors) {
        ops.push({
          type: 'dependencies.set',
          successorRowId: succId,
          predecessors: getPredecessorsFor(stepBefore.dependencies, succId),
        });
      }

      // Restore positions of any pre-existing siblings that were rebalanced.
      const afterById = new Map(stepAfter.rows.map((r) => [r.id, r]));
      const rebalanceMoves: { rowId: Id; parentId: Id | null; position: string }[] = [];
      for (const beforeRow of stepBefore.rows) {
        const afterRow = afterById.get(beforeRow.id);
        if (afterRow && afterRow.position !== beforeRow.position) {
          rebalanceMoves.push({
            rowId: beforeRow.id,
            parentId: beforeRow.parentId,
            position: beforeRow.position,
          });
        }
      }
      if (rebalanceMoves.length > 0) {
        ops.push({ type: 'rows.move', moves: rebalanceMoves });
      }
      return ops;
    }

    case 'rows.delete': {
      const afterRowIds = new Set(stepAfter.rows.map((r) => r.id));
      const deletedRows = stepBefore.rows.filter((r) => !afterRowIds.has(r.id));
      if (deletedRows.length === 0) {
        return [];
      }
      const deletedSet = new Set(deletedRows.map((r) => r.id));
      const byId = new Map(deletedRows.map((r) => [r.id, r]));

      // Order deleted rows parents-first by building a forest of only the deleted subset.
      const engineRows: EngineRow[] = deletedRows.map((row) => ({
        id: row.id,
        parentId: row.parentId !== null && deletedSet.has(row.parentId) ? row.parentId : null,
        position: row.position,
        start: null,
        end: null,
        duration: null,
        percentComplete: null,
        statusOptionId: null,
      }));
      const tree = buildTree(engineRows);
      const orderedRows = tree.ok
        ? tree.value.order.map((id) => byId.get(id)!).filter(Boolean)
        : deletedRows;

      const afterDepIds = new Set(stepAfter.dependencies.map((d) => d.id));
      const deletedDeps = stepBefore.dependencies
        .filter((d) => !afterDepIds.has(d.id))
        .map(depToSnapshot);

      return [
        {
          type: 'rows.insert',
          rows: orderedRows.map(rowToSnapshot),
          dependencies: deletedDeps,
        },
      ];
    }

    case 'rows.move': {
      const beforeById = new Map(stepBefore.rows.map((r) => [r.id, r]));
      const afterById = new Map(stepAfter.rows.map((r) => [r.id, r]));
      const moves: { rowId: Id; parentId: Id | null; position: string }[] = [];
      const added = new Set<Id>();

      // Undo explicit moves in reverse order first so multi-move swaps remain cycle-free.
      for (let i = op.moves.length - 1; i >= 0; i--) {
        const move = op.moves[i]!;
        const beforeRow = beforeById.get(move.rowId);
        const afterRow = afterById.get(move.rowId);
        if (
          beforeRow &&
          afterRow &&
          (beforeRow.parentId !== afterRow.parentId || beforeRow.position !== afterRow.position) &&
          !added.has(beforeRow.id)
        ) {
          moves.push({
            rowId: beforeRow.id,
            parentId: beforeRow.parentId,
            position: beforeRow.position,
          });
          added.add(beforeRow.id);
        }
      }

      // Include any sibling rows whose positions changed due to rebalancing.
      for (const beforeRow of stepBefore.rows) {
        if (added.has(beforeRow.id)) continue;
        const afterRow = afterById.get(beforeRow.id);
        if (
          afterRow &&
          (beforeRow.parentId !== afterRow.parentId || beforeRow.position !== afterRow.position)
        ) {
          moves.push({
            rowId: beforeRow.id,
            parentId: beforeRow.parentId,
            position: beforeRow.position,
          });
        }
      }

      return moves.length > 0 ? [{ type: 'rows.move', moves }] : [];
    }

    case 'row.update': {
      const beforeRow = stepBefore.rows.find((r) => r.id === op.rowId);
      if (!beforeRow) {
        return [];
      }
      const patch: Partial<Pick<Row, 'notes' | 'links' | 'collapsed'>> = {};
      if (op.patch.notes !== undefined) patch.notes = beforeRow.notes;
      if (op.patch.links !== undefined) patch.links = beforeRow.links.map((l) => ({ ...l }));
      if (op.patch.collapsed !== undefined) patch.collapsed = beforeRow.collapsed;
      return [{ type: 'row.update', rowId: op.rowId, patch }];
    }

    case 'column.insert': {
      const ops: SheetOp[] = [{ type: 'column.delete', columnId: op.column.id }];
      const afterById = new Map(stepAfter.columns.map((c) => [c.id, c]));
      for (const beforeCol of stepBefore.columns) {
        const afterCol = afterById.get(beforeCol.id);
        if (afterCol && afterCol.position !== beforeCol.position) {
          ops.push({
            type: 'column.update',
            columnId: beforeCol.id,
            patch: { position: beforeCol.position },
          });
        }
      }
      return ops;
    }

    case 'column.update': {
      const beforeCol = stepBefore.columns.find((c) => c.id === op.columnId);
      if (!beforeCol) {
        return [];
      }
      const patch: Partial<
        Pick<Column, 'name' | 'position' | 'width' | 'hidden' | 'config'>
      > = {};
      if (op.patch.name !== undefined) patch.name = beforeCol.name;
      if (op.patch.position !== undefined) patch.position = beforeCol.position;
      if (op.patch.width !== undefined) patch.width = beforeCol.width;
      if (op.patch.hidden !== undefined) patch.hidden = beforeCol.hidden;
      if (op.patch.config !== undefined) patch.config = cloneConfig(beforeCol.type, beforeCol.config);

      const ops: SheetOp[] = [{ type: 'column.update', columnId: op.columnId, patch }];

      // Restore any other columns rebalanced by position change.
      const afterColById = new Map(stepAfter.columns.map((c) => [c.id, c]));
      for (const col of stepBefore.columns) {
        if (col.id === op.columnId) continue;
        const afterCol = afterColById.get(col.id);
        if (afterCol && afterCol.position !== col.position) {
          ops.push({
            type: 'column.update',
            columnId: col.id,
            patch: { position: col.position },
          });
        }
      }

      // Restore cells pruned when select options were deleted.
      const afterRowById = new Map(stepAfter.rows.map((r) => [r.id, r]));
      for (const beforeRow of stepBefore.rows) {
        const afterRow = afterRowById.get(beforeRow.id);
        if (!afterRow) continue;
        const bv = beforeRow.cells[op.columnId];
        const av = afterRow.cells[op.columnId];
        const same =
          bv === av ||
          (Array.isArray(bv) &&
            Array.isArray(av) &&
            bv.length === av.length &&
            bv.every((item, i) => item === av[i]));
        if (!same) {
          ops.push({
            type: 'cell.set',
            rowId: beforeRow.id,
            columnId: op.columnId,
            value: bv ?? null,
          });
        }
      }

      ops.push(...buildReconcileRestoreOps(stepBefore, stepAfter));
      return ops;
    }

    case 'column.changeType': {
      const beforeCol = stepBefore.columns.find((c) => c.id === op.columnId);
      if (!beforeCol) {
        return [];
      }
      const values: Record<Id, CellValue> = {};
      if (beforeCol.type !== 'PREDECESSOR') {
        for (const row of stepBefore.rows) {
          const val = row.cells[op.columnId];
          if (val !== undefined) {
            values[row.id] = Array.isArray(val) ? [...val] : val;
          }
        }
      }
      const involvesPred = beforeCol.type === 'PREDECESSOR' || op.toType === 'PREDECESSOR';
      const ops: SheetOp[] = [
        {
          type: 'column.changeType',
          columnId: op.columnId,
          toType: beforeCol.type,
          config: cloneConfig(beforeCol.type, beforeCol.config),
          values,
          ...(involvesPred ? { dependencies: stepBefore.dependencies.map(depToSnapshot) } : {}),
        },
        ...buildReconcileRestoreOps(stepBefore, stepAfter),
      ];
      return ops;
    }

    case 'column.delete': {
      const beforeCol = stepBefore.columns.find((c) => c.id === op.columnId);
      if (!beforeCol) {
        return [];
      }
      const values: Record<Id, CellValue> = {};
      if (beforeCol.type !== 'PREDECESSOR') {
        for (const row of stepBefore.rows) {
          const val = row.cells[op.columnId];
          if (val !== undefined) {
            values[row.id] = Array.isArray(val) ? [...val] : val;
          }
        }
      }
      return [
        {
          type: 'column.insert',
          column: {
            id: beforeCol.id,
            name: beforeCol.name,
            type: beforeCol.type,
            config: cloneConfig(beforeCol.type, beforeCol.config),
            position: beforeCol.position,
            width: beforeCol.width,
            hidden: beforeCol.hidden,
          },
          ...(Object.keys(values).length > 0 ? { values } : {}),
        },
        ...buildReconcileRestoreOps(stepBefore, stepAfter),
      ];
    }

    case 'dependencies.set': {
      return [
        {
          type: 'dependencies.set',
          successorRowId: op.successorRowId,
          predecessors: getPredecessorsFor(stepBefore.dependencies, op.successorRowId),
        },
      ];
    }

    case 'sheet.updateSettings': {
      const patch: Partial<SheetDocument['sheet']> = {};
      const keys = Object.keys(op.patch) as (keyof typeof op.patch)[];
      for (const key of keys) {
        if (key === 'workingWeekdays') {
          patch.workingWeekdays = [...stepBefore.sheet.workingWeekdays];
        } else {
          (patch as Record<string, unknown>)[key] = stepBefore.sheet[key];
        }
      }
      return [{ type: 'sheet.updateSettings', patch }];
    }

    case 'viewConfig.update': {
      const patch: Partial<Omit<ViewConfig, 'sheetId' | 'updatedAt'>> = {};
      const keys = Object.keys(op.patch) as (keyof typeof op.patch)[];
      for (const key of keys) {
        if (key === 'doneOptionIds') {
          patch.doneOptionIds = [...stepBefore.viewConfig.doneOptionIds];
        } else {
          (patch as Record<string, unknown>)[key] = stepBefore.viewConfig[key];
        }
      }
      return [{ type: 'viewConfig.update', patch }];
    }

    default: {
      const _exhaustive: never = op;
      return _exhaustive;
    }
  }
}

export function buildInverse(
  before: SheetDocument,
  after: SheetDocument,
  ops: readonly SheetOp[],
): SheetOp[] {
  const perOp: SheetOp[][] = [];
  let cursor = before;

  for (const op of ops) {
    const step = applyOps(cursor, [op]);
    const stepAfter = step.ok ? step.value.doc : cursor;
    perOp.push(invertSingleOp(cursor, stepAfter, op));
    cursor = stepAfter;
  }

  const inverseOps: SheetOp[] = [];
  for (let i = perOp.length - 1; i >= 0; i--) {
    inverseOps.push(...perOp[i]!);
  }

  // Post-pass: restore leaf schedule/%/status cells overwritten by irreversible recalculation effects
  // (e.g. dependencies.set pushing a leaf, autoSchedule toggle, or leaf->parent->leaf transitions).
  const sim = applyOpsAndRecalculate(after, inverseOps);
  if (sim.ok) {
    const beforeParents = new Set<Id>();
    for (const row of before.rows) {
      if (row.parentId !== null) {
        beforeParents.add(row.parentId);
      }
    }
    const simRowById = new Map(sim.value.doc.rows.map((r) => [r.id, r]));
    const vc = before.viewConfig;

    for (const beforeRow of before.rows) {
      if (beforeParents.has(beforeRow.id)) {
        continue;
      }
      const simRow = simRowById.get(beforeRow.id);
      if (!simRow) {
        continue;
      }

      const bSched = readSchedule(beforeRow, vc);
      const sSched = readSchedule(simRow, vc);
      if (
        bSched.start !== sSched.start ||
        bSched.end !== sSched.end ||
        bSched.duration !== sSched.duration
      ) {
        inverseOps.push({ type: 'row.setSchedule', rowId: beforeRow.id, ...bSched });
      }

      if (
        vc.percentCompleteColId !== null &&
        beforeRow.cells[vc.percentCompleteColId] !== simRow.cells[vc.percentCompleteColId]
      ) {
        inverseOps.push({
          type: 'cell.set',
          rowId: beforeRow.id,
          columnId: vc.percentCompleteColId,
          value: beforeRow.cells[vc.percentCompleteColId] ?? null,
        });
      }

      if (
        vc.statusColId !== null &&
        beforeRow.cells[vc.statusColId] !== simRow.cells[vc.statusColId]
      ) {
        inverseOps.push({
          type: 'cell.set',
          rowId: beforeRow.id,
          columnId: vc.statusColId,
          value: beforeRow.cells[vc.statusColId] ?? null,
        });
      }
    }
  }

  return inverseOps;
}
