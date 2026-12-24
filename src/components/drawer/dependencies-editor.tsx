'use client';

import { Lock, Plus, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { EngineResult } from '@/engine';
import {
  PREDECESSOR_LAG_MAX,
  PREDECESSOR_LAG_MIN,
  buildDisplayNumberMaps,
  formatPredecessorError,
} from '@/lib/sheet/predecessor-edit';
import {
  getPredecessorCandidates,
  getPredecessorItems,
  planAddPredecessor,
  planRemovePredecessor,
  planUpdatePredecessorLag,
  type PredecessorItem,
} from '@/lib/sheet/row-detail-ops';
import type { Row, SheetDocument } from '@/lib/sheet/types';
import type { SheetStoreState } from '@/store/sheet-store';

interface DependenciesEditorProps {
  doc: SheetDocument;
  result: EngineResult | null;
  row: Row;
  isParent: boolean;
  dispatch: SheetStoreState['dispatch'];
}

function LagInput({
  item,
  onCommit,
}: {
  item: PredecessorItem;
  onCommit: (predecessorRowId: string, lagDays: number) => boolean;
}) {
  const formatted = String(item.lagDays);
  const [prevFormatted, setPrevFormatted] = useState(formatted);
  const [draft, setDraft] = useState(formatted);

  if (formatted !== prevFormatted) {
    setPrevFormatted(formatted);
    setDraft(formatted);
  }

  const submit = (): void => {
    const trimmed = draft.trim();
    const parsed = trimmed === '' ? 0 : Number(trimmed);
    if (!Number.isInteger(parsed)) {
      onCommit(item.predecessorRowId, Number.NaN);
      setDraft(formatted);
      return;
    }
    if (!onCommit(item.predecessorRowId, parsed)) {
      setDraft(formatted);
    }
  };

  return (
    <div className="flex shrink-0 items-center gap-1">
      <Input
        type="number"
        min={PREDECESSOR_LAG_MIN}
        max={PREDECESSOR_LAG_MAX}
        step={1}
        value={draft}
        aria-label={`Lag days for predecessor row ${item.displayNumber}`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setDraft(formatted);
          }
        }}
        className="h-7 w-16 px-1.5 text-right text-xs tabular-nums"
      />
      <span className="text-muted-foreground text-xs">d</span>
    </div>
  );
}

