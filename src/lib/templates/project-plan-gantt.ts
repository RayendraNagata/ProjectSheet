import type { TemplateDefinition, TemplateSelectOptionDef } from './types';

export const STANDARD_STATUS_OPTIONS: readonly TemplateSelectOptionDef[] = [
  { key: 'notStarted', label: 'Not Started', color: 'gray' },
  { key: 'inProgress', label: 'In Progress', color: 'blue' },
  { key: 'blocked', label: 'Blocked', color: 'red' },
  { key: 'done', label: 'Done', color: 'green' },
];

export const STANDARD_PRIORITY_OPTIONS: readonly TemplateSelectOptionDef[] = [
  { key: 'low', label: 'Low', color: 'gray' },
  { key: 'medium', label: 'Medium', color: 'amber' },
  { key: 'high', label: 'High', color: 'red' },
];

export const PROJECT_PLAN_GANTT_TEMPLATE: TemplateDefinition = {
  id: 'project-plan-gantt',
  name: 'Project Plan with Gantt',
  description:
    'Full project schedule with hierarchy rollups, Finish-to-Start dependencies, Gantt chart, and auto-status.',
  columns: [
    { key: 'taskName', name: 'Task Name', type: 'TEXT', width: 260 },
    { key: 'status', name: 'Status', type: 'SINGLE_SELECT', width: 140, options: STANDARD_STATUS_OPTIONS },
    { key: 'assignedTo', name: 'Assigned To', type: 'TEXT', width: 140 },
    { key: 'startDate', name: 'Start Date', type: 'DATE', width: 120 },
    { key: 'endDate', name: 'End Date', type: 'DATE', width: 120 },
    { key: 'duration', name: 'Duration', type: 'DURATION', width: 100 },
    { key: 'predecessors', name: 'Predecessors', type: 'PREDECESSOR', width: 130 },
    { key: 'percentComplete', name: '% Complete', type: 'PROGRESS', width: 120 },
    {
      key: 'priority',
      name: 'Priority',
      type: 'SINGLE_SELECT',
      width: 110,
      options: STANDARD_PRIORITY_OPTIONS,
    },
  ],
  mapping: {
    primaryColKey: 'taskName',
    startDateColKey: 'startDate',
    endDateColKey: 'endDate',
    durationColKey: 'duration',
    percentCompleteColKey: 'percentComplete',
    predecessorColKey: 'predecessors',
    statusColKey: 'status',
    kanbanGroupByColKey: 'status',
    doneOptionKeys: ['status.done'],
    statusNotStartedOptionKey: 'status.notStarted',
    statusInProgressOptionKey: 'status.inProgress',
    statusDoneOptionKey: 'status.done',
  },
  settings: {
    workingDaysEnabled: true,
    workingWeekdays: [1, 2, 3, 4, 5],
    autoScheduleEnabled: true,
    percentRollupMode: 'DURATION_WEIGHTED',
    autoStatusRollupEnabled: true,
    dueSoonDays: 2,
  },
  viewState: {
    activeView: 'GANTT',
  },
  initialRowCount: 0,
};
