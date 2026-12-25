'use client';

import {
  ArrowDown,
  ArrowUp,
  Filter,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { compareByPosition } from '@/lib/fractional-index';
import type {
  Condition,
  ConditionOperator,
  FilterDefinition,
  SortSpec,
} from '@/lib/sheet/conditions';
import {
  addSortSpec,
  createDefaultCondition,
  getOperatorOptionsForColumn,
  MAX_FILTER_CONDITIONS,
  MAX_SORT_KEYS,
  normalizeConditionOnColumnChange,
  normalizeConditionOnOperatorChange,
  removeSortSpec,
  updateSortSpec,
} from '@/lib/sheet/filter-ops';
import type { Column, Id, IsoDate } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { ConditionValueInput } from './condition-value-input';

export interface FilterBuilderProps {
  columns: readonly Column[];
  primaryColId: Id;
  filter: FilterDefinition;
  today: IsoDate;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onChangeFilter: (nextFilter: FilterDefinition) => void;
  onClearAll: () => void;
  onInvalidStateChange?: (hasInvalid: boolean) => void;
}

export function FilterBuilder({
  columns,
  primaryColId,
  filter,
  today,
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  onChangeFilter,
  onClearAll,
  onInvalidStateChange,
}: FilterBuilderProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const [invalidKeys, setInvalidKeys] = useState<ReadonlySet<string>>(() => new Set());
  // Monotonic token suffix keeps Draft inputs cleanly reset when rows are deleted/re-indexed.
  const [rowVersion, setRowVersion] = useState(0);

  const orderedColumns = useMemo(() => {
    const primary = columns.find((col) => col.id === primaryColId);
    const rest = columns.filter((col) => col.id !== primaryColId).sort(compareByPosition);
    return primary ? [primary, ...rest] : rest;
  }, [columns, primaryColId]);

  const columnsById = useMemo(
    () => new Map(orderedColumns.map((col) => [col.id, col])),
    [orderedColumns],
  );

  const updateInvalidKey = (key: string, invalid: boolean) => {
    setInvalidKeys((prev) => {
      const has = prev.has(key);
      if (has === invalid) {
        return prev;
      }
      const next = new Set(prev);
      if (invalid) {
        next.add(key);
      } else {
        next.delete(key);
      }
      onInvalidStateChange?.(next.size > 0);
      return next;
    });
  };

  const resetInvalidTracking = () => {
    if (invalidKeys.size > 0) {
      setInvalidKeys(new Set());
      onInvalidStateChange?.(false);
    }
    setRowVersion((v) => v + 1);
  };

  const activeCount = filter.conditions.length + filter.sort.length;
  const canAddCondition =
    orderedColumns.length > 0 && filter.conditions.length < MAX_FILTER_CONDITIONS;
  const canAddSort =
    filter.sort.length < MAX_SORT_KEYS && filter.sort.length < orderedColumns.length;

  const handleMatchChange = (match: 'ALL' | 'ANY') => {
    if (match === filter.match) return;
    onChangeFilter({ ...filter, match });
  };

  const handleAddCondition = () => {
    if (!canAddCondition) return;
    const defaultCol = orderedColumns[0]!;
    onChangeFilter({
      ...filter,
      conditions: [...filter.conditions, createDefaultCondition(defaultCol, today)],
    });
  };

  const handleUpdateCondition = (index: number, nextCondition: Condition) => {
    const nextConditions = [...filter.conditions];
    nextConditions[index] = nextCondition;
    onChangeFilter({ ...filter, conditions: nextConditions });
  };

  const handleRemoveCondition = (index: number) => {
    const nextConditions = filter.conditions.filter((_, i) => i !== index);
    resetInvalidTracking();
    onChangeFilter({ ...filter, conditions: nextConditions });
  };

  const handleAddSort = () => {
    if (!canAddSort) return;
    onChangeFilter({ ...filter, sort: addSortSpec(filter.sort, orderedColumns) });
  };

  const handleUpdateSort = (index: number, patch: Partial<SortSpec>) => {
    onChangeFilter({ ...filter, sort: updateSortSpec(filter.sort, index, patch) });
  };

  const handleRemoveSort = (index: number) => {
    onChangeFilter({ ...filter, sort: removeSortSpec(filter.sort, index) });
  };

  const handleClearAll = () => {
    resetInvalidTracking();
    onClearAll();
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (controlledOpen === undefined) {
      setInternalOpen(nextOpen);
    }
    onOpenChange?.(nextOpen);
    if (!nextOpen) {
      // Clear stale draft-invalid flags for inputs unmounted on close only if committed values are valid.
      setRowVersion((v) => v + 1);
      if (invalidKeys.size > 0) {
        setInvalidKeys(new Set());
        onInvalidStateChange?.(false);
      }
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={activeCount > 0 ? 'secondary' : 'outline'}
          size="xs"
          disabled={disabled}
          aria-label={
            activeCount > 0 ? `Filter and sort (${activeCount} active)` : 'Filter and sort'
          }
          className={cn(activeCount > 0 && 'border-primary/40 text-foreground')}
        >
          <Filter className="size-3.5" aria-hidden="true" />
          <span className="hidden xl:inline">Filter</span>
          {activeCount > 0 ? (
            <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[10px] leading-4 font-semibold tabular-nums">
              {activeCount}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[560px] max-w-[calc(100vw-1.5rem)] p-3">
        <div className="space-y-3">
          <section className="space-y-2" aria-label="Filter conditions">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold">Conditions</span>
                {filter.conditions.length > 1 ? (
                  <div
                    role="group"
                    aria-label="Condition match mode"
                    className="border-border inline-flex rounded-md border p-0.5 text-[11px]"
                  >
                    <button
                      type="button"
                      aria-pressed={filter.match === 'ALL'}
                      onClick={() => handleMatchChange('ALL')}
                      className={cn(
                        'focus-visible:ring-ring rounded px-1.5 py-0.5 font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none',
                        filter.match === 'ALL'
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      Match ALL
                    </button>
                    <button
                      type="button"
                      aria-pressed={filter.match === 'ANY'}
                      onClick={() => handleMatchChange('ANY')}
                      className={cn(
                        'focus-visible:ring-ring rounded px-1.5 py-0.5 font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none',
                        filter.match === 'ANY'
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      Match ANY
                    </button>
                  </div>
                ) : null}
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={!canAddCondition}
                      onClick={handleAddCondition}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>Add condition</span>
                    </Button>
                  </span>
                </TooltipTrigger>
                {filter.conditions.length >= MAX_FILTER_CONDITIONS ? (
                  <TooltipContent>Maximum of {MAX_FILTER_CONDITIONS} conditions reached</TooltipContent>
                ) : null}
              </Tooltip>
            </div>

            {filter.conditions.length === 0 ? (
              <p className="text-muted-foreground border-border/70 rounded-md border border-dashed px-3 py-2 text-xs">
                No conditions applied. Add a condition to filter rows (matching rows keep their parent ancestors visible).
              </p>
            ) : (
              <div className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
                {filter.conditions.map((cond, index) => {
                  const col = columnsById.get(cond.columnId);
                  const operatorOptions = col ? getOperatorOptionsForColumn(col.type) : [];
                  const draftKey = `${rowVersion}-${index}-${cond.columnId}-${cond.operator}`;

                  return (
                    <div
                      key={`${rowVersion}-${index}`}
                      className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap"
                    >
                      <span className="text-muted-foreground w-10 shrink-0 text-[11px] font-medium uppercase">
                        {index === 0 ? 'Where' : filter.match === 'ALL' ? 'And' : 'Or'}
                      </span>

                      <Select
                        value={col ? cond.columnId : ''}
                        onValueChange={(nextColId) => {
                          const nextCol = columnsById.get(nextColId);
                          if (!nextCol) return;
                          updateInvalidKey(draftKey, false);
                          handleUpdateCondition(
                            index,
                            normalizeConditionOnColumnChange(cond, nextCol, today),
                          );
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label={`Condition ${index + 1} column`}
                          className="h-7 w-[140px] shrink-0 px-2 text-xs"
                        >
                          <SelectValue placeholder="Column…" />
                        </SelectTrigger>
                        <SelectContent>
                          {orderedColumns.map((c) => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.hidden ? `${c.name} (Hidden)` : c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <Select
                        value={cond.operator}
                        disabled={!col}
                        onValueChange={(nextOp) => {
                          if (!col) return;
                          updateInvalidKey(draftKey, false);
                          handleUpdateCondition(
                            index,
                            normalizeConditionOnOperatorChange(
                              cond,
                              col,
                              nextOp as ConditionOperator,
                              today,
                            ),
                          );
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label={`Condition ${index + 1} operator`}
                          className="h-7 w-[140px] shrink-0 px-2 text-xs"
                        >
                          <SelectValue placeholder="Operator…" />
                        </SelectTrigger>
                        <SelectContent>
                          {operatorOptions.map((opt) => (
                            <SelectItem key={opt.operator} value={opt.operator}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <div className="flex min-w-[120px] flex-1 items-center">
                        <ConditionValueInput
                          column={col}
                          condition={cond}
                          draftKey={draftKey}
                          ariaLabelPrefix={`Condition ${index + 1}`}
                          onChangeValue={(nextValue) =>
                            handleUpdateCondition(index, { ...cond, value: nextValue })
                          }
                          onInvalidChange={(invalid) => updateInvalidKey(draftKey, invalid)}
                        />
                      </div>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Remove condition ${index + 1}`}
                        onClick={() => handleRemoveCondition(index)}
                      >
                        <Trash2 className="text-muted-foreground size-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="bg-border h-px" aria-hidden="true" />

          <section className="space-y-2" aria-label="Sort keys">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">
                Sort <span className="text-muted-foreground font-normal">(within siblings, max {MAX_SORT_KEYS})</span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={!canAddSort}
                onClick={handleAddSort}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Add sort</span>
              </Button>
            </div>

            {filter.sort.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                Using manual row order. Click a column header or add a sort key here.
              </p>
            ) : (
              <div className="space-y-1.5">
                {filter.sort.map((spec, index) => {
                  const usedByOthers = new Set(
                    filter.sort.filter((_, i) => i !== index).map((s) => s.columnId),
                  );
                  return (
                    <div key={`${spec.columnId}-${index}`} className="flex items-center gap-1.5">
                      <span className="text-muted-foreground w-10 shrink-0 text-[11px] font-medium tabular-nums">
                        {index === 0 ? 'By' : `Then ${index + 1}`}
                      </span>
                      <Select
                        value={spec.columnId}
                        onValueChange={(nextColId) =>
                          handleUpdateSort(index, { columnId: nextColId })
                        }
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label={`Sort key ${index + 1} column`}
                          className="h-7 min-w-0 flex-1 px-2 text-xs"
                        >
                          <SelectValue placeholder="Column…" />
                        </SelectTrigger>
                        <SelectContent>
                          {orderedColumns
                            .filter((col) => col.id === spec.columnId || !usedByOthers.has(col.id))
                            .map((col) => (
                              <SelectItem key={col.id} value={col.id}>
                                {col.hidden ? `${col.name} (Hidden)` : col.name}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        aria-label={`Toggle sort direction for key ${index + 1}`}
                        onClick={() =>
                          handleUpdateSort(index, {
                            direction: spec.direction === 'ASC' ? 'DESC' : 'ASC',
                          })
                        }
                        className="w-24 shrink-0"
                      >
                        {spec.direction === 'ASC' ? (
                          <>
                            <ArrowUp className="size-3.5" aria-hidden="true" />
                            <span>Asc</span>
                          </>
                        ) : (
                          <>
                            <ArrowDown className="size-3.5" aria-hidden="true" />
                            <span>Desc</span>
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Remove sort key ${index + 1}`}
                        onClick={() => handleRemoveSort(index)}
                      >
                        <X className="text-muted-foreground size-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="border-border flex items-center justify-between gap-2 border-t pt-2.5">
            <div className="min-w-0 flex-1">
              {invalidKeys.size > 0 ? (
                <p role="alert" className="text-destructive text-[11px]">
                  Fix incomplete condition values before saving this filter.
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={activeCount === 0 && filter.search.length === 0}
                onClick={handleClearAll}
              >
                Clear all
              </Button>
              <Button type="button" size="xs" onClick={() => handleOpenChange(false)}>
                Done
              </Button>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
