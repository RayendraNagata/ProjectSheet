'use client';

import { Search, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { getColorTokenClasses } from '@/components/sheet/color-tokens';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import type { Column, Id } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import type { CellCommitMove, CellCommitTrigger, GridCellRenderProps } from './cell-types';

type MultiSelectColumn = Extract<Column, { type: 'MULTI_SELECT' }>;

function MultiSelectBadges({ column, value }: { column: MultiSelectColumn; value: unknown }) {
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }
  const selected = new Set(value);
  const options = column.config.options.filter((opt) => selected.has(opt.id));
  if (options.length === 0) {
    return null;
  }

  const tooltip = options.map((opt) => opt.label).join(', ');
  return (
    <div title={tooltip} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
      {options.map((opt) => (
        <span
          key={opt.id}
          className={cn(
            'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs leading-tight font-medium',
            getColorTokenClasses(opt.color).badge,
          )}
        >
          {opt.label}
        </span>
      ))}
    </div>
  );
}

function MultiSelectEditor({
  column,
  value,
  initialInput,
  onCommit,
  onCancel,
  onEditSelectOptions,
}: Pick<
  GridCellRenderProps<MultiSelectColumn>,
  'column' | 'value' | 'initialInput' | 'onCommit' | 'onCancel' | 'onEditSelectOptions'
>) {
  const settledRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialInput ?? '');
  const [draftIds, setDraftIds] = useState<ReadonlySet<Id>>(
    () => new Set(Array.isArray(value) ? value : []),
  );

  const filteredOptions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === '') {
      return column.config.options;
    }
    return column.config.options.filter((opt) => opt.label.toLowerCase().includes(needle));
  }, [column.config.options, query]);

  const toggleOption = (optionId: Id): void => {
    setDraftIds((prev) => {
      const next = new Set(prev);
      if (next.has(optionId)) {
        next.delete(optionId);
      } else {
        next.add(optionId);
      }
      return next;
    });
  };

  const commitDraft = (moveAfter: CellCommitMove, trigger: CellCommitTrigger): void => {
    if (settledRef.current) {
      return;
    }
    settledRef.current = true;

    const ordered = column.config.options
      .filter((opt) => draftIds.has(opt.id))
      .map((opt) => opt.id);
    const nextValue = ordered.length > 0 ? ordered : undefined;

    if (!onCommit) {
      onCancel?.({ restoreFocus: trigger === 'keyboard' });
      return;
    }
    const res = onCommit(nextValue, { moveAfter, trigger });
    if (!res.ok) {
      settledRef.current = false;
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    event.stopPropagation();

    if (event.key === 'Enter') {
      event.preventDefault();
      commitDraft('down', 'keyboard');
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      commitDraft(event.shiftKey ? 'prev' : 'next', 'keyboard');
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      settledRef.current = true;
      onCancel?.({ restoreFocus: true });
    }
  };

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open && !settledRef.current) {
          commitDraft(null, 'blur');
        }
      }}
    >
      <PopoverAnchor asChild>
        <div className="flex h-full w-full min-w-0 items-center overflow-hidden">
          <MultiSelectBadges column={column} value={value} />
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-64 gap-1.5 p-1.5"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const el = searchRef.current;
          if (el) {
            el.focus();
            const len = el.value.length;
            el.setSelectionRange(len, len);
          }
        }}
        onKeyDown={handleKeyDown}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        {column.config.options.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-2 py-3 text-center">
            <p className="text-muted-foreground text-xs">No options yet</p>
            {onEditSelectOptions ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={(event) => {
                  event.stopPropagation();
                  settledRef.current = true;
                  onEditSelectOptions(column.id);
                }}
              >
                Edit options…
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <div className="border-input flex items-center gap-1.5 rounded-md border px-2">
              <Search className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                placeholder="Search options…"
                aria-label={`Search ${column.name} options`}
                onChange={(event) => setQuery(event.target.value)}
                className="h-7 w-full bg-transparent text-xs outline-none"
              />
            </div>

            <div className="max-h-52 overflow-y-auto py-0.5">
              {filteredOptions.length === 0 ? (
                <div className="text-muted-foreground px-2 py-2 text-center text-xs">
                  No matching options
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const checked = draftIds.has(opt.id);
                  const token = getColorTokenClasses(opt.color);
                  return (
                    <label
                      key={opt.id}
                      className="hover:bg-accent flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-xs"
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleOption(opt.id)}
                        className="size-3.5"
                      />
                      <span
                        className={cn(
                          'inline-flex min-w-0 items-center truncate rounded-full border px-2 py-0.5 text-xs leading-tight font-medium',
                          token.badge,
                        )}
                      >
                        <span className="truncate">{opt.label}</span>
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </>
        )}

        <div className="border-border flex items-center justify-between gap-2 border-t pt-1.5">
          <button
            type="button"
            onClick={() => setDraftIds(new Set())}
            disabled={draftIds.size === 0}
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs focus-visible:ring-2 focus-visible:outline-none disabled:opacity-40"
          >
            <X className="size-3" aria-hidden="true" />
            <span>Clear</span>
          </button>
          <Button
            type="button"
            size="xs"
            onClick={() => commitDraft(null, 'action')}
          >
            Done
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function MultiSelectCell(props: GridCellRenderProps<MultiSelectColumn>) {
  if (props.isEditing) {
    return (
      <MultiSelectEditor
        column={props.column}
        value={props.value}
        initialInput={props.initialInput}
        onCommit={props.onCommit}
        onCancel={props.onCancel}
        onEditSelectOptions={props.onEditSelectOptions}
      />
    );
  }

  return <MultiSelectBadges column={props.column} value={props.value} />;
}
