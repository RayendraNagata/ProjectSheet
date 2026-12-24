'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { isValidIsoDate } from '@/engine';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { duplicateSheetApi } from '@/lib/api/client';
import type { FolderSummary, Id, SheetSummary } from '@/lib/sheet/types';
import { writeLastSheetId } from './last-sheet-storage';

const ROOT_FOLDER_VALUE = '__root__';
const SHEET_NAME_MAX = 120;

interface DuplicateSheetDialogProps {
  sheet: SheetSummary | null;
  folders: readonly FolderSummary[];
  onClose: () => void;
}

function DuplicateSheetBody({
  sheet,
  folders,
  onClose,
}: {
  sheet: SheetSummary;
  folders: readonly FolderSummary[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(() => `Copy of ${sheet.name}`.slice(0, SHEET_NAME_MAX));
  const [folderId, setFolderId] = useState<Id | null>(sheet.folderId);
  const [includeRows, setIncludeRows] = useState(true);
  const [newStartDate, setNewStartDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setError('Sheet name is required.');
      return;
    }

    const trimmedDate = newStartDate.trim();
    const resolvedDate = includeRows && trimmedDate.length > 0 ? trimmedDate : null;
    if (resolvedDate !== null && !isValidIsoDate(resolvedDate)) {
      setError('Enter a valid date (YYYY-MM-DD) between 1900 and 2199.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const { sheetId } = await duplicateSheetApi(sheet.id, {
        name: trimmedName,
        folderId,
        includeRows,
        newStartDate: resolvedDate,
      });
      writeLastSheetId(sheetId);
      onClose();
      toast.success(`Duplicated as "${trimmedName}".`);
      router.push(`/sheets/${sheetId}`);
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to duplicate sheet.';
      setError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Duplicate Sheet</DialogTitle>
        <DialogDescription>
          Create a copy of &ldquo;{sheet.name}&rdquo; with its columns, mapping, saved filters, and
          conditional rules.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor="duplicate-sheet-name" className="text-xs font-medium">
            Sheet name
          </label>
          <Input
            id="duplicate-sheet-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
            maxLength={SHEET_NAME_MAX}
            autoFocus
            disabled={submitting}
          />
        </div>

        <div className="grid gap-1.5">
          <label htmlFor="duplicate-sheet-folder" className="text-xs font-medium">
            Destination folder
          </label>
          <Select
            value={folderId ?? ROOT_FOLDER_VALUE}
            onValueChange={(v) => setFolderId(v === ROOT_FOLDER_VALUE ? null : v)}
            disabled={submitting}
          >
            <SelectTrigger id="duplicate-sheet-folder" className="w-full">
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

        <div className="flex items-center gap-2 pt-0.5">
          <Checkbox
            id="duplicate-include-rows"
            checked={includeRows}
            disabled={submitting}
            onCheckedChange={(checked) => {
              const next = checked === true;
              setIncludeRows(next);
              if (!next) {
                setNewStartDate('');
              }
              if (error) setError(null);
            }}
          />
          <label
            htmlFor="duplicate-include-rows"
            className="cursor-pointer text-xs font-medium select-none"
          >
            Include rows and dependencies
          </label>
        </div>

        <div className="grid gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="duplicate-start-date"
              className={includeRows ? 'text-xs font-medium' : 'text-muted-foreground text-xs font-medium'}
            >
              New project start date (optional)
            </label>
            {includeRows && newStartDate.length > 0 ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setNewStartDate('');
                  if (error) setError(null);
                }}
                className="text-muted-foreground hover:text-foreground text-[11px] underline-offset-2 hover:underline"
              >
                Clear
              </button>
            ) : null}
          </div>
          <Input
            id="duplicate-start-date"
            type="date"
            min="1900-01-01"
            max="2199-12-31"
            value={newStartDate}
            disabled={!includeRows || submitting}
            onChange={(e) => {
              setNewStartDate(e.target.value);
              if (error) setError(null);
            }}
          />
          <p className="text-muted-foreground text-[11px] leading-snug">
            {includeRows
              ? 'Shifts mapped schedule dates (working-day aware) so the earliest task starts on this date, and shifts other date columns by the same offset.'
              : 'Enable "Include rows and dependencies" to shift project dates.'}
          </p>
        </div>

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
          {submitting ? 'Duplicating…' : 'Duplicate Sheet'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function DuplicateSheetDialog({
  sheet,
  folders,
  onClose,
}: DuplicateSheetDialogProps) {
  return (
    <Dialog open={sheet !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {sheet ? (
          <DuplicateSheetBody
            key={sheet.id}
            sheet={sheet}
            folders={folders}
            onClose={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
