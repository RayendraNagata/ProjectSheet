import { sql } from 'drizzle-orm';
import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
  check,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';
import {
  COLUMN_TYPES,
  type ColumnConfig,
  type RowCells,
  type RowLink,
  type Weekday,
  type Id,
} from '@/lib/sheet/types';
import type { FilterDefinition, Condition, HighlightStyle } from '@/lib/sheet/conditions';

const timestamps = {
  createdAt: integer('created_at')
    .notNull()
    .$defaultFn(() => Date.now()),
  updatedAt: integer('updated_at')
    .notNull()
    .$defaultFn(() => Date.now()),
};

export const workspaces = sqliteTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ...timestamps,
});

export const folders = sqliteTable(
  'folders',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    position: text('position').notNull(),
    ...timestamps,
  },
  (t) => [index('folders_workspace_position_idx').on(t.workspaceId, t.position)],
);

export const sheets = sqliteTable(
  'sheets',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    folderId: text('folder_id').references(() => folders.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    position: text('position').notNull(),
    version: integer('version').notNull().default(0),
    workingDaysEnabled: integer('working_days_enabled', { mode: 'boolean' })
      .notNull()
      .default(true),
    workingWeekdays: text('working_weekdays', { mode: 'json' })
      .$type<Weekday[]>()
      .notNull()
      .default(sql`'[1,2,3,4,5]'`),
    autoScheduleEnabled: integer('auto_schedule_enabled', { mode: 'boolean' })
      .notNull()
      .default(true),
    percentRollupMode: text('percent_rollup_mode', {
      enum: ['SIMPLE', 'DURATION_WEIGHTED'],
    })
      .notNull()
      .default('DURATION_WEIGHTED'),
    autoStatusRollupEnabled: integer('auto_status_rollup_enabled', { mode: 'boolean' })
      .notNull()
      .default(false),
    dueSoonDays: integer('due_soon_days').notNull().default(2),
    ...timestamps,
  },
  (t) => [
    index('sheets_workspace_folder_position_idx').on(t.workspaceId, t.folderId, t.position),
    check('sheets_due_soon_days_chk', sql`${t.dueSoonDays} BETWEEN 0 AND 365`),
  ],
);

