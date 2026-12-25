import {
  validateDependencySet,
  type ComputedRow,
  type EngineErrorCode,
  type EngineResult,
  type PredecessorSpec,
} from '@/engine';
import { toEngineInput } from '@/lib/sheet/engine-adapter';
import type { SheetOp } from '@/lib/sheet/ops';
import { buildDisplayNumberMaps, formatPredecessorError } from '@/lib/sheet/predecessor-edit';
import type { Dependency, Id, SheetDocument } from '@/lib/sheet/types';
import type { VisibleRow } from '@/lib/sheet/visible-rows';
import { ROW_HEIGHT } from '../sheet/layout-constants';
import {
  getRowBarAnchor,
  type GanttBarAnchor,
  type GanttScheduleOverride,
} from './gantt-bar-geometry';
import type { TimelineRange } from './timeline';

export const ARROW_STUB_PX = 10;
export const ARROW_DIRECT_MIN_GAP = ARROW_STUB_PX * 2;
export const ARROW_CORNER_RADIUS = 4;

export const CONNECTOR_HANDLE_OFFSET = 8;
export const CONNECTOR_HANDLE_RADIUS = 4;
export const CONNECTOR_HIT_EXTEND = 15;
export const CONNECTOR_HIT_HEIGHT = 14;
export const CONNECT_TARGET_HIT_PAD_X = 6;

export interface Point {
  x: number;
  y: number;
}

export interface DependencyElbowPath {
  path: string;
  kind: 'direct' | 'wrap';
  points: readonly Point[];
}

export interface GanttDependencyArrow {
  id: Id;
  dependency: Dependency;
  predecessorRowId: Id;
  successorRowId: Id;
  predDisplayNumber: number;
  succDisplayNumber: number;
  path: string;
  routingKind: 'direct' | 'wrap';
  isCritical: boolean;
  isContext: boolean;
  tooltip: string;
}

export interface ConnectorHandleGeometry {
  cx: number;
  cy: number;
  visualRadius: number;
  hitRect: { x: number; y: number; width: number; height: number };
}

export interface GanttConnectHitTarget {
  rowId: Id;
  rowIndex: number;
  anchor: GanttBarAnchor;
}

export type ValidateCreateDependencyOutcome =
  | {
      ok: true;
      predDisplayNumber: number;
      succDisplayNumber: number;
      nextPredecessors: { predecessorRowId: Id; lagDays: number }[];
    }
  | { ok: false; code: EngineErrorCode; message: string };

export type PlanCreateDependencyOutcome =
  | {
      ok: true;
      op: Extract<SheetOp, { type: 'dependencies.set' }>;
      label: string;
    }
  | { ok: false; code: EngineErrorCode; message: string };

export type PlanDeleteDependencyOutcome =
  | {
      ok: true;
      op: Extract<SheetOp, { type: 'dependencies.set' }>;
      label: string;
    }
  | { ok: false; code: 'NOT_FOUND'; message: string };

function fmt(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function formatFsLag(lagDays: number): string {
  if (lagDays === 0) {
    return 'FS';
  }
  return lagDays > 0 ? `FS+${lagDays}d` : `FS${lagDays}d`;
}

export function formatDependencyTooltip(
  dep: Pick<Dependency, 'lagDays'>,
  predDisplayNumber: number,
  succDisplayNumber: number,
): string {
  return `Row ${predDisplayNumber} → Row ${succDisplayNumber} (${formatFsLag(dep.lagDays)}) — Click to select, Delete to remove`;
}

export function formatDependencyAriaLabel(
  dep: Pick<Dependency, 'lagDays'>,
  predDisplayNumber: number,
  succDisplayNumber: number,
): string {
  return `Dependency from Row ${predDisplayNumber} to Row ${succDisplayNumber} (${formatFsLag(dep.lagDays)}). Press Enter to select, Delete to remove.`;
}

export type GanttDependencyKeyAction = 'select' | 'delete' | 'deselect' | null;

export function resolveGanttDependencyKeyAction(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}): GanttDependencyKeyAction {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    return 'select';
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    return 'delete';
  }
  if (event.key === 'Escape') {
    return 'deselect';
  }
  return null;
}

