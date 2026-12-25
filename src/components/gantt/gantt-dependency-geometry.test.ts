import { describe, expect, it } from 'vitest';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import { recalculateDocument } from '@/lib/sheet/engine-adapter';
import { buildInverse } from '@/lib/sheet/inverse-ops';
import type { Dependency, Id, Row, SheetDocument } from '@/lib/sheet/types';
import { getVisibleRows } from '@/lib/sheet/visible-rows';
import { ROW_HEIGHT } from '../sheet/layout-constants';
import { computeRowBarGeometry, getRowBarAnchor } from './gantt-bar-geometry';
import {
  ARROW_STUB_PX,
  buildDependencyElbowPath,
  buildOrthogonalRoundedPath,
  computeVisibleDependencyArrows,
  formatDependencyAriaLabel,
  formatDependencyTooltip,
  formatFsLag,
  getConnectorHandleGeometry,
  hitTestGanttBarTarget,
  planCreateGanttDependency,
  planDeleteGanttDependency,
  resolveGanttDependencyKeyAction,
  validateCreateGanttDependency,
} from './gantt-dependency-geometry';
import { getLeafResizeHandlesGeometry } from './gantt-drag-math';
import { computeTimelineRange, dateToX } from './timeline';

const COL_NAME = 'col-name';
const COL_START = 'col-start';
const COL_END = 'col-end';
const COL_DURATION = 'col-duration';

function makeRow(
  id: Id,
  name: string,
  position: string,
  options: {
    parentId?: Id | null;
    start?: string;
    end?: string;
    duration?: number;
    collapsed?: boolean;
  } = {},
): Row {
  const cells: Row['cells'] = { [COL_NAME]: name };
  if (options.start !== undefined) cells[COL_START] = options.start;
  if (options.end !== undefined) cells[COL_END] = options.end;
  if (options.duration !== undefined) cells[COL_DURATION] = options.duration;
  return {
    id,
    sheetId: 'sheet-1',
    parentId: options.parentId ?? null,
    position,
    cells,
    notes: '',
    links: [],
    collapsed: options.collapsed ?? false,
    createdAt: 0,
    updatedAt: 0,
  };
}

function makeDep(id: Id, predecessorRowId: Id, successorRowId: Id, lagDays = 0): Dependency {
  return {
    id,
    sheetId: 'sheet-1',
    predecessorRowId,
    successorRowId,
    type: 'FS',
    lagDays,
    createdAt: 0,
  };
}

function makeDoc(
  rows: Row[],
  dependencies: Dependency[] = [],
  options: { autoScheduleEnabled?: boolean } = {},
): SheetDocument {
  return {
    sheet: {
      id: 'sheet-1',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Dependency Test',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: options.autoScheduleEnabled ?? true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: 2,
      createdAt: 0,
      updatedAt: 0,
    },
    viewConfig: {
      sheetId: 'sheet-1',
      primaryColId: COL_NAME,
      startDateColId: COL_START,
      endDateColId: COL_END,
      durationColId: COL_DURATION,
      percentCompleteColId: null,
      predecessorColId: null,
      statusColId: null,
      kanbanGroupByColId: null,
      doneOptionIds: [],
      statusNotStartedOptionId: null,
      statusInProgressOptionId: null,
      statusDoneOptionId: null,
      activeView: 'GANTT',
      ganttZoom: 'DAY',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 500,
      activeSavedFilterId: null,
      updatedAt: 0,
    },
    columns: [
      { id: COL_NAME, sheetId: 'sheet-1', name: 'Task', type: 'TEXT', config: {}, position: 'a0', width: 200, hidden: false, createdAt: 0, updatedAt: 0 },
      { id: COL_START, sheetId: 'sheet-1', name: 'Start', type: 'DATE', config: {}, position: 'a1', width: 120, hidden: false, createdAt: 0, updatedAt: 0 },
      { id: COL_END, sheetId: 'sheet-1', name: 'End', type: 'DATE', config: {}, position: 'a2', width: 120, hidden: false, createdAt: 0, updatedAt: 0 },
      { id: COL_DURATION, sheetId: 'sheet-1', name: 'Duration', type: 'DURATION', config: {}, position: 'a3', width: 90, hidden: false, createdAt: 0, updatedAt: 0 },
    ],
    rows,
    dependencies,
  };
}