export function DependenciesEditor({
  doc,
  result,
  row,
  isParent,
  dispatch,
}: DependenciesEditorProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [newLagDraft, setNewLagDraft] = useState('0');
  const [error, setError] = useState<string | null>(null);

  const items = useMemo(
    () => getPredecessorItems(doc, result, row.id),
    [doc, result, row.id],
  );
  const candidates = useMemo(
    () => getPredecessorCandidates(doc, result, row.id),
    [doc, result, row.id],
  );
  const filteredCandidates = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (query === '') {
      return candidates;
    }
    return candidates.filter(
      (c) => String(c.displayNumber).includes(query) || c.title.toLowerCase().includes(query),
    );
  }, [candidates, search]);

  const displayNumberByRowId = useMemo(
    () => buildDisplayNumberMaps(doc, result).displayNumberByRowId,
    [doc, result],
  );

  if (isParent) {
    return (
      <div className="border-border/70 bg-muted/50 text-muted-foreground flex items-center gap-2 rounded-md border px-3 py-2 text-xs">
        <Lock className="size-3.5 shrink-0 opacity-70" aria-hidden="true" />
        <span>Parent rows cannot have predecessors</span>
      </div>
    );
  }

  const handleAdd = (predecessorRowId: string): void => {
    const trimmedLag = newLagDraft.trim();
    const lagDays = trimmedLag === '' ? 0 : Number(trimmedLag);
    const plan = planAddPredecessor({
      doc,
      result,
      successorRowId: row.id,
      predecessorRowId,
      lagDays,
      isReadOnly: isParent,
    });
    if (!plan.ok) {
      setError(plan.message);
      return;
    }
    if (plan.skipped) {
      setError(null);
      setOpen(false);
      return;
    }
    const res = dispatch({ ops: [plan.op], label: plan.label, notifyError: false });
    if (!res.ok) {
      setError(formatPredecessorError(res.error, displayNumberByRowId));
      return;
    }
    setError(null);
    setSearch('');
    setNewLagDraft('0');
    setOpen(false);
  };

  const handleUpdateLag = (predecessorRowId: string, lagDays: number): boolean => {
    const plan = planUpdatePredecessorLag({
      doc,
      result,
      successorRowId: row.id,
      predecessorRowId,
      lagDays,
      isReadOnly: isParent,
    });
    if (!plan.ok) {
      setError(plan.message);
      return false;
    }
    if (plan.skipped) {
      setError(null);
      return true;
    }
    const res = dispatch({ ops: [plan.op], label: plan.label, notifyError: false });
    if (!res.ok) {
      setError(formatPredecessorError(res.error, displayNumberByRowId));
      return false;
    }
    setError(null);
    return true;
  };

  const handleRemove = (predecessorRowId: string): void => {
    const plan = planRemovePredecessor({
      doc,
      result,
      successorRowId: row.id,
      predecessorRowId,
      isReadOnly: isParent,
    });
    if (!plan.ok) {
      setError(plan.message);
      return;
    }
    if (plan.skipped) {
      return;
    }
    const res = dispatch({ ops: [plan.op], label: plan.label, notifyError: false });
    if (!res.ok) {
      setError(formatPredecessorError(res.error, displayNumberByRowId));
      return;
    }
    setError(null);
  };

  return (
    <div className="space-y-2">
      {items.length === 0 ? (
        <p className="text-muted-foreground text-xs">No predecessors linked.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item) => (
            <li
              key={item.dependencyId}
              className="border-border/70 flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs"
            >
              <span className="bg-muted text-muted-foreground shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                #{item.displayNumber}
              </span>
              <span className="min-w-0 flex-1 truncate">{item.title}</span>
              <span className="text-muted-foreground shrink-0 font-mono text-[11px]">FS</span>
              <LagInput item={item} onCommit={handleUpdateLag} />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove predecessor row ${item.displayNumber}`}
                onClick={() => handleRemove(item.predecessorRowId)}
                className="size-6 shrink-0"
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Popover modal={false} open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" size="sm" className="h-7 gap-1.5 text-xs">
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add predecessor</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-2">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2"
                  aria-hidden="true"
                />
                <Input
                  value={search}
                  placeholder="Search by row # or name…"
                  aria-label="Search predecessor rows"
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-7 pl-7 text-xs"
                />
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Input
                  type="number"
                  min={PREDECESSOR_LAG_MIN}
                  max={PREDECESSOR_LAG_MAX}
                  step={1}
                  value={newLagDraft}
                  aria-label="Lag days for new predecessor"
                  onChange={(e) => setNewLagDraft(e.target.value)}
                  className="h-7 w-14 px-1.5 text-right text-xs tabular-nums"
                />
                <span className="text-muted-foreground text-xs">d</span>
              </div>
            </div>

            <div
              className="max-h-52 space-y-0.5 overflow-y-auto"
              onWheel={(e) => e.stopPropagation()}
            >
              {filteredCandidates.length === 0 ? (
                <p className="text-muted-foreground px-2 py-2 text-center text-xs">
                  No matching rows.
                </p>
              ) : (
                filteredCandidates.map((candidate) => (
                  <button
                    key={candidate.rowId}
                    type="button"
                    onClick={() => handleAdd(candidate.rowId)}
                    className="hover:bg-accent focus-visible:ring-ring flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs outline-none focus-visible:ring-2"
                  >
                    <span className="text-muted-foreground shrink-0 font-mono text-[11px] tabular-nums">
                      #{candidate.displayNumber}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{candidate.title}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </PopoverContent>
      </Popover>

      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}
