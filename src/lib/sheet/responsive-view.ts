import type { ViewGatingState } from './sheet-settings-ops';
import type { ActiveView } from './types';

export const GANTT_MIN_VIEWPORT_WIDTH = 1024;
export const SIDEBAR_DESKTOP_MIN_WIDTH = 768;

export const GANTT_VIEWPORT_MEDIA_QUERY = `(min-width: ${GANTT_MIN_VIEWPORT_WIDTH}px)`;
export const SIDEBAR_DESKTOP_MEDIA_QUERY = `(min-width: ${SIDEBAR_DESKTOP_MIN_WIDTH}px)`;

export interface ResponsiveViewState {
  effectiveView: ActiveView;
  effectiveGating: ViewGatingState;
  isGanttNarrowFallback: boolean;
  showGanttOption: boolean;
  isGanttSplit: boolean;
  isKanbanView: boolean;
  isGridOrGanttMounted: boolean;
}

export function resolveResponsiveViewState(input: {
  activeView: ActiveView;
  viewGating: ViewGatingState;
  isGanttViewportSupported: boolean;
}): ResponsiveViewState {
  const { activeView, viewGating, isGanttViewportSupported } = input;

  if (isGanttViewportSupported) {
    const isKanbanView = activeView === 'KANBAN' && !viewGating.gated;
    return {
      effectiveView: activeView,
      effectiveGating: viewGating,
      isGanttNarrowFallback: false,
      showGanttOption: true,
      isGanttSplit: activeView === 'GANTT' && !viewGating.gated,
      isKanbanView,
      isGridOrGanttMounted: !viewGating.gated && !isKanbanView,
    };
  }

  // Below lg (1024px), Gantt falls back to Grid regardless of column mapping without mutating activeView.
  if (activeView === 'GANTT') {
    return {
      effectiveView: 'GRID',
      effectiveGating: { gated: false, activeView: 'GRID' },
      isGanttNarrowFallback: true,
      showGanttOption: false,
      isGanttSplit: false,
      isKanbanView: false,
      isGridOrGanttMounted: true,
    };
  }

  const isKanbanView = activeView === 'KANBAN' && !viewGating.gated;
  return {
    effectiveView: activeView,
    effectiveGating: viewGating,
    isGanttNarrowFallback: false,
    showGanttOption: false,
    isGanttSplit: false,
    isKanbanView,
    isGridOrGanttMounted: !viewGating.gated && !isKanbanView,
  };
}

export function shouldShowGanttNarrowBanner(
  isGanttNarrowFallback: boolean,
  dismissed: boolean,
): boolean {
  return isGanttNarrowFallback && !dismissed;
}
