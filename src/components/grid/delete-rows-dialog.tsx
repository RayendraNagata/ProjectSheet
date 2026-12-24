'use client';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { Id } from '@/lib/sheet/types';

export interface DeleteRowsDialogTarget {
  rowIds: Id[];
  topMostCount: number;
  descendantCount: number;
  singleRowName?: string;
}

interface DeleteRowsDialogProps {
  target: DeleteRowsDialogTarget | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

export function DeleteRowsDialog({ target, onOpenChange, onConfirm }: DeleteRowsDialogProps) {
  const open = target !== null;
  const total = target ? target.topMostCount + target.descendantCount : 0;
  const isSingle = target?.topMostCount === 1;
  const descendantLabel =
    target?.descendantCount === 1 ? 'descendant row' : 'descendant rows';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isSingle ? 'Delete row and subtasks?' : 'Delete selected rows and subtasks?'}
          </DialogTitle>
          <DialogDescription>
            {target ? (
              isSingle && target.singleRowName ? (
                <>
                  Deleting &ldquo;{target.singleRowName}&rdquo; will also delete{' '}
                  {target.descendantCount} {descendantLabel} ({total} rows total). You can undo this
                  with Ctrl+Z.
                </>
              ) : isSingle ? (
                <>
                  Deleting this row will also delete {target.descendantCount} {descendantLabel} (
                  {total} rows total). You can undo this with Ctrl+Z.
                </>
              ) : (
                <>
                  Deleting {target.topMostCount} selected rows will also delete{' '}
                  {target.descendantCount} {descendantLabel} ({total} rows total). You can undo this
                  with Ctrl+Z.
                </>
              )
            ) : null}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
