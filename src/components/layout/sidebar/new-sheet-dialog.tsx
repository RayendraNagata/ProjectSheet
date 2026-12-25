'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { GanttChart, Kanban, Table2 } from 'lucide-react';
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
import { createSheetApi } from '@/lib/api/client';
import type { ActiveView, FolderSummary, Id } from '@/lib/sheet/types';
import { TEMPLATES, type TemplateId } from '@/lib/templates';
import { cn } from '@/lib/utils';
import { writeLastSheetId } from './last-sheet-storage';

const ROOT_FOLDER_VALUE = '__root__';

const VIEW_META: Record<ActiveView, { label: string; Icon: typeof Table2 }> = {
  GRID: { label: 'Grid', Icon: Table2 },
  GANTT: { label: 'Gantt', Icon: GanttChart },
  KANBAN: { label: 'Kanban', Icon: Kanban },
};

interface NewSheetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folders: readonly FolderSummary[];
  defaultFolderId?: Id | null;
}

function NewSheetDialogBody({
  folders,
  defaultFolderId,
  onClose,
}: {
  folders: readonly FolderSummary[];
  defaultFolderId: Id | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState('Untitled Sheet');
  const [hasEditedName, setHasEditedName] = useState(false);
  const [folderId, setFolderId] = useState<Id | null>(defaultFolderId);
  const [templateId, setTemplateId] = useState<TemplateId>('blank');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError('Sheet name is required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { sheetId } = await createSheetApi({ name: trimmed, folderId, templateId });
      writeLastSheetId(sheetId);
      onClose();
      router.push(`/sheets/${sheetId}`);
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create sheet.';
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>New Sheet</DialogTitle>
        <DialogDescription>Choose a name, folder, and starter template.</DialogDescription>
      </DialogHeader>

      <div className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor="new-sheet-name" className="text-xs font-medium">
            Sheet name
          </label>
          <Input
            id="new-sheet-name"
            value={name}
            onFocus={(e) => {
              if (!hasEditedName) {
                e.currentTarget.select();
              }
            }}
            onChange={(e) => {
              setHasEditedName(true);
              setName(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. Q1 Launch Plan"
            maxLength={120}
            autoFocus
            disabled={submitting}
          />
          {error ? (
            <p className="text-destructive text-xs" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="grid gap-1.5">
          <label htmlFor="new-sheet-folder" className="text-xs font-medium">
            Folder
          </label>
          <Select
            value={folderId ?? ROOT_FOLDER_VALUE}
            onValueChange={(v) => setFolderId(v === ROOT_FOLDER_VALUE ? null : v)}
            disabled={submitting}
          >
            <SelectTrigger id="new-sheet-folder" className="w-full">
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

        <fieldset className="grid gap-1.5">
          <legend className="text-xs font-medium">Template</legend>
          <div role="radiogroup" aria-label="Template" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {TEMPLATES.map((tpl) => {
              const selected = templateId === tpl.id;
              const defaultView = tpl.viewState.activeView ?? 'GRID';
              const { label: viewLabel, Icon } = VIEW_META[defaultView];
              const previewCols = tpl.columns.slice(0, 4);
              const extraColCount = Math.max(0, tpl.columns.length - previewCols.length);
              return (
                <button
                  key={tpl.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={submitting}
                  onClick={() => setTemplateId(tpl.id)}
                  className={cn(
                    'flex flex-col items-start gap-1.5 rounded-lg border p-2.5 text-left transition-colors outline-none',
                    'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3',
                    selected
                      ? 'border-primary bg-accent/60'
                      : 'border-border hover:bg-muted/60',
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-medium">{tpl.name}</span>
                    <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-[11px]">
                      <Icon className="size-3" aria-hidden="true" />
                      {viewLabel}
                    </span>
                  </div>
                  <p className="text-muted-foreground line-clamp-2 text-[11px] leading-snug">
                    {tpl.description}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1">
                    {previewCols.map((col) => (
                      <span
                        key={col.key}
                        className="bg-muted text-muted-foreground max-w-[100px] truncate rounded px-1.5 py-0.5 text-[10px] font-medium"
                      >
                        {col.name}
                      </span>
                    ))}
                    {extraColCount > 0 ? (
                      <span className="text-muted-foreground px-0.5 text-[10px] font-medium tabular-nums">
                        +{extraColCount} more
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </fieldset>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create Sheet'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NewSheetDialog({
  open,
  onOpenChange,
  folders,
  defaultFolderId = null,
}: NewSheetDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {open ? (
          <NewSheetDialogBody
            folders={folders}
            defaultFolderId={defaultFolderId}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