export function buildOrthogonalRoundedPath(
  points: readonly Point[],
  radius = ARROW_CORNER_RADIUS,
): string {
  const deduped: Point[] = [];
  for (const pt of points) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
      return '';
    }
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.5) {
      deduped.push(pt);
    }
  }

  if (deduped.length < 2) {
    return '';
  }

  const first = deduped[0]!;
  const commands: string[] = [`M ${fmt(first.x)} ${fmt(first.y)}`];

  for (let i = 1; i < deduped.length - 1; i++) {
    const prev = deduped[i - 1]!;
    const curr = deduped[i]!;
    const next = deduped[i + 1]!;

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;

    const d1 = Math.hypot(dx1, dy1);
    const d2 = Math.hypot(dx2, dy2);

    // Emit straight lines for degenerate/near-zero or collinear segments.
    const cross = Math.abs(dx1 * dy2 - dy1 * dx2);
    if (d1 < 0.5 || d2 < 0.5 || cross < 1e-6) {
      commands.push(`L ${fmt(curr.x)} ${fmt(curr.y)}`);
      continue;
    }

    const r = Math.min(radius, d1 / 2, d2 / 2);
    if (r < 0.5) {
      commands.push(`L ${fmt(curr.x)} ${fmt(curr.y)}`);
      continue;
    }

    const beforeX = curr.x - (dx1 / d1) * r;
    const beforeY = curr.y - (dy1 / d1) * r;
    const afterX = curr.x + (dx2 / d2) * r;
    const afterY = curr.y + (dy2 / d2) * r;

    commands.push(
      `L ${fmt(beforeX)} ${fmt(beforeY)} Q ${fmt(curr.x)} ${fmt(curr.y)} ${fmt(afterX)} ${fmt(afterY)}`,
    );
  }

  const last = deduped[deduped.length - 1]!;
  commands.push(`L ${fmt(last.x)} ${fmt(last.y)}`);
  return commands.join(' ');
}

export function buildDependencyElbowPath(from: Point, to: Point): DependencyElbowPath {
  const gap = to.x - from.x;

  if (Math.abs(to.y - from.y) < 0.5 && gap >= 2) {
    const points: Point[] = [from, to];
    return {
      path: buildOrthogonalRoundedPath(points),
      kind: 'direct',
      points,
    };
  }

  if (gap >= ARROW_DIRECT_MIN_GAP) {
    const elbowX = from.x + Math.min(14, gap / 2);
    const points: Point[] = [
      from,
      { x: elbowX, y: from.y },
      { x: elbowX, y: to.y },
      to,
    ];
    return {
      path: buildOrthogonalRoundedPath(points),
      kind: 'direct',
      points,
    };
  }

  const exitX = from.x + ARROW_STUB_PX;
  const entryX = to.x - ARROW_STUB_PX;
  const sign = to.y >= from.y ? 1 : -1;
  // Route along the empty seam between rows (ROW_HEIGHT = 36, bars sit inside +8..+28).
  const corridorY =
    Math.abs(to.y - from.y) < 0.5
      ? from.y + ROW_HEIGHT / 2
      : to.y - sign * (ROW_HEIGHT / 2);
  const points: Point[] = [
    from,
    { x: exitX, y: from.y },
    { x: exitX, y: corridorY },
    { x: entryX, y: corridorY },
    { x: entryX, y: to.y },
    to,
  ];
  return {
    path: buildOrthogonalRoundedPath(points),
    kind: 'wrap',
    points,
  };
}

