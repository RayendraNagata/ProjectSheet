'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FileSpreadsheet, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { findFirstSheetId, resolveLaunchSheetId } from '@/lib/sheet/sidebar-tree';
import type { WorkspaceTree } from '@/lib/sheet/types';
import { readLastSheetId, writeLastSheetId } from './last-sheet-storage';
import { NewSheetDialog } from './new-sheet-dialog';

export function RootLaunch({ tree }: { tree: WorkspaceTree }) {
  const router = useRouter();
  const [newSheetOpen, setNewSheetOpen] = useState(false);
  const firstSheetId = findFirstSheetId(tree);

  useEffect(() => {
    if (firstSheetId === null) {
      return;
    }
    const targetId = resolveLaunchSheetId(tree, readLastSheetId());
    if (targetId !== null) {
      writeLastSheetId(targetId);
      router.replace(`/sheets/${targetId}`);
    }
  }, [firstSheetId, router, tree]);

  if (firstSheetId !== null) {
    return (
      <div className="text-muted-foreground flex flex-1 items-center justify-center p-6 text-xs">
        Opening workspace…
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
      <FileSpreadsheet className="text-muted-foreground/60 size-8" aria-hidden="true" />
      <h1 className="text-foreground mt-3 text-sm font-medium">No sheets yet</h1>
      <p className="text-muted-foreground mt-1 max-w-xs text-xs">
        Create your first sheet from a blank grid, Gantt project plan, task tracker, or Kanban
        board.
      </p>
      <Button size="sm" className="mt-4" onClick={() => setNewSheetOpen(true)}>
        <Plus />
        New Sheet
      </Button>
      <NewSheetDialog
        open={newSheetOpen}
        onOpenChange={setNewSheetOpen}
        folders={tree.folders}
        defaultFolderId={null}
      />
    </div>
  );
}
