'use client';

import { useMemo, useRef, useState, type DragEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  ListTree,
  Loader2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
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
import { writeLastSheetId } from '@/components/layout/sidebar/last-sheet-storage';
import { commitImportApi, parseImportFileApi } from '@/lib/api/client';
import {
  IMPORT_MAPPING_ROLES,
  IMPORT_MAPPING_ROLE_LABELS,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_ROWS,
  buildInitialImportDraft,
  isRowFieldRole,
  updateDraftColumnInclude,
  updateDraftColumnRole,
  updateDraftColumnType,
  validateImportSpec,
  type ImportCommitRequest,
  type ImportHierarchyConfig,
  type ImportMappingRole,
  type ParsedTable,
} from '@/lib/sheet/import-helpers';
import { COLUMN_TYPES, type ColumnType, type FolderSummary, type Id } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';

const ROOT_FOLDER_VALUE = '__root__';
const PREVIEW_ROW_LIMIT = 5;

const COLUMN_TYPE_LABELS: Record<ColumnType, string> = {
  TEXT: 'Text',
  NUMBER: 'Number',
  CHECKBOX: 'Checkbox',
  URL: 'URL',
  SINGLE_SELECT: 'Single Select',
  MULTI_SELECT: 'Multi Select',
  DATE: 'Date',
  DURATION: 'Duration',
  PREDECESSOR: 'Predecessor',
  PROGRESS: 'Progress (%)',
};

type WizardStep = 1 | 2 | 3;

interface ImportWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folders: readonly FolderSummary[];
  defaultFolderId?: Id | null;
}

function StepBadge({
  step,
  currentStep,
  label,
}: {
  step: WizardStep;
  currentStep: WizardStep;
  label: string;
}) {
  const isActive = step === currentStep;
  const isDone = step < currentStep;
  return (
    <div
      className={cn(
        'flex items-center gap-1.5 text-xs',
        isActive ? 'text-foreground font-medium' : 'text-muted-foreground',
      )}
    >
      <span
        className={cn(
          'flex size-5 items-center justify-center rounded-full border text-[11px]',
          isActive && 'border-primary bg-primary text-primary-foreground',
          isDone && 'border-primary/60 bg-primary/10 text-primary',
        )}
      >
        {isDone ? <CheckCircle2 className="size-3" aria-hidden="true" /> : step}
      </span>
      <span>{label}</span>
    </div>
  );
}