export function computeVisibleDependencyArrows(params: {
  dependencies: readonly Dependency[];
  result: EngineResult | null;
  visibleRows: readonly VisibleRow[];
  virtualItems: readonly { index: number }[];
  range: TimelineRange;
  previewScheduleByRowId?: ReadonlyMap<Id, GanttScheduleOverride>;
  criticalDependencyIds?: ReadonlySet<Id>;
}): GanttDependencyArrow[] {
  const {
    dependencies,
    result,
    visibleRows,
    virtualItems,
    range,
    previewScheduleByRowId,
    criticalDependencyIds,
  } = params;

  if (virtualItems.length === 0 || dependencies.length === 0 || visibleRows.length === 0) {
    return [];
  }

  let firstVirtualIndex = Infinity;
  let lastVirtualIndex = -Infinity;
  for (const item of virtualItems) {
    if (item.index < firstVirtualIndex) firstVirtualIndex = item.index;
    if (item.index > lastVirtualIndex) lastVirtualIndex = item.index;
  }

  // Build lookup once so culling stays strictly O(V + E).
  const visibleIndexByRowId = new Map<Id, number>();
  for (let i = 0; i < visibleRows.length; i++) {
    visibleIndexByRowId.set(visibleRows[i]!.rowId, i);
  }

  const anchorCache = new Map<Id, GanttBarAnchor | null>();
  const getAnchor = (
    rowId: Id,
    rowIndex: number,
    computed: ComputedRow | undefined,
  ): GanttBarAnchor | null => {
    const cached = anchorCache.get(rowId);
    if (cached !== undefined) {
      return cached;
    }
    const anchor = getRowBarAnchor(
      computed,
      rowIndex,
      range,
      previewScheduleByRowId?.get(rowId),
    );
    anchorCache.set(rowId, anchor);
    return anchor;
  };

  const arrows: GanttDependencyArrow[] = [];
  for (const dep of dependencies) {
    const predIndex = visibleIndexByRowId.get(dep.predecessorRowId);
    const succIndex = visibleIndexByRowId.get(dep.successorRowId);
    if (predIndex === undefined || succIndex === undefined) {
      continue;
    }

    const predVisible = visibleRows[predIndex]!;
    const succVisible = visibleRows[succIndex]!;
    const predComputed = result?.rows.get(dep.predecessorRowId);
    const succComputed = result?.rows.get(dep.successorRowId);

    // Dormant dependencies whose successor became a parent are ignored (SCHEDULING_ENGINE §3).
    if (succVisible.isParent || succComputed?.isParent === true) {
      continue;
    }

    const minIdx = Math.min(predIndex, succIndex);
    const maxIdx = Math.max(predIndex, succIndex);
    if (maxIdx < firstVirtualIndex || minIdx > lastVirtualIndex) {
      continue;
    }

    const predAnchor = getAnchor(dep.predecessorRowId, predIndex, predComputed);
    const succAnchor = getAnchor(dep.successorRowId, succIndex, succComputed);
    if (!predAnchor || !succAnchor) {
      continue;
    }

    const elbow = buildDependencyElbowPath(
      { x: predAnchor.rightX, y: predAnchor.centerY },
      { x: succAnchor.leftX, y: succAnchor.centerY },
    );

    arrows.push({
      id: dep.id,
      dependency: dep,
      predecessorRowId: dep.predecessorRowId,
      successorRowId: dep.successorRowId,
      predDisplayNumber: predVisible.displayNumber,
      succDisplayNumber: succVisible.displayNumber,
      path: elbow.path,
      routingKind: elbow.kind,
      isCritical: criticalDependencyIds?.has(dep.id) ?? false,
      isContext: predVisible.isContext || succVisible.isContext,
      tooltip: formatDependencyTooltip(dep, predVisible.displayNumber, succVisible.displayNumber),
    });
  }

  return arrows;
}

export function getConnectorHandleGeometry(
  geometry: Pick<GanttBarAnchor, 'rightX' | 'centerY'>,
  totalWidth: number,
  resizeRightEndX?: number | null,
): ConnectorHandleGeometry {
  const cx = Math.min(
    Math.max(CONNECTOR_HANDLE_RADIUS + 1, totalWidth - CONNECTOR_HANDLE_RADIUS - 1),
    geometry.rightX + CONNECTOR_HANDLE_OFFSET,
  );
  const hitLeft =
    resizeRightEndX !== undefined && resizeRightEndX !== null
      ? Math.max(geometry.rightX, resizeRightEndX)
      : geometry.rightX;
  const hitRight = Math.min(
    totalWidth,
    Math.max(hitLeft + 8, geometry.rightX + CONNECTOR_HIT_EXTEND),
  );
  return {
    cx,
    cy: geometry.centerY,
    visualRadius: CONNECTOR_HANDLE_RADIUS,
    hitRect: {
      x: hitLeft,
      y: geometry.centerY - CONNECTOR_HIT_HEIGHT / 2,
      width: Math.max(0, hitRight - hitLeft),
      height: CONNECTOR_HIT_HEIGHT,
    },
  };
}

