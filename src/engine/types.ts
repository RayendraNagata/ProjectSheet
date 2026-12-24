export type IsoDate = string; // 'YYYY-MM-DD'
export type DayNum = number; // integer days since 1970-01-01
export type RowId = string;
export type OptionId = string;
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday

export interface WorkingCalendar {
  enabled: boolean; // false => every day is a working day
  workingWeekdays: readonly Weekday[]; // used only when enabled; must be non-empty
}

export interface ScheduleFields {
  start: IsoDate | null;
  end: IsoDate | null;
  duration: number | null; // integer days >= 0; 0 = milestone
}

export interface EngineRow extends ScheduleFields {
  id: RowId;
  parentId: RowId | null;
  position: string; // fractional index among siblings
  percentComplete: number | null; // 0-100
  statusOptionId: OptionId | null;
}

export interface EngineDependency {
  id: string;
  predecessorId: RowId;
  successorId: RowId;
  lagDays: number; // integer; negative = lead
}

export type PercentRollupMode = 'SIMPLE' | 'DURATION_WEIGHTED';

export interface StatusRollupConfig {
  notStartedOptionId: OptionId;
  inProgressOptionId: OptionId;
  doneOptionId: OptionId;
}

export interface EngineOptions {
  calendar: WorkingCalendar;
  autoSchedule: boolean;
  percentRollupMode: PercentRollupMode;
  statusRollup: StatusRollupConfig | null; // null => Auto-Status Rollup OFF
  doneOptionIds: readonly OptionId[];
}

export interface EngineInput {
  rows: readonly EngineRow[];
  dependencies: readonly EngineDependency[];
  options: EngineOptions;
}

export interface ComputedRow extends ScheduleFields {
  id: RowId;
  percentComplete: number | null; // rounded to integer
  statusOptionId: OptionId | null;
  isParent: boolean;
  isMilestone: boolean; // !isParent && duration === 0 && (start ?? end) !== null
  depth: number; // 0 = top level
  displayNumber: number; // 1-based pre-order index
  autoScheduled: boolean; // dates driven by >= 1 active predecessor
}

export type EngineWarningCode =
  | 'DEPENDENCY_ON_PARENT_IGNORED' // successor became a parent; dependency dormant
  | 'PREDECESSOR_WITHOUT_END' // predecessor has no end date; constraint skipped
  | 'END_ADJUSTED'; // end moved to keep end >= start after scheduling

export interface EngineWarning {
  code: EngineWarningCode;
  rowId: RowId;
  dependencyId?: string;
}

export interface EngineResult {
  rows: ReadonlyMap<RowId, ComputedRow>;
  order: readonly RowId[]; // display (pre-order) order
  changedRowIds: readonly RowId[]; // rows whose start/end/duration/percent/status differ from input
  warnings: readonly EngineWarning[];
}

export type EngineErrorCode =
  | 'CYCLE_DEPENDENCY'
  | 'CYCLE_HIERARCHY'
  | 'SELF_DEPENDENCY'
  | 'DUPLICATE_DEPENDENCY'
  | 'DEPENDENCY_ANCESTOR_DESCENDANT'
  | 'PARENT_CANNOT_BE_SUCCESSOR'
  | 'UNKNOWN_ROW'
  | 'END_BEFORE_START'
  | 'INVALID_DATE'
  | 'INVALID_DURATION'
  | 'INVALID_CALENDAR'
  | 'INVALID_PREDECESSOR_REF'
  | 'UNSUPPORTED_DEPENDENCY_TYPE';

export interface EngineError {
  code: EngineErrorCode;
  message: string;
  rowIds?: RowId[]; // e.g. the cycle path [a, b, c, a]
}

export type EngineOutcome<T> = { ok: true; value: T } | { ok: false; error: EngineError };

export type ScheduleEdit =
  | { field: 'start'; value: IsoDate | null }
  | { field: 'end'; value: IsoDate | null }
  | { field: 'duration'; value: number | null };

export interface PredecessorSpec {
  predecessorId: RowId;
  lagDays: number;
}

export interface TreeIndex {
  order: RowId[];
  depth: Map<RowId, number>;
  parent: Map<RowId, RowId | null>;
  children: Map<RowId | null, RowId[]>;
  displayNumber: Map<RowId, number>;
}

export interface CriticalPathResult {
  criticalRowIds: Set<RowId>; // leaves + parents containing a critical leaf
  criticalDependencyIds: Set<string>;
  totalFloat: Map<RowId, number>; // working days, leaves only
}

export interface ShiftResult {
  rows: EngineRow[];
  offsetDays: number;
}
