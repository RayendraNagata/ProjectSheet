'use client';

import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ROW_NOTES_MAX,
  getSafeMarkdownHref,
  planUpdateRowNotes,
} from '@/lib/sheet/row-detail-ops';
import type { Row, SheetDocument } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import type { SheetStoreState } from '@/store/sheet-store';

interface NotesEditorProps {
  doc: SheetDocument;
  row: Row;
  dispatch: SheetStoreState['dispatch'];
}

export function NotesEditor({ doc, row, dispatch }: NotesEditorProps) {
  const [tab, setTab] = useState<'write' | 'preview'>('write');
  const [prevNotes, setPrevNotes] = useState(row.notes);
  const [draft, setDraft] = useState(row.notes);
  const [error, setError] = useState<string | null>(null);

  if (row.notes !== prevNotes) {
    setPrevNotes(row.notes);
    setDraft(row.notes);
    setError(null);
  }

  const commitNotes = (text: string): boolean => {
    const plan = planUpdateRowNotes({ doc, rowId: row.id, notes: text });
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
      setError(res.error.message);
      return false;
    }
    setError(null);
    return true;
  };

  const handleTabChange = (nextValue: string): void => {
    const next = nextValue === 'preview' ? 'preview' : 'write';
    // Flush dirty notes before Radix unmounts the inactive Write textarea.
    if (next === 'preview' && tab === 'write') {
      if (!commitNotes(draft)) {
        return;
      }
    }
    setTab(next);
  };

  return (
    <div className="space-y-1.5">
      <Tabs value={tab} onValueChange={handleTabChange}>
        <div className="flex items-center justify-between">
          <TabsList className="h-7">
            <TabsTrigger value="write" className="px-2.5 text-xs">
              Write
            </TabsTrigger>
            <TabsTrigger value="preview" className="px-2.5 text-xs">
              Preview
            </TabsTrigger>
          </TabsList>
          <span className="text-muted-foreground text-[11px] tabular-nums">
            {draft.length.toLocaleString()} / {ROW_NOTES_MAX.toLocaleString()}
          </span>
        </div>

        <TabsContent value="write" className="mt-2">
          <textarea
            value={draft}
            rows={5}
            aria-label="Row notes"
            aria-invalid={error !== null}
            placeholder="Write notes in Markdown…"
            onChange={(e) => {
              setDraft(e.target.value);
              if (error !== null) setError(null);
            }}
            onBlur={() => {
              commitNotes(draft);
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                commitNotes(draft);
              }
            }}
            className={cn(
              'border-input bg-background placeholder:text-muted-foreground focus-visible:ring-ring w-full resize-y rounded-md border px-2.5 py-2 text-sm outline-none focus-visible:ring-2',
              error !== null && 'border-destructive focus-visible:ring-destructive/40',
            )}
          />
        </TabsContent>

        <TabsContent value="preview" className="mt-2">
          <div className="border-border/70 bg-muted/30 min-h-24 rounded-md border px-3 py-2 text-sm">
            {draft.trim() === '' ? (
              <p className="text-muted-foreground text-xs italic">No notes yet.</p>
            ) : (
              <div className="space-y-2 [&_blockquote]:border-border [&_blockquote]:text-muted-foreground [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_code]:bg-muted [&_code]:rounded [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:text-sm [&_h3]:font-medium [&_ol]:list-decimal [&_ol]:pl-5 [&_pre]:bg-muted [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:p-2 [&_ul]:list-disc [&_ul]:pl-5">
                <ReactMarkdown
                  components={{
                    a: ({ href, children }) => {
                      const safeHref = getSafeMarkdownHref(href);
                      if (!safeHref) {
                        return <span>{children}</span>;
                      }
                      return (
                        <a
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary underline underline-offset-2 hover:opacity-80"
                        >
                          {children}
                        </a>
                      );
                    },
                  }}
                >
                  {draft}
                </ReactMarkdown>
              </div>
            )}
          </div>
        </TabsContent>
      </Tabs>
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}
