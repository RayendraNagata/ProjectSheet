'use client';

import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isValidCellUrl } from '@/lib/sheet/cell-values';
import {
  ROW_LINKS_MAX,
  getLinkDisplayLabel,
  planAddRowLink,
  planRemoveRowLink,
  planUpdateRowLink,
} from '@/lib/sheet/row-detail-ops';
import type { Row, SheetDocument } from '@/lib/sheet/types';
import type { SheetStoreState } from '@/store/sheet-store';

interface LinksEditorProps {
  doc: SheetDocument;
  row: Row;
  dispatch: SheetStoreState['dispatch'];
}

export function LinksEditor({ doc, row, dispatch }: LinksEditorProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState('');
  const [editLabel, setEditLabel] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const [isAdding, setIsAdding] = useState(false);
  const [newUrl, setNewUrl] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const startEdit = (linkId: string, url: string, label: string): void => {
    setEditingId(linkId);
    setEditUrl(url);
    setEditLabel(label);
    setEditError(null);
  };

  const handleSaveEdit = (linkId: string): void => {
    const plan = planUpdateRowLink({
      doc,
      rowId: row.id,
      linkId,
      url: editUrl,
      label: editLabel,
    });
    if (!plan.ok) {
      setEditError(plan.message);
      return;
    }
    if (plan.skipped) {
      setEditingId(null);
      setEditError(null);
      return;
    }
    const res = dispatch({ ops: [plan.op], label: plan.label, notifyError: false });
    if (!res.ok) {
      setEditError(res.error.message);
      return;
    }
    setEditingId(null);
    setEditError(null);
  };

  const handleRemove = (linkId: string): void => {
    const plan = planRemoveRowLink({ doc, rowId: row.id, linkId });
    if (!plan.ok || plan.skipped) {
      return;
    }
    dispatch({ ops: [plan.op], label: plan.label, notifyError: false });
    if (editingId === linkId) {
      setEditingId(null);
      setEditError(null);
    }
  };

  const handleAdd = (): void => {
    const plan = planAddRowLink({
      doc,
      rowId: row.id,
      url: newUrl,
      label: newLabel,
    });
    if (!plan.ok) {
      setAddError(plan.message);
      return;
    }
    if (plan.skipped) {
      return;
    }
    const res = dispatch({ ops: [plan.op], label: plan.label, notifyError: false });
    if (!res.ok) {
      setAddError(res.error.message);
      return;
    }
    setNewUrl('');
    setNewLabel('');
    setAddError(null);
    setIsAdding(false);
  };

  const atLimit = row.links.length >= ROW_LINKS_MAX;

  return (
    <div className="space-y-2">
      {row.links.length === 0 && !isAdding ? (
        <p className="text-muted-foreground text-xs">No reference links.</p>
      ) : (
        <ul className="space-y-1.5">
          {row.links.map((link) => {
            if (editingId === link.id) {
              return (
                <li key={link.id} className="border-border/70 space-y-2 rounded-md border p-2">
                  <Input
                    type="url"
                    value={editUrl}
                    placeholder="https://..."
                    aria-label="Edit link URL"
                    onChange={(e) => {
                      setEditUrl(e.target.value);
                      if (editError !== null) setEditError(null);
                    }}
                    className="h-7 text-xs"
                  />
                  <Input
                    type="text"
                    value={editLabel}
                    placeholder="Optional label"
                    aria-label="Edit link label"
                    onChange={(e) => {
                      setEditLabel(e.target.value);
                      if (editError !== null) setEditError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveEdit(link.id);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setEditingId(null);
                        setEditError(null);
                      }
                    }}
                    className="h-7 text-xs"
                  />
                  {editError ? (
                    <p role="alert" className="text-destructive text-xs">
                      {editError}
                    </p>
                  ) : null}
                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      onClick={() => {
                        setEditingId(null);
                        setEditError(null);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      onClick={() => handleSaveEdit(link.id)}
                    >
                      Save
                    </Button>
                  </div>
                </li>
              );
            }

            const validUrl = isValidCellUrl(link.url);
            const displayLabel = getLinkDisplayLabel(link);

            return (
              <li
                key={link.id}
                className="group/link border-border/70 flex items-center gap-2 rounded-md border px-2.5 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  {validUrl ? (
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary inline-flex max-w-full items-center gap-1 text-xs font-medium hover:underline"
                    >
                      <span className="truncate">{displayLabel}</span>
                      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="text-muted-foreground block truncate text-xs font-medium">
                      {displayLabel}
                    </span>
                  )}
                  <p className="text-muted-foreground truncate text-[11px]">{link.url}</p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Edit link ${displayLabel}`}
                    onClick={() => startEdit(link.id, link.url, link.label)}
                    className="size-6"
                  >
                    <Pencil className="size-3" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove link ${displayLabel}`}
                    onClick={() => handleRemove(link.id)}
                    className="text-destructive hover:text-destructive size-6"
                  >
                    <Trash2 className="size-3" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {isAdding ? (
        <div className="border-border/70 space-y-2 rounded-md border p-2">
          <Input
            type="url"
            value={newUrl}
            placeholder="https://..."
            aria-label="New link URL"
            onChange={(e) => {
              setNewUrl(e.target.value);
              if (addError !== null) setAddError(null);
            }}
            className="h-7 text-xs"
          />
          <Input
            type="text"
            value={newLabel}
            placeholder="Optional label"
            aria-label="New link label"
            onChange={(e) => {
              setNewLabel(e.target.value);
              if (addError !== null) setAddError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAdd();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setIsAdding(false);
                setAddError(null);
              }
            }}
            className="h-7 text-xs"
          />
          {addError ? (
            <p role="alert" className="text-destructive text-xs">
              {addError}
            </p>
          ) : null}
          <div className="flex items-center justify-end gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => {
                setIsAdding(false);
                setNewUrl('');
                setNewLabel('');
                setAddError(null);
              }}
            >
              Cancel
            </Button>
            <Button type="button" size="sm" className="h-6 px-2 text-xs" onClick={handleAdd}>
              Add
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={atLimit}
            className="h-7 gap-1.5 text-xs"
            onClick={() => {
              setIsAdding(true);
              setAddError(null);
            }}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add link</span>
          </Button>
          {atLimit ? (
            <span className="text-muted-foreground text-xs">
              Limit of {ROW_LINKS_MAX} links reached
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}
