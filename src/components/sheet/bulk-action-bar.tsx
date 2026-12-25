'use client';

import { ListChecks, ListIndentDecrease, ListIndentIncrease, Trash2, X } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { compareByPosition } from '@/lib/fractional-index';
import type { Column, Id, SheetBundle } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { getColorTokenClasses } from './color-tokens';
import { formatModShortcut, useIsMacPlatform } from './keyboard-shortcuts';

type SingleSelectColumn = Extract<Column, { type: 'SINGLE_SELECT' }>;

interface BulkActionBarProps {
  doc: SheetBundle;
  selectedRowIds: readonly Id[];
  canIndent: boolean;
  canOutdent: boolean;
  isHierarchyLocked: boolean;
  indentLockTooltip?: string;
  outdentLockTooltip?: string;
  onClearSelection: () => void;
  onBulkSetSingleSelect: (columnId: Id, optionId: Id | null) => void;
  onBulkIndent: () => void;
  onBulkOutdent: () => void;
  onBulkDelete: () => void;
}

export function BulkActionBar({
  doc,
  selectedRowIds,
  canIndent,
  canOutdent,
  isHierarchyLocked,
  indentLockTooltip,
  outdentLockTooltip,
  onClearSelection,
  onBulkSetSingleSelect,
  onBulkIndent,
  onBulkOutdent,
  onBulkDelete,
}: BulkActionBarProps) {
  const isMac = useIsMacPlatform();
  const singleSelectColumns = useMemo<SingleSelectColumn[]>(
    () =>
      doc.columns
        .filter((col): col is SingleSelectColumn => col.type === 'SINGLE_SELECT')
        .sort(compareByPosition),
    [doc.columns],
  );

  if (selectedRowIds.length === 0) {
    return null;
  }

  const singleColumn = singleSelectColumns.length === 1 ? singleSelectColumns[0]! : null;

  return (
    <div
      role="region"
      aria-label="Bulk actions"
      className="border-border bg-muted/60 flex h-10 shrink-0 items-center justify-between gap-2 border-b px-4"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-foreground shrink-0 text-xs font-medium tabular-nums">
          {selectedRowIds.length} selected
        </span>
        <Button variant="ghost" size="xs" onClick={onClearSelection}>
          <X className="size-3" aria-hidden="true" />
          <span>Clear</span>
        </Button>

        <div className="bg-border mx-1 h-4 w-px shrink-0" aria-hidden="true" />

        {singleSelectColumns.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="xs">
                <ListChecks className="size-3.5" aria-hidden="true" />
                <span>{singleColumn ? `Set ${singleColumn.name}` : 'Set value'}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              {singleColumn ? (
                <>
                  <DropdownMenuLabel>{singleColumn.name}</DropdownMenuLabel>
                  {singleColumn.config.options.map((opt) => (
                    <DropdownMenuItem
                      key={opt.id}
                      onSelect={() => onBulkSetSingleSelect(singleColumn.id, opt.id)}
                    >
                      <span
                        className={cn('size-2 shrink-0 rounded-full', getColorTokenClasses(opt.color).dot)}
                        aria-hidden="true"
                      />
                      <span className="truncate">{opt.label}</span>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => onBulkSetSingleSelect(singleColumn.id, null)}>
                    <span className="text-muted-foreground">Clear value</span>
                  </DropdownMenuItem>
                </>
              ) : (
                singleSelectColumns.map((col) => (
                  <DropdownMenuSub key={col.id}>
                    <DropdownMenuSubTrigger>
                      <span className="truncate">{col.name}</span>
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-48">
                      {col.config.options.map((opt) => (
                        <DropdownMenuItem
                          key={opt.id}
                          onSelect={() => onBulkSetSingleSelect(col.id, opt.id)}
                        >
                          <span
                            className={cn('size-2 shrink-0 rounded-full', getColorTokenClasses(opt.color).dot)}
                            aria-hidden="true"
                          />
                          <span className="truncate">{opt.label}</span>
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => onBulkSetSingleSelect(col.id, null)}>
                        <span className="text-muted-foreground">Clear value</span>
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}

        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <Button
                variant="outline"
                size="xs"
                disabled={!canOutdent || isHierarchyLocked}
                onClick={onBulkOutdent}
              >
                <ListIndentDecrease className="size-3.5" aria-hidden="true" />
                <span>Outdent</span>
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {isHierarchyLocked
              ? (outdentLockTooltip ??
                'Outdent is disabled while search, filter, or sort is active')
              : `Outdent selected rows (${formatModShortcut('[', isMac)})`}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <Button
                variant="outline"
                size="xs"
                disabled={!canIndent || isHierarchyLocked}
                onClick={onBulkIndent}
              >
                <ListIndentIncrease className="size-3.5" aria-hidden="true" />
                <span>Indent</span>
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {isHierarchyLocked
              ? (indentLockTooltip ??
                'Indent is disabled while search, filter, or sort is active')
              : `Indent selected rows (${formatModShortcut(']', isMac)})`}
          </TooltipContent>
        </Tooltip>

        <Button variant="destructive" size="xs" onClick={onBulkDelete}>
          <Trash2 className="size-3.5" aria-hidden="true" />
          <span>Delete</span>
        </Button>
      </div>
    </div>
  );
}
