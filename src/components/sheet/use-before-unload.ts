'use client';

import { useEffect } from 'react';

export function useBeforeUnloadGuard(hasPendingChanges: boolean): void {
  useEffect(() => {
    if (!hasPendingChanges) {
      return;
    }

    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [hasPendingChanges]);
}
