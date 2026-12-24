'use client';

import type { ReactNode } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';

interface CellErrorPopoverProps {
  error: string | null;
  children: ReactNode;
}

export function CellErrorPopover({ error, children }: CellErrorPopoverProps) {
  return (
    <Popover open={error !== null}>
      <PopoverAnchor asChild>
        <div className="w-full min-w-0">{children}</div>
      </PopoverAnchor>
      {error !== null ? (
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className="border-destructive/40 bg-destructive text-destructive-foreground w-auto max-w-xs px-2.5 py-1.5 text-xs font-medium shadow-md ring-0"
        >
          <div role="alert">{error}</div>
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
