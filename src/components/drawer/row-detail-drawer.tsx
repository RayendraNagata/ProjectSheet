'use client';

import { ChevronRight } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { commitCellEdit } from '@/components/grid/cell-edit-helpers';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { EngineResult } from '@/engine';
import { getReadOnlyColumnIds } from '@/lib/sheet/column-mapping';
import { buildDisplayNumberMaps } from '@/lib/sheet/predecessor-edit';
import {
  getDrawerFieldColumns,
  getRowAncestorBreadcrumbs,
} from '@/lib/sheet/row-detail-ops';
import type { Id, Row, SheetDocument } from '@/lib/sheet/types';
import { useSheetStore } from '@/store/sheet-store';
import { DependenciesEditor } from './dependencies-editor';
import { LinksEditor } from './links-editor';
import { NotesEditor } from './notes-editor';
import { RowFieldControl } from './row-field-control';

const EMPTY_READ_ONLY_SET: ReadonlySet<Id> = new Set<Id>();

export interface RowDetailDrawerProps {
  doc: SheetDocument;
  result: EngineResult | null;
  row: Row | null;
  onClose: () => void;
  onRestoreGridFocus: () => void;
}

interface RowDetailDrawerBodyProps {
  doc: SheetDocument;
  result: EngineResult | null;
  row: Row;
}

function RowDetailDrawerBody({ doc, result, row }: RowDetailDrawerBodyProps) {
  const dispatch = useSheetStore((s) => s.dispatch);
  const primaryCol = useMemo(
    () => doc.columns.find((col) => col.id === doc.viewConfig.primaryColId) ?? null,
    [doc.columns, doc.viewConfig.primaryColId],
  );
  const rawTitle = primaryCol ? row.cells[primaryCol.id] : undefined;
  const currentTitle = typeof rawTitle === 'string' ? rawTitle : '';

  const [prevTitle, setPrevTitle] = useState(currentTitle);
  const [titleDraft, setTitleDraft] = useState(currentTitle);
  const [titleError, setTitleError] = useState<string | null>(null);

  if (currentTitle !== prevTitle) {
    setPrevTitle(currentTitle);
    setTitleDraft(currentTitle);
    setTitleError(null);
  }

  const displayNumber = useMemo(
    () => buildDisplayNumberMaps(doc, result).displayNumberByRowId.get(row.id) ?? 0,
    [doc, result, row.id],
  );

  const breadcrumbs = useMemo(
    () => getRowAncestorBreadcrumbs(doc, result, row.id),
    [doc, result, row.id],
  );

  const isParent = useMemo(
    () => result?.rows.get(row.id)?.isParent ?? doc.rows.some((r) => r.parentId === row.id),
    [doc.rows, result, row.id],
  );

  const readOnlyColIds = useMemo<ReadonlySet<Id>>(() => {
    if (!isParent || !result) {
      return EMPTY_READ_ONLY_SET;
    }
    return getReadOnlyColumnIds(row.id, doc, result);
  }, [doc, isParent, result, row.id]);

  const fieldColumns = useMemo(
    () => getDrawerFieldColumns(doc.columns, doc.viewConfig.primaryColId),
    [doc.columns, doc.viewConfig.primaryColId],
  );

  const commitTitle = (): void => {
    if (!primaryCol) {
      return;
    }
    const res = commitCellEdit({
      doc,
      rowId: row.id,
      columnId: primaryCol.id,
      nextValue: titleDraft === '' ? undefined : titleDraft,
      isReadOnly: false,
      dispatch,
      notifyError: false,
    });
    if (!res.ok) {
      setTitleError(res.message);
      return;
    }
    setTitleError(null);
  };

  return (
    <>
      <SheetHeader className="border-border shrink-0 space-y-2 border-b px-4 pt-4 pb-3 pr-11">
        <div className="flex flex-wrap items-center gap-1.5">
          <SheetTitle className="flex items-center gap-2 text-sm font-medium">
            <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-xs tabular-nums">
              #{displayNumber}
            </span>
            <span className="text-muted-foreground text-xs font-normal">Row details</span>
          </SheetTitle>
          <SheetDescription className="sr-only">
            Edit fields, predecessors, notes, and reference links for row {displayNumber}.
          </SheetDescription>
        </div>

        {breadcrumbs.length > 0 ? (
          <nav aria-label="Row ancestors" className="text-muted-foreground flex flex-wrap items-center gap-0.5 text-xs">
            {breadcrumbs.map((crumb, idx) => (
              <Fragment key={crumb.rowId}>
                {idx > 0 ? <ChevronRight className="size-3 shrink-0 opacity-60" aria-hidden="true" /> : null}
                <span className="max-w-44 truncate">{crumb.title}</span>
              </Fragment>
            ))}
          </nav>
        ) : null}

        {primaryCol ? (
          <div className="space-y-1">
            <Input
              value={titleDraft}
              placeholder="Untitled row"
              aria-label={primaryCol.name}
              aria-invalid={titleError !== null}
              onChange={(e) => {
                setTitleDraft(e.target.value);
                if (titleError !== null) setTitleError(null);
              }}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitTitle();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setTitleDraft(currentTitle);
                  setTitleError(null);
                }
              }}
              className="h-9 text-base font-semibold"
            />
            {titleError ? (
              <p role="alert" className="text-destructive text-xs">
                {titleError}
              </p>
            ) : null}
          </div>
        ) : null}
      </SheetHeader>

      <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
        {fieldColumns.length > 0 ? (
          <section className="space-y-3" aria-label="Fields">
            <h3 className="text-foreground text-xs font-semibold tracking-wide uppercase">Fields</h3>
            <div className="space-y-3">
              {fieldColumns.map((col) => (
                <RowFieldControl
                  key={col.id}
                  doc={doc}
                  row={row}
                  column={col}
                  isReadOnly={isParent && readOnlyColIds.has(col.id)}
                  dispatch={dispatch}
                />
              ))}
            </div>
          </section>
        ) : null}

        <section className="space-y-2.5" aria-label="Predecessors">
          <h3 className="text-foreground text-xs font-semibold tracking-wide uppercase">
            Predecessors
          </h3>
          <DependenciesEditor
            doc={doc}
            result={result}
            row={row}
            isParent={isParent}
            dispatch={dispatch}
          />
        </section>

        <section className="space-y-2.5" aria-label="Notes">
          <h3 className="text-foreground text-xs font-semibold tracking-wide uppercase">Notes</h3>
          <NotesEditor doc={doc} row={row} dispatch={dispatch} />
        </section>

        <section className="space-y-2.5" aria-label="Links">
          <h3 className="text-foreground text-xs font-semibold tracking-wide uppercase">Links</h3>
          <LinksEditor doc={doc} row={row} dispatch={dispatch} />
        </section>
      </div>
    </>
  );
}

export function RowDetailDrawer({
  doc,
  result,
  row,
  onClose,
  onRestoreGridFocus,
}: RowDetailDrawerProps) {
  return (
    <Sheet
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <SheetContent
        side="right"
        className="flex flex-col gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[480px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onRestoreGridFocus();
        }}
      >
        {row ? <RowDetailDrawerBody key={row.id} doc={doc} result={result} row={row} /> : null}
      </SheetContent>
    </Sheet>
  );
}
