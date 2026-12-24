CREATE TABLE `columns` (
	`id` text PRIMARY KEY NOT NULL,
	`sheet_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`config` text DEFAULT '{}' NOT NULL,
	`position` text NOT NULL,
	`width` integer DEFAULT 160 NOT NULL,
	`hidden` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`sheet_id`) REFERENCES `sheets`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "columns_width_chk" CHECK("columns"."width" BETWEEN 48 AND 1200)
);
--> statement-breakpoint
CREATE INDEX `columns_sheet_position_idx` ON `columns` (`sheet_id`,`position`);--> statement-breakpoint
CREATE TABLE `conditional_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`sheet_id` text NOT NULL,
	`position` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`condition` text NOT NULL,
	`target` text DEFAULT 'ROW' NOT NULL,
	`target_column_id` text,
	`style` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`sheet_id`) REFERENCES `sheets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_column_id`) REFERENCES `columns`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "conditional_rules_target_chk" CHECK("conditional_rules"."target" = 'ROW' OR "conditional_rules"."target_column_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX `conditional_rules_sheet_position_idx` ON `conditional_rules` (`sheet_id`,`position`);--> statement-breakpoint
CREATE TABLE `dependencies` (
	`id` text PRIMARY KEY NOT NULL,
	`sheet_id` text NOT NULL,
	`predecessor_row_id` text NOT NULL,
	`successor_row_id` text NOT NULL,
	`type` text DEFAULT 'FS' NOT NULL,
	`lag_days` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`sheet_id`) REFERENCES `sheets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`predecessor_row_id`) REFERENCES `rows`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`successor_row_id`) REFERENCES `rows`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "dependencies_no_self_chk" CHECK("dependencies"."predecessor_row_id" <> "dependencies"."successor_row_id"),
	CONSTRAINT "dependencies_lag_chk" CHECK("dependencies"."lag_days" BETWEEN -3650 AND 3650)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dependencies_pair_uq` ON `dependencies` (`predecessor_row_id`,`successor_row_id`);--> statement-breakpoint
CREATE INDEX `dependencies_sheet_idx` ON `dependencies` (`sheet_id`);--> statement-breakpoint
CREATE INDEX `dependencies_successor_idx` ON `dependencies` (`successor_row_id`);--> statement-breakpoint
CREATE TABLE `folders` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`position` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `folders_workspace_position_idx` ON `folders` (`workspace_id`,`position`);--> statement-breakpoint
CREATE TABLE `rows` (
	`id` text PRIMARY KEY NOT NULL,
	`sheet_id` text NOT NULL,
	`parent_id` text,
	`position` text NOT NULL,
	`cells` text DEFAULT '{}' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`links` text DEFAULT '[]' NOT NULL,
	`collapsed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`sheet_id`) REFERENCES `sheets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `rows`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `rows_sheet_parent_position_idx` ON `rows` (`sheet_id`,`parent_id`,`position`);--> statement-breakpoint
CREATE TABLE `saved_filters` (
	`id` text PRIMARY KEY NOT NULL,
	`sheet_id` text NOT NULL,
	`name` text NOT NULL,
	`position` text NOT NULL,
	`definition` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`sheet_id`) REFERENCES `sheets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `saved_filters_sheet_position_idx` ON `saved_filters` (`sheet_id`,`position`);--> statement-breakpoint
CREATE TABLE `sheets` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`folder_id` text,
	`name` text NOT NULL,
	`position` text NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`working_days_enabled` integer DEFAULT true NOT NULL,
	`working_weekdays` text DEFAULT '[1,2,3,4,5]' NOT NULL,
	`auto_schedule_enabled` integer DEFAULT true NOT NULL,
	`percent_rollup_mode` text DEFAULT 'DURATION_WEIGHTED' NOT NULL,
	`auto_status_rollup_enabled` integer DEFAULT false NOT NULL,
	`due_soon_days` integer DEFAULT 2 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`folder_id`) REFERENCES `folders`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "sheets_due_soon_days_chk" CHECK("sheets"."due_soon_days" BETWEEN 0 AND 365)
);
--> statement-breakpoint
CREATE INDEX `sheets_workspace_folder_position_idx` ON `sheets` (`workspace_id`,`folder_id`,`position`);--> statement-breakpoint
CREATE TABLE `view_configs` (
	`sheet_id` text PRIMARY KEY NOT NULL,
	`primary_col_id` text NOT NULL,
	`start_date_col_id` text,
	`end_date_col_id` text,
	`duration_col_id` text,
	`percent_complete_col_id` text,
	`predecessor_col_id` text,
	`status_col_id` text,
	`kanban_group_by_col_id` text,
	`done_option_ids` text DEFAULT '[]' NOT NULL,
	`status_not_started_option_id` text,
	`status_in_progress_option_id` text,
	`status_done_option_id` text,
	`active_view` text DEFAULT 'GRID' NOT NULL,
	`gantt_zoom` text DEFAULT 'WEEK' NOT NULL,
	`show_critical_path` integer DEFAULT false NOT NULL,
	`show_alerts` integer DEFAULT true NOT NULL,
	`kanban_auto_complete_on_done` integer DEFAULT true NOT NULL,
	`kanban_hide_parent_rows` integer DEFAULT true NOT NULL,
	`grid_pane_width` integer DEFAULT 640 NOT NULL,
	`active_saved_filter_id` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`sheet_id`) REFERENCES `sheets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`primary_col_id`) REFERENCES `columns`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`start_date_col_id`) REFERENCES `columns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`end_date_col_id`) REFERENCES `columns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`duration_col_id`) REFERENCES `columns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`percent_complete_col_id`) REFERENCES `columns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`predecessor_col_id`) REFERENCES `columns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`status_col_id`) REFERENCES `columns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`kanban_group_by_col_id`) REFERENCES `columns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`active_saved_filter_id`) REFERENCES `saved_filters`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
