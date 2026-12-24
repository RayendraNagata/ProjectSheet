import type { RowAlert } from '@/lib/sheet/alerts';
import type { ColorToken } from '@/lib/sheet/types';

export type { RowAlert };

export interface GanttColorClasses {
  barFill: string;
  progressFill: string;
  barStroke: string;
  milestoneFill: string;
  milestoneStroke: string;
}

export interface FormatColorClasses {
  bg: string;
  bgHover: string;
  bgGroupHover: string;
  text: string;
}

export interface ColorTokenClasses {
  badge: string;
  dot: string;
  format: FormatColorClasses;
  gantt: GanttColorClasses;
}

export type GanttRowAlert = RowAlert;

export const DEFAULT_GANTT_COLOR_TOKEN: ColorToken = 'blue';

export const COLOR_TOKEN_CLASSES: Record<ColorToken, ColorTokenClasses> = {
  gray: {
    badge: 'bg-neutral-100 text-neutral-800 border-neutral-200',
    dot: 'bg-neutral-500',
    format: {
      bg: 'bg-neutral-100',
      bgHover: 'hover:bg-neutral-200',
      bgGroupHover: 'group-hover/row:bg-neutral-200',
      text: 'text-neutral-700',
    },
    gantt: {
      barFill: 'fill-neutral-200',
      progressFill: 'fill-neutral-500',
      barStroke: 'stroke-neutral-400',
      milestoneFill: 'fill-neutral-600',
      milestoneStroke: 'stroke-neutral-800',
    },
  },
  red: {
    badge: 'bg-red-100 text-red-800 border-red-200',
    dot: 'bg-red-600',
    format: {
      bg: 'bg-red-50',
      bgHover: 'hover:bg-red-100',
      bgGroupHover: 'group-hover/row:bg-red-100',
      text: 'text-red-800',
    },
    gantt: {
      barFill: 'fill-red-200',
      progressFill: 'fill-red-500',
      barStroke: 'stroke-red-400',
      milestoneFill: 'fill-red-600',
      milestoneStroke: 'stroke-red-800',
    },
  },
  orange: {
    badge: 'bg-orange-100 text-orange-900 border-orange-200',
    dot: 'bg-orange-600',
    format: {
      bg: 'bg-orange-50',
      bgHover: 'hover:bg-orange-100',
      bgGroupHover: 'group-hover/row:bg-orange-100',
      text: 'text-orange-900',
    },
    gantt: {
      barFill: 'fill-orange-200',
      progressFill: 'fill-orange-500',
      barStroke: 'stroke-orange-400',
      milestoneFill: 'fill-orange-600',
      milestoneStroke: 'stroke-orange-800',
    },
  },
  amber: {
    badge: 'bg-amber-100 text-amber-900 border-amber-200',
    dot: 'bg-amber-600',
    format: {
      bg: 'bg-amber-50',
      bgHover: 'hover:bg-amber-100',
      bgGroupHover: 'group-hover/row:bg-amber-100',
      text: 'text-amber-900',
    },
    gantt: {
      barFill: 'fill-amber-200',
      progressFill: 'fill-amber-500',
      barStroke: 'stroke-amber-400',
      milestoneFill: 'fill-amber-500',
      milestoneStroke: 'stroke-amber-700',
    },
  },
  green: {
    badge: 'bg-green-100 text-green-800 border-green-200',
    dot: 'bg-green-600',
    format: {
      bg: 'bg-green-50',
      bgHover: 'hover:bg-green-100',
      bgGroupHover: 'group-hover/row:bg-green-100',
      text: 'text-green-800',
    },
    gantt: {
      barFill: 'fill-green-200',
      progressFill: 'fill-green-600',
      barStroke: 'stroke-green-500',
      milestoneFill: 'fill-green-600',
      milestoneStroke: 'stroke-green-800',
    },
  },
  teal: {
    badge: 'bg-teal-100 text-teal-800 border-teal-200',
    dot: 'bg-teal-600',
    format: {
      bg: 'bg-teal-50',
      bgHover: 'hover:bg-teal-100',
      bgGroupHover: 'group-hover/row:bg-teal-100',
      text: 'text-teal-800',
    },
    gantt: {
      barFill: 'fill-teal-200',
      progressFill: 'fill-teal-500',
      barStroke: 'stroke-teal-400',
      milestoneFill: 'fill-teal-600',
      milestoneStroke: 'stroke-teal-800',
    },
  },
  blue: {
    badge: 'bg-blue-100 text-blue-800 border-blue-200',
    dot: 'bg-blue-600',
    format: {
      bg: 'bg-blue-50',
      bgHover: 'hover:bg-blue-100',
      bgGroupHover: 'group-hover/row:bg-blue-100',
      text: 'text-blue-800',
    },
    gantt: {
      barFill: 'fill-blue-200',
      progressFill: 'fill-blue-500',
      barStroke: 'stroke-blue-400',
      milestoneFill: 'fill-blue-600',
      milestoneStroke: 'stroke-blue-800',
    },
  },
  indigo: {
    badge: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    dot: 'bg-indigo-600',
    format: {
      bg: 'bg-indigo-50',
      bgHover: 'hover:bg-indigo-100',
      bgGroupHover: 'group-hover/row:bg-indigo-100',
      text: 'text-indigo-800',
    },
    gantt: {
      barFill: 'fill-indigo-200',
      progressFill: 'fill-indigo-500',
      barStroke: 'stroke-indigo-400',
      milestoneFill: 'fill-indigo-600',
      milestoneStroke: 'stroke-indigo-800',
    },
  },
  purple: {
    badge: 'bg-purple-100 text-purple-800 border-purple-200',
    dot: 'bg-purple-600',
    format: {
      bg: 'bg-purple-50',
      bgHover: 'hover:bg-purple-100',
      bgGroupHover: 'group-hover/row:bg-purple-100',
      text: 'text-purple-800',
    },
    gantt: {
      barFill: 'fill-purple-200',
      progressFill: 'fill-purple-500',
      barStroke: 'stroke-purple-400',
      milestoneFill: 'fill-purple-600',
      milestoneStroke: 'stroke-purple-800',
    },
  },
  pink: {
    badge: 'bg-pink-100 text-pink-800 border-pink-200',
    dot: 'bg-pink-600',
    format: {
      bg: 'bg-pink-50',
      bgHover: 'hover:bg-pink-100',
      bgGroupHover: 'group-hover/row:bg-pink-100',
      text: 'text-pink-800',
    },
    gantt: {
      barFill: 'fill-pink-200',
      progressFill: 'fill-pink-500',
      barStroke: 'stroke-pink-400',
      milestoneFill: 'fill-pink-600',
      milestoneStroke: 'stroke-pink-800',
    },
  },
};

