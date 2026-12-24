import { describe, expect, it } from 'vitest';
import { isScheduleConsistent, type WorkingCalendar } from '@/engine';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import { getRowPredecessorText } from '@/lib/sheet/engine-adapter';
import { buildInverse } from '@/lib/sheet/inverse-ops';
import type { Dependency, Id, Row, SheetDocument } from '@/lib/sheet/types';
import {
  buildGanttSetScheduleCommand,
  COMPACT_RESIZE_HANDLE_WIDTH,
  computeGanttDragPreview,
  formatDragPreviewBadge,
  getLeafResizeHandlesGeometry,
  isScheduleDragNoop,
  RESIZE_HANDLE_WIDTH,
  type GanttInitialSchedule,
} from './gantt-drag-math';

const MON_FRI: WorkingCalendar = { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] };
const ALL_DAYS: WorkingCalendar = { enabled: false, workingWeekdays: [1, 2, 3, 4, 5] };
const SUN_THU: WorkingCalendar = { enabled: true, workingWeekdays: [0, 1, 2, 3, 4] };

function makeScheduleDoc(options: { autoScheduleEnabled: boolean }): {
  doc: SheetDocument;
  colIds: { name: Id; start: Id; end: Id; duration: Id };
  rowIds: { pred: Id; succ: Id };
} {
  const colName = 'col-name';
  const colStart = 'col-start';
  const colEnd = 'col-end';
  const colDuration = 'col-duration';
  const rowPred = 'row-pred';
  const rowSucc = 'row-succ';

  const rows: Row[] = [
    {
      id: rowPred,
      sheetId: 'sheet-1',
      parentId: null,
      position: 'a0',
      cells: {
        [colName]: 'Predecessor Task',
        [colStart]: '2027-01-04', // Mon
        [colEnd]: '2027-01-06', // Wed
        [colDuration]: 3,
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: 0,
      updatedAt: 0,
    },
    {
      id: rowSucc,
      sheetId: 'sheet-1',
      parentId: null,
      position: 'a1',
      cells: {
        [colName]: 'Successor Task',
        [colStart]: '2027-01-07', // Thu
        [colEnd]: '2027-01-08', // Fri
        [colDuration]: 2,
      },
      notes: '',
      links: [],
      collapsed: false,
      createdAt: 0,
      updatedAt: 0,
    },
  ];

  const dependencies: Dependency[] = [
    {
      id: 'dep-1',
      sheetId: 'sheet-1',
      predecessorRowId: rowPred,
      successorRowId: rowSucc,
      type: 'FS',
      lagDays: 0,
      createdAt: 0,
    },
  ];

  const doc: SheetDocument = {
    sheet: {
      id: 'sheet-1',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Gantt Test',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: options.autoScheduleEnabled,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: 2,
      createdAt: 0,
      updatedAt: 0,
    },
    viewConfig: {
      sheetId: 'sheet-1',
      primaryColId: colName,
      startDateColId: colStart,
      endDateColId: colEnd,
      durationColId: colDuration,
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
      { id: colName, sheetId: 'sheet-1', name: 'Task', type: 'TEXT', config: {}, position: 'a0', width: 200, hidden: false, createdAt: 0, updatedAt: 0 },
      { id: colStart, sheetId: 'sheet-1', name: 'Start', type: 'DATE', config: {}, position: 'a1', width: 120, hidden: false, createdAt: 0, updatedAt: 0 },
      { id: colEnd, sheetId: 'sheet-1', name: 'End', type: 'DATE', config: {}, position: 'a2', width: 120, hidden: false, createdAt: 0, updatedAt: 0 },
      { id: colDuration, sheetId: 'sheet-1', name: 'Duration', type: 'DURATION', config: {}, position: 'a3', width: 90, hidden: false, createdAt: 0, updatedAt: 0 },
    ],
    rows,
    dependencies,
  };

  return {
    doc,
    colIds: { name: colName, start: colStart, end: colEnd, duration: colDuration },
    rowIds: { pred: rowPred, succ: rowSucc },
  };
}

describe('gantt/gantt-drag-math', () => {
  it('computes MOVE previews with directional weekend snapping, custom calendars, and clamping', () => {
    const pxPerDay = 36;
    const leafMon: GanttInitialSchedule = {
      start: '2027-01-04', // Mon
      end: '2027-01-06', // Wed
      duration: 3,
      isMilestone: false,
    };

    // Leftward drag 1 day from Mon -> Sun snaps backward to Fri 2027-01-01
    const moveLeft = computeGanttDragPreview({
      initial: leafMon,
      mode: 'MOVE',
      deltaX: -1 * pxPerDay,
      pxPerDay,
      calendar: MON_FRI,
    });
    expect(moveLeft).toEqual({ start: '2027-01-01', end: '2027-01-05', duration: 3 });
    expect(isScheduleConsistent(moveLeft!, MON_FRI)).toBe(true);

    // Rightward drag 1 day from Fri -> Sat snaps forward to Mon 2027-01-11
    const leafFri: GanttInitialSchedule = {
      start: '2027-01-08', // Fri
      end: '2027-01-11', // Mon
      duration: 2,
      isMilestone: false,
    };
    const moveRight = computeGanttDragPreview({
      initial: leafFri,
      mode: 'MOVE',
      deltaX: 1 * pxPerDay,
      pxPerDay,
      calendar: MON_FRI,
    });
    expect(moveRight).toEqual({ start: '2027-01-11', end: '2027-01-12', duration: 2 });
    expect(isScheduleConsistent(moveRight!, MON_FRI)).toBe(true);

    // Working Days OFF shifts exact calendar days including weekends
    const moveOff = computeGanttDragPreview({
      initial: leafMon,
      mode: 'MOVE',
      deltaX: -1 * pxPerDay,
      pxPerDay,
      calendar: ALL_DAYS,
    });
    expect(moveOff).toEqual({ start: '2027-01-03', end: '2027-01-05', duration: 3 });
    expect(isScheduleConsistent(moveOff!, ALL_DAYS)).toBe(true);

    // Custom Sun-Thu calendar: dragging right from Thu 2027-01-07 -> Fri snaps to Sun 2027-01-10
    const leafThu: GanttInitialSchedule = {
      start: '2027-01-07',
      end: '2027-01-07',
      duration: 1,
      isMilestone: false,
    };
    const moveSunThu = computeGanttDragPreview({
      initial: leafThu,
      mode: 'MOVE',
      deltaX: 1 * pxPerDay,
      pxPerDay,
      calendar: SUN_THU,
    });
    expect(moveSunThu).toEqual({ start: '2027-01-10', end: '2027-01-10', duration: 1 });
    expect(isScheduleConsistent(moveSunThu!, SUN_THU)).toBe(true);

    // Milestone move (incl. partial-date start-only / end-only)
    const milestoneStartOnly: GanttInitialSchedule = {
      start: '2027-01-04', // Mon
      end: null,
      duration: 0,
      isMilestone: true,
    };
    const movedMilestone = computeGanttDragPreview({
      initial: milestoneStartOnly,
      mode: 'MOVE',
      deltaX: -1 * pxPerDay,
      pxPerDay,
      calendar: MON_FRI,
    });
    expect(movedMilestone).toEqual({ start: '2027-01-01', end: '2027-01-01', duration: 0 });
    expect(isScheduleConsistent(movedMilestone!, MON_FRI)).toBe(true);

    // Engine boundary clamping (1900-01-01 and 2199-12-31)
    const nearMin = computeGanttDragPreview({
      initial: { start: '1900-01-02', end: '1900-01-03', duration: 2, isMilestone: false },
      mode: 'MOVE',
      deltaX: -10 * pxPerDay,
      pxPerDay,
      calendar: ALL_DAYS,
    });
    expect(nearMin?.start).toBe('1900-01-01');
    expect(isScheduleConsistent(nearMin!, ALL_DAYS)).toBe(true);

    const nearMax = computeGanttDragPreview({
      initial: { start: '2199-12-28', end: '2199-12-30', duration: 3, isMilestone: false },
      mode: 'MOVE',
      deltaX: 10 * pxPerDay,
      pxPerDay,
      calendar: ALL_DAYS,
    });
    expect(nearMax?.end).toBe('2199-12-31');
    expect(isScheduleConsistent(nearMax!, ALL_DAYS)).toBe(true);
  });

  it('computes RESIZE_END and RESIZE_START previews with 1-day minimum and weekend snapping', () => {
    const pxPerDay = 20;
    const leaf: GanttInitialSchedule = {
      start: '2027-01-04', // Mon
      end: '2027-01-08', // Fri
      duration: 5,
      isMilestone: false,
    };

    // Expand end from Fri -> Sat snaps forward to Mon 2027-01-11 (6 working days)
    const expandEnd = computeGanttDragPreview({
      initial: leaf,
      mode: 'RESIZE_END',
      deltaX: 1 * pxPerDay,
      pxPerDay,
      calendar: MON_FRI,
    });
    expect(expandEnd).toEqual({ start: '2027-01-04', end: '2027-01-11', duration: 6 });
    expect(isScheduleConsistent(expandEnd!, MON_FRI)).toBe(true);

    // Shrink end past start clamps to 1-day minimum
    const shrinkEnd = computeGanttDragPreview({
      initial: leaf,
      mode: 'RESIZE_END',
      deltaX: -20 * pxPerDay,
      pxPerDay,
      calendar: MON_FRI,
    });
    expect(shrinkEnd).toEqual({ start: '2027-01-04', end: '2027-01-04', duration: 1 });
    expect(isScheduleConsistent(shrinkEnd!, MON_FRI)).toBe(true);

    // Shrink start past end clamps to 1-day minimum
    const shrinkStart = computeGanttDragPreview({
      initial: leaf,
      mode: 'RESIZE_START',
      deltaX: 20 * pxPerDay,
      pxPerDay,
      calendar: MON_FRI,
    });
    expect(shrinkStart).toEqual({ start: '2027-01-08', end: '2027-01-08', duration: 1 });
    expect(isScheduleConsistent(shrinkStart!, MON_FRI)).toBe(true);

    // Expand start left from Mon -> Sun snaps backward to Fri 2027-01-01 (6 working days)
    const expandStart = computeGanttDragPreview({
      initial: leaf,
      mode: 'RESIZE_START',
      deltaX: -1 * pxPerDay,
      pxPerDay,
      calendar: MON_FRI,
    });
    expect(expandStart).toEqual({ start: '2027-01-01', end: '2027-01-08', duration: 6 });
    expect(isScheduleConsistent(expandStart!, MON_FRI)).toBe(true);

    // User-entered weekend start never collapses RESIZE_END into duration 0
    const weekendStart: GanttInitialSchedule = {
      start: '2027-01-09', // Sat
      end: '2027-01-12', // Tue
      duration: 2,
      isMilestone: false,
    };
    const clampedEnd = computeGanttDragPreview({
      initial: weekendStart,
      mode: 'RESIZE_END',
      deltaX: -10 * pxPerDay,
      pxPerDay,
      calendar: MON_FRI,
    });
    expect(clampedEnd).toEqual({ start: '2027-01-09', end: '2027-01-11', duration: 1 });
    expect(isScheduleConsistent(clampedEnd!, MON_FRI)).toBe(true);

    // Milestones reject resize; invalid/incomplete inputs return null
    const milestone: GanttInitialSchedule = { start: '2027-01-08', end: '2027-01-08', duration: 0, isMilestone: true };
    expect(computeGanttDragPreview({ initial: milestone, mode: 'RESIZE_START', deltaX: -20, pxPerDay, calendar: MON_FRI })).toBeNull();
    expect(computeGanttDragPreview({ initial: milestone, mode: 'RESIZE_END', deltaX: 20, pxPerDay, calendar: MON_FRI })).toBeNull();
    expect(computeGanttDragPreview({ initial: leaf, mode: 'MOVE', deltaX: 20, pxPerDay: 0, calendar: MON_FRI })).toBeNull();
    expect(computeGanttDragPreview({ initial: { start: '2027-01-04', end: null, duration: null, isMilestone: false }, mode: 'MOVE', deltaX: 20, pxPerDay, calendar: MON_FRI })).toBeNull();
  });

  it('detects no-ops (including partial-date milestones), builds commands, handles narrow bars, and formats badges', () => {
    const partialMilestone: GanttInitialSchedule = {
      start: '2027-01-08',
      end: null,
      duration: 0,
      isMilestone: true,
    };
    expect(
      isScheduleDragNoop(partialMilestone, { start: '2027-01-08', end: '2027-01-08', duration: 0 }),
    ).toBe(true);
    expect(
      isScheduleDragNoop(partialMilestone, { start: '2027-01-11', end: '2027-01-11', duration: 0 }),
    ).toBe(false);

    const endOnlyMilestone: GanttInitialSchedule = {
      start: null,
      end: '2027-01-08',
      duration: 0,
      isMilestone: true,
    };
    expect(
      isScheduleDragNoop(endOnlyMilestone, { start: '2027-01-08', end: '2027-01-08', duration: 0 }),
    ).toBe(true);

    const leaf: GanttInitialSchedule = { start: '2027-01-04', end: '2027-01-06', duration: 3, isMilestone: false };
    expect(isScheduleDragNoop(leaf, { start: '2027-01-04', end: '2027-01-06', duration: 3 })).toBe(true);
    expect(isScheduleDragNoop(leaf, { start: '2027-01-05', end: '2027-01-07', duration: 3 })).toBe(false);

    const mappedCmd = buildGanttSetScheduleCommand({
      rowId: 'r1',
      schedule: { start: '2027-01-05', end: '2027-01-07', duration: 3 },
      mode: 'MOVE',
      taskName: 'Design UI',
      hasDurationMapping: true,
    });
    expect(mappedCmd).toEqual({
      op: { type: 'row.setSchedule', rowId: 'r1', start: '2027-01-05', end: '2027-01-07', duration: 3 },
      label: 'Move "Design UI"',
    });

    const unmappedCmd = buildGanttSetScheduleCommand({
      rowId: 'r1',
      schedule: { start: '2027-01-05', end: '2027-01-08', duration: 4 },
      mode: 'RESIZE_END',
      taskName: '   ',
      hasDurationMapping: false,
    });
    expect(unmappedCmd).toEqual({
      op: { type: 'row.setSchedule', rowId: 'r1', start: '2027-01-05', end: '2027-01-08', duration: null },
      label: 'Resize task',
    });

    // Resize handle width thresholds
    expect(getLeafResizeHandlesGeometry({ x: 10, width: 11.9 })).toBeNull();
    expect(getLeafResizeHandlesGeometry({ x: 10, width: 14 })).toEqual({
      left: { x: 9, width: COMPACT_RESIZE_HANDLE_WIDTH },
      right: { x: 21, width: COMPACT_RESIZE_HANDLE_WIDTH },
    });
    expect(getLeafResizeHandlesGeometry({ x: 10, width: 40 })).toEqual({
      left: { x: 10, width: RESIZE_HANDLE_WIDTH },
      right: { x: 44, width: RESIZE_HANDLE_WIDTH },
    });

    expect(formatDragPreviewBadge({ start: '2027-01-08', end: '2027-01-08', duration: 0 }, true)).toBe('◆ 2027-01-08');
    expect(formatDragPreviewBadge({ start: '2027-01-04', end: '2027-01-08', duration: 5 }, false)).toBe('2027-01-04 → 2027-01-08 (5d)');
  });

  it('AC-GANTT-02: moves predecessor +2 working days with Auto-Schedule ON and OFF, undo restores all rows', () => {
    for (const autoScheduleEnabled of [true, false]) {
      const { doc, colIds, rowIds } = makeScheduleDoc({ autoScheduleEnabled });
      const moved = computeGanttDragPreview({
        initial: { start: '2027-01-04', end: '2027-01-06', duration: 3, isMilestone: false },
        mode: 'MOVE',
        deltaX: 2 * 36,
        pxPerDay: 36,
        calendar: MON_FRI,
      })!;
      const { op } = buildGanttSetScheduleCommand({
        rowId: rowIds.pred,
        schedule: moved,
        mode: 'MOVE',
        taskName: 'Predecessor Task',
        hasDurationMapping: true,
      });

      const applied = applyOpsAndRecalculate(doc, [op]);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;

      const predAfter = applied.value.doc.rows.find((r) => r.id === rowIds.pred)!;
      const succAfter = applied.value.doc.rows.find((r) => r.id === rowIds.succ)!;
      expect(predAfter.cells[colIds.start]).toBe('2027-01-06');
      expect(predAfter.cells[colIds.end]).toBe('2027-01-08');
      expect(predAfter.cells[colIds.duration]).toBe(3);

      if (autoScheduleEnabled) {
        expect(succAfter.cells[colIds.start]).toBe('2027-01-11'); // Mon after Fri
        expect(succAfter.cells[colIds.end]).toBe('2027-01-12');
      } else {
        expect(succAfter.cells[colIds.start]).toBe('2027-01-07');
        expect(succAfter.cells[colIds.end]).toBe('2027-01-08');
      }

      const inverse = buildInverse(doc, applied.value.doc, [op]);
      const undone = applyOpsAndRecalculate(applied.value.doc, inverse);
      expect(undone.ok).toBe(true);
      if (!undone.ok) return;
      const predUndone = undone.value.doc.rows.find((r) => r.id === rowIds.pred)!;
      const succUndone = undone.value.doc.rows.find((r) => r.id === rowIds.succ)!;
      expect(predUndone.cells[colIds.start]).toBe('2027-01-04');
      expect(predUndone.cells[colIds.end]).toBe('2027-01-06');
      expect(succUndone.cells[colIds.start]).toBe('2027-01-07');
      expect(succUndone.cells[colIds.end]).toBe('2027-01-08');
    }
  });

  it('AC-GANTT-03: resizes right and left edges cleanly with undo restoration', () => {
    const { doc, colIds, rowIds } = makeScheduleDoc({ autoScheduleEnabled: false });

    // RESIZE_END on predecessor: expand Wed -> Fri (duration 3 -> 5)
    const endPreview = computeGanttDragPreview({
      initial: { start: '2027-01-04', end: '2027-01-06', duration: 3, isMilestone: false },
      mode: 'RESIZE_END',
      deltaX: 2 * 36,
      pxPerDay: 36,
      calendar: MON_FRI,
    })!;
    const endOp = buildGanttSetScheduleCommand({
      rowId: rowIds.pred,
      schedule: endPreview,
      mode: 'RESIZE_END',
      taskName: 'Predecessor Task',
      hasDurationMapping: true,
    }).op;
    const endApplied = applyOpsAndRecalculate(doc, [endOp]);
    expect(endApplied.ok).toBe(true);
    if (!endApplied.ok) return;
    const predEnd = endApplied.value.doc.rows.find((r) => r.id === rowIds.pred)!;
    expect(predEnd.cells[colIds.start]).toBe('2027-01-04');
    expect(predEnd.cells[colIds.end]).toBe('2027-01-08');
    expect(predEnd.cells[colIds.duration]).toBe(5);
    expect(endApplied.value.doc.dependencies[0]?.lagDays).toBe(0);

    // RESIZE_START on predecessor: shrink Mon -> Tue (duration 3 -> 2)
    const startPreview = computeGanttDragPreview({
      initial: { start: '2027-01-04', end: '2027-01-06', duration: 3, isMilestone: false },
      mode: 'RESIZE_START',
      deltaX: 1 * 36,
      pxPerDay: 36,
      calendar: MON_FRI,
    })!;
    const startOp = buildGanttSetScheduleCommand({
      rowId: rowIds.pred,
      schedule: startPreview,
      mode: 'RESIZE_START',
      taskName: 'Predecessor Task',
      hasDurationMapping: true,
    }).op;
    const startApplied = applyOpsAndRecalculate(doc, [startOp]);
    expect(startApplied.ok).toBe(true);
    if (!startApplied.ok) return;
    const predStart = startApplied.value.doc.rows.find((r) => r.id === rowIds.pred)!;
    expect(predStart.cells[colIds.start]).toBe('2027-01-05');
    expect(predStart.cells[colIds.end]).toBe('2027-01-06');
    expect(predStart.cells[colIds.duration]).toBe(2);

    const startUndone = applyOpsAndRecalculate(
      startApplied.value.doc,
      buildInverse(doc, startApplied.value.doc, [startOp]),
    );
    expect(startUndone.ok).toBe(true);
    if (!startUndone.ok) return;
    expect(startUndone.value.doc.rows.find((r) => r.id === rowIds.pred)?.cells[colIds.start]).toBe('2027-01-04');
    expect(startUndone.value.doc.rows.find((r) => r.id === rowIds.pred)?.cells[colIds.duration]).toBe(3);
  });

  it('adjusts incoming lag when MOVE-ing a dependency-driven task +2 working days and reverts cleanly on undo', () => {
    const { doc, colIds, rowIds } = makeScheduleDoc({ autoScheduleEnabled: true });
    // Move successor Thu 07..Fri 08 right by +2 working days -> Mon 11..Tue 12
    const preview = computeGanttDragPreview({
      initial: { start: '2027-01-07', end: '2027-01-08', duration: 2, isMilestone: false },
      mode: 'MOVE',
      deltaX: 4 * 36, // Thu + 4 calendar days = Mon 11 (+2 working days)
      pxPerDay: 36,
      calendar: MON_FRI,
    })!;
    const op = buildGanttSetScheduleCommand({
      rowId: rowIds.succ,
      schedule: preview,
      mode: 'MOVE',
      taskName: 'Successor Task',
      hasDurationMapping: true,
    }).op;

    const applied = applyOpsAndRecalculate(doc, [op]);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const succAfter = applied.value.doc.rows.find((r) => r.id === rowIds.succ)!;
    expect(succAfter.cells[colIds.start]).toBe('2027-01-11');
    expect(succAfter.cells[colIds.end]).toBe('2027-01-12');
    expect(succAfter.cells[colIds.duration]).toBe(2);
    expect(getRowPredecessorText(rowIds.succ, applied.value.doc, applied.value.result)).toBe('1FS+2d');

    const inverse = buildInverse(doc, applied.value.doc, [op]);
    const undone = applyOpsAndRecalculate(applied.value.doc, inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    const succUndone = undone.value.doc.rows.find((r) => r.id === rowIds.succ)!;
    expect(succUndone.cells[colIds.start]).toBe('2027-01-07');
    expect(succUndone.cells[colIds.end]).toBe('2027-01-08');
    expect(getRowPredecessorText(rowIds.succ, undone.value.doc, undone.value.result)).toBe('1FS');
  });

  it('adjusts incoming lag and duration on RESIZE_START of a dependency-driven task and reverts cleanly on undo', () => {
    const { doc, colIds, rowIds } = makeScheduleDoc({ autoScheduleEnabled: true });
    // Resize left edge of successor Thu 07..Fri 08 right by +1 day -> Fri 08..Fri 08 (duration 1, lag +1d)
    const preview = computeGanttDragPreview({
      initial: { start: '2027-01-07', end: '2027-01-08', duration: 2, isMilestone: false },
      mode: 'RESIZE_START',
      deltaX: 1 * 36,
      pxPerDay: 36,
      calendar: MON_FRI,
    })!;
    const op = buildGanttSetScheduleCommand({
      rowId: rowIds.succ,
      schedule: preview,
      mode: 'RESIZE_START',
      taskName: 'Successor Task',
      hasDurationMapping: true,
    }).op;

    const applied = applyOpsAndRecalculate(doc, [op]);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const succAfter = applied.value.doc.rows.find((r) => r.id === rowIds.succ)!;
    expect(succAfter.cells[colIds.start]).toBe('2027-01-08');
    expect(succAfter.cells[colIds.end]).toBe('2027-01-08');
    expect(succAfter.cells[colIds.duration]).toBe(1);
    expect(getRowPredecessorText(rowIds.succ, applied.value.doc, applied.value.result)).toBe('1FS+1d');

    const inverse = buildInverse(doc, applied.value.doc, [op]);
    const undone = applyOpsAndRecalculate(applied.value.doc, inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    const succUndone = undone.value.doc.rows.find((r) => r.id === rowIds.succ)!;
    expect(succUndone.cells[colIds.start]).toBe('2027-01-07');
    expect(succUndone.cells[colIds.end]).toBe('2027-01-08');
    expect(succUndone.cells[colIds.duration]).toBe(2);
    expect(getRowPredecessorText(rowIds.succ, undone.value.doc, undone.value.result)).toBe('1FS');
  });
});
