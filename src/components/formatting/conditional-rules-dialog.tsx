'use client';

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bold,
  Paintbrush,
  Pencil,
  Plus,
  Strikethrough,
  Trash2,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { ConditionValueInput } from '@/components/filters/condition-value-input';
import { getColorTokenClasses, getFormatColorClasses } from '@/components/sheet/color-tokens';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { compareByPosition } from '@/lib/fractional-index';
import {
  isOperatorAllowedForColumn,
  type ConditionOperator,
  type HighlightStyle,
} from '@/lib/sheet/conditions';
import {
  getOperatorOptionsForColumn,
  normalizeConditionOnColumnChange,
  normalizeConditionOnOperatorChange,
} from '@/lib/sheet/filter-ops';
import {
  createDefaultConditionalRuleInput,
  formatRuleSummary,
  sortConditionalRules,
  validateConditionalRule,
  type ConditionalRuleInput,
} from '@/lib/sheet/formatting';
import {
  COLOR_TOKENS,
  type ColorToken,
  type Column,
  type ConditionalRule,
  type Id,
  type IsoDate,
  type SheetBundle,
} from '@/lib/sheet/types';
import { cn } from '@/lib/utils';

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

function StyleColorPicker({
  label,
  noneLabel,
  kind,
  value,
  onChange,
}: {
  label: string;
  noneLabel: string;
  kind: 'background' | 'text';
  value: ColorToken | null;
  onChange: (next: ColorToken | null) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover modal={false} open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs"
          aria-label={label}
          className="h-7 min-w-[112px] justify-start gap-1.5 px-2 font-normal"
        >
          {value === null ? (
            <>
              <span
                className="border-border bg-background inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm border text-[9px] text-muted-foreground"
                aria-hidden="true"
              >
                /
              </span>
              <span className="truncate">{noneLabel}</span>
            </>
          ) : kind === 'background' ? (
            <>
              <span
                className={cn(
                  'border-border/80 size-3.5 shrink-0 rounded-sm border',
                  getFormatColorClasses(value).bg,
                )}
                aria-hidden="true"
              />
              <span className="truncate">{COLOR_LABELS[value]}</span>
            </>
          ) : (
            <>
              <span
                className={cn(
                  'inline-flex size-3.5 shrink-0 items-center justify-center text-xs leading-none font-bold',
                  getFormatColorClasses(value).text,
                )}
                aria-hidden="true"
              >
                A
              </span>
              <span className="truncate">{COLOR_LABELS[value]}</span>
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-2">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
            className={cn(
              'hover:bg-muted focus-visible:ring-ring flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs focus-visible:ring-2 focus-visible:outline-none',
              value === null && 'bg-muted font-medium',
            )}
          >
            <span
              className="border-border bg-background inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm border text-[9px] text-muted-foreground"
              aria-hidden="true"
            >
              /
            </span>
            <span>{noneLabel}</span>
          </button>
          <div className="grid grid-cols-5 gap-1" role="group" aria-label={label}>
            {COLOR_TOKENS.map((token) => {
              const selected = token === value;
              return (
                <button
                  key={token}
                  type="button"
                  aria-label={`${label}: ${COLOR_LABELS[token]}`}
                  aria-pressed={selected}
                  title={COLOR_LABELS[token]}
                  onClick={() => {
                    onChange(token);
                    setOpen(false);
                  }}
                  className={cn(
                    'focus-visible:ring-ring inline-flex size-7 items-center justify-center rounded-md border transition-colors focus-visible:ring-2 focus-visible:outline-none',
                    selected
                      ? 'border-foreground bg-muted'
                      : 'border-transparent hover:bg-muted/70',
                  )}
                >
                  {kind === 'background' ? (
                    <span
                      className={cn(
                        'size-4 rounded-sm border border-black/15',
                        getColorTokenClasses(token).dot,
                      )}
                      aria-hidden="true"
                    />
                  ) : (
                    <span
                      className={cn(
                        'text-xs font-bold',
                        getFormatColorClasses(token).text,
                      )}
                      aria-hidden="true"
                    >
                      A
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function StylePreviewChip({ style, label }: { style: HighlightStyle; label: string }) {
  const bgClass = style.background !== null ? getFormatColorClasses(style.background).bg : 'bg-background';
  const textClass = style.textColor !== null ? getFormatColorClasses(style.textColor).text : 'text-foreground';

  return (
    <span
      className={cn(
        'border-border/80 inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] leading-tight',
        bgClass,
        textClass,
        style.bold && 'font-bold',
        style.strikethrough && 'line-through',
      )}
    >
      {label}
    </span>
  );
}

function cloneDraft(input: ConditionalRuleInput): ConditionalRuleInput {
  return {
    condition: {
      columnId: input.condition.columnId,
      operator: input.condition.operator,
      value: Array.isArray(input.condition.value)
        ? [...input.condition.value]
        : input.condition.value,
    },
    target: input.target,
    targetColumnId: input.targetColumnId,
    style: { ...input.style },
    enabled: input.enabled ?? true,
  };
}

function RuleEditorForm({
  mode,
  initialDraft,
  orderedColumns,
  columnsById,
  today,
  isBusy,
  onCancel,
  onSubmit,
}: {
  mode: 'create' | 'edit';
  initialDraft: ConditionalRuleInput;
  orderedColumns: readonly Column[];
  columnsById: ReadonlyMap<Id, Column>;
  today: IsoDate;
  isBusy: boolean;
  onCancel: () => void;
  onSubmit: (draft: ConditionalRuleInput) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<ConditionalRuleInput>(() => cloneDraft(initialDraft));
  const [hasInvalidDraft, setHasInvalidDraft] = useState(false);

  const condCol = columnsById.get(draft.condition.columnId);
  const operatorOptions = condCol ? getOperatorOptionsForColumn(condCol.type) : [];
  const hasCompatibleOperator =
    condCol !== undefined && isOperatorAllowedForColumn(condCol.type, draft.condition.operator);
  const targetCol =
    draft.targetColumnId !== null ? columnsById.get(draft.targetColumnId) : undefined;
  const validation = validateConditionalRule(draft, orderedColumns);

  // Detect stale deleted option IDs on select rules so users see a clear hint.
  let staleOptionCount = 0;
  if (
    condCol !== undefined &&
    (condCol.type === 'SINGLE_SELECT' || condCol.type === 'MULTI_SELECT') &&
    Array.isArray(draft.condition.value)
  ) {
    const validIds = new Set(condCol.config.options.map((opt) => opt.id));
    staleOptionCount = draft.condition.value.filter((id) => !validIds.has(id)).length;
  }

  const draftKey = `${draft.condition.columnId}-${draft.condition.operator}`;
  const canSave = !isBusy && validation.ok && !hasInvalidDraft;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave) {
      return;
    }
    const ok = await onSubmit(draft);
    if (ok) {
      onCancel();
    }
  };

  const previewTargetLabel =
    draft.target === 'ROW' ? 'Sample row text' : targetCol ? targetCol.name : 'Sample cell';

  return (
    <form
      onSubmit={handleSubmit}
      className="border-border bg-muted/25 space-y-3 rounded-lg border p-3"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold">
          {mode === 'create' ? 'New rule' : 'Edit rule'}
        </h3>
        <Button type="button" variant="ghost" size="xs" onClick={onCancel} disabled={isBusy}>
          Cancel
        </Button>
      </div>

      <div className="space-y-1.5">
        <span className="text-muted-foreground text-[11px] font-medium uppercase tracking-wide">
          If
        </span>
        <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
          <Select
            value={condCol ? draft.condition.columnId : ''}
            onValueChange={(nextColId) => {
              const nextCol = columnsById.get(nextColId);
              if (!nextCol) return;
              setHasInvalidDraft(false);
              setDraft((prev) => ({
                ...prev,
                condition: normalizeConditionOnColumnChange(prev.condition, nextCol, today),
              }));
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label="Rule condition column"
              className="h-7 w-[148px] shrink-0 px-2 text-xs"
            >
              <SelectValue placeholder="Column…" />
            </SelectTrigger>
            <SelectContent>
              {orderedColumns.map((col) => (
                <SelectItem key={col.id} value={col.id}>
                  {col.hidden ? `${col.name} (Hidden)` : col.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={hasCompatibleOperator ? draft.condition.operator : ''}
            disabled={!condCol}
            onValueChange={(nextOp) => {
              if (!condCol) return;
              setHasInvalidDraft(false);
              setDraft((prev) => ({
                ...prev,
                condition: normalizeConditionOnOperatorChange(
                  prev.condition,
                  condCol,
                  nextOp as ConditionOperator,
                  today,
                ),
              }));
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label="Rule condition operator"
              className="h-7 w-[148px] shrink-0 px-2 text-xs"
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
            {hasCompatibleOperator ? (
              <ConditionValueInput
                column={condCol}
                condition={draft.condition}
                draftKey={draftKey}
                ariaLabelPrefix="Rule condition"
                onChangeValue={(nextValue) =>
                  setDraft((prev) => ({
                    ...prev,
                    condition: { ...prev.condition, value: nextValue },
                  }))
                }
                onInvalidChange={setHasInvalidDraft}
              />
            ) : null}
          </div>
        </div>
        {staleOptionCount > 0 ? (
          <p className="text-[11px] text-amber-800">
            {staleOptionCount} previously selected{' '}
            {staleOptionCount === 1 ? 'option was' : 'options were'} deleted and will be ignored.
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <span className="text-muted-foreground text-[11px] font-medium uppercase tracking-wide">
          Apply to
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Rule target"
            className="border-border bg-background inline-flex rounded-md border p-0.5 text-xs"
          >
            <button
              type="button"
              aria-pressed={draft.target === 'ROW'}
              onClick={() =>
                setDraft((prev) => ({ ...prev, target: 'ROW', targetColumnId: null }))
              }
              className={cn(
                'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                draft.target === 'ROW'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Entire row
            </button>
            <button
              type="button"
              aria-pressed={draft.target === 'CELL'}
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  target: 'CELL',
                  targetColumnId:
                    prev.targetColumnId !== null && columnsById.has(prev.targetColumnId)
                      ? prev.targetColumnId
                      : (columnsById.get(prev.condition.columnId)?.id ??
                        orderedColumns[0]?.id ??
                        null),
                }))
              }
              className={cn(
                'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                draft.target === 'CELL'
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Specific cell
            </button>
          </div>

          {draft.target === 'CELL' ? (
            <Select
              value={targetCol ? draft.targetColumnId ?? '' : ''}
              onValueChange={(nextTargetId) =>
                setDraft((prev) => ({ ...prev, targetColumnId: nextTargetId }))
              }
            >
              <SelectTrigger
                size="sm"
                aria-label="Target column"
                className="h-7 w-[180px] px-2 text-xs"
              >
                <SelectValue placeholder="Target column…" />
              </SelectTrigger>
              <SelectContent>
                {orderedColumns.map((col) => (
                  <SelectItem key={col.id} value={col.id}>
                    {col.hidden ? `${col.name} (Hidden)` : col.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="text-muted-foreground text-[11px] font-medium uppercase tracking-wide">
          Style
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <StyleColorPicker
            label="Background color"
            noneLabel="No fill"
            kind="background"
            value={draft.style.background}
            onChange={(background) =>
              setDraft((prev) => ({ ...prev, style: { ...prev.style, background } }))
            }
          />
          <StyleColorPicker
            label="Text color"
            noneLabel="Default text"
            kind="text"
            value={draft.style.textColor}
            onChange={(textColor) =>
              setDraft((prev) => ({ ...prev, style: { ...prev.style, textColor } }))
            }
          />
          <Button
            type="button"
            variant={draft.style.bold ? 'secondary' : 'outline'}
            size="icon-xs"
            aria-label="Bold"
            aria-pressed={draft.style.bold}
            title="Bold"
            onClick={() =>
              setDraft((prev) => ({
                ...prev,
                style: { ...prev.style, bold: !prev.style.bold },
              }))
            }
            className={cn('size-7', draft.style.bold && 'border-primary/50')}
          >
            <Bold className="size-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant={draft.style.strikethrough ? 'secondary' : 'outline'}
            size="icon-xs"
            aria-label="Strikethrough"
            aria-pressed={draft.style.strikethrough}
            title="Strikethrough"
            onClick={() =>
              setDraft((prev) => ({
                ...prev,
                style: { ...prev.style, strikethrough: !prev.style.strikethrough },
              }))
            }
            className={cn('size-7', draft.style.strikethrough && 'border-primary/50')}
          >
            <Strikethrough className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="border-border bg-background flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5">
        <span className="text-muted-foreground text-[11px]">Preview</span>
        <div
          className={cn(
            'border-border/70 flex min-w-0 flex-1 items-center justify-between rounded border px-2 py-1 text-xs',
            draft.target === 'ROW' &&
              draft.style.background !== null &&
              getFormatColorClasses(draft.style.background).bg,
            draft.target === 'ROW' &&
              draft.style.textColor !== null &&
              getFormatColorClasses(draft.style.textColor).text,
            draft.target === 'ROW' && draft.style.bold && 'font-bold',
            draft.target === 'ROW' && draft.style.strikethrough && 'line-through',
          )}
        >
          <span className="truncate">
            {draft.target === 'ROW' ? 'Design Review' : 'Task row'}
          </span>
          {draft.target === 'CELL' ? (
            <StylePreviewChip style={draft.style} label={previewTargetLabel} />
          ) : (
            <span className="ml-2 shrink-0 text-[11px] opacity-80">Entire row</span>
          )}
        </div>
      </div>

      {!validation.ok || hasInvalidDraft ? (
        <p role="alert" className="text-destructive text-xs">
          {!validation.ok
            ? validation.errors[0]!.message
            : 'Enter a valid value for the selected condition operator.'}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-1.5">
        <Button type="button" variant="outline" size="xs" onClick={onCancel} disabled={isBusy}>
          Cancel
        </Button>
        <Button type="submit" size="xs" disabled={!canSave}>
          {mode === 'create' ? 'Add rule' : 'Save rule'}
        </Button>
      </div>
    </form>
  );
}

export interface ConditionalRulesDialogProps {
  doc: SheetBundle;
  open: boolean;
  today: IsoDate;
  onOpenChange: (open: boolean) => void;
  onCreateRule: (input: ConditionalRuleInput) => Promise<boolean>;
  onUpdateRule: (
    ruleId: Id,
    patch: Partial<ConditionalRuleInput> & { position?: string },
  ) => Promise<boolean>;
  onDeleteRule: (ruleId: Id) => Promise<boolean>;
  onReorderRule: (fromIndex: number, toIndex: number) => Promise<void>;
}

type EditorState =
  | { mode: 'none' }
  | { mode: 'create'; key: string; draft: ConditionalRuleInput }
  | { mode: 'edit'; key: string; ruleId: Id; draft: ConditionalRuleInput };

export function ConditionalRulesDialog({
  doc,
  open,
  today,
  onOpenChange,
  onCreateRule,
  onUpdateRule,
  onDeleteRule,
  onReorderRule,
}: ConditionalRulesDialogProps) {
  const [editor, setEditor] = useState<EditorState>({ mode: 'none' });
  const [isBusy, setIsBusy] = useState(false);

  const orderedColumns = useMemo(() => {
    const primary = doc.columns.find((col) => col.id === doc.viewConfig.primaryColId);
    const rest = doc.columns
      .filter((col) => col.id !== doc.viewConfig.primaryColId)
      .sort(compareByPosition);
    return primary ? [primary, ...rest] : rest;
  }, [doc.columns, doc.viewConfig.primaryColId]);

  const columnsById = useMemo(
    () => new Map(orderedColumns.map((col) => [col.id, col])),
    [orderedColumns],
  );

  const sortedRules = useMemo(
    () => sortConditionalRules(doc.conditionalRules),
    [doc.conditionalRules],
  );

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setEditor({ mode: 'none' });
    }
    onOpenChange(nextOpen);
  };

  const handleStartCreate = () => {
    const initial = createDefaultConditionalRuleInput(
      orderedColumns,
      doc.viewConfig.primaryColId,
      today,
    );
    if (!initial) {
      return;
    }
    setEditor({ mode: 'create', key: `create-${Date.now()}`, draft: initial });
  };

  const handleStartEdit = (rule: ConditionalRule) => {
    setEditor({
      mode: 'edit',
      key: `edit-${rule.id}`,
      ruleId: rule.id,
      draft: {
        condition: rule.condition,
        target: rule.target,
        targetColumnId: rule.targetColumnId,
        style: rule.style,
        enabled: rule.enabled,
      },
    });
  };

  const handleSaveCreate = async (draft: ConditionalRuleInput): Promise<boolean> => {
    setIsBusy(true);
    try {
      return await onCreateRule(draft);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveEdit = async (ruleId: Id, draft: ConditionalRuleInput): Promise<boolean> => {
    setIsBusy(true);
    try {
      return await onUpdateRule(ruleId, {
        condition: draft.condition,
        target: draft.target,
        targetColumnId: draft.targetColumnId,
        style: draft.style,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleEnabled = async (rule: ConditionalRule, enabled: boolean) => {
    setIsBusy(true);
    try {
      await onUpdateRule(rule.id, { enabled });
    } finally {
      setIsBusy(false);
    }
  };

  const handleMove = async (fromIndex: number, toIndex: number) => {
    setIsBusy(true);
    try {
      await onReorderRule(fromIndex, toIndex);
    } finally {
      setIsBusy(false);
    }
  };

  const handleDelete = async (ruleId: Id) => {
    setIsBusy(true);
    try {
      const ok = await onDeleteRule(ruleId);
      if (ok && editor.mode === 'edit' && editor.ruleId === ruleId) {
        setEditor({ mode: 'none' });
      }
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Paintbrush className="size-4" aria-hidden="true" />
            <span>Conditional formatting</span>
          </DialogTitle>
          <DialogDescription>
            Rules run from top to bottom. The first matching row rule sets the row style; matching
            cell rules override that cell&apos;s explicit properties. Built-in alerts always keep
            their stripe, icon, and End Date text color.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
          {editor.mode === 'create' ? (
            <RuleEditorForm
              key={editor.key}
              mode="create"
              initialDraft={editor.draft}
              orderedColumns={orderedColumns}
              columnsById={columnsById}
              today={today}
              isBusy={isBusy}
              onCancel={() => setEditor({ mode: 'none' })}
              onSubmit={handleSaveCreate}
            />
          ) : null}

          {sortedRules.length === 0 && editor.mode === 'none' ? (
            <div className="border-border flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed py-8 text-center">
              <p className="text-muted-foreground text-xs">
                No conditional formatting rules yet.
              </p>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={orderedColumns.length === 0 || isBusy}
                onClick={handleStartCreate}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>Add rule</span>
              </Button>
            </div>
          ) : (
            <ul className="space-y-1.5" aria-label="Conditional formatting rules">
              {sortedRules.map((rule, index) => {
                const isEditingThis = editor.mode === 'edit' && editor.ruleId === rule.id;
                const { conditionText, targetText } = formatRuleSummary(rule, columnsById);
                const ruleValidation = validateConditionalRule(rule, orderedColumns);

                if (isEditingThis) {
                  return (
                    <li key={rule.id}>
                      <RuleEditorForm
                        key={editor.key}
                        mode="edit"
                        initialDraft={editor.draft}
                        orderedColumns={orderedColumns}
                        columnsById={columnsById}
                        today={today}
                        isBusy={isBusy}
                        onCancel={() => setEditor({ mode: 'none' })}
                        onSubmit={(draft) => handleSaveEdit(rule.id, draft)}
                      />
                    </li>
                  );
                }

                return (
                  <li
                    key={rule.id}
                    className={cn(
                      'border-border flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs',
                      !rule.enabled && 'bg-muted/35 opacity-65',
                      !ruleValidation.ok && 'border-amber-300 bg-amber-50/50',
                    )}
                  >
                    <span className="text-muted-foreground w-5 shrink-0 text-center text-[11px] font-medium tabular-nums">
                      {index + 1}
                    </span>

                    <div className="flex shrink-0 flex-col gap-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={index === 0 || isBusy}
                        aria-label={`Move rule ${index + 1} up`}
                        title="Move up (higher priority)"
                        onClick={() => handleMove(index, index - 1)}
                        className="size-5"
                      >
                        <ArrowUp className="size-3" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={index === sortedRules.length - 1 || isBusy}
                        aria-label={`Move rule ${index + 1} down`}
                        title="Move down (lower priority)"
                        onClick={() => handleMove(index, index + 1)}
                        className="size-5"
                      >
                        <ArrowDown className="size-3" aria-hidden="true" />
                      </Button>
                    </div>

                    <Switch
                      size="sm"
                      checked={rule.enabled}
                      disabled={isBusy}
                      aria-label={`Toggle rule ${index + 1}`}
                      onCheckedChange={(checked) => handleToggleEnabled(rule, checked)}
                    />

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        {!ruleValidation.ok ? (
                          <span
                            title={ruleValidation.errors[0]?.message}
                            aria-label={ruleValidation.errors[0]?.message}
                            className="inline-flex shrink-0 text-amber-700"
                          >
                            <AlertTriangle className="size-3.5" aria-hidden="true" />
                          </span>
                        ) : null}
                        <span className="truncate font-medium">If {conditionText}</span>
                      </div>
                      <div className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span>→ {targetText}</span>
                        <StylePreviewChip
                          style={rule.style}
                          label={rule.target === 'ROW' ? 'Row' : 'Cell'}
                        />
                        {!ruleValidation.ok ? (
                          <span className="text-amber-800">
                            {ruleValidation.errors[0]?.message}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={isBusy}
                        aria-label={`Edit rule ${index + 1}`}
                        title="Edit rule"
                        onClick={() => handleStartEdit(rule)}
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={isBusy}
                        aria-label={`Delete rule ${index + 1}`}
                        title="Delete rule"
                        onClick={() => handleDelete(rule.id)}
                      >
                        <Trash2 className="text-destructive size-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={orderedColumns.length === 0 || isBusy || editor.mode === 'create'}
            onClick={handleStartCreate}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>Add rule</span>
          </Button>
          <Button type="button" size="sm" onClick={() => handleOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
