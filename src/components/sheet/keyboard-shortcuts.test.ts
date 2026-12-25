import { describe, expect, it } from 'vitest';
import {
  detectMacPlatform,
  formatModShortcut,
  formatRedoShortcut,
} from './keyboard-shortcuts';
import { isShortcutsHelpShortcut } from './use-sheet-shortcuts';

describe('keyboard-shortcuts', () => {
  it('detects macOS platforms safely from platform hints', () => {
    expect(detectMacPlatform()).toBe(false);
    expect(detectMacPlatform({})).toBe(false);
    expect(detectMacPlatform({ userAgentDataPlatform: 'macOS' })).toBe(true);
    expect(detectMacPlatform({ platform: 'MacIntel' })).toBe(true);
    expect(detectMacPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)' })).toBe(true);
    expect(detectMacPlatform({ userAgentDataPlatform: 'Windows', platform: 'Win32' })).toBe(false);
    expect(detectMacPlatform({ platform: 'Linux x86_64' })).toBe(false);
  });

  it('formats OS-aware modifier shortcuts', () => {
    expect(formatModShortcut('Z', true)).toBe('⌘Z');
    expect(formatModShortcut('Z', false)).toBe('Ctrl+Z');
    expect(formatModShortcut('Enter', true)).toBe('⌘Enter');
    expect(formatModShortcut('Enter', false)).toBe('Ctrl+Enter');
    expect(formatRedoShortcut(true)).toBe('⇧⌘Z');
    expect(formatRedoShortcut(false)).toBe('Ctrl+Y');
  });

  it('matches bare ? (with Shift allowed) and ignores modifiers, composing, or prevented events', () => {
    const base = { ctrlKey: false, metaKey: false, shiftKey: true, altKey: false };
    expect(isShortcutsHelpShortcut({ ...base, key: '?' })).toBe(true);
    expect(isShortcutsHelpShortcut({ ...base, shiftKey: false, key: '?' })).toBe(true);
    expect(isShortcutsHelpShortcut({ ...base, key: '/' })).toBe(false);
    expect(isShortcutsHelpShortcut({ ...base, ctrlKey: true, key: '?' })).toBe(false);
    expect(isShortcutsHelpShortcut({ ...base, metaKey: true, key: '?' })).toBe(false);
    expect(isShortcutsHelpShortcut({ ...base, altKey: true, key: '?' })).toBe(false);
    expect(isShortcutsHelpShortcut({ ...base, isComposing: true, key: '?' })).toBe(false);
    expect(isShortcutsHelpShortcut({ ...base, defaultPrevented: true, key: '?' })).toBe(false);
  });
});