export const columns = sqliteTable(
  'columns',
  {
    id: text('id').primaryKey(),
    sheetId: text('sheet_id')
      .notNull()
      .references(() => sheets.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type', { enum: COLUMN_TYPES }).notNull(),
    config: text('config', { mode: 'json' })
      .$type<ColumnConfig>()
      .notNull()
      .default(sql`'{}'`),
    position: text('position').notNull(),
    width: integer('width').notNull().default(160),
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index('columns_sheet_position_idx').on(t.sheetId, t.position),
    check('columns_width_chk', sql`${t.width} BETWEEN 48 AND 1200`),
  ],
);

export const rows = sqliteTable(
  'rows',
  {
    id: text('id').primaryKey(),
    sheetId: text('sheet_id')
      .notNull()
      .references(() => sheets.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => rows.id, {
      onDelete: 'cascade',
    }),
    position: text('position').notNull(),
    cells: text('cells', { mode: 'json' })
      .$type<RowCells>()
      .notNull()
      .default(sql`'{}'`),
    notes: text('notes').notNull().default(''),
    links: text('links', { mode: 'json' })
      .$type<RowLink[]>()
      .notNull()
      .default(sql`'[]'`),
    collapsed: integer('collapsed', { mode: 'boolean' }).notNull().default(false),
    ...timestamps,
  },
  (t) => [index('rows_sheet_parent_position_idx').on(t.sheetId, t.parentId, t.position)],
);

export const dependencies = sqliteTable(
  'dependencies',
  {
    id: text('id').primaryKey(),
    sheetId: text('sheet_id')
      .notNull()
      .references(() => sheets.id, { onDelete: 'cascade' }),
    predecessorRowId: text('predecessor_row_id')
      .notNull()
      .references(() => rows.id, { onDelete: 'cascade' }),
    successorRowId: text('successor_row_id')
      .notNull()
      .references(() => rows.id, { onDelete: 'cascade' }),
    type: text('type', { enum: ['FS'] }).notNull().default('FS'),
    lagDays: integer('lag_days').notNull().default(0),
    createdAt: integer('created_at')
      .notNull()
      .$defaultFn(() => Date.now()),
  },
  (t) => [
    uniqueIndex('dependencies_pair_uq').on(t.predecessorRowId, t.successorRowId),
    index('dependencies_sheet_idx').on(t.sheetId),
    index('dependencies_successor_idx').on(t.successorRowId),
    check('dependencies_no_self_chk', sql`${t.predecessorRowId} <> ${t.successorRowId}`),
    check('dependencies_lag_chk', sql`${t.lagDays} BETWEEN -3650 AND 3650`),
  ],
);

export const savedFilters = sqliteTable(
  'saved_filters',
  {
    id: text('id').primaryKey(),
    sheetId: text('sheet_id')
      .notNull()
      .references(() => sheets.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    position: text('position').notNull(),
    definition: text('definition', { mode: 'json' }).$type<FilterDefinition>().notNull(),
    ...timestamps,
  },
  (t) => [index('saved_filters_sheet_position_idx').on(t.sheetId, t.position)],
);

export const viewConfigs = sqliteTable('view_configs', {
  sheetId: text('sheet_id')
    .primaryKey()
    .references(() => sheets.id, { onDelete: 'cascade' }),
  // Column Mapping — NO ACTION (checked at statement end) so sheet cascade-delete succeeds;
  // the app layer forbids deleting the primary column.
  primaryColId: text('primary_col_id')
    .notNull()
    .references(() => columns.id),
  startDateColId: text('start_date_col_id').references(() => columns.id, { onDelete: 'set null' }),
  endDateColId: text('end_date_col_id').references(() => columns.id, { onDelete: 'set null' }),
  durationColId: text('duration_col_id').references(() => columns.id, { onDelete: 'set null' }),
  percentCompleteColId: text('percent_complete_col_id').references(() => columns.id, {
    onDelete: 'set null',
  }),
  predecessorColId: text('predecessor_col_id').references(() => columns.id, {
    onDelete: 'set null',
  }),
  statusColId: text('status_col_id').references(() => columns.id, { onDelete: 'set null' }),
  kanbanGroupByColId: text('kanban_group_by_col_id').references(() => columns.id, {
    onDelete: 'set null',
  }),
  doneOptionIds: text('done_option_ids', { mode: 'json' })
    .$type<Id[]>()
    .notNull()
    .default(sql`'[]'`),
  statusNotStartedOptionId: text('status_not_started_option_id'),
  statusInProgressOptionId: text('status_in_progress_option_id'),
  statusDoneOptionId: text('status_done_option_id'),
  // View State
  activeView: text('active_view', { enum: ['GRID', 'GANTT', 'KANBAN'] })
    .notNull()
    .default('GRID'),
  ganttZoom: text('gantt_zoom', { enum: ['DAY', 'WEEK', 'MONTH', 'QUARTER'] })
    .notNull()
    .default('WEEK'),
  showCriticalPath: integer('show_critical_path', { mode: 'boolean' }).notNull().default(false),
  showAlerts: integer('show_alerts', { mode: 'boolean' }).notNull().default(true),
  kanbanAutoCompleteOnDone: integer('kanban_auto_complete_on_done', { mode: 'boolean' })
    .notNull()
    .default(true),
  kanbanHideParentRows: integer('kanban_hide_parent_rows', { mode: 'boolean' })
    .notNull()
    .default(true),
  gridPaneWidth: integer('grid_pane_width').notNull().default(640),
  activeSavedFilterId: text('active_saved_filter_id').references(
    (): AnySQLiteColumn => savedFilters.id,
    { onDelete: 'set null' },
  ),
  updatedAt: integer('updated_at')
    .notNull()
    .$defaultFn(() => Date.now()),
});

export const conditionalRules = sqliteTable(
  'conditional_rules',
  {
    id: text('id').primaryKey(),
    sheetId: text('sheet_id')
      .notNull()
      .references(() => sheets.id, { onDelete: 'cascade' }),
    position: text('position').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    condition: text('condition', { mode: 'json' }).$type<Condition>().notNull(),
    target: text('target', { enum: ['ROW', 'CELL'] }).notNull().default('ROW'),
    targetColumnId: text('target_column_id').references(() => columns.id, { onDelete: 'cascade' }),
    style: text('style', { mode: 'json' }).$type<HighlightStyle>().notNull(),
    ...timestamps,
  },
  (t) => [
    index('conditional_rules_sheet_position_idx').on(t.sheetId, t.position),
    check('conditional_rules_target_chk', sql`${t.target} = 'ROW' OR ${t.targetColumnId} IS NOT NULL`),
  ],
);