function ImportWizardBody({
  folders,
  defaultFolderId,
  onClose,
}: {
  folders: readonly FolderSummary[];
  defaultFolderId: Id | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<WizardStep>(1);
  const [draggingOver, setDraggingOver] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);

  const [parsed, setParsed] = useState<ParsedTable | null>(null);
  const [draft, setDraft] = useState<ImportCommitRequest | null>(null);
  const [lastOutlineColumnIndex, setLastOutlineColumnIndex] = useState<number>(0);

  const validation = useMemo(() => (draft ? validateImportSpec(draft) : null), [draft]);

  async function processFile(file: File | undefined) {
    if (!file) {
      return;
    }
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.csv') && !lowerName.endsWith('.xlsx')) {
      setUploadError('Unsupported file type. Please choose a .csv or .xlsx file.');
      return;
    }
    if (file.size === 0) {
      setUploadError('The selected file is empty.');
      return;
    }
    if (file.size > IMPORT_MAX_FILE_BYTES) {
      setUploadError('File exceeds the 10 MB maximum size limit.');
      return;
    }

    setParsing(true);
    setUploadError(null);
    setCommitError(null);
    try {
      const table = await parseImportFileApi(file);
      const initialDraft = buildInitialImportDraft(table, defaultFolderId);
      setParsed(table);
      setDraft(initialDraft);
      setLastOutlineColumnIndex(table.detectedOutlineColIndex ?? 0);
      setStep(2);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to parse uploaded file.';
      setUploadError(message);
    } finally {
      setParsing(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDraggingOver(false);
    if (parsing) {
      return;
    }
    const file = e.dataTransfer.files[0];
    void processFile(file);
  }

  function handleSetHierarchyMode(mode: ImportHierarchyConfig['mode']) {
    if (!parsed || !draft) {
      return;
    }
    if (mode === 'NONE') {
      setDraft({ ...draft, hierarchy: { mode: 'NONE' } });
    } else if (mode === 'XLSX_OUTLINE' && parsed.outlineLevels !== null) {
      setDraft({
        ...draft,
        hierarchy: { mode: 'XLSX_OUTLINE', outlineLevels: parsed.outlineLevels },
      });
    } else if (mode === 'COLUMN') {
      setDraft({
        ...draft,
        hierarchy: { mode: 'COLUMN', outlineColumnIndex: lastOutlineColumnIndex },
      });
    }
  }

  async function handleCommit() {
    if (!draft || (validation && !validation.ok)) {
      return;
    }
    setCommitting(true);
    setCommitError(null);
    try {
      const res = await commitImportApi({
        ...draft,
        name: draft.name.trim(),
      });
      writeLastSheetId(res.sheetId);
      onClose();

      toast.success(`Imported "${draft.name.trim()}" (${draft.rows.length} rows).`);

      const droppedWarnings = res.warnings.filter((w) => w.code === 'VALUES_DROPPED');
      if (droppedWarnings.length > 0) {
        const totalDropped = droppedWarnings.reduce((sum, w) => sum + (w.count ?? 0), 0);
        const detail = droppedWarnings.map((w) => w.message).join(' ');
        toast.warning(`${totalDropped} value(s) skipped during import`, {
          description: detail,
        });
      }

      router.push(`/sheets/${res.sheetId}`);
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to import sheet.';
      setCommitError(message);
      toast.error(message);
    } finally {
      setCommitting(false);
    }
  }

  const includedDataCols = draft
    ? draft.columns.filter((c) => c.include && !isRowFieldRole(c.role))
    : [];
  const hasStart = includedDataCols.some((c) => c.role === 'START_DATE');
  const hasEnd = includedDataCols.some((c) => c.role === 'END_DATE');
  const hasPredecessor = includedDataCols.some((c) => c.type === 'PREDECESSOR');
  const hasStatusOrKanban = includedDataCols.some(
    (c) => c.role === 'STATUS' || c.role === 'KANBAN_GROUP_BY',
  );
  const notesMapped = draft?.columns.some((c) => c.include && c.role === 'NOTES') ?? false;
  const linksMapped = draft?.columns.some((c) => c.include && c.role === 'LINKS') ?? false;
  const maxXlsxDepth =
    parsed?.outlineLevels?.reduce((max, lvl) => (lvl > max ? lvl : max), 0) ?? 0;
  const previewRows = parsed ? parsed.rows.slice(0, PREVIEW_ROW_LIMIT) : [];
  const outlineColumnIncluded =
    draft?.hierarchy.mode === 'COLUMN' &&
    draft.columns[draft.hierarchy.outlineColumnIndex]?.include === true;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <DialogHeader className="gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
          <DialogTitle>Import CSV / XLSX</DialogTitle>
          <div className="flex items-center gap-3">
            <StepBadge step={1} currentStep={step} label="Upload" />
            <StepBadge step={2} currentStep={step} label="Map Columns" />
            <StepBadge step={3} currentStep={step} label="Hierarchy" />
          </div>
        </div>
        <DialogDescription>
          {step === 1 && 'Upload a CSV or Excel workbook to create a new sheet.'}
          {step === 2 &&
            `Configure sheet name, folder, column types, and mapping roles for "${parsed?.fileName ?? ''}".`}
          {step === 3 && 'Choose how row hierarchy should be reconstructed and confirm import.'}
        </DialogDescription>
      </DialogHeader>

      {/* Step 1: Upload */}
      {step === 1 ? (
        <div className="flex flex-col gap-3 py-2">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!parsing) setDraggingOver(true);
            }}
            onDragLeave={() => setDraggingOver(false)}
            onDrop={handleDrop}
            className={cn(
              'flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed px-6 py-12 text-center transition-colors',
              draggingOver ? 'border-primary bg-accent/50' : 'border-border bg-muted/20',
            )}
          >
            <div className="bg-muted flex size-11 items-center justify-center rounded-full">
              {parsing ? (
                <Loader2 className="text-muted-foreground size-5 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="text-muted-foreground size-5" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {parsing ? 'Parsing file…' : 'Drag and drop a CSV or XLSX file here'}
              </p>
              <p className="text-muted-foreground text-xs">
                Max {Math.round(IMPORT_MAX_FILE_BYTES / (1024 * 1024))} MB · up to{' '}
                {IMPORT_MAX_ROWS.toLocaleString()} rows · {IMPORT_MAX_COLUMNS} columns
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void processFile(file);
              }}
            />
            <Button
              type="button"
              variant="outline"
              disabled={parsing}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileSpreadsheet className="size-4" aria-hidden="true" />
              Choose file
            </Button>
          </div>

          {uploadError ? (
            <div
              role="alert"
              className="border-destructive/30 bg-destructive/10 text-destructive flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{uploadError}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Step 2: Preview & Map Columns */}
      {step === 2 && parsed && draft ? (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <label htmlFor="import-sheet-name" className="text-xs font-medium">
                Sheet name
              </label>
              <Input
                id="import-sheet-name"
                value={draft.name}
                maxLength={120}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="import-sheet-folder" className="text-xs font-medium">
                Folder
              </label>
              <Select
                value={draft.folderId ?? ROOT_FOLDER_VALUE}
                onValueChange={(v) =>
                  setDraft({ ...draft, folderId: v === ROOT_FOLDER_VALUE ? null : v })
                }
              >
                <SelectTrigger id="import-sheet-folder" className="w-full">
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
          </div>

          <div className="rounded-md border">
            <div className="bg-muted/40 border-b px-3 py-2 text-xs font-medium">
              Column mapping ({draft.columns.length} source columns · {draft.rows.length} rows)
            </div>
            <div className="max-h-60 overflow-auto">
              <table className="w-full border-collapse text-xs">
                <thead className="bg-background sticky top-0 z-10 border-b">
                  <tr className="text-muted-foreground text-left">
                    <th className="w-12 px-2 py-1.5 text-center font-medium">Incl.</th>
                    <th className="min-w-36 px-2 py-1.5 font-medium">Source header</th>
                    <th className="min-w-40 px-2 py-1.5 font-medium">Column name</th>
                    <th className="min-w-36 px-2 py-1.5 font-medium">Type</th>
                    <th className="min-w-44 px-2 py-1.5 font-medium">Mapping role</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {draft.columns.map((col) => {
                    const isPrimary = col.role === 'PRIMARY';
                    const isMetaRole = isRowFieldRole(col.role);
                    const sample =
                      parsed.rows.find((r) => (r[col.sourceIndex] ?? '').trim().length > 0)?.[
                        col.sourceIndex
                      ] ?? '';

                    return (
                      <tr
                        key={col.sourceIndex}
                        className={cn(!col.include && 'bg-muted/20 opacity-70')}
                      >
                        <td className="px-2 py-1.5 text-center">
                          <span
                            title={
                              isPrimary
                                ? 'Assign Primary to another TEXT column before excluding'
                                : undefined
                            }
                            className="inline-flex items-center justify-center"
                          >
                            <Checkbox
                              checked={col.include}
                              disabled={isPrimary}
                              aria-label={`Include column ${parsed.headers[col.sourceIndex] ?? col.sourceIndex + 1}`}
                              onCheckedChange={(checked) => {
                                setDraft({
                                  ...draft,
                                  columns: updateDraftColumnInclude(
                                    draft.columns,
                                    col.sourceIndex,
                                    checked === true,
                                  ),
                                });
                              }}
                            />
                          </span>
                        </td>
                        <td className="max-w-44 px-2 py-1.5">
                          <div className="truncate font-medium">
                            {parsed.headers[col.sourceIndex]}
                          </div>
                          {sample ? (
                            <div className="text-muted-foreground truncate text-[11px]">
                              e.g. {sample}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            value={col.name}
                            maxLength={100}
                            disabled={!col.include || isMetaRole}
                            aria-label={`Name for column ${col.sourceIndex + 1}`}
                            className="h-7 text-xs"
                            onChange={(e) => {
                              const nextName = e.target.value;
                              setDraft({
                                ...draft,
                                columns: draft.columns.map((item) =>
                                  item.sourceIndex === col.sourceIndex
                                    ? { ...item, name: nextName }
                                    : item,
                                ),
                              });
                            }}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Select
                            value={col.type}
                            disabled={!col.include || isMetaRole || isPrimary}
                            onValueChange={(value) => {
                              setDraft({
                                ...draft,
                                columns: updateDraftColumnType(
                                  draft.columns,
                                  col.sourceIndex,
                                  value as ColumnType,
                                ),
                              });
                            }}
                          >
                            <SelectTrigger className="h-7 w-full text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent position="popper">
                              {COLUMN_TYPES.map((t) => (
                                <SelectItem key={t} value={t} className="text-xs">
                                  {COLUMN_TYPE_LABELS[t]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="px-2 py-1.5">
                          <Select
                            value={col.role}
                            onValueChange={(value) => {
                              setDraft({
                                ...draft,
                                columns: updateDraftColumnRole(
                                  draft.columns,
                                  col.sourceIndex,
                                  value as ImportMappingRole,
                                ),
                              });
                            }}
                          >
                            <SelectTrigger className="h-7 w-full text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent position="popper">
                              {IMPORT_MAPPING_ROLES.map((role) => (
                                <SelectItem key={role} value={role} className="text-xs">
                                  {IMPORT_MAPPING_ROLE_LABELS[role]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {previewRows.length > 0 && includedDataCols.length > 0 ? (
            <div className="rounded-md border">
              <div className="bg-muted/40 flex items-center justify-between border-b px-3 py-1.5 text-xs">
                <span className="font-medium">
                  Preview (first {previewRows.length} of {parsed.rows.length} rows)
                </span>
                <span className="text-muted-foreground text-[11px]">
                  {[
                    notesMapped ? 'Notes → Row Notes' : null,
                    linksMapped ? 'Links → Row Links' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead className="border-b">
                    <tr className="text-muted-foreground text-left">
                      <th className="w-10 px-2 py-1 text-center font-medium">#</th>
                      {includedDataCols.map((col) => (
                        <th key={col.sourceIndex} className="max-w-44 truncate px-2 py-1 font-medium">
                          {col.name || `Column ${col.sourceIndex + 1}`}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {previewRows.map((row, rowIdx) => (
                      <tr key={rowIdx}>
                        <td className="text-muted-foreground px-2 py-1 text-center">{rowIdx + 1}</td>
                        {includedDataCols.map((col) => (
                          <td key={col.sourceIndex} className="max-w-44 truncate px-2 py-1">
                            {row[col.sourceIndex] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {validation && !validation.ok ? (
            <div
              role="alert"
              className="border-destructive/30 bg-destructive/10 text-destructive flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <ul className="list-disc space-y-0.5 pl-3">
                {validation.issues.map((issue, idx) => (
                  <li key={idx}>{issue}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Step 3: Hierarchy & Confirm */}
      {step === 3 && parsed && draft ? (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1">
          <fieldset className="grid gap-2">
            <legend className="mb-1 flex items-center gap-1.5 text-xs font-medium">
              <ListTree className="size-3.5" aria-hidden="true" />
              Row hierarchy
            </legend>
            <div role="radiogroup" aria-label="Row hierarchy" className="grid gap-2">
              <button
                type="button"
                role="radio"
                aria-checked={draft.hierarchy.mode === 'XLSX_OUTLINE'}
                disabled={parsed.outlineLevels === null}
                onClick={() => handleSetHierarchyMode('XLSX_OUTLINE')}
                className={cn(
                  'flex flex-col items-start gap-0.5 rounded-lg border p-3 text-left text-xs transition-colors outline-none',
                  'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3',
                  draft.hierarchy.mode === 'XLSX_OUTLINE'
                    ? 'border-primary bg-accent/60'
                    : 'border-border hover:bg-muted/50',
                  parsed.outlineLevels === null && 'cursor-not-allowed opacity-50',
                )}
              >
                <span className="font-medium">Preserve from XLSX outline levels</span>
                <span className="text-muted-foreground text-[11px]">
                  {parsed.outlineLevels !== null
                    ? `Detected Excel outline grouping up to depth ${maxXlsxDepth}.`
                    : 'No Excel outline grouping detected in this file.'}
                </span>
              </button>

              <div
                className={cn(
                  'rounded-lg border p-3 text-xs transition-colors',
                  draft.hierarchy.mode === 'COLUMN'
                    ? 'border-primary bg-accent/60'
                    : 'border-border hover:bg-muted/50',
                )}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={draft.hierarchy.mode === 'COLUMN'}
                  onClick={() => handleSetHierarchyMode('COLUMN')}
                  className="focus-visible:ring-ring/50 flex w-full flex-col items-start gap-0.5 rounded text-left outline-none focus-visible:ring-2"
                >
                  <span className="font-medium">Preserve from an Outline Level column</span>
                  <span className="text-muted-foreground text-[11px]">
                    Uses integer levels (0-based or 1-based). Jumping levels are safely clamped.
                  </span>
                </button>
                {draft.hierarchy.mode === 'COLUMN' ? (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <Select
                      value={String(draft.hierarchy.outlineColumnIndex)}
                      onValueChange={(value) => {
                        const idx = Number(value);
                        setLastOutlineColumnIndex(idx);
                        setDraft({
                          ...draft,
                          hierarchy: { mode: 'COLUMN', outlineColumnIndex: idx },
                        });
                      }}
                    >
                      <SelectTrigger className="h-8 w-56 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent position="popper">
                        {parsed.headers.map((header, idx) => (
                          <SelectItem key={idx} value={String(idx)} className="text-xs">
                            {header}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {outlineColumnIncluded ? (
                      <span className="text-muted-foreground text-[11px]">
                        Tip: this column is also included as a regular column.
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                role="radio"
                aria-checked={draft.hierarchy.mode === 'NONE'}
                onClick={() => handleSetHierarchyMode('NONE')}
                className={cn(
                  'flex flex-col items-start gap-0.5 rounded-lg border p-3 text-left text-xs transition-colors outline-none',
                  'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-3',
                  draft.hierarchy.mode === 'NONE'
                    ? 'border-primary bg-accent/60'
                    : 'border-border hover:bg-muted/50',
                )}
              >
                <span className="font-medium">Flat (no hierarchy)</span>
                <span className="text-muted-foreground text-[11px]">
                  Import all rows as top-level tasks.
                </span>
              </button>
            </div>
          </fieldset>

          <div className="bg-muted/30 grid gap-2 rounded-lg border p-3 text-xs">
            <div className="font-medium">Import summary</div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Sheet name</dt>
                <dd className="truncate font-medium">{draft.name.trim()}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Folder</dt>
                <dd className="truncate font-medium">
                  {draft.folderId === null
                    ? 'Root (no folder)'
                    : (folders.find((f) => f.id === draft.folderId)?.name ?? 'Selected folder')}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Initial view</dt>
                <dd className="font-medium">{hasStart && hasEnd ? 'Gantt + Grid' : 'Grid'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Columns to create</dt>
                <dd className="font-medium">{includedDataCols.length}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Rows to import</dt>
                <dd className="font-medium">{draft.rows.length}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Features</dt>
                <dd className="font-medium">
                  {[
                    hasStart && hasEnd ? 'Gantt' : null,
                    hasStatusOrKanban ? 'Kanban' : null,
                    hasPredecessor ? 'Dependencies' : null,
                    notesMapped ? 'Notes' : null,
                    linksMapped ? 'Links' : null,
                  ]
                    .filter(Boolean)
                    .join(', ') || 'Grid only'}
                </dd>
              </div>
            </dl>
          </div>

          {commitError ? (
            <div
              role="alert"
              className="border-destructive/30 bg-destructive/10 text-destructive flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{commitError}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      <DialogFooter className="mt-auto">
        {step === 1 ? (
          <Button type="button" variant="outline" onClick={onClose} disabled={parsing}>
            Cancel
          </Button>
        ) : step === 2 ? (
          <>
            <Button type="button" variant="outline" onClick={() => setStep(1)}>
              <ChevronLeft className="size-4" aria-hidden="true" />
              Back
            </Button>
            <Button
              type="button"
              disabled={!validation?.ok}
              onClick={() => setStep(3)}
            >
              Next
              <ChevronRight className="size-4" aria-hidden="true" />
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={committing}
              onClick={() => setStep(2)}
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
              Back
            </Button>
            <Button
              type="button"
              disabled={committing || !validation?.ok}
              onClick={() => void handleCommit()}
            >
              {committing ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  Importing…
                </>
              ) : (
                'Import Sheet'
              )}
            </Button>
          </>
        )}
      </DialogFooter>
    </div>
  );
}

export function ImportWizard({
  open,
  onOpenChange,
  folders,
  defaultFolderId = null,
}: ImportWizardProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-4xl">
        {open ? (
          <ImportWizardBody
            folders={folders}
            defaultFolderId={defaultFolderId}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
