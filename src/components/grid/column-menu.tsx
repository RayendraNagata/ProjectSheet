'use client';

import {
  ArrowDown,
  ArrowLeftRight,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  Check,
  ChevronDown,
  EyeOff,
  Hash,
  ListChecks,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Column, Id } from '@/lib/sheet/types';

export interface ColumnMenuProps {
  column: Column;
  isPrimary: boolean;
  sortDirection?: 'ASC' | 'DESC' | null;
  onSortAsc?: (columnId: Id) => void;
  onSortDesc?: (columnId: Id) => void;
  onClearSort?: (columnId: Id) => void;
  onInsertLeft: (columnId: Id) => void;
  onInsertRight: (columnId: Id) => void;
  onRename: (columnId: Id) => void;
  onChangeType: (columnId: Id) => void;
  onFormatNumber: (columnId: Id) => void;
  onEditOptions: (columnId: Id) => void;
  onHide: (columnId: Id) => void;
  onDelete: (columnId: Id) => void;
}

export function ColumnMenu({
  column,
  isPrimary,
  sortDirection = null,
  onSortAsc,
  onSortDesc,
  onClearSort,
  onInsertLeft,
  onInsertRight,
  onRename,
  onChangeType,
  onFormatNumber,
  onEditOptions,
  onHide,
  onDelete,
}: ColumnMenuProps) {
  const isNumber = column.type === 'NUMBER';
  const isSelect = column.type === 'SINGLE_SELECT' || column.type === 'MULTI_SELECT';
  const hasSortActions = onSortAsc !== undefined || onSortDesc !== undefined;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Column menu for ${column.name}`}
          title={`Column menu for ${column.name}`}
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
          }}
          className="text-muted-foreground hover:bg-background/80 hover:text-foreground focus-visible:ring-ring data-[state=open]:bg-background/80 data-[state=open]:text-foreground inline-flex size-5 shrink-0 items-center justify-center rounded opacity-70 transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none data-[state=open]:opacity-100 md:opacity-0 md:group-hover/col:opacity-100 md:group-focus-within/col:opacity-100"
        >
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-52"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {hasSortActions ? (
          <>
            {onSortAsc ? (
              <DropdownMenuItem onSelect={() => onSortAsc(column.id)}>
                <ArrowUp className="size-4" aria-hidden="true" />
                <span className="flex-1">Sort ascending</span>
                {sortDirection === 'ASC' ? (
                  <Check className="text-primary size-3.5" aria-hidden="true" />
                ) : null}
              </DropdownMenuItem>
            ) : null}
            {onSortDesc ? (
              <DropdownMenuItem onSelect={() => onSortDesc(column.id)}>
                <ArrowDown className="size-4" aria-hidden="true" />
                <span className="flex-1">Sort descending</span>
                {sortDirection === 'DESC' ? (
                  <Check className="text-primary size-3.5" aria-hidden="true" />
                ) : null}
              </DropdownMenuItem>
            ) : null}
            {sortDirection !== null && onClearSort ? (
              <DropdownMenuItem onSelect={() => onClearSort(column.id)}>
                <X className="size-4" aria-hidden="true" />
                <span>Clear sort</span>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
          </>
        ) : null}

        <DropdownMenuItem
          disabled={isPrimary}
          title={isPrimary ? 'Primary column must stay first' : undefined}
          onSelect={() => onInsertLeft(column.id)}
        >
          <ArrowLeftToLine className="size-4" aria-hidden="true" />
          <span>Insert column left</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onInsertRight(column.id)}>
          <ArrowRightToLine className="size-4" aria-hidden="true" />
          <span>Insert column right</span>
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        <DropdownMenuItem onSelect={() => onRename(column.id)}>
          <Pencil className="size-4" aria-hidden="true" />
          <span>Rename column</span>
        </DropdownMenuItem>

        <DropdownMenuItem
          disabled={isPrimary}
          title={isPrimary ? 'Primary column must remain Text' : undefined}
          onSelect={() => onChangeType(column.id)}
        >
          <ArrowLeftRight className="size-4" aria-hidden="true" />
          <span>Change type…</span>
        </DropdownMenuItem>

        {isNumber ? (
          <DropdownMenuItem onSelect={() => onFormatNumber(column.id)}>
            <Hash className="size-4" aria-hidden="true" />
            <span>Format number…</span>
          </DropdownMenuItem>
        ) : null}

        {isSelect ? (
          <DropdownMenuItem onSelect={() => onEditOptions(column.id)}>
            <ListChecks className="size-4" aria-hidden="true" />
            <span>Edit options…</span>
          </DropdownMenuItem>
        ) : null}

        <DropdownMenuSeparator />

        <DropdownMenuItem
          disabled={isPrimary}
          title={isPrimary ? 'Primary column cannot be hidden' : undefined}
          onSelect={() => onHide(column.id)}
        >
          <EyeOff className="size-4" aria-hidden="true" />
          <span>Hide column</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          disabled={isPrimary}
          title={isPrimary ? 'Primary column cannot be deleted' : undefined}
          onSelect={() => onDelete(column.id)}
        >
          <Trash2 className="size-4" aria-hidden="true" />
          <span>Delete column</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
