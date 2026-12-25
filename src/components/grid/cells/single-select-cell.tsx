'use client';

import { Check, Search, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { getColorTokenClasses } from '@/components/sheet/color-tokens';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import type { Column, Id } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import type { CellCommitMove, GridCellRenderProps } from './cell-types';

type SingleSelectColumn = Extract<Column, { type: 'SINGLE_SELECT' }>;

function SingleSelectBadge({ column, value }: { column: SingleSelectColumn; value: unknown }) {
  if (typeof value !== 'string' || value === '') {
    return null;
  }
  const option = column.config.options.find((opt) => opt.id === value);
  if (!option) {
    return null;
  }

  return (
    <span
      title={option.label}
      className={cn(
        'inline-flex max-w-full min-w-0 items-center truncate rounded-full border px-2 py-0.5 text-xs leading-tight font-medium',
        getColorTokenClasses(option.color).badge,
      )}
    >
      <span className="truncate">{option.label}</span>
    </span>
  );
}

function SingleSelectEditor({
  column,
  value,
  initialInput,
  onCommit,
  onCancel,
  onEditSelectOptions,
}: Pick<
  GridCellRenderProps<SingleSelectColumn>,
  'column' | 'value' | 'initialInput' | 'onCommit' | 'onCancel' | 'onEditSelectOptions'
>) {
  const settledRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialInput ?? '');

  const filteredOptions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === '') {
      return column.config.options;
    }
    return column.config.options.filter((opt) => opt.label.toLowerCase().includes(needle));
  }, [column.config.options, query]);

  const [highlightIndex, setHighlightIndex] = useState<number>(() => {
    if (typeof value === 'string') {
      const idx = column.config.options.findIndex((opt) => opt.id === value);
      return idx >= 0 ? idx : 0;
    }
    return 0;
  });

  const safeHighlight =
    filteredOptions.length === 0 ? -1 : Math.min(highlightIndex, filteredOptions.length - 1);

  const commitOption = (
    optionId: Id | undefined,
    moveAfter: CellCommitMove,
    trigger: 'keyboard' | 'action',
  ): void => {
    if (settledRef.current) {
      return;
    }
    settledRef.current = true;
    if (!onCommit) {
      onCancel?.({ restoreFocus: trigger === 'keyboard' });
      return;
    }
    const res = onCommit(optionId, { moveAfter, trigger });
    if (!res.ok) {
      settledRef.current = false;
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    event.stopPropagation();

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filteredOptions.length > 0) {
        setHighlightIndex((prev) => (prev + 1) % filteredOptions.length);
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filteredOptions.length > 0) {
        setHighlightIndex((prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length);
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const chosen = safeHighlight >= 0 ? filteredOptions[safeHighlight] : undefined;
      if (chosen) {
        commitOption(chosen.id, 'down', 'keyboard');
      } else {
        settledRef.current = true;
        onCancel?.({ restoreFocus: true });
      }
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const moveAfter: CellCommitMove = event.shiftKey ? 'prev' : 'next';
      const hasSearch = query.trim().length > 0;
      const chosen = hasSearch && safeHighlight >= 0 ? filteredOptions[safeHighlight] : undefined;
      const nextVal =
        chosen !== undefined ? chosen.id : typeof value === 'string' ? value : undefined;
      commitOption(nextVal, moveAfter, 'keyboard');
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
          settledRef.current = true;
          onCancel?.({ restoreFocus: false });
        }
      }}
    >
      <PopoverAnchor asChild>
        <div className="flex h-full w-full min-w-0 items-center overflow-hidden">
          <SingleSelectBadge column={column} value={value} />
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-60 gap-1.5 p-1.5"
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
                onChange={(event) => {
                  setQuery(event.target.value);
                  setHighlightIndex(0);
                }}
                className="h-7 w-full bg-transparent text-xs outline-none"
              />
            </div>

            <div role="listbox" aria-label={column.name} className="max-h-52 overflow-y-auto py-0.5">
              {filteredOptions.length === 0 ? (
                <div className="text-muted-foreground px-2 py-2 text-center text-xs">
                  No matching options
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const selected = value === opt.id;
                  const highlighted = idx === safeHighlight;
                  const token = getColorTokenClasses(opt.color);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setHighlightIndex(idx)}
                      onClick={() => commitOption(opt.id, null, 'action')}
                      className={cn(
                        'focus-visible:ring-ring flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs outline-none focus-visible:ring-2',
                        highlighted && 'bg-accent text-accent-foreground',
                      )}
                    >
                      <span className={cn('size-2 shrink-0 rounded-full', token.dot)} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                      {selected ? (
                        <Check className="text-primary size-3.5 shrink-0" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
          </>
        )}

        {value !== undefined ? (
          <div className="border-border border-t pt-1">
            <button
              type="button"
              onClick={() => commitOption(undefined, null, 'action')}
              className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring flex w-full items-center gap-1.5 rounded-sm px-2 py-1 text-xs focus-visible:ring-2 focus-visible:outline-none"
            >
              <X className="size-3 shrink-0" aria-hidden="true" />
              <span>Clear value</span>
            </button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

export function SingleSelectCell(props: GridCellRenderProps<SingleSelectColumn>) {
  if (props.isEditing) {
    return (
      <SingleSelectEditor
        column={props.column}
        value={props.value}
        initialInput={props.initialInput}
        onCommit={props.onCommit}
        onCancel={props.onCancel}
        onEditSelectOptions={props.onEditSelectOptions}
      />
    );
  }

  return <SingleSelectBadge column={props.column} value={props.value} />;
}
