'use client';

import { ChevronDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { getColorTokenClasses } from '@/components/sheet/color-tokens';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { isValidIsoDate } from '@/engine';
import type { Condition, ConditionValue } from '@/lib/sheet/conditions';
import { getConditionValueKind } from '@/lib/sheet/filter-ops';
import type { Column, Id, IsoDate } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';

type SelectColumn = Extract<Column, { type: 'SINGLE_SELECT' | 'MULTI_SELECT' }>;

function ConditionNumberDraftInput({
  initialValue,
  ariaLabel,
  onCommitNumber,
  onInvalidChange,
}: {
  initialValue: number | null;
  ariaLabel: string;
  onCommitNumber: (value: number) => void;
  onInvalidChange: (invalid: boolean) => void;
}) {
  const [draft, setDraft] = useState(initialValue !== null ? String(initialValue) : '');
  const [isInvalid, setIsInvalid] = useState(initialValue === null);

  return (
    <Input
      type="text"
      inputMode="decimal"
      value={draft}
      aria-label={ariaLabel}
      aria-invalid={isInvalid || undefined}
      placeholder="Value"
      onChange={(event) => {
        const raw = event.target.value;
        setDraft(raw);
        const trimmed = raw.trim();
        if (trimmed === '') {
          setIsInvalid(true);
          onInvalidChange(true);
          return;
        }
        const num = Number(trimmed);
        if (!Number.isFinite(num)) {
          setIsInvalid(true);
          onInvalidChange(true);
          return;
        }
        setIsInvalid(false);
        onInvalidChange(false);
        onCommitNumber(num);
      }}
      className={cn('h-7 min-w-0 flex-1 px-2 text-xs', isInvalid && 'border-destructive')}
    />
  );
}

function ConditionDaysDraftInput({
  initialValue,
  ariaLabel,
  onCommitDays,
  onInvalidChange,
}: {
  initialValue: number | null;
  ariaLabel: string;
  onCommitDays: (value: number) => void;
  onInvalidChange: (invalid: boolean) => void;
}) {
  const [draft, setDraft] = useState(initialValue !== null ? String(initialValue) : '');
  const [isInvalid, setIsInvalid] = useState(initialValue === null);

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <Input
        type="text"
        inputMode="numeric"
        value={draft}
        aria-label={ariaLabel}
        aria-invalid={isInvalid || undefined}
        placeholder="Days"
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          const trimmed = raw.trim();
          if (!/^\d+$/.test(trimmed)) {
            setIsInvalid(true);
            onInvalidChange(true);
            return;
          }
          const num = Number(trimmed);
          if (!Number.isInteger(num) || num < 0) {
            setIsInvalid(true);
            onInvalidChange(true);
            return;
          }
          setIsInvalid(false);
          onInvalidChange(false);
          onCommitDays(num);
        }}
        className={cn(
          'h-7 min-w-0 flex-1 px-2 text-xs tabular-nums',
          isInvalid && 'border-destructive',
        )}
      />
      <span className="text-muted-foreground shrink-0 text-xs">days</span>
    </div>
  );
}

function ConditionDateDraftInput({
  initialValue,
  ariaLabel,
  onCommitDate,
  onInvalidChange,
}: {
  initialValue: string;
  ariaLabel: string;
  onCommitDate: (value: IsoDate) => void;
  onInvalidChange: (invalid: boolean) => void;
}) {
  const [draft, setDraft] = useState(initialValue);
  const [isInvalid, setIsInvalid] = useState(!isValidIsoDate(initialValue));

  return (
    <Input
      type="date"
      value={draft}
      aria-label={ariaLabel}
      aria-invalid={isInvalid || undefined}
      onChange={(event) => {
        const raw = event.target.value;
        setDraft(raw);
        if (!isValidIsoDate(raw)) {
          setIsInvalid(true);
          onInvalidChange(true);
          return;
        }
        setIsInvalid(false);
        onInvalidChange(false);
        onCommitDate(raw);
      }}
      className={cn('h-7 min-w-0 flex-1 px-2 text-xs', isInvalid && 'border-destructive')}
    />
  );
}

