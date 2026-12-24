// Public API barrel for the pure scheduling & rollup engine (SCHEDULING_ENGINE §2.1).
export type {
  ComputedRow,
  CriticalPathResult,
  DayNum,
  EngineDependency,
  EngineError,
  EngineErrorCode,
  EngineInput,
  EngineOptions,
  EngineOutcome,
  EngineResult,
  EngineRow,
  EngineWarning,
  EngineWarningCode,
  IsoDate,
  OptionId,
  PercentRollupMode,
  PredecessorSpec,
  RowId,
  ScheduleEdit,
  ScheduleFields,
  ShiftResult,
  StatusRollupConfig,
  TreeIndex,
  Weekday,
  WorkingCalendar,
} from './types';

export { recalculate } from './recalculate';
export { isScheduleConsistent, syncScheduleFields } from './sync';
export { buildTree, validateHierarchyMove } from './tree';
export { validateDependencySet } from './graph';
export { formatPredecessorText, parsePredecessorText } from './predecessor-text';
export { computeCriticalPath } from './critical-path';
export { computeLagAdjustment } from './lag-adjust';
export { shiftSchedule } from './shift';

export {
  addWorkingDays,
  countWorkingDays,
  endFromStartDuration,
  isWorkingDay,
  snapBackward,
  snapForward,
  startFromEndDuration,
  workingDayDiff,
} from './calendar';

export { addDays, fromDayNum, isValidIsoDate, toDayNum } from './dates';
