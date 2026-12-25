import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAVE_ERROR_EXPLANATION,
  resolveSaveStatusDisplay,
} from './save-status-indicator';

describe('resolveSaveStatusDisplay', () => {
  it('hides status visually when idle before any save completes', () => {
    expect(
      resolveSaveStatusDisplay({
        saveState: 'idle',
        hasSavedSinceInit: false,
        lastSaveError: null,
      }),
    ).toEqual({ kind: 'hidden', liveText: '' });
  });

  it('shows subtle saved status when idle after a save has completed', () => {
    expect(
      resolveSaveStatusDisplay({
        saveState: 'idle',
        hasSavedSinceInit: true,
        lastSaveError: null,
      }),
    ).toEqual({ kind: 'saved', liveText: 'All changes saved' });
  });

  it('shows saving status regardless of prior save history', () => {
    expect(
      resolveSaveStatusDisplay({
        saveState: 'saving',
        hasSavedSinceInit: false,
        lastSaveError: null,
      }),
    ).toEqual({ kind: 'saving', liveText: 'Saving changes' });
  });

  it('shows error status with explicit lastSaveError or fallback explanation', () => {
    expect(
      resolveSaveStatusDisplay({
        saveState: 'error',
        hasSavedSinceInit: true,
        lastSaveError: 'Server returned 503 and edits were reverted.',
      }),
    ).toEqual({
      kind: 'error',
      liveText: "Couldn't save changes. Reverted to last saved version.",
      explanation: 'Server returned 503 and edits were reverted.',
    });

    expect(
      resolveSaveStatusDisplay({
        saveState: 'error',
        hasSavedSinceInit: false,
        lastSaveError: '   ',
      }),
    ).toEqual({
      kind: 'error',
      liveText: "Couldn't save changes. Reverted to last saved version.",
      explanation: DEFAULT_SAVE_ERROR_EXPLANATION,
    });

    expect(
      resolveSaveStatusDisplay({
        saveState: 'error',
        hasSavedSinceInit: false,
        lastSaveError: null,
      }),
    ).toEqual({
      kind: 'error',
      liveText: "Couldn't save changes. Reverted to last saved version.",
      explanation: DEFAULT_SAVE_ERROR_EXPLANATION,
    });
  });
});
