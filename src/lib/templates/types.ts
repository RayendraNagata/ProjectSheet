import type {
  ColorToken,
  ColumnConfigMap,
  ColumnType,
  Id,
  SheetBundle,
  SheetSettings,
  ViewState,
} from '@/lib/sheet/types';

export const TEMPLATE_IDS = [
  'blank',
  'project-plan-gantt',
  'simple-task-tracker',
  'kanban-board',
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export interface TemplateSelectOptionDef {
  key: string;
  label: string;
  color: ColorToken;
}

export interface TemplateColumnDef {
  key: string;
  name: string;
  type: ColumnType;
  width?: number;
  options?: readonly TemplateSelectOptionDef[];
  numberConfig?: ColumnConfigMap['NUMBER'];
}

export interface TemplateMappingDef {
  primaryColKey: string;
  startDateColKey?: string;
  endDateColKey?: string;
  durationColKey?: string;
  percentCompleteColKey?: string;
  predecessorColKey?: string;
  statusColKey?: string;
  kanbanGroupByColKey?: string;
  doneOptionKeys?: readonly string[]; // `${colKey}.${optKey}`
  statusNotStartedOptionKey?: string;
  statusInProgressOptionKey?: string;
  statusDoneOptionKey?: string;
}

export interface TemplateDefinition {
  id: TemplateId;
  name: string;
  description: string;
  columns: readonly TemplateColumnDef[];
  mapping: TemplateMappingDef;
  settings: SheetSettings;
  viewState: Partial<ViewState>;
  initialRowCount: number;
}

export interface InstantiateTemplateInput {
  templateId: TemplateId;
  workspaceId: Id;
  folderId: Id | null;
  name: string;
  position: string;
  now?: number;
  createId?: () => Id;
}

export interface InstantiatedTemplate {
  bundle: SheetBundle;
  columnIdByKey: Record<string, Id>;
  optionIdByKey: Record<string, Id>;
}
