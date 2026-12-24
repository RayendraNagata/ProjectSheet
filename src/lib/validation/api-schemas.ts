import { z } from 'zod';
import { isValidIsoDate } from '@/engine';
import {
  IMPORT_MAPPING_ROLES,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
} from '@/lib/sheet/import-helpers';
import { TEMPLATE_IDS } from '@/lib/templates/types';
import { colorTokenSchema, columnTypeSchema, idSchema, isoDateSchema } from './ops-schema';

export const folderNameSchema = z.string().trim().min(1).max(100);
export const sheetNameSchema = z.string().trim().min(1).max(120);
export const positionSchema = z.string().min(1).max(128);

export const createFolderSchema = z.object({
  name: folderNameSchema,
});

export const updateFolderSchema = z
  .object({
    name: folderNameSchema.optional(),
    position: positionSchema.optional(),
  })
  .refine((v) => v.name !== undefined || v.position !== undefined, {
    message: 'At least one field must be provided.',
  });

export const createSheetSchema = z.object({
  name: sheetNameSchema,
  folderId: idSchema.nullable(),
  templateId: z.enum(TEMPLATE_IDS),
});

export const updateSheetSchema = z
  .object({
    name: sheetNameSchema.optional(),
    folderId: idSchema.nullable().optional(),
    position: positionSchema.optional(),
  })
  .refine((v) => v.name !== undefined || v.folderId !== undefined || v.position !== undefined, {
    message: 'At least one field must be provided.',
  });

export const duplicateSheetSchema = z.object({
  name: sheetNameSchema,
  folderId: idSchema.nullable(),
  includeRows: z.boolean(),
  newStartDate: isoDateSchema
    .refine(isValidIsoDate, 'Invalid calendar date. Expected YYYY-MM-DD between 1900 and 2199.')
    .nullable(),
});

export const conditionOperatorSchema = z.enum([
  'EQUALS',
  'NOT_EQUALS',
  'CONTAINS',
  'NOT_CONTAINS',
  'GT',
  'GTE',
  'LT',
  'LTE',
  'IS_CHECKED',
  'IS_NOT_CHECKED',
  'IS_ANY_OF',
  'IS_NONE_OF',
  'HAS_ANY_OF',
  'HAS_ALL_OF',
  'HAS_NONE_OF',
  'BEFORE',
  'AFTER',
  'ON_OR_BEFORE',
  'ON_OR_AFTER',
  'IS_TODAY',
  'IS_PAST',
  'IS_FUTURE',
  'WITHIN_NEXT_DAYS',
  'WITHIN_PAST_DAYS',
  'IS_EMPTY',
  'IS_NOT_EMPTY',
]);

export const conditionValueSchema = z
  .union([z.string(), z.number(), z.boolean(), z.array(z.string())])
  .nullable();

export const conditionSchema = z.object({
  columnId: idSchema,
  operator: conditionOperatorSchema,
  value: conditionValueSchema,
});

export const sortSpecSchema = z.object({
  columnId: idSchema,
  direction: z.enum(['ASC', 'DESC']),
});

export const filterDefinitionSchema = z.object({
  search: z.string().max(500),
  match: z.enum(['ALL', 'ANY']),
  conditions: z.array(conditionSchema).max(20),
  sort: z.array(sortSpecSchema).max(3),
});

export const createFilterSchema = z.object({
  name: z.string().trim().min(1).max(100),
  definition: filterDefinitionSchema,
});

export const updateFilterSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    definition: filterDefinitionSchema.optional(),
    position: positionSchema.optional(),
  })
  .refine(
    (v) => v.name !== undefined || v.definition !== undefined || v.position !== undefined,
    { message: 'At least one field must be provided.' },
  );

export const highlightStyleSchema = z
  .object({
    background: colorTokenSchema.nullable(),
    textColor: colorTokenSchema.nullable(),
    bold: z.boolean(),
    strikethrough: z.boolean(),
  })
  .refine((s) => s.background !== null || s.textColor !== null || s.bold || s.strikethrough, {
    message: 'At least one formatting style property must be set.',
  });

export const createRuleSchema = z
  .object({
    condition: conditionSchema,
    target: z.enum(['ROW', 'CELL']),
    targetColumnId: idSchema.nullable(),
    style: highlightStyleSchema,
    enabled: z.boolean().default(true),
  })
  .refine((v) => (v.target === 'ROW' ? v.targetColumnId === null : v.targetColumnId !== null), {
    message: 'ROW target requires targetColumnId to be null, and CELL target requires a targetColumnId.',
  });

export const updateRuleSchema = z
  .object({
    condition: conditionSchema.optional(),
    target: z.enum(['ROW', 'CELL']).optional(),
    targetColumnId: idSchema.nullable().optional(),
    style: highlightStyleSchema.optional(),
    enabled: z.boolean().optional(),
    position: positionSchema.optional(),
  })
  .refine(
    (v) =>
      v.condition !== undefined ||
      v.target !== undefined ||
      v.targetColumnId !== undefined ||
      v.style !== undefined ||
      v.enabled !== undefined ||
      v.position !== undefined,
    { message: 'At least one field must be provided.' },
  );

export const exportFormatSchema = z.enum(['csv', 'xlsx']);

export const exportQuerySchema = z.object({
  format: exportFormatSchema,
});

export const importMappingRoleSchema = z.enum(IMPORT_MAPPING_ROLES);

export const importColumnSpecSchema = z.object({
  sourceIndex: z.number().int().min(0).max(IMPORT_MAX_COLUMNS - 1),
  include: z.boolean(),
  name: z.string().trim().max(100),
  type: columnTypeSchema,
  role: importMappingRoleSchema,
});

export const importHierarchySchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('NONE'),
  }),
  z.object({
    mode: z.literal('XLSX_OUTLINE'),
    outlineLevels: z.array(z.number().int().min(0).max(100)).max(IMPORT_MAX_ROWS),
  }),
  z.object({
    mode: z.literal('COLUMN'),
    outlineColumnIndex: z.number().int().min(0).max(IMPORT_MAX_COLUMNS - 1),
  }),
]);

export const importCommitSchema = z.object({
  name: sheetNameSchema,
  folderId: idSchema.nullable(),
  columns: z.array(importColumnSpecSchema).min(1).max(IMPORT_MAX_COLUMNS),
  rows: z.array(z.array(z.string()).max(IMPORT_MAX_COLUMNS)).max(IMPORT_MAX_ROWS),
  hierarchy: importHierarchySchema,
});
