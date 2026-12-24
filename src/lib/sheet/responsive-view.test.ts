import { describe, expect, it } from 'vitest';
import {
  GANTT_MIN_VIEWPORT_WIDTH,
  GANTT_VIEWPORT_MEDIA_QUERY,
  resolveResponsiveViewState,
  shouldShowGanttNarrowBanner,
  SIDEBAR_DESKTOP_MEDIA_QUERY,
  SIDEBAR_DESKTOP_MIN_WIDTH,
} from './responsive-view';

describe('responsive-view', () => {
  it('exports canonical media queries matching PRD/ARCHITECTURE breakpoints', () => {
    expect(GANTT_MIN_VIEWPORT_WIDTH).toBe(1024);
    expect(SIDEBAR_DESKTOP_MIN_WIDTH).toBe(768);
    expect(GANTT_VIEWPORT_MEDIA_QUERY).toBe('(min-width: 1024px)');
    expect(SIDEBAR_DESKTOP_MEDIA_QUERY).toBe('(min-width: 768px)');
  });

  it('preserves normal view and gating behavior at >= 1024px', () => {
    expect(
      resolveResponsiveViewState({
        activeView: 'GRID',
        viewGating: { gated: false, activeView: 'GRID' },
        isGanttViewportSupported: true,
      }),
    ).toEqual({
      effectiveView: 'GRID',
      effectiveGating: { gated: false, activeView: 'GRID' },
      isGanttNarrowFallback: false,
      showGanttOption: true,
      isGanttSplit: false,
      isKanbanView: false,
      isGridOrGanttMounted: true,
    });

    expect(
      resolveResponsiveViewState({
        activeView: 'GANTT',
        viewGating: { gated: false, activeView: 'GANTT' },
        isGanttViewportSupported: true,
      }),
    ).toEqual({
      effectiveView: 'GANTT',
      effectiveGating: { gated: false, activeView: 'GANTT' },
      isGanttNarrowFallback: false,
      showGanttOption: true,
      isGanttSplit: true,
      isKanbanView: false,
      isGridOrGanttMounted: true,
    });

    expect(
      resolveResponsiveViewState({
        activeView: 'GANTT',
        viewGating: { gated: true, activeView: 'GANTT', missingSlots: ['startDateColId'] },
        isGanttViewportSupported: true,
      }),
    ).toEqual({
      effectiveView: 'GANTT',
      effectiveGating: { gated: true, activeView: 'GANTT', missingSlots: ['startDateColId'] },
      isGanttNarrowFallback: false,
      showGanttOption: true,
      isGanttSplit: false,
      isKanbanView: false,
      isGridOrGanttMounted: false,
    });

    expect(
      resolveResponsiveViewState({
        activeView: 'KANBAN',
        viewGating: { gated: false, activeView: 'KANBAN' },
        isGanttViewportSupported: true,
      }),
    ).toEqual({
      effectiveView: 'KANBAN',
      effectiveGating: { gated: false, activeView: 'KANBAN' },
      isGanttNarrowFallback: false,
      showGanttOption: true,
      isGanttSplit: false,
      isKanbanView: true,
      isGridOrGanttMounted: false,
    });

    expect(
      resolveResponsiveViewState({
        activeView: 'KANBAN',
        viewGating: { gated: true, activeView: 'KANBAN', missingSlots: ['kanbanGroupByColId'] },
        isGanttViewportSupported: true,
      }),
    ).toEqual({
      effectiveView: 'KANBAN',
      effectiveGating: { gated: true, activeView: 'KANBAN', missingSlots: ['kanbanGroupByColId'] },
      isGanttNarrowFallback: false,
      showGanttOption: true,
      isGanttSplit: false,
      isKanbanView: false,
      isGridOrGanttMounted: false,
    });
  });

  it('AC-NFR-03: hides Gantt and falls back to Grid below 1024px (mapped or unmapped)', () => {
    // Mapped Gantt -> Grid fallback with banner
    expect(
      resolveResponsiveViewState({
        activeView: 'GANTT',
        viewGating: { gated: false, activeView: 'GANTT' },
        isGanttViewportSupported: false,
      }),
    ).toEqual({
      effectiveView: 'GRID',
      effectiveGating: { gated: false, activeView: 'GRID' },
      isGanttNarrowFallback: true,
      showGanttOption: false,
      isGanttSplit: false,
      isKanbanView: false,
      isGridOrGanttMounted: true,
    });

    // Unmapped (gated) Gantt -> Grid fallback instead of blocking with Gantt mapping CTA
    expect(
      resolveResponsiveViewState({
        activeView: 'GANTT',
        viewGating: {
          gated: true,
          activeView: 'GANTT',
          missingSlots: ['startDateColId', 'endDateColId'],
        },
        isGanttViewportSupported: false,
      }),
    ).toEqual({
      effectiveView: 'GRID',
      effectiveGating: { gated: false, activeView: 'GRID' },
      isGanttNarrowFallback: true,
      showGanttOption: false,
      isGanttSplit: false,
      isKanbanView: false,
      isGridOrGanttMounted: true,
    });

    // Grid stays Grid (no banner)
    expect(
      resolveResponsiveViewState({
        activeView: 'GRID',
        viewGating: { gated: false, activeView: 'GRID' },
        isGanttViewportSupported: false,
      }),
    ).toEqual({
      effectiveView: 'GRID',
      effectiveGating: { gated: false, activeView: 'GRID' },
      isGanttNarrowFallback: false,
      showGanttOption: false,
      isGanttSplit: false,
      isKanbanView: false,
      isGridOrGanttMounted: true,
    });

    // Mapped Kanban stays Kanban; gated Kanban stays gated
    expect(
      resolveResponsiveViewState({
        activeView: 'KANBAN',
        viewGating: { gated: false, activeView: 'KANBAN' },
        isGanttViewportSupported: false,
      }),
    ).toEqual({
      effectiveView: 'KANBAN',
      effectiveGating: { gated: false, activeView: 'KANBAN' },
      isGanttNarrowFallback: false,
      showGanttOption: false,
      isGanttSplit: false,
      isKanbanView: true,
      isGridOrGanttMounted: false,
    });

    expect(
      resolveResponsiveViewState({
        activeView: 'KANBAN',
        viewGating: { gated: true, activeView: 'KANBAN', missingSlots: ['kanbanGroupByColId'] },
        isGanttViewportSupported: false,
      }),
    ).toEqual({
      effectiveView: 'KANBAN',
      effectiveGating: { gated: true, activeView: 'KANBAN', missingSlots: ['kanbanGroupByColId'] },
      isGanttNarrowFallback: false,
      showGanttOption: false,
      isGanttSplit: false,
      isKanbanView: false,
      isGridOrGanttMounted: false,
    });
  });

  it('shows the narrow-screen Gantt banner only when falling back and not dismissed', () => {
    expect(shouldShowGanttNarrowBanner(true, false)).toBe(true);
    expect(shouldShowGanttNarrowBanner(true, true)).toBe(false);
    expect(shouldShowGanttNarrowBanner(false, false)).toBe(false);
    expect(shouldShowGanttNarrowBanner(false, true)).toBe(false);
  });
});