export const GANTT_PARENT_CLASSES = {
  default: {
    fill: 'fill-neutral-700',
    stroke: 'stroke-neutral-800',
  },
  critical: {
    fill: 'fill-red-600',
    stroke: 'stroke-red-700',
  },
} as const;

export interface GridAlertClasses {
  stripe: string;
  icon: string;
  dateText: string;
}

export const GRID_ALERT_CLASSES: Record<RowAlert, GridAlertClasses> = {
  OVERDUE: {
    stripe: 'bg-red-600',
    icon: 'text-red-700',
    dateText: 'text-red-700 font-medium',
  },
  DUE_SOON: {
    stripe: 'bg-amber-500',
    icon: 'text-amber-700',
    dateText: 'text-amber-800 font-medium',
  },
  COMPLETE: {
    stripe: 'bg-green-600',
    icon: 'text-green-700',
    dateText: 'text-green-800',
  },
};

export const GANTT_ALERT_STROKE_CLASSES: Record<GanttRowAlert, string> = {
  OVERDUE: 'stroke-red-600',
  DUE_SOON: 'stroke-amber-500',
  COMPLETE: 'stroke-green-600',
};

export const KANBAN_ALERT_DATE_CLASSES: Record<RowAlert, string> = {
  OVERDUE: 'text-red-700 font-medium',
  DUE_SOON: 'text-amber-800 font-medium',
  COMPLETE: 'text-green-800',
};

export const GANTT_DEPENDENCY_CLASSES = {
  default: {
    stroke: 'stroke-neutral-400',
    fill: 'fill-neutral-400',
  },
  hover: {
    stroke: 'stroke-neutral-600',
    fill: 'fill-neutral-600',
  },
  selected: {
    stroke: 'stroke-primary',
    fill: 'fill-primary',
  },
  critical: {
    stroke: 'stroke-red-600',
    fill: 'fill-red-600',
  },
  connectValid: {
    stroke: 'stroke-primary',
    fill: 'fill-primary',
    ring: 'stroke-emerald-600',
  },
  connectInvalid: {
    stroke: 'stroke-red-500',
    fill: 'fill-red-500',
    ring: 'stroke-red-500',
  },
} as const;

export function getColorTokenClasses(token: ColorToken): ColorTokenClasses {
  return COLOR_TOKEN_CLASSES[token];
}

export function getFormatColorClasses(token: ColorToken): FormatColorClasses {
  return COLOR_TOKEN_CLASSES[token].format;
}

export function getGanttColorClasses(token: ColorToken): GanttColorClasses {
  return COLOR_TOKEN_CLASSES[token].gantt;
}
