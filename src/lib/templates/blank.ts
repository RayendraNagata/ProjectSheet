import type { TemplateDefinition } from './types';

export const BLANK_TEMPLATE: TemplateDefinition = {
  id: 'blank',
  name: 'Blank Sheet',
  description: 'Start from a clean spreadsheet with a single text column and one empty row.',
  columns: [{ key: 'name', name: 'Name', type: 'TEXT', width: 260 }],
  mapping: {
    primaryColKey: 'name',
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
  initialRowCount: 1,
};