function recalc(doc: SheetDocument) {
  const outcome = recalculateDocument(doc);
  if (!outcome.ok) {
    throw new Error(`Expected recalculate success, got ${outcome.error.code}: ${outcome.error.message}`);
  }
  return outcome.value;
}

describe('gantt/gantt-dependency-geometry', () => {
  it('formats FS lag labels and tooltips', () => {
    expect(formatFsLag(0)).toBe('FS');
    expect(formatFsLag(2)).toBe('FS+2d');
    expect(formatFsLag(-1)).toBe('FS-1d');
    expect(formatDependencyTooltip({ lagDays: 2 }, 3, 5)).toBe(
      'Row 3 → Row 5 (FS+2d) — Click to select, Delete to remove',
    );
    expect(formatDependencyTooltip({ lagDays: 0 }, 1, 2)).toBe(
      'Row 1 → Row 2 (FS) — Click to select, Delete to remove',
    );
    expect(formatDependencyAriaLabel({ lagDays: 2 }, 3, 5)).toBe(
      'Dependency from Row 3 to Row 5 (FS+2d). Press Enter to select, Delete to remove.',
    );
    expect(formatDependencyAriaLabel({ lagDays: 0 }, 1, 2)).toBe(
      'Dependency from Row 1 to Row 2 (FS). Press Enter to select, Delete to remove.',
    );
  });

  it('resolves keyboard actions for dependency arrows and ignores modifiers or composing input', () => {
    const base = { ctrlKey: false, metaKey: false, altKey: false };
    expect(resolveGanttDependencyKeyAction({ ...base, key: 'Enter' })).toBe('select');
    expect(resolveGanttDependencyKeyAction({ ...base, key: ' ' })).toBe('select');
    expect(resolveGanttDependencyKeyAction({ ...base, key: 'Delete' })).toBe('delete');
    expect(resolveGanttDependencyKeyAction({ ...base, key: 'Backspace' })).toBe('delete');
    expect(resolveGanttDependencyKeyAction({ ...base, key: 'Escape' })).toBe('deselect');
    expect(resolveGanttDependencyKeyAction({ ...base, key: 'a' })).toBeNull();
    expect(resolveGanttDependencyKeyAction({ ...base, key: 'Delete', ctrlKey: true })).toBeNull();
    expect(resolveGanttDependencyKeyAction({ ...base, key: 'Delete', metaKey: true })).toBeNull();
    expect(resolveGanttDependencyKeyAction({ ...base, key: 'Enter', altKey: true })).toBeNull();
    expect(
      resolveGanttDependencyKeyAction({ ...base, key: 'Backspace', isComposing: true }),
    ).toBeNull();
  });

  it('builds direct 3-segment elbows and wrap-around 5-segment Z-paths with zero-length safety', () => {
    // Forward direct case (gap >= 20px)
    const direct = buildDependencyElbowPath({ x: 100, y: 18 }, { x: 160, y: 54 });
    expect(direct.kind).toBe('direct');
    expect(direct.points).toHaveLength(4);
    expect(direct.points[0]).toEqual({ x: 100, y: 18 });
    expect(direct.points[3]).toEqual({ x: 160, y: 54 });
    expect(direct.points[1]?.x).toBe(direct.points[2]?.x);
    expect(direct.path).toContain('Q ');
    expect(direct.path).not.toContain('NaN');

    // Same-row direct horizontal segment
    const flat = buildDependencyElbowPath({ x: 100, y: 18 }, { x: 150, y: 18 });
    expect(flat.kind).toBe('direct');
    expect(flat.points).toHaveLength(2);
    expect(flat.path).toBe('M 100 18 L 150 18');

    // Tight consecutive-day gap (gap === 0)
    const tight = buildDependencyElbowPath({ x: 100, y: 18 }, { x: 100, y: 54 });
    expect(tight.kind).toBe('wrap');
    expect(tight.points).toHaveLength(6);
    expect(tight.points[1]).toEqual({ x: 100 + ARROW_STUB_PX, y: 18 });
    expect(tight.points[2]?.y).toBe(36); // Row seam corridor
    expect(tight.points[3]?.x).toBe(100 - ARROW_STUB_PX);
    expect(tight.points[4]).toEqual({ x: 100 - ARROW_STUB_PX, y: 54 });
    expect(tight.points[5]).toEqual({ x: 100, y: 54 });

    // Negative lead / Auto-Schedule OFF overlap downward
    const overlapDown = buildDependencyElbowPath({ x: 200, y: 18 }, { x: 140, y: 90 });
    expect(overlapDown.kind).toBe('wrap');
    expect(overlapDown.points[2]?.y).toBe(90 - ROW_HEIGHT / 2);
    expect(overlapDown.points[4]?.x).toBe(140 - ARROW_STUB_PX);
    expect(overlapDown.path).not.toContain('NaN');

    // Upward wrap arrow (predIndex > succIndex)
    const overlapUp = buildDependencyElbowPath({ x: 200, y: 90 }, { x: 140, y: 18 });
    expect(overlapUp.kind).toBe('wrap');
    expect(overlapUp.points[2]?.y).toBe(18 + ROW_HEIGHT / 2);
    expect(overlapUp.points[5]).toEqual({ x: 140, y: 18 });

    // Same-row overlap routes along corridor below row center
    const flatOverlap = buildDependencyElbowPath({ x: 200, y: 18 }, { x: 150, y: 18 });
    expect(flatOverlap.kind).toBe('wrap');
    expect(flatOverlap.points[2]?.y).toBe(18 + ROW_HEIGHT / 2);

    // Zero-length & degenerate safety in rounded path helper
    expect(buildOrthogonalRoundedPath([])).toBe('');
    expect(buildOrthogonalRoundedPath([{ x: 10, y: 10 }])).toBe('');
    expect(
      buildOrthogonalRoundedPath([
        { x: 10, y: 10 },
        { x: 10.1, y: 10.1 }, // deduplicated
        { x: 20, y: 10 },
        { x: 30, y: 10 }, // collinear
        { x: 30, y: 10.2 }, // deduplicated
      ]),
    ).not.toContain('Q ');
    expect(
      buildOrthogonalRoundedPath([
        { x: Number.NaN, y: 10 },
        { x: 20, y: 10 },
      ]),
    ).toBe('');
    expect(
      buildOrthogonalRoundedPath([
        { x: 0, y: 0 },
        { x: 0.8, y: 0 }, // radius clamped < 0.5 -> straight L
        { x: 0.8, y: 0.8 },
      ]),
    ).toBe('M 0 0 L 0.8 0 L 0.8 0.8');
  });

  it('culls dependencies by visibility, virtual span, undated endpoints, and dormant parent-successor rule', () => {
    const rawDoc = makeDoc(
      [
        makeRow('parent', 'Phase 1', 'a0'),
        makeRow('c1', 'Child 1', 'a0', { parentId: 'parent', start: '2027-01-04', end: '2027-01-05', duration: 2 }),
        makeRow('c2', 'Child 2', 'a1', { parentId: 'parent', start: '2027-01-06', end: '2027-01-07', duration: 2 }),
        makeRow('r3', 'After Phase', 'a1', { start: '2027-01-11', end: '2027-01-12', duration: 2 }),
        makeRow('r4', 'Middle Undated', 'a2'),
        makeRow('r5', 'Far Below', 'a3', { start: '2027-01-14', end: '2027-01-15', duration: 2 }),
        makeRow('r6', 'Bottom Leaf', 'a4', { start: '2027-01-18', end: '2027-01-19', duration: 2 }),
        makeRow('hidden-parent', 'Collapsed', 'a5', { collapsed: true }),
        makeRow('hidden-child', 'Hidden Child', 'a0', { parentId: 'hidden-parent', start: '2027-01-04', end: '2027-01-05', duration: 2 }),
      ],
      [
        // Valid parent-as-predecessor -> leaf successor
        makeDep('d-parent-pred', 'parent', 'r3', 1),
        // Valid crossing-viewport arrow (c1 index 1 -> r6 index 6)
        makeDep('d-cross', 'c1', 'r6', 0),
        // Completely above viewport [3..4] (c1 index 1 -> c2 index 2)
        makeDep('d-above', 'c1', 'c2', 0),
        // Undated endpoint excluded
        makeDep('d-undated', 'r3', 'r4', 0),
        // Collapsed descendant excluded
        makeDep('d-hidden', 'r3', 'hidden-child', 0),
        // Dormant parent-as-successor excluded
        makeDep('d-dormant-parent-succ', 'r5', 'parent', 0),
      ],
      { autoScheduleEnabled: false },
    );

    const { doc, result } = recalc(rawDoc);
    const visibleRows = getVisibleRows(doc, { today: '2027-01-04' });
    const range = computeTimelineRange(['2027-01-04', '2027-01-20'], '2027-01-04', 'DAY');

    // Empty virtualItems returns []
    expect(
      computeVisibleDependencyArrows({
        dependencies: doc.dependencies,
        result,
        visibleRows,
        virtualItems: [],
        range,
      }),
    ).toEqual([]);

    // Viewport covers indices [3, 4] (r3 and r4)
    const arrows = computeVisibleDependencyArrows({
      dependencies: doc.dependencies,
      result,
      visibleRows,
      virtualItems: [{ index: 3 }, { index: 4 }],
      range,
      criticalDependencyIds: new Set(['d-parent-pred']),
    });

    const ids = arrows.map((a) => a.id).sort();
    expect(ids).toEqual(['d-cross', 'd-parent-pred']);

    const parentArrow = arrows.find((a) => a.id === 'd-parent-pred')!;
    expect(parentArrow.isCritical).toBe(true);
    expect(parentArrow.tooltip).toContain('Row 1 → Row 4 (FS+1d)');

    // Cross-viewport arrow keeps running even though neither endpoint is inside [3..4]
    const crossArrow = arrows.find((a) => a.id === 'd-cross')!;
    expect(crossArrow.isCritical).toBe(false);

    // Confirm context row flag propagates
    const filteredVisible = visibleRows.map((vr) =>
      vr.rowId === 'parent' ? { ...vr, isContext: true } : vr,
    );
    const withContext = computeVisibleDependencyArrows({
      dependencies: [makeDep('d-parent-pred', 'parent', 'r3', 1)],
      result,
      visibleRows: filteredVisible,
      virtualItems: [{ index: 0 }, { index: 3 }],
      range,
    });
    expect(withContext[0]?.isContext).toBe(true);

    // Completely below viewport [0..0] excludes d-bottom
    const belowArrows = computeVisibleDependencyArrows({
      dependencies: [makeDep('d-bottom', 'r5', 'r6', 0)],
      result,
      visibleRows,
      virtualItems: [{ index: 0 }],
      range,
    });
    expect(belowArrows).toEqual([]);
  });

  it('updates arrow geometry live when previewScheduleByRowId overrides a bar position', () => {
    const rawDoc = makeDoc([
      makeRow('a', 'Task A', 'a0', { start: '2027-01-04', end: '2027-01-05', duration: 2 }),
      makeRow('b', 'Task B', 'a1', { start: '2027-01-08', end: '2027-01-11', duration: 2 }),
    ], [makeDep('d1', 'a', 'b', 0)], { autoScheduleEnabled: false });

    const { doc, result } = recalc(rawDoc);
    const visibleRows = getVisibleRows(doc, { today: '2027-01-04' });
    const range = computeTimelineRange(['2027-01-04', '2027-01-20'], '2027-01-04', 'DAY');

    const before = computeVisibleDependencyArrows({
      dependencies: doc.dependencies,
      result,
      visibleRows,
      virtualItems: [{ index: 0 }, { index: 1 }],
      range,
    })[0]!;

    const after = computeVisibleDependencyArrows({
      dependencies: doc.dependencies,
      result,
      visibleRows,
      virtualItems: [{ index: 0 }, { index: 1 }],
      range,
      previewScheduleByRowId: new Map([
        ['a', { start: '2027-01-06', end: '2027-01-07', duration: 2 }],
      ]),
    })[0]!;

    expect(after.path).not.toBe(before.path);
    const shiftedRightX = dateToX('2027-01-07', range) + range.pxPerDay;
    expect(after.path.startsWith(`M ${shiftedRightX} `)).toBe(true);
  });

  it('keeps connector handle hit rects non-overlapping with RESIZE_END and hit-tests bars accurately', () => {
    const range = computeTimelineRange(['2027-01-04', '2027-01-25'], '2027-01-04', 'DAY');
    const rawDoc = makeDoc([
      makeRow('parent', 'Phase', 'a0'),
      makeRow('full', 'Full Leaf', 'a0', { parentId: 'parent', start: '2027-01-04', end: '2027-01-06', duration: 3 }),
      makeRow('compact', 'Compact Leaf', 'a1', { parentId: 'parent', start: '2027-01-08', end: '2027-01-08', duration: 1 }),
      makeRow('milestone', 'Gate', 'a1', { start: '2027-01-12', end: '2027-01-12', duration: 0 }),
      makeRow('undated', 'No Dates', 'a2'),
    ], [], { autoScheduleEnabled: false });

    const { doc, result } = recalc(rawDoc);
    const visibleRows = getVisibleRows(doc, { today: '2027-01-04' });

    // Full leaf bar (>= 20px)
    const fullGeom = computeRowBarGeometry(result.rows.get('full'), 1, range)!;
    if (fullGeom.kind !== 'leaf') throw new Error('Expected leaf');
    const fullResize = getLeafResizeHandlesGeometry(fullGeom)!;
    const fullConn = getConnectorHandleGeometry(
      fullGeom,
      range.totalWidth,
      fullResize.right.x + fullResize.right.width,
    );
    expect(fullConn.hitRect.x).toBeGreaterThanOrEqual(fullResize.right.x + fullResize.right.width);

    // Compact leaf bar (12-19px) in WEEK zoom (14px/day)
    const weekRange = computeTimelineRange(['2027-01-04', '2027-01-25'], '2027-01-04', 'WEEK');
    const compactGeom = computeRowBarGeometry(result.rows.get('compact'), 2, weekRange)!;
    if (compactGeom.kind !== 'leaf') throw new Error('Expected leaf');
    const compactResize = getLeafResizeHandlesGeometry(compactGeom)!;
    const compactConn = getConnectorHandleGeometry(
      compactGeom,
      weekRange.totalWidth,
      compactResize.right.x + compactResize.right.width,
    );
    expect(compactConn.hitRect.x).toBeGreaterThanOrEqual(
      compactResize.right.x + compactResize.right.width,
    );

    // Parent summary bracket & milestone
    const parentAnchor = getRowBarAnchor(result.rows.get('parent'), 0, range)!;
    const parentConn = getConnectorHandleGeometry(parentAnchor, range.totalWidth);
    expect(parentConn.cx).toBeGreaterThan(parentAnchor.rightX);

    const milestoneAnchor = getRowBarAnchor(result.rows.get('milestone'), 3, range)!;
    const milestoneConn = getConnectorHandleGeometry(milestoneAnchor, range.totalWidth);
    expect(milestoneConn.cx).toBeGreaterThan(milestoneAnchor.rightX);

    // hitTestGanttBarTarget: hits target bar with padding
    const hitFull = hitTestGanttBarTarget({
      canvasX: fullGeom.leftX - 4,
      canvasY: 1 * ROW_HEIGHT + ROW_HEIGHT / 2,
      visibleRows,
      result,
      range,
      sourceRowId: 'milestone',
    });
    expect(hitFull?.rowId).toBe('full');

    // Source row body hits (for self-dependency error toast), connector zone misses (silent cancel)
    expect(
      hitTestGanttBarTarget({
        canvasX: (fullGeom.leftX + fullGeom.rightX) / 2,
        canvasY: 1 * ROW_HEIGHT + ROW_HEIGHT / 2,
        visibleRows,
        result,
        range,
        sourceRowId: 'full',
      })?.rowId,
    ).toBe('full');
    expect(
      hitTestGanttBarTarget({
        canvasX: fullGeom.rightX + 8,
        canvasY: 1 * ROW_HEIGHT + ROW_HEIGHT / 2,
        visibleRows,
        result,
        range,
        sourceRowId: 'full',
      }),
    ).toBeNull();

    // Undated row and out-of-bounds return null
    expect(
      hitTestGanttBarTarget({
        canvasX: fullGeom.leftX,
        canvasY: 4 * ROW_HEIGHT + ROW_HEIGHT / 2,
        visibleRows,
        result,
        range,
        sourceRowId: 'full',
      }),
    ).toBeNull();
    expect(
      hitTestGanttBarTarget({
        canvasX: fullGeom.leftX,
        canvasY: -5,
        visibleRows,
        result,
        range,
        sourceRowId: 'full',
      }),
    ).toBeNull();
  });

  it('AC-GANTT-04: plans create with full validation error messages and preserves existing predecessors', () => {
    const rawDoc = makeDoc([
      makeRow('p1', 'Parent', 'a0'), // display 1
      makeRow('c1', 'Child 1', 'a0', { parentId: 'p1', start: '2027-01-04', end: '2027-01-05', duration: 2 }), // display 2
      makeRow('a', 'Task A', 'a1', { start: '2027-01-04', end: '2027-01-05', duration: 2 }), // display 3
      makeRow('b', 'Task B', 'a2', { start: '2027-01-06', end: '2027-01-07', duration: 2 }), // display 4
      makeRow('c', 'Task C', 'a3', { start: '2027-01-08', end: '2027-01-11', duration: 2 }), // display 5
    ], [makeDep('d-a-c', 'a', 'c', 2)]);

    const { doc, result } = recalc(rawDoc);

    // Happy path: A -> B (AC-GANTT-04 step 1)
    const linkAB = planCreateGanttDependency(doc, result, 'a', 'b');
    expect(linkAB.ok).toBe(true);
    if (!linkAB.ok) return;
    expect(linkAB.label).toBe('Link row 3 → 4');
    expect(linkAB.op).toEqual({
      type: 'dependencies.set',
      successorRowId: 'b',
      predecessors: [{ predecessorRowId: 'a', lagDays: 0 }],
    });

    const afterAB = applyOpsAndRecalculate(doc, [linkAB.op]);
    expect(afterAB.ok).toBe(true);
    if (!afterAB.ok) return;

    // Preserves existing predecessor A (lag 2) when adding B -> C
    const linkBC = planCreateGanttDependency(afterAB.value.doc, afterAB.value.result, 'b', 'c');
    expect(linkBC.ok).toBe(true);
    if (!linkBC.ok) return;
    expect(linkBC.op.predecessors).toEqual([
      { predecessorRowId: 'a', lagDays: 2 },
      { predecessorRowId: 'b', lagDays: 0 },
    ]);

    // Parent-as-predecessor is allowed: P1 -> B
    const linkParentPred = planCreateGanttDependency(afterAB.value.doc, afterAB.value.result, 'p1', 'b');
    expect(linkParentPred.ok).toBe(true);

    // Cycle: B -> A refused (AC-GANTT-04 step 2)
    const cycle = planCreateGanttDependency(afterAB.value.doc, afterAB.value.result, 'b', 'a');
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) {
      expect(cycle.code).toBe('CYCLE_DEPENDENCY');
      expect(cycle.message).toBe('Circular dependency: 3 → 4 → 3');
    }

    // Self dependency
    const self = validateCreateGanttDependency(afterAB.value.doc, afterAB.value.result, 'a', 'a');
    expect(self.ok).toBe(false);
    if (!self.ok) {
      expect(self.code).toBe('SELF_DEPENDENCY');
      expect(self.message).toBe('Row 3 cannot depend on itself');
    }

    // Duplicate dependency
    const dup = planCreateGanttDependency(afterAB.value.doc, afterAB.value.result, 'a', 'b');
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.code).toBe('DUPLICATE_DEPENDENCY');
      expect(dup.message).toBe('Duplicate predecessor: row 3');
    }

    // Parent cannot be successor
    const parentSucc = planCreateGanttDependency(afterAB.value.doc, afterAB.value.result, 'a', 'p1');
    expect(parentSucc.ok).toBe(false);
    if (!parentSucc.ok) {
      expect(parentSucc.code).toBe('PARENT_CANNOT_BE_SUCCESSOR');
      expect(parentSucc.message).toBe('Parent row 1 cannot have predecessors');
    }

    // Ancestor/descendant relationship
    const ancDesc = planCreateGanttDependency(afterAB.value.doc, afterAB.value.result, 'p1', 'c1');
    expect(ancDesc.ok).toBe(false);
    if (!ancDesc.ok) {
      expect(ancDesc.code).toBe('DEPENDENCY_ANCESTOR_DESCENDANT');
      expect(ancDesc.message).toBe('Row 2 cannot depend on row 1 (parent/child relationship)');
    }
  });

  it('deletes only the targeted dependency preserving siblings and supports full undo round-trip', () => {
    const rawDoc = makeDoc([
      makeRow('a', 'Task A', 'a0', { start: '2027-01-04', end: '2027-01-05', duration: 2 }), // Mon-Tue
      makeRow('b', 'Task B', 'a1', { start: '2027-01-04', end: '2027-01-08', duration: 5 }), // Mon-Fri
      makeRow('c', 'Task C', 'a2', { start: '2027-01-11', end: '2027-01-12', duration: 2 }), // driven by B -> Mon 11
    ], [
      makeDep('d-a-c', 'a', 'c', 0),
      makeDep('d-b-c', 'b', 'c', 0),
    ]);

    const { doc, result } = recalc(rawDoc);

    // Missing dependency returns NOT_FOUND
    expect(planDeleteGanttDependency(doc, result, 'missing')).toEqual({
      ok: false,
      code: 'NOT_FOUND',
      message: 'Dependency not found.',
    });

    // Remove d-b-c, keeping d-a-c intact
    const delPlan = planDeleteGanttDependency(doc, result, 'd-b-c');
    expect(delPlan.ok).toBe(true);
    if (!delPlan.ok) return;
    expect(delPlan.label).toBe('Remove dependency 2 → 3');
    expect(delPlan.op).toEqual({
      type: 'dependencies.set',
      successorRowId: 'c',
      predecessors: [{ predecessorRowId: 'a', lagDays: 0 }],
    });

    const afterDelete = applyOpsAndRecalculate(doc, [delPlan.op]);
    expect(afterDelete.ok).toBe(true);
    if (!afterDelete.ok) return;

    expect(afterDelete.value.doc.dependencies).toHaveLength(1);
    expect(afterDelete.value.doc.dependencies[0]?.predecessorRowId).toBe('a');
    // C pulls earlier to Wed 2027-01-06 now that B no longer drives it
    const cAfterDelete = afterDelete.value.doc.rows.find((r) => r.id === 'c')!;
    expect(cAfterDelete.cells[COL_START]).toBe('2027-01-06');

    // Undo restores both dependency and auto-scheduled start date
    const inverse = buildInverse(doc, afterDelete.value.doc, [delPlan.op]);
    const undone = applyOpsAndRecalculate(afterDelete.value.doc, inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.value.doc.dependencies).toHaveLength(2);
    const cUndone = undone.value.doc.rows.find((r) => r.id === 'c')!;
    expect(cUndone.cells[COL_START]).toBe('2027-01-11');
  });
});
