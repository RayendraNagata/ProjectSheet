'use client';

import { ArrowDownFromLine, ArrowUpFromLine, Copy, Maximize2, Trash2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  formatModShortcut,
  useIsMacPlatform,
} from '@/components/sheet/keyboard-shortcuts';
import type { Id } from '@/lib/sheet/types';

export interface RowContextMenuAnchor {
  rowId: Id;
  x: number;
  y: number;
}

interface RowContextMenuProps {
  anchor: RowContextMenuAnchor | null;
  onClose: () => void;
  onOpenDetails: (rowId: Id) => void;
  onInsertAbove: (rowId: Id) => void;
  onInsertBelow: (rowId: Id) => void;
  onDuplicate: (rowId: Id) => void;
  onDelete: (rowId: Id) => void;
}

export function RowContextMenu({
  anchor,
  onClose,
  onOpenDetails,
  onInsertAbove,
  onInsertBelow,
  onDuplicate,
  onDelete,
}: RowContextMenuProps) {
  const isMac = useIsMacPlatform();
  const menuKey = anchor ? `${anchor.rowId}:${anchor.x}:${anchor.y}` : 'closed';

  return (
    <DropdownMenu
      key={menuKey}
      modal={false}
      open={anchor !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      {anchor ? (
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            className="pointer-events-none fixed size-px"
            style={{ left: anchor.x, top: anchor.y }}
          />
        </DropdownMenuTrigger>
      ) : null}
      {anchor ? (
        <DropdownMenuContent align="start" sideOffset={2} className="w-48">
          <DropdownMenuItem
            onSelect={() => {
              onOpenDetails(anchor.rowId);
              onClose();
            }}
          >
            <Maximize2 className="size-3.5" aria-hidden="true" />
            <span>Open details</span>
            <DropdownMenuShortcut>Shift+Space</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              onInsertAbove(anchor.rowId);
              onClose();
            }}
          >
            <ArrowUpFromLine className="size-3.5" aria-hidden="true" />
            <span>Insert row above</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              onInsertBelow(anchor.rowId);
              onClose();
            }}
          >
            <ArrowDownFromLine className="size-3.5" aria-hidden="true" />
            <span>Insert row below</span>
            <DropdownMenuShortcut>{formatModShortcut('Enter', isMac)}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              onDuplicate(anchor.rowId);
              onClose();
            }}
          >
            <Copy className="size-3.5" aria-hidden="true" />
            <span>Duplicate row</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              onDelete(anchor.rowId);
              onClose();
            }}
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            <span>Delete row</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      ) : null}
    </DropdownMenu>
  );
}
