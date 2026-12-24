import type { TemplateDefinition } from './types';

export const KANBAN_BOARD_TEMPLATE: TemplateDefinition = {
  id: 'kanban-board',
  name: 'Kanban Board',
  description: 'Visual card board grouped by workflow stage with due dates, tags, and progress.',
  columns: [
    { key: 'card', name: 'Card', type: 'TEXT', width: 260 },
    {
      key: 'stage',
      name: 'Stage',
      type: 'SINGLE_SELECT',
      width: 140,
      options: [
        { key: 'todo', label: 'To Do', color: 'gray' },
        { key: 'inProgress', label: 'In Progress', color: 'blue' },
        { key: 'review', label: 'Review', color: 'purple' },
        { key: 'done', label: 'Done', color: 'green' },
      ],
    },
    { key: 'assignedTo', name: 'Assigned To', type: 'TEXT', width: 140 },
    { key: 'dueDate', name: 'Due Date', type: 'DATE', width: 120 },
    {
      key: 'tags',
      name: 'Tags',
      type: 'MULTI_SELECT',
      width: 180,
      options: [
        { key: 'feature', label: 'Feature', color: 'blue' },
        { key: 'design', label: 'Design', color: 'purple' },
        { key: 'bug', label: 'Bug', color: 'red' },
        { key: 'docs', label: 'Docs', color: 'teal' },
      ],
    },
    { key: 'percentComplete', name: '% Complete', type: 'PROGRESS', width: 120 },
  ],
  mapping: {
    primaryColKey: 'card',
    kanbanGroupByColKey: 'stage',
    statusColKey: 'stage',
    doneOptionKeys: ['stage.done'],
    endDateColKey: 'dueDate',
    percentCompleteColKey: 'percentComplete',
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
    activeView: 'KANBAN',
  },
  initialRowCount: 0,
};
