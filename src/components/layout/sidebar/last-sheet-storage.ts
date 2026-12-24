import { LAST_SHEET_STORAGE_KEY } from '@/lib/sheet/sidebar-tree';

export function readLastSheetId(): string | null {
  try {
    return window.localStorage.getItem(LAST_SHEET_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeLastSheetId(sheetId: string | null): void {
  try {
    if (sheetId === null) {
      window.localStorage.removeItem(LAST_SHEET_STORAGE_KEY);
    } else {
      window.localStorage.setItem(LAST_SHEET_STORAGE_KEY, sheetId);
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}
