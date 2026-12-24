import { z } from 'zod';
import { COLOR_TOKENS, COLUMN_TYPES } from '@/lib/sheet/types';

export const OPS_MAX_BATCH_SIZE = 1000;
export const OPS_MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB (ARCHITECTURE §7.2)

export const idSchema = z.string().min(1).max(128);
export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date.');
export const weekdaySchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);
export const columnTypeSchema = z.enum(COLUMN_TYPES);
export const colorTokenSchema = z.enum(COLOR_TOKENS);
export const cellValueSchema = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);

export const selectOptionSchema = z.object({
  id: idSchema,
  label: z.string().min(1).max(100),
  color: colorTokenSchema,
});

export const numberConfigSchema = z.object({
  format: z.enum(['PLAIN', 'PERCENT', 'CURRENCY']),
  decimals: z.number().int().min(0).max(6),
  currencyCode: z.string().min(1).max(10),
});

export const selectConfigSchema = z.object({
  options: z.array(selectOptionSchema),
});

export const columnConfigSchema = z.union([
  numberConfigSchema,
  selectConfigSchema,
  z.record(z.string(), z.never()),
]);

export const rowLinkSchema = z.object({
  id: idSchema,
  url: z.string().min(1),
  label: z.string().max(200),
});

export const rowSnapshotSchema = z.object({
  id: idSchema,
  parentId: idSchema.nullable(),
  position: z.string().min(1).max(128),
  cells: z.record(z.string(), cellValueSchema),
  notes: z.string().max(100_000),
  links: z.array(rowLinkSchema).max(50),
  collapsed: z.boolean(),
});

export const columnSnapshotSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(100),
  type: columnTypeSchema,
  config: columnConfigSchema,
  position: z.string().min(1).max(128),
  width: z.number().int().min(48).max(1200),
  hidden: z.boolean(),
});

export const dependencySnapshotSchema = z.object({
  id: idSchema,
  predecessorRowId: idSchema,
  successorRowId: idSchema,
  lagDays: z.number().int().min(-3650).max(3650),
});

export const sheetSettingsPatchSchema = z.object({
  workingDaysEnabled: z.boolean().optional(),
  workingWeekdays: z.array(weekdaySchema).optional(),
  autoScheduleEnabled: z.boolean().optional(),
  percentRollupMode: z.enum(['SIMPLE', 'DURATION_WEIGHTED']).optional(),
  autoStatusRollupEnabled: z.boolean().optional(),
  dueSoonDays: z.number().int().min(0).max(365).optional(),
});

export const viewConfigPatchSchema = z.object({
  primaryColId: idSchema.optional(),
  startDateColId: idSchema.nullable().optional(),
  endDateColId: idSchema.nullable().optional(),
  durationColId: idSchema.nullable().optional(),
  percentCompleteColId: idSchema.nullable().optional(),
  predecessorColId: idSchema.nullable().optional(),
  statusColId: idSchema.nullable().optional(),
  kanbanGroupByColId: idSchema.nullable().optional(),
  doneOptionIds: z.array(idSchema).optional(),
  statusNotStartedOptionId: idSchema.nullable().optional(),
  statusInProgressOptionId: idSchema.nullable().optional(),
  statusDoneOptionId: idSchema.nullable().optional(),
  activeView: z.enum(['GRID', 'GANTT', 'KANBAN']).optional(),
  ganttZoom: z.enum(['DAY', 'WEEK', 'MONTH', 'QUARTER']).optional(),
  showCriticalPath: z.boolean().optional(),
  showAlerts: z.boolean().optional(),
  kanbanAutoCompleteOnDone: z.boolean().optional(),
  kanbanHideParentRows: z.boolean().optional(),
  gridPaneWidth: z.number().finite().positive().optional(),
  activeSavedFilterId: idSchema.nullable().optional(),
});

export const sheetOpSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('cell.set'),
    rowId: idSchema,
    columnId: idSchema,
    value: cellValueSchema.nullable(),
  }),
  z.object({
    type: z.literal('row.setSchedule'),
    rowId: idSchema,
    start: isoDateSchema.nullable(),
    end: isoDateSchema.nullable(),
    duration: z.number().int().min(0).max(9999).nullable(),
  }),
  z.object({
    type: z.literal('rows.insert'),
    rows: z.array(rowSnapshotSchema),
    dependencies: z.array(dependencySnapshotSchema),
  }),
  z.object({
    type: z.literal('rows.delete'),
    rowIds: z.array(idSchema).min(1),
  }),
  z.object({
    type: z.literal('rows.move'),
    moves: z
      .array(
        z.object({
          rowId: idSchema,
          parentId: idSchema.nullable(),
          position: z.string().min(1).max(128),
        }),
      )
      .min(1),
  }),
  z.object({
    type: z.literal('row.update'),
    rowId: idSchema,
    patch: z.object({
      notes: z.string().max(100_000).optional(),
      links: z.array(rowLinkSchema).max(50).optional(),
      collapsed: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('column.insert'),
    column: columnSnapshotSchema,
    values: z.record(z.string(), cellValueSchema).optional(),
  }),
  z.object({
    type: z.literal('column.update'),
    columnId: idSchema,
    patch: z.object({
      name: z.string().min(1).max(100).optional(),
      position: z.string().min(1).max(128).optional(),
      width: z.number().int().min(48).max(1200).optional(),
      hidden: z.boolean().optional(),
      config: columnConfigSchema.optional(),
    }),
  }),
  z.object({
    type: z.literal('column.changeType'),
    columnId: idSchema,
    toType: columnTypeSchema,
    config: columnConfigSchema,
    values: z.record(z.string(), cellValueSchema).optional(),
    dependencies: z.array(dependencySnapshotSchema).optional(),
  }),
  z.object({
    type: z.literal('column.delete'),
    columnId: idSchema,
  }),
  z.object({
    type: z.literal('dependencies.set'),
    successorRowId: idSchema,
    predecessors: z.array(
      z.object({
        predecessorRowId: idSchema,
        lagDays: z.number().int().min(-3650).max(3650),
      }),
    ),
  }),
  z.object({
    type: z.literal('sheet.updateSettings'),
    patch: sheetSettingsPatchSchema,
  }),
  z.object({
    type: z.literal('viewConfig.update'),
    patch: viewConfigPatchSchema,
  }),
]);

export const opsRequestSchema = z.object({
  baseVersion: z.number().int().min(0),
  clientBatchId: z.string().min(1).max(128),
  ops: z.array(sheetOpSchema).min(1).max(OPS_MAX_BATCH_SIZE),
});

export type OpsRequestInput = z.infer<typeof opsRequestSchema>;
