'use client';

import { AlertTriangle, ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { formatCellValue } from '@/lib/sheet/cell-values';
import {
  buildUpdateNumberConfigOps,
  buildUpdateSelectOptionsOps,
  createSelectOption,
  getRemovedReferencedStatusOptionIds,
  ISO_CURRENCY_CODE_REGEX,
  nextSelectOptionColor,
  NUMBER_DECIMALS_MAX,
  NUMBER_DECIMALS_MIN,
  reorderSelectOptions,
  SELECT_OPTION_LABEL_MAX,
  type UpdateNumberConfigInput,
} from '@/lib/sheet/column-ops';
import {
  COLOR_TOKENS,
  type ColorToken,
  type Column,
  type Id,
  type NumberFormat,
  type SelectOption,
  type SheetDocument,
} from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { getColorTokenClasses } from '../sheet/color-tokens';

type NumberColumn = Extract<Column, { type: 'NUMBER' }>;
type SelectColumn = Extract<Column, { type: 'SINGLE_SELECT' | 'MULTI_SELECT' }>;

const DECIMAL_OPTIONS = Array.from(
  { length: NUMBER_DECIMALS_MAX - NUMBER_DECIMALS_MIN + 1 },
  (_, idx) => NUMBER_DECIMALS_MIN + idx,
);

const COLOR_LABELS: Record<ColorToken, string> = {
  gray: 'Gray',
  red: 'Red',
  orange: 'Orange',
  amber: 'Amber',
  green: 'Green',
  teal: 'Teal',
  blue: 'Blue',
  indigo: 'Indigo',
  purple: 'Purple',
  pink: 'Pink',
};

function ColorTokenPicker({
  color,
  label,
  onChange,
}: {
  color: ColorToken;
  label: string;
  onChange: (next: ColorToken) => void;
}) {
  const [open, setOpen] = useState(false);
  const currentClasses = getColorTokenClasses(color);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={COLOR_LABELS[color]}
          className="border-input bg-background hover:bg-muted focus-visible:ring-ring inline-flex size-8 shrink-0 items-center justify-center rounded-md border focus-visible:ring-2 focus-visible:outline-none"
        >
          <span className={cn('size-3.5 rounded-full', currentClasses.dot)} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Choose badge color">
          {COLOR_TOKENS.map((token) => {
            const tokenClasses = getColorTokenClasses(token);
            const selected = token === color;
            return (
              <button
                key={token}
                type="button"
                aria-label={COLOR_LABELS[token]}
                aria-pressed={selected}
                title={COLOR_LABELS[token]}
                onClick={() => {
                  onChange(token);
                  setOpen(false);
                }}
                className={cn(
                  'focus-visible:ring-ring inline-flex size-7 items-center justify-center rounded-md border transition-colors focus-visible:ring-2 focus-visible:outline-none',
                  selected ? 'border-foreground bg-muted' : 'border-transparent hover:bg-muted/70',
                )}
              >
                <span className={cn('size-4 rounded-full', tokenClasses.dot)} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

interface NumberFormatDialogProps {
  doc: SheetDocument;
  column: NumberColumn | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (columnId: Id, config: UpdateNumberConfigInput) => boolean;
}

function NumberFormatForm({
  doc,
  column,
  onCancel,
  onConfirm,
}: {
  doc: SheetDocument;
  column: NumberColumn;
  onCancel: () => void;
  onConfirm: (columnId: Id, config: UpdateNumberConfigInput) => boolean;
}) {
  const [format, setFormat] = useState<NumberFormat>(column.config.format);
  const [decimals, setDecimals] = useState<number>(column.config.decimals);
  const [currencyCode, setCurrencyCode] = useState<string>(column.config.currencyCode);

  const normalizedCurrency = currencyCode.trim().toUpperCase() || 'USD';
  const currencyValid = format !== 'CURRENCY' || ISO_CURRENCY_CODE_REGEX.test(normalizedCurrency);
  const previewCol: NumberColumn = {
    ...column,
    config: {
      format,
      decimals,
      currencyCode: currencyValid ? normalizedCurrency : 'USD',
    },
  };
  const previewText = formatCellValue(1234.5, previewCol);
  const clearsPercentMapping =
    column.id === doc.viewConfig.percentCompleteColId && format !== 'PERCENT';

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const check = buildUpdateNumberConfigOps(doc, column.id, {
      format,
      decimals,
      currencyCode: normalizedCurrency,
    });
    if (!check.ok) {
      return;
    }
    if (check.value.length === 0) {
      onCancel();
      return;
    }
    const ok = onConfirm(column.id, {
      format,
      decimals,
      currencyCode: normalizedCurrency,
    });
    if (ok) {
      onCancel();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Format number</DialogTitle>
        <DialogDescription>Configure display formatting for &ldquo;{column.name}&rdquo;.</DialogDescription>
      </DialogHeader>

      <div className="space-y-3">
        <div className="space-y-1.5">
          <label htmlFor="num-format" className="text-xs font-medium">
            Format
          </label>
          <Select value={format} onValueChange={(value) => setFormat(value as NumberFormat)}>
            <SelectTrigger id="num-format" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="PLAIN">Plain number</SelectItem>
              <SelectItem value="PERCENT">Percent (%)</SelectItem>
              <SelectItem value="CURRENCY">Currency</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="num-decimals" className="text-xs font-medium">
              Decimal places
            </label>
            <Select
              value={String(decimals)}
              onValueChange={(value) => setDecimals(Number(value))}
            >
              <SelectTrigger id="num-decimals" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DECIMAL_OPTIONS.map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {format === 'CURRENCY' ? (
            <div className="space-y-1.5">
              <label htmlFor="num-currency" className="text-xs font-medium">
                Currency code (ISO)
              </label>
              <Input
                id="num-currency"
                value={currencyCode}
                maxLength={3}
                placeholder="USD"
                aria-invalid={!currencyValid || undefined}
                onChange={(event) => setCurrencyCode(event.target.value.toUpperCase())}
              />
            </div>
          ) : null}
        </div>

        {!currencyValid ? (
          <p role="alert" className="text-destructive text-xs">
            Enter a 3-letter uppercase ISO 4217 code (e.g. USD, EUR, GBP).
          </p>
        ) : null}

        <div className="border-border bg-muted/40 flex items-center justify-between rounded-md border px-3 py-2 text-xs">
          <span className="text-muted-foreground">Preview (1234.5)</span>
          <span suppressHydrationWarning className="font-medium tabular-nums">
            {previewText}
          </span>
        </div>

        {clearsPercentMapping ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <p>
                This column is mapped to <strong>% Complete</strong>. Changing away from Percent
                will clear that mapping.
              </p>
            </div>
          </div>
        ) : null}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!currencyValid}>
          Save format
        </Button>
      </DialogFooter>
    </form>
  );
}

export function NumberFormatDialog({
  doc,
  column,
  onOpenChange,
  onConfirm,
}: NumberFormatDialogProps) {
  return (
    <Dialog open={column !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {column ? (
          <NumberFormatForm
            key={column.id}
            doc={doc}
            column={column}
            onCancel={() => onOpenChange(false)}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface SelectOptionsDialogProps {
  doc: SheetDocument;
  column: SelectColumn | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (columnId: Id, options: SelectOption[]) => boolean;
}

function SelectOptionsForm({
  doc,
  column,
  onCancel,
  onConfirm,
}: {
  doc: SheetDocument;
  column: SelectColumn;
  onCancel: () => void;
  onConfirm: (columnId: Id, options: SelectOption[]) => boolean;
}) {
  const [options, setOptions] = useState<SelectOption[]>(() =>
    column.config.options.map((opt) => ({ ...opt })),
  );
  const [newLabel, setNewLabel] = useState('');
  const [newColor, setNewColor] = useState<ColorToken>(() =>
    nextSelectOptionColor(column.config.options),
  );
  const [error, setError] = useState<string | null>(null);

  const impact = getRemovedReferencedStatusOptionIds(doc, column.id, options);
  const validation = buildUpdateSelectOptionsOps(doc, column.id, options);

  const handleAddOption = () => {
    const created = createSelectOption(newLabel, newColor);
    if (!created.ok) {
      setError(created.error.message);
      return;
    }
    const nextOptions = [...options, created.value];
    setOptions(nextOptions);
    setNewLabel('');
    setNewColor(nextSelectOptionColor(nextOptions));
    setError(null);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!validation.ok) {
      setError(validation.error.message);
      return;
    }
    if (validation.value.length === 0) {
      onCancel();
      return;
    }
    const ok = onConfirm(column.id, options);
    if (ok) {
      onCancel();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>Edit options</DialogTitle>
        <DialogDescription>
          Manage choices, badge colors, and order for &ldquo;{column.name}&rdquo;.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-2">
        <div className="border-border max-h-64 space-y-1.5 overflow-y-auto rounded-md border p-2">
          {options.length === 0 ? (
            <p className="text-muted-foreground py-4 text-center text-xs">
              No options yet. Add one below.
            </p>
          ) : (
            options.map((opt, idx) => (
              <div key={opt.id} className="flex items-center gap-1.5">
                <ColorTokenPicker
                  color={opt.color}
                  label={`Change color for ${opt.label || 'option'}`}
                  onChange={(nextColor) => {
                    setOptions((prev) =>
                      prev.map((item) =>
                        item.id === opt.id ? { ...item, color: nextColor } : item,
                      ),
                    );
                  }}
                />
                <Input
                  value={opt.label}
                  maxLength={SELECT_OPTION_LABEL_MAX}
                  aria-label={`Option ${idx + 1} label`}
                  onChange={(event) => {
                    const value = event.target.value;
                    setOptions((prev) =>
                      prev.map((item) => (item.id === opt.id ? { ...item, label: value } : item)),
                    );
                    if (error) setError(null);
                  }}
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={idx === 0}
                  aria-label={`Move ${opt.label || 'option'} up`}
                  title="Move up"
                  onClick={() => setOptions((prev) => reorderSelectOptions(prev, idx, idx - 1))}
                >
                  <ArrowUp className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={idx === options.length - 1}
                  aria-label={`Move ${opt.label || 'option'} down`}
                  title="Move down"
                  onClick={() => setOptions((prev) => reorderSelectOptions(prev, idx, idx + 1))}
                >
                  <ArrowDown className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Delete ${opt.label || 'option'}`}
                  title="Delete option"
                  onClick={() => setOptions((prev) => prev.filter((item) => item.id !== opt.id))}
                >
                  <Trash2 className="text-destructive size-3.5" />
                </Button>
              </div>
            ))
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <ColorTokenPicker
            color={newColor}
            label="New option color"
            onChange={setNewColor}
          />
          <Input
            value={newLabel}
            maxLength={SELECT_OPTION_LABEL_MAX}
            placeholder="New option label"
            aria-label="New option label"
            onChange={(event) => {
              setNewLabel(event.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                handleAddOption();
              }
            }}
            className="flex-1"
          />
          <Button type="button" variant="outline" size="sm" onClick={handleAddOption}>
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add</span>
          </Button>
        </div>

        {error ? (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        ) : !validation.ok ? (
          <p role="alert" className="text-destructive text-xs">
            {validation.error.message}
          </p>
        ) : null}

        {impact.disablesAutoStatusRollup || impact.removedDoneIds.length > 0 ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <div className="space-y-1">
                {impact.removedDoneIds.length > 0 ? (
                  <p>
                    Removing a Done option will remove it from completion tracking and clear it
                    from matching cells.
                  </p>
                ) : null}
                {impact.disablesAutoStatusRollup ? (
                  <p>
                    Removing a required status option will disable Auto-Status Rollup until
                    remapped.
                  </p>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!validation.ok}>
          Save options
        </Button>
      </DialogFooter>
    </form>
  );
}

export function SelectOptionsDialog({
  doc,
  column,
  onOpenChange,
  onConfirm,
}: SelectOptionsDialogProps) {
  return (
    <Dialog open={column !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {column ? (
          <SelectOptionsForm
            key={column.id}
            doc={doc}
            column={column}
            onCancel={() => onOpenChange(false)}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
