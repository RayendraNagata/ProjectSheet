'use client';

import { AlertCircle, Check, Loader2, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { SaveState } from '@/store/sheet-store';

export const DEFAULT_SAVE_ERROR_EXPLANATION =
  'Your unsaved changes were rolled back to the last saved version.';

export type SaveStatusDisplay =
  | { kind: 'hidden'; liveText: '' }
  | { kind: 'saved'; liveText: 'All changes saved' }
  | { kind: 'saving'; liveText: 'Saving changes' }
  | { kind: 'error'; liveText: string; explanation: string };

export function resolveSaveStatusDisplay(params: {
  saveState: SaveState;
  hasSavedSinceInit: boolean;
  lastSaveError: string | null;
}): SaveStatusDisplay {
  const { saveState, hasSavedSinceInit, lastSaveError } = params;
  switch (saveState) {
    case 'saving':
      return { kind: 'saving', liveText: 'Saving changes' };
    case 'error':
      return {
        kind: 'error',
        liveText: "Couldn't save changes. Reverted to last saved version.",
        explanation:
          lastSaveError !== null && lastSaveError.trim().length > 0
            ? lastSaveError
            : DEFAULT_SAVE_ERROR_EXPLANATION,
      };
    case 'idle':
      return hasSavedSinceInit
        ? { kind: 'saved', liveText: 'All changes saved' }
        : { kind: 'hidden', liveText: '' };
    default: {
      const _exhaustive: never = saveState;
      return _exhaustive;
    }
  }
}

export interface SaveStatusIndicatorProps {
  saveState: SaveState;
  hasSavedSinceInit: boolean;
  lastSaveError: string | null;
  isReloading?: boolean;
  onReloadSheet?: () => void;
}

export function SaveStatusIndicator({
  saveState,
  hasSavedSinceInit,
  lastSaveError,
  isReloading = false,
  onReloadSheet,
}: SaveStatusIndicatorProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const display = resolveSaveStatusDisplay({ saveState, hasSavedSinceInit, lastSaveError });
  const isErrorOpen = display.kind === 'error' && popoverOpen;

  return (
    <div className="flex shrink-0 items-center">
      {/* Keep role="status" on a non-interactive sibling so error button stays axe-clean. */}
      <span role="status" aria-live="polite" className="sr-only">
        {display.liveText}
      </span>

      {display.kind === 'saving' ? (
        <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1.5 text-xs">
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          <span>Saving…</span>
        </span>
      ) : display.kind === 'saved' ? (
        <span className="text-muted-foreground/80 inline-flex shrink-0 items-center gap-1 text-xs">
          <Check className="size-3.5" aria-hidden="true" />
          <span>Saved</span>
        </span>
      ) : display.kind === 'error' ? (
        <Popover open={isErrorOpen} onOpenChange={setPopoverOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive gap-1.5 px-2 text-xs font-medium"
            >
              <AlertCircle className="size-3.5" aria-hidden="true" />
              <span>Couldn&apos;t save</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 space-y-2.5 p-3">
            <div className="space-y-1">
              <p className="text-foreground text-xs font-semibold">
                Changes couldn&apos;t be saved
              </p>
              <p className="text-muted-foreground text-xs leading-relaxed">
                {display.explanation}
              </p>
            </div>
            <div className="flex justify-end">
              <Button
                type="button"
                size="xs"
                disabled={isReloading || !onReloadSheet}
                onClick={() => {
                  setPopoverOpen(false);
                  onReloadSheet?.();
                }}
              >
                <RotateCw
                  className={cn('size-3.5', isReloading && 'animate-spin')}
                  aria-hidden="true"
                />
                <span>{isReloading ? 'Reloading…' : 'Reload sheet'}</span>
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
