import type { Condition, FilterDefinition, HighlightStyle } from './conditions';

export type Id = string; // UUID v4
export type IsoDate = string; // 'YYYY-MM-DD'
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday … 6 = Saturday (JS getUTCDay)

export const COLUMN_TYPES = [
  'TEXT',
  'NUMBER',
  'CHECKBOX',
  'URL',
  'SINGLE_SELECT',
  'MULTI_SELECT',
  'DATE',
  'DURATION',
  'PREDECESSOR',
  'PROGRESS',
] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export const COLOR_TOKENS = [
  'gray',
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'pink',
] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];

export type NumberFormat = 'PLAIN' | 'PERCENT' | 'CURRENCY';
export type PercentRollupMode = 'SIMPLE' | 'DURATION_WEIGHTED';
export type ActiveView = 'GRID' | 'GANTT' | 'KANBAN'; // GANTT = split Grid + Gantt
export type GanttZoom = 'DAY' | 'WEEK' | 'MONTH' | 'QUARTER';
export type DependencyType = 'FS'; // only Finish-to-Start in v1

export interface SelectOption {
  id: Id;
  label: string;
  color: ColorToken;
}

export interface ColumnConfigMap {
  TEXT: Record<string, never>;
  NUMBER: { format: NumberFormat; decimals: number; currencyCode: string }; // decimals 0–6, ISO 4217 code, default 'USD'
  CHECKBOX: Record<string, never>;
  URL: Record<string, never>;
  SINGLE_SELECT: { options: SelectOption[] };
  MULTI_SELECT: { options: SelectOption[] };
  DATE: Record<string, never>;
  DURATION: Record<string, never>;
  PREDECESSOR: Record<string, never>;
  PROGRESS: Record<string, never>;
}
export type ColumnConfig = ColumnConfigMap[ColumnType];

interface ColumnBase {
  id: Id;
  sheetId: Id;
  name: string;
  position: string;
  width: number;
  hidden: boolean;
  createdAt: number;
  updatedAt: number;
}
export type Column = {
  [T in ColumnType]: ColumnBase & { type: T; config: ColumnConfigMap[T] };
}[ColumnType];

export interface CellValueMap {
  TEXT: string;
  NUMBER: number;
  CHECKBOX: boolean;
  URL: string;
  SINGLE_SELECT: Id;
  MULTI_SELECT: Id[];
  DATE: IsoDate;
  DURATION: number;
  PREDECESSOR: never;
  PROGRESS: number;
}
export type CellValue = string | number | boolean | string[];
export type RowCells = Record<Id /* columnId */, CellValue>;

export interface RowLink {
  id: Id;
  url: string;
  label: string;
}

export interface Row {
  id: Id;
  sheetId: Id;
  parentId: Id | null;
  position: string;
  cells: RowCells;
  notes: string;
  links: RowLink[];
  collapsed: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Dependency {
  id: Id;
  sheetId: Id;
  predecessorRowId: Id;
  successorRowId: Id;
  type: DependencyType;
  lagDays: number;
  createdAt: number;
}

export interface SheetSettings {
  workingDaysEnabled: boolean;
  workingWeekdays: Weekday[]; // default [1,2,3,4,5]
  autoScheduleEnabled: boolean;
  percentRollupMode: PercentRollupMode;
  autoStatusRollupEnabled: boolean;
  dueSoonDays: number; // default 2
}

export interface Sheet extends SheetSettings {
  id: Id;
  workspaceId: Id;
  folderId: Id | null;
  name: string;
  position: string;
  version: number;
  createdAt: number;
  updatedAt: number;
}

/** Bridges dynamic columns to Gantt / Rollup / Kanban. See DATA_MODEL §7. */
export interface ColumnMapping {
  primaryColId: Id;
  startDateColId: Id | null;
  endDateColId: Id | null;
  durationColId: Id | null;
  percentCompleteColId: Id | null;
  predecessorColId: Id | null;
  statusColId: Id | null;
  kanbanGroupByColId: Id | null;
  doneOptionIds: Id[];
  statusNotStartedOptionId: Id | null;
  statusInProgressOptionId: Id | null;
  statusDoneOptionId: Id | null;
}

export interface ViewState {
  activeView: ActiveView;
  ganttZoom: GanttZoom;
  showCriticalPath: boolean;
  showAlerts: boolean;
  kanbanAutoCompleteOnDone: boolean;
  kanbanHideParentRows: boolean;
  gridPaneWidth: number; // px width of the Grid pane in split view
  activeSavedFilterId: Id | null;
}

export interface ViewConfig extends ColumnMapping, ViewState {
  sheetId: Id;
  updatedAt: number;
}

export interface SheetDocument {
  sheet: Sheet;
  viewConfig: ViewConfig;
  columns: Column[];
  rows: Row[];
  dependencies: Dependency[];
}

export interface SavedFilter {
  id: Id;
  sheetId: Id;
  name: string;
  position: string;
  definition: FilterDefinition;
  createdAt: number;
  updatedAt: number;
}

export interface ConditionalRule {
  id: Id;
  sheetId: Id;
  position: string;
  enabled: boolean;
  condition: Condition;
  target: 'ROW' | 'CELL';
  targetColumnId: Id | null;
  style: HighlightStyle;
  createdAt: number;
  updatedAt: number;
}

export type SheetBundle = SheetDocument & {
  savedFilters: SavedFilter[];
  conditionalRules: ConditionalRule[];
};

export interface WorkspaceSummary {
  id: Id;
  name: string;
}

export interface SheetSummary {
  id: Id;
  folderId: Id | null;
  name: string;
  position: string;
  version: number;
}

export interface FolderSummary {
  id: Id;
  workspaceId: Id;
  name: string;
  position: string;
  sheets: SheetSummary[];
}

export interface WorkspaceTree {
  workspace: WorkspaceSummary;
  folders: FolderSummary[];
  rootSheets: SheetSummary[];
}
