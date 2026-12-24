import { nKeysBetween } from '@/lib/fractional-index';
import { defaultColumnConfig } from '@/lib/sheet/cell-values';
import type {
  Column,
  ColumnConfig,
  Id,
  Row,
  SelectOption,
  Sheet,
  ViewConfig,
} from '@/lib/sheet/types';
import { BLANK_TEMPLATE } from './blank';
import { KANBAN_BOARD_TEMPLATE } from './kanban-board';
import { PROJECT_PLAN_GANTT_TEMPLATE } from './project-plan-gantt';
import { SIMPLE_TASK_TRACKER_TEMPLATE } from './simple-task-tracker';
import type {
  InstantiateTemplateInput,
  InstantiatedTemplate,
  TemplateDefinition,
  TemplateId,
} from './types';

export {
  TEMPLATE_IDS,
  type InstantiateTemplateInput,
  type InstantiatedTemplate,
  type TemplateColumnDef,
  type TemplateDefinition,
  type TemplateId,
  type TemplateMappingDef,
  type TemplateSelectOptionDef,
} from './types';

export const TEMPLATES: readonly TemplateDefinition[] = [
  BLANK_TEMPLATE,
  PROJECT_PLAN_GANTT_TEMPLATE,
  SIMPLE_TASK_TRACKER_TEMPLATE,
  KANBAN_BOARD_TEMPLATE,
];

const TEMPLATE_BY_ID: Readonly<Record<TemplateId, TemplateDefinition>> = {
  blank: BLANK_TEMPLATE,
  'project-plan-gantt': PROJECT_PLAN_GANTT_TEMPLATE,
  'simple-task-tracker': SIMPLE_TASK_TRACKER_TEMPLATE,
  'kanban-board': KANBAN_BOARD_TEMPLATE,
};

export function getTemplate(id: TemplateId): TemplateDefinition {
  return TEMPLATE_BY_ID[id];
}

function resolveRequired(map: Record<string, Id>, key: string, label: string): Id {
  const id = map[key];
  if (id === undefined) {
    throw new Error(`Template mapping references unknown ${label} key "${key}".`);
  }
  return id;
}

function resolveOptional(
  map: Record<string, Id>,
  key: string | undefined,
  label: string,
): Id | null {
  if (key === undefined) {
    return null;
  }
  return resolveRequired(map, key, label);
}

export function instantiateTemplate(input: InstantiateTemplateInput): InstantiatedTemplate {
  const template = getTemplate(input.templateId);
  const createId = input.createId ?? (() => crypto.randomUUID());
  const now = input.now ?? Date.now();
  const sheetId = createId();

  const columnIdByKey: Record<string, Id> = {};
  const optionIdByKey: Record<string, Id> = {};

  const colPositions = nKeysBetween(null, null, template.columns.length);
  const columns: Column[] = template.columns.map((def, idx) => {
    const id = createId();
    columnIdByKey[def.key] = id;

    let config: ColumnConfig;
    if (def.type === 'SINGLE_SELECT' || def.type === 'MULTI_SELECT') {
      const options: SelectOption[] = (def.options ?? []).map((opt) => {
        const optId = createId();
        optionIdByKey[`${def.key}.${opt.key}`] = optId;
        return { id: optId, label: opt.label, color: opt.color };
      });
      config = { options };
    } else if (def.type === 'NUMBER' && def.numberConfig) {
      config = { ...def.numberConfig };
    } else {
      config = defaultColumnConfig(def.type);
    }

    return {
      id,
      sheetId,
      name: def.name,
      type: def.type,
      config,
      position: colPositions[idx]!,
      width: def.width ?? 160,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    } as Column;
  });

  const m = template.mapping;
  const viewConfig: ViewConfig = {
    sheetId,
    primaryColId: resolveRequired(columnIdByKey, m.primaryColKey, 'column'),
    startDateColId: resolveOptional(columnIdByKey, m.startDateColKey, 'column'),
    endDateColId: resolveOptional(columnIdByKey, m.endDateColKey, 'column'),
    durationColId: resolveOptional(columnIdByKey, m.durationColKey, 'column'),
    percentCompleteColId: resolveOptional(columnIdByKey, m.percentCompleteColKey, 'column'),
    predecessorColId: resolveOptional(columnIdByKey, m.predecessorColKey, 'column'),
    statusColId: resolveOptional(columnIdByKey, m.statusColKey, 'column'),
    kanbanGroupByColId: resolveOptional(columnIdByKey, m.kanbanGroupByColKey, 'column'),
    doneOptionIds: (m.doneOptionKeys ?? []).map((key) =>
      resolveRequired(optionIdByKey, key, 'option'),
    ),
    statusNotStartedOptionId: resolveOptional(
      optionIdByKey,
      m.statusNotStartedOptionKey,
      'option',
    ),
    statusInProgressOptionId: resolveOptional(
      optionIdByKey,
      m.statusInProgressOptionKey,
      'option',
    ),
    statusDoneOptionId: resolveOptional(optionIdByKey, m.statusDoneOptionKey, 'option'),
    activeView: template.viewState.activeView ?? 'GRID',
    ganttZoom: template.viewState.ganttZoom ?? 'WEEK',
    showCriticalPath: template.viewState.showCriticalPath ?? false,
    showAlerts: template.viewState.showAlerts ?? true,
    kanbanAutoCompleteOnDone: template.viewState.kanbanAutoCompleteOnDone ?? true,
    kanbanHideParentRows: template.viewState.kanbanHideParentRows ?? true,
    gridPaneWidth: template.viewState.gridPaneWidth ?? 640,
    activeSavedFilterId: template.viewState.activeSavedFilterId ?? null,
    updatedAt: now,
  };

  const sheet: Sheet = {
    id: sheetId,
    workspaceId: input.workspaceId,
    folderId: input.folderId,
    name: input.name,
    position: input.position,
    version: 0,
    workingDaysEnabled: template.settings.workingDaysEnabled,
    workingWeekdays: [...template.settings.workingWeekdays],
    autoScheduleEnabled: template.settings.autoScheduleEnabled,
    percentRollupMode: template.settings.percentRollupMode,
    autoStatusRollupEnabled: template.settings.autoStatusRollupEnabled,
    dueSoonDays: template.settings.dueSoonDays,
    createdAt: now,
    updatedAt: now,
  };

  const rowPositions = nKeysBetween(null, null, template.initialRowCount);
  const rows: Row[] = rowPositions.map((position) => ({
    id: createId(),
    sheetId,
    parentId: null,
    position,
    cells: {},
    notes: '',
    links: [],
    collapsed: false,
    createdAt: now,
    updatedAt: now,
  }));

  return {
    bundle: {
      sheet,
      viewConfig,
      columns,
      rows,
      dependencies: [],
      savedFilters: [],
      conditionalRules: [],
    },
    columnIdByKey,
    optionIdByKey,
  };
}
