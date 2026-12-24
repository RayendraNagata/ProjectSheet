import {
  STANDARD_PRIORITY_OPTIONS,
  STANDARD_STATUS_OPTIONS,
} from './project-plan-gantt';
import type { TemplateDefinition } from './types';

export const SIMPLE_TASK_TRACKER_TEMPLATE: TemplateDefinition = {
  id: 'simple-task-tracker',
  name: 'Simple Task Tracker',
  description: 'Track tasks with status, owner, due date, priority, and tags in a focused grid.',
  columns: [
    { key: 'task', name: 'Task', type: 'TEXT', width: 260 },
    { key: 'status', name: 'Status', type: 'SINGLE_SELECT', width: 140, options: STANDARD_STATUS_OPTIONS },
    { key: 'assignedTo', name: 'Assigned To', type: 'TEXT', width: 140 },
    { key: 'dueDate', name: 'Due Date', type: 'DATE', width: 120 },
    {
      key: 'priority',
      name: 'Priority',
      type: 'SINGLE_SELECT',
      width: 110,
      options: STANDARD_PRIORITY_OPTIONS,
    },
    {
      key: 'tags',
      name: 'Tags',
      type: 'MULTI_SELECT',
      width: 180,
      options: [
        { key: 'frontend', label: 'Frontend', color: 'blue' },
        { key: 'backend', label: 'Backend', color: 'indigo' },
        { key: 'design', label: 'Design', color: 'purple' },
        { key: 'ops', label: 'Ops', color: 'teal' },
        { key: 'bug', label: 'Bug', color: 'red' },
      ],
    },
  ],
  mapping: {
    primaryColKey: 'task',
    endDateColKey: 'dueDate',
    statusColKey: 'status',
    kanbanGroupByColKey: 'status',
    doneOptionKeys: ['status.done'],
  },
  settings: {
    workingDaysEnabled: true,
    workingWeekdays: [1, 2, 3, 4, 5],
    autoScheduleEnabled: true,
    percentRollupMode: 'DURATION_WEIGHTED',
    autoStatusRollupEnabled: false,
    dueSoonDays: 2,
  },
  viewState: {
    activeView: 'GRID',
  },
  initialRowCount: 0,
};