export function hitTestGanttBarTarget(params: {
  canvasX: number;
  canvasY: number;
  visibleRows: readonly VisibleRow[];
  result: EngineResult | null;
  range: TimelineRange;
  previewScheduleByRowId?: ReadonlyMap<Id, GanttScheduleOverride>;
  sourceRowId: Id;
}): GanttConnectHitTarget | null {
  const {
    canvasX,
    canvasY,
    visibleRows,
    result,
    range,
    previewScheduleByRowId,
    sourceRowId,
  } = params;

  if (!Number.isFinite(canvasX) || !Number.isFinite(canvasY) || canvasY < 0) {
    return null;
  }

  const rowIndex = Math.floor(canvasY / ROW_HEIGHT);
  const visibleRow = visibleRows[rowIndex];
  if (!visibleRow) {
    return null;
  }

  const localY = canvasY - rowIndex * ROW_HEIGHT;
  if (localY < 2 || localY > ROW_HEIGHT - 2) {
    return null;
  }

  const anchor = getRowBarAnchor(
    result?.rows.get(visibleRow.rowId),
    rowIndex,
    range,
    previewScheduleByRowId?.get(visibleRow.rowId),
  );
  if (!anchor) {
    return null;
  }

  if (visibleRow.rowId === sourceRowId) {
    // Exclude connector handle zone to the right so releasing near start cancels silently.
    if (canvasX < anchor.leftX - 4 || canvasX > anchor.rightX) {
      return null;
    }
  } else if (
    canvasX < anchor.leftX - CONNECT_TARGET_HIT_PAD_X ||
    canvasX > anchor.rightX + CONNECT_TARGET_HIT_PAD_X
  ) {
    return null;
  }

  return {
    rowId: visibleRow.rowId,
    rowIndex,
    anchor,
  };
}

export function validateCreateGanttDependency(
  doc: SheetDocument,
  result: EngineResult | null,
  predecessorRowId: Id,
  successorRowId: Id,
): ValidateCreateDependencyOutcome {
  const { displayNumberByRowId } = buildDisplayNumberMaps(doc, result);
  const existing = doc.dependencies
    .filter((dep) => dep.successorRowId === successorRowId)
    .map((dep) => ({ predecessorRowId: dep.predecessorRowId, lagDays: dep.lagDays }));

  const nextPredecessors = [...existing, { predecessorRowId, lagDays: 0 }];
  const specs: PredecessorSpec[] = nextPredecessors.map((item) => ({
    predecessorId: item.predecessorRowId,
    lagDays: item.lagDays,
  }));

  const validation = validateDependencySet(toEngineInput(doc), successorRowId, specs);
  if (!validation.ok) {
    return {
      ok: false,
      code: validation.error.code,
      message: formatPredecessorError(validation.error, displayNumberByRowId),
    };
  }

  return {
    ok: true,
    predDisplayNumber: displayNumberByRowId.get(predecessorRowId) ?? 0,
    succDisplayNumber: displayNumberByRowId.get(successorRowId) ?? 0,
    nextPredecessors,
  };
}

export function planCreateGanttDependency(
  doc: SheetDocument,
  result: EngineResult | null,
  predecessorRowId: Id,
  successorRowId: Id,
): PlanCreateDependencyOutcome {
  const validation = validateCreateGanttDependency(
    doc,
    result,
    predecessorRowId,
    successorRowId,
  );
  if (!validation.ok) {
    return validation;
  }

  return {
    ok: true,
    op: {
      type: 'dependencies.set',
      successorRowId,
      predecessors: validation.nextPredecessors,
    },
    label:
      validation.predDisplayNumber > 0 && validation.succDisplayNumber > 0
        ? `Link row ${validation.predDisplayNumber} → ${validation.succDisplayNumber}`
        : 'Add dependency',
  };
}

export function planDeleteGanttDependency(
  doc: SheetDocument,
  result: EngineResult | null,
  dependencyId: Id,
): PlanDeleteDependencyOutcome {
  const target = doc.dependencies.find((dep) => dep.id === dependencyId);
  if (!target) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: 'Dependency not found.',
    };
  }

  const { displayNumberByRowId } = buildDisplayNumberMaps(doc, result);
  const predecessors = doc.dependencies
    .filter((dep) => dep.successorRowId === target.successorRowId && dep.id !== target.id)
    .map((dep) => ({ predecessorRowId: dep.predecessorRowId, lagDays: dep.lagDays }));

  const predNum = displayNumberByRowId.get(target.predecessorRowId);
  const succNum = displayNumberByRowId.get(target.successorRowId);
  const label =
    predNum !== undefined && succNum !== undefined
      ? `Remove dependency ${predNum} → ${succNum}`
      : 'Remove dependency';

  return {
    ok: true,
    op: {
      type: 'dependencies.set',
      successorRowId: target.successorRowId,
      predecessors,
    },
    label,
  };
}
