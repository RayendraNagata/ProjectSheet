'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  createFolderApi,
  deleteFolderApi,
  deleteSheetApi,
  updateFolderApi,
  updateSheetApi,
} from '@/lib/api/client';
import type { FolderSummary, Id, SheetSummary } from '@/lib/sheet/types';

const ROOT_FOLDER_VALUE = '__root__';

export function CreateFolderDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open ? <CreateFolderBody onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function CreateFolderBody({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Folder name is required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await createFolderApi(trimmed);
      onClose();
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create folder.';
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>New Folder</DialogTitle>
        <DialogDescription>Group related sheets in the sidebar.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor="create-folder-name" className="text-xs font-medium">
          Folder name
        </label>
        <Input
          id="create-folder-name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(null);
          }}
          placeholder="e.g. Client Projects"
          maxLength={100}
          autoFocus
          disabled={submitting}
        />
        {error ? (
          <p className="text-destructive text-xs" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create Folder'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export type RenameTarget = { kind: 'folder' | 'sheet'; id: Id; currentName: string };

export function RenameItemDialog({
  target,
  onClose,
}: {
  target: RenameTarget | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {target ? <RenameItemBody target={target} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RenameItemBody({ target, onClose }: { target: RenameTarget; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState(target.currentName);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = target.kind === 'folder' ? 'Folder' : 'Sheet';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError(`${label} name is required.`);
      return;
    }
    if (trimmed === target.currentName) {
      onClose();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (target.kind === 'folder') {
        await updateFolderApi(target.id, { name: trimmed });
      } else {
        await updateSheetApi(target.id, { name: trimmed });
      }
      onClose();
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to rename ${label.toLowerCase()}.`;
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Rename {label}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor="rename-item-name" className="text-xs font-medium">
          {label} name
        </label>
        <Input
          id="rename-item-name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (error) setError(null);
          }}
          maxLength={target.kind === 'folder' ? 100 : 120}
          autoFocus
          disabled={submitting}
        />
        {error ? (
          <p className="text-destructive text-xs" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function MoveSheetDialog({
  sheet,
  folders,
  onClose,
}: {
  sheet: SheetSummary | null;
  folders: readonly FolderSummary[];
  onClose: () => void;
}) {
  return (
    <Dialog open={sheet !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {sheet ? <MoveSheetBody sheet={sheet} folders={folders} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function MoveSheetBody({
  sheet,
  folders,
  onClose,
}: {
  sheet: SheetSummary;
  folders: readonly FolderSummary[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [folderId, setFolderId] = useState<Id | null>(sheet.folderId);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (folderId === sheet.folderId) {
      onClose();
      return;
    }
    setSubmitting(true);
    try {
      await updateSheetApi(sheet.id, { folderId });
      onClose();
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to move sheet.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Move Sheet</DialogTitle>
        <DialogDescription>Choose a destination for &ldquo;{sheet.name}&rdquo;.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor="move-sheet-folder" className="text-xs font-medium">
          Destination folder
        </label>
        <Select
          value={folderId ?? ROOT_FOLDER_VALUE}
          onValueChange={(v) => setFolderId(v === ROOT_FOLDER_VALUE ? null : v)}
          disabled={submitting}
        >
          <SelectTrigger id="move-sheet-folder" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value={ROOT_FOLDER_VALUE}>Root (no folder)</SelectItem>
            {folders.map((folder) => (
              <SelectItem key={folder.id} value={folder.id}>
                {folder.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Moving…' : 'Move'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function DeleteFolderDialog({
  folder,
  onClose,
  onDeleted,
}: {
  folder: FolderSummary | null;
  onClose: () => void;
  onDeleted: (deletedSheetIds: ReadonlySet<Id>) => void;
}) {
  const [submitting, setSubmitting] = useState(false);

  async function handleConfirm() {
    if (!folder) return;
    setSubmitting(true);
    try {
      await deleteFolderApi(folder.id);
      const deletedIds = new Set(folder.sheets.map((s) => s.id));
      onClose();
      onDeleted(deletedIds);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete folder.');
    } finally {
      setSubmitting(false);
    }
  }

  const count = folder?.sheets.length ?? 0;

  return (
    <Dialog open={folder !== null} onOpenChange={(o) => !o && !submitting && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete Folder</DialogTitle>
          <DialogDescription>
            {count === 0
              ? `Delete "${folder?.name ?? ''}"? This folder is empty.`
              : `Delete "${folder?.name ?? ''}"? This will permanently delete ${count} ${count === 1 ? 'sheet' : 'sheets'} and all their data.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={handleConfirm} disabled={submitting}>
            {submitting ? 'Deleting…' : 'Delete Folder'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteSheetDialog({
  sheet,
  onClose,
  onDeleted,
}: {
  sheet: SheetSummary | null;
  onClose: () => void;
  onDeleted: (deletedSheetIds: ReadonlySet<Id>) => void;
}) {
  const [submitting, setSubmitting] = useState(false);

  async function handleConfirm() {
    if (!sheet) return;
    setSubmitting(true);
    try {
      await deleteSheetApi(sheet.id);
      const deletedIds = new Set([sheet.id]);
      onClose();
      onDeleted(deletedIds);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete sheet.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={sheet !== null} onOpenChange={(o) => !o && !submitting && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete Sheet</DialogTitle>
          <DialogDescription>
            Permanently delete &ldquo;{sheet?.name ?? ''}&rdquo; and all of its rows, columns, and
            dependencies? This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={handleConfirm} disabled={submitting}>
            {submitting ? 'Deleting…' : 'Delete Sheet'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
