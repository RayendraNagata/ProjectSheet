'use client';

import { useEffect, type RefObject } from 'react';
import type { Id } from '@/lib/sheet/types';
import { useSheetStore } from '@/store/sheet-store';
import { useUiStore } from '@/store/ui-store';
import { useUndoStore } from '@/store/undo-stack';

export type UndoRedoShortcutAction = 'undo' | 'redo' | null;

export interface EditableTargetLike {
  tagName?: string;
  type?: string;
  nodeType?: number;
  isContentEditable?: boolean;
  parentElement?: EditableTargetLike | null;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => EditableTargetLike | null;
}

export interface UndoShortcutEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
}

export interface ModalDialogRootLike {
  querySelector: (selector: string) => unknown;
}

export interface UseSheetShortcutsOptions {
  onFocusSearch?: () => void;
  onOpenShortcuts?: () => void;
  containerRef?: RefObject<HTMLElement | null>;
  searchInputRef?: RefObject<HTMLInputElement | null>;
}

const NON_TEXT_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'checkbox', 'radio']);
const MODAL_DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"], [aria-modal="true"]';

function isContentEditableAttr(value: string | null | undefined): boolean {
  if (value === null || value === undefined) {
    return false;
  }
  const normalized = value.toLowerCase();
  return normalized === '' || normalized === 'true' || normalized === 'plaintext-only';
}

export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }

  let element = target as EditableTargetLike;
  // Unwrap DOM Text nodes (nodeType === 3) to inspect their owning element.
  if (element.nodeType === 3 && element.parentElement) {
    element = element.parentElement;
  }

  const tag = element.tagName?.toUpperCase();
  if (tag === 'TEXTAREA') {
    return true;
  }
  if (tag === 'INPUT') {
    const inputType = element.type?.toLowerCase();
    return !(inputType !== undefined && NON_TEXT_INPUT_TYPES.has(inputType));
  }

  if (element.isContentEditable === true) {
    return true;
  }
  if (isContentEditableAttr(element.getAttribute?.('contenteditable'))) {
    return true;
  }
  if (typeof element.closest === 'function') {
    const ancestor = element.closest('[contenteditable]');
    if (ancestor) {
      return isContentEditableAttr(ancestor.getAttribute?.('contenteditable'));
    }
  }

  return false;
}

export function hasOpenModalDialog(root: ModalDialogRootLike | null | undefined): boolean {
  return Boolean(root?.querySelector(MODAL_DIALOG_SELECTOR));
}

export function resolveUndoRedoShortcut(event: UndoShortcutEventLike): UndoRedoShortcutAction {
  if (event.defaultPrevented || event.isComposing) {
    return null;
  }
  const hasModifier = event.ctrlKey || event.metaKey;
  if (!hasModifier || event.altKey) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (key === 'z') {
    return event.shiftKey ? 'redo' : 'undo';
  }
  if (key === 'y' && !event.shiftKey) {
    return 'redo';
  }
  return null;
}

export function isSearchShortcut(event: UndoShortcutEventLike): boolean {
  if (event.defaultPrevented || event.isComposing) {
    return false;
  }
  const hasModifier = event.ctrlKey || event.metaKey;
  if (!hasModifier || event.altKey || event.shiftKey) {
    return false;
  }
  return event.key.toLowerCase() === 'f';
}

export function isShortcutsHelpShortcut(event: UndoShortcutEventLike): boolean {
  if (event.defaultPrevented || event.isComposing) {
    return false;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  return event.key === '?';
}

export function useSheetShortcuts(sheetId: Id, options?: UseSheetShortcutsOptions): void {
  const onFocusSearch = options?.onFocusSearch;
  const onOpenShortcuts = options?.onOpenShortcuts;
  const containerRef = options?.containerRef;
  const searchInputRef = options?.searchInputRef;

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (isShortcutsHelpShortcut(event)) {
        if (!onOpenShortcuts) {
          return;
        }
        if (isEditableTarget(event.target)) {
          return;
        }
        if (useUiStore.getState().editingCell !== null) {
          return;
        }
        if (hasOpenModalDialog(typeof document !== 'undefined' ? document : null)) {
          return;
        }
        if (useSheetStore.getState().confirmed?.sheet.id !== sheetId) {
          return;
        }
        event.preventDefault();
        onOpenShortcuts();
        return;
      }

      if (isSearchShortcut(event)) {
        if (!onFocusSearch) {
          return;
        }
        if (hasOpenModalDialog(typeof document !== 'undefined' ? document : null)) {
          return;
        }
        if (useUiStore.getState().editingCell !== null) {
          return;
        }
        if (useSheetStore.getState().confirmed?.sheet.id !== sheetId) {
          return;
        }
        const isAlreadyInSearch =
          searchInputRef?.current != null && event.target === searchInputRef.current;
        if (!isAlreadyInSearch && isEditableTarget(event.target)) {
          return;
        }
        const container = containerRef?.current;
        if (
          !isAlreadyInSearch &&
          container != null &&
          event.target instanceof Node &&
          event.target !== document.body &&
          event.target !== document.documentElement &&
          !container.contains(event.target)
        ) {
          return;
        }
        event.preventDefault();
        onFocusSearch();
        return;
      }

      const action = resolveUndoRedoShortcut(event);
      if (action === null) {
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }
      if (useUiStore.getState().editingCell !== null) {
        return;
      }
      if (hasOpenModalDialog(typeof document !== 'undefined' ? document : null)) {
        return;
      }
      if (useSheetStore.getState().confirmed?.sheet.id !== sheetId) {
        return;
      }

      event.preventDefault();
      if (action === 'undo') {
        useUndoStore.getState().undo();
      } else {
        useUndoStore.getState().redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [sheetId, onFocusSearch, onOpenShortcuts, containerRef, searchInputRef]);
}