function SelectOptionsValuePicker({
  column,
  selectedIds,
  onChange,
}: {
  column: SelectColumn;
  selectedIds: readonly Id[];
  onChange: (nextIds: Id[]) => void;
}) {
  const optionById = useMemo(
    () => new Map(column.config.options.map((opt) => [opt.id, opt])),
    [column.config.options],
  );
  // Gracefully ignore stale/deleted option IDs that might exist in persisted data.
  const validSelected = selectedIds.filter((id) => optionById.has(id));
  const selectedSet = useMemo(() => new Set(validSelected), [validSelected]);

  const toggleOption = (optionId: Id, checked: boolean) => {
    const nextSet = new Set(validSelected);
    if (checked) {
      nextSet.add(optionId);
    } else {
      nextSet.delete(optionId);
    }
    const ordered = column.config.options
      .map((opt) => opt.id)
      .filter((id) => nextSet.has(id));
    onChange(ordered);
  };

  return (
    <Popover modal={false}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-label={`Select options for ${column.name}`}
          className="h-7 min-w-0 flex-1 justify-between px-2 font-normal"
        >
          <span className="flex min-w-0 items-center gap-1 truncate">
            {validSelected.length === 0 ? (
              <span className="text-muted-foreground">Select options…</span>
            ) : validSelected.length <= 2 ? (
              validSelected.map((id) => {
                const opt = optionById.get(id)!;
                return (
                  <span
                    key={id}
                    className="bg-muted inline-flex max-w-[90px] items-center gap-1 truncate rounded px-1 py-0.5 text-[11px]"
                  >
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        getColorTokenClasses(opt.color).dot,
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate">{opt.label}</span>
                  </span>
                );
              })
            ) : (
              <span>{validSelected.length} selected</span>
            )}
          </span>
          <ChevronDown className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-1.5">
        {column.config.options.length === 0 ? (
          <p className="text-muted-foreground px-2 py-2 text-xs">No options configured.</p>
        ) : (
          <ul className="max-h-52 space-y-0.5 overflow-y-auto">
            {column.config.options.map((opt) => {
              const checked = selectedSet.has(opt.id);
              return (
                <li key={opt.id}>
                  <label className="hover:bg-muted flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(val) => toggleOption(opt.id, val === true)}
                    />
                    <span
                      className={cn(
                        'size-2 shrink-0 rounded-full',
                        getColorTokenClasses(opt.color).dot,
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

export interface ConditionValueInputProps {
  column: Column | undefined;
  condition: Condition;
  draftKey: string;
  ariaLabelPrefix: string;
  onChangeValue: (nextValue: ConditionValue) => void;
  onInvalidChange: (invalid: boolean) => void;
}

export function ConditionValueInput({
  column,
  condition,
  draftKey,
  ariaLabelPrefix,
  onChangeValue,
  onInvalidChange,
}: ConditionValueInputProps) {
  if (!column) {
    return null;
  }

  const valueKind = getConditionValueKind(column.type, condition.operator);
  switch (valueKind) {
    case 'none':
      return null;
    case 'text':
      return (
        <Input
          type="text"
          value={typeof condition.value === 'string' ? condition.value : ''}
          aria-label={`${ariaLabelPrefix} value`}
          placeholder="Value"
          onChange={(event) => onChangeValue(event.target.value)}
          className="h-7 min-w-0 flex-1 px-2 text-xs"
        />
      );
    case 'number':
      return (
        <ConditionNumberDraftInput
          key={draftKey}
          initialValue={
            typeof condition.value === 'number' && Number.isFinite(condition.value)
              ? condition.value
              : null
          }
          ariaLabel={`${ariaLabelPrefix} number value`}
          onCommitNumber={onChangeValue}
          onInvalidChange={onInvalidChange}
        />
      );
    case 'days':
      return (
        <ConditionDaysDraftInput
          key={draftKey}
          initialValue={
            typeof condition.value === 'number' && Number.isInteger(condition.value)
              ? condition.value
              : null
          }
          ariaLabel={`${ariaLabelPrefix} days`}
          onCommitDays={onChangeValue}
          onInvalidChange={onInvalidChange}
        />
      );
    case 'date':
      return (
        <ConditionDateDraftInput
          key={draftKey}
          initialValue={typeof condition.value === 'string' ? condition.value : ''}
          ariaLabel={`${ariaLabelPrefix} date value`}
          onCommitDate={onChangeValue}
          onInvalidChange={onInvalidChange}
        />
      );
    case 'select_options':
      if (column.type !== 'SINGLE_SELECT' && column.type !== 'MULTI_SELECT') {
        return null;
      }
      return (
        <SelectOptionsValuePicker
          column={column}
          selectedIds={Array.isArray(condition.value) ? condition.value : []}
          onChange={onChangeValue}
        />
      );
    default: {
      const _exhaustive: never = valueKind;
      return _exhaustive;
    }
  }
}
