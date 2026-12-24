import type { EngineErrorCode, EngineWarningCode } from '@/engine';
import type {
  CellValue,
  Column,
  ColumnConfig,
  ColumnType,
  ConditionalRule,
  Dependency,
  Id,
  IsoDate,
  Row,
  SavedFilter,
  Sheet,
  SheetSettings,
  ViewConfig,
} from './types';

export type RowSnapshot = Pick<
  Row,
  'id' | 'parentId' | 'position' | 'cells' | 'notes' | 'links' | 'collapsed'
>;
export type ColumnSnapshot = Pick<
  Column,
  'id' | 'name' | 'type' | 'config' | 'position' | 'width' | 'hidden'
>;
export type DependencySnapshot = Pick<
  Dependency,
  'id' | 'predecessorRowId' | 'successorRowId' | 'lagDays'
>;

export type SheetOp =
  | { type: 'cell.set'; rowId: Id; columnId: Id; value: CellValue | null }
  | {
      type: 'row.setSchedule';
      rowId: Id;
      start: IsoDate | null;
      end: IsoDate | null;
      duration: number | null;
    }
  | { type: 'rows.insert'; rows: RowSnapshot[]; dependencies: DependencySnapshot[] }
  | { type: 'rows.delete'; rowIds: Id[] }
  | { type: 'rows.move'; moves: { rowId: Id; parentId: Id | null; position: string }[] }
  | { type: 'row.update'; rowId: Id; patch: Partial<Pick<Row, 'notes' | 'links' | 'collapsed'>> }
  | { type: 'column.insert'; column: ColumnSnapshot; values?: Record<Id, CellValue> }
  | {
      type: 'column.update';
      columnId: Id;
      patch: Partial<Pick<ColumnSnapshot, 'name' | 'position' | 'width' | 'hidden' | 'config'>>;
    }
  | {
      type: 'column.changeType';
      columnId: Id;
      toType: ColumnType;
      config: ColumnConfig;
      values?: Record<Id, CellValue>;
      dependencies?: DependencySnapshot[];
    }
  | { type: 'column.delete'; columnId: Id }
  | {
      type: 'dependencies.set';
      successorRowId: Id;
      predecessors: { predecessorRowId: Id; lagDays: number }[];
    }
  | { type: 'sheet.updateSettings'; patch: Partial<SheetSettings> }
  | { type: 'viewConfig.update'; patch: Partial<Omit<ViewConfig, 'sheetId' | 'updatedAt'>> };

export type DomainErrorCode =
  | EngineErrorCode
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'READ_ONLY_CELL'
  | 'INVALID_CELL_VALUE'
  | 'PRIMARY_COLUMN_REQUIRED'
  | 'DUPLICATE_COLUMN_NAME'
  | 'INVALID_COLUMN_MAPPING'
  | 'PREDECESSOR_COLUMN_EXISTS';

export interface DomainError {
  code: DomainErrorCode;
  message: string;
  details?: unknown;
}

export interface SheetWarning {
  code:
    | EngineWarningCode
    | 'MAPPING_CLEARED'
    | 'STATUS_ROLLUP_DISABLED'
    | 'VALUES_DROPPED'
    | 'RULES_REMOVED';
  message: string;
  rowId?: Id;
  columnId?: Id;
  count?: number;
}

export interface EntityChanges<T> {
  upserted: T[];
  deleted: Id[];
}

export interface SheetPatch {
  sheet?: Sheet;
  viewConfig?: ViewConfig;
  columns?: EntityChanges<Column>;
  rows?: EntityChanges<Row>;
  dependencies?: EntityChanges<Dependency>;
  savedFilters?: EntityChanges<SavedFilter>;
  conditionalRules?: EntityChanges<ConditionalRule>;
}

export type OpsOutcome<T> = { ok: true; value: T } | { ok: false; error: DomainError };

export interface OpsRequest {
  baseVersion: number;
  clientBatchId: string;
  ops: SheetOp[];
}

export interface OpsResponse {
  version: number;
  patch: SheetPatch;
  warnings: SheetWarning[];
}
