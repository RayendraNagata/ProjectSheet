'use client';

import { useCallback, useSyncExternalStore } from 'react';
import {
  GANTT_VIEWPORT_MEDIA_QUERY,
  SIDEBAR_DESKTOP_MEDIA_QUERY,
} from '@/lib/sheet/responsive-view';

export function subscribeMediaQuery(
  query: string,
  onChange: (matches: boolean) => void,
): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }

  const mql = window.matchMedia(query);
  const listener = (event: MediaQueryListEvent): void => {
    onChange(event.matches);
  };

  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', listener);
    return () => {
      mql.removeEventListener('change', listener);
    };
  }

  // Legacy Safari fallback.
  mql.addListener(listener);
  return () => {
    mql.removeListener(listener);
  };
}

export function useMediaQuery(query: string, serverSnapshot = true): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => subscribeMediaQuery(query, () => onStoreChange()),
    [query],
  );
  const getSnapshot = useCallback((): boolean => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return serverSnapshot;
    }
    return window.matchMedia(query).matches;
  }, [query, serverSnapshot]);

  return useSyncExternalStore(subscribe, getSnapshot, () => serverSnapshot);
}

export function useIsDesktopGanttViewport(): boolean {
  return useMediaQuery(GANTT_VIEWPORT_MEDIA_QUERY, true);
}

export function useIsDesktopSidebarViewport(): boolean {
  return useMediaQuery(SIDEBAR_DESKTOP_MEDIA_QUERY, true);
}
