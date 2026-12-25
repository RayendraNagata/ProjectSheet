import { create } from 'zustand';
import type { EngineResult } from '@/engine';
import type { ApiClientError } from '@/lib/api/client';
import { compareByPosition } from '@/lib/fractional-index';
import { applyOpsAndRecalculate } from '@/lib/sheet/apply-ops';
import { applyPatch } from '@/lib/sheet/diff';
import { recalculateDocument } from '@/lib/sheet/engine-adapter';
import type { DomainError, OpsResponse, SheetOp } from '@/lib/sheet/ops';
import type {
  ConditionalRule,
  Id,
  SavedFilter,
  SheetBundle,
  SheetDocument,
} from '@/lib/sheet/types';
import {
  defaultSyncNotifier,
  SyncQueue,
  type PendingBatch,
  type RollbackReason,
  type SaveState,
  type SyncApiClient,
  type SyncNotifier,
} from './sync-queue';

export const MAX_OPS_PER_BATCH = 1000;

export interface DispatchInput {
  ops: SheetOp[];
  label?: string;
  recordUndo?: boolean;
  id?: string;
  notifyError?: boolean;
}

export type DispatchResult =
  | { ok: true; commandId: string | null }
  | { ok: false; error: DomainError };

export interface DispatchedEvent {
  commandId: string;
  label: string;
  ops: readonly SheetOp[];
  before: SheetDocument;
  after: SheetDocument;
  recordUndo: boolean;
}

export interface BatchRejectedEvent {
  clientBatchId: string;
  commandIds: readonly string[];
  error: ApiClientError | DomainError;
}

export interface ConflictResetEvent {
  sheetId: Id;
  bundle: SheetBundle;
}

export interface RollbackAllEvent {
  sheetId: Id;
  commandIds: readonly string[];
  reason: RollbackReason;
}

export interface SheetInitEvent {
  sheetId: Id;
  previousSheetId: Id | null;
}

export interface SheetLifecycleHooks {
  onDispatched?: (event: DispatchedEvent) => void;
  onBatchRejected?: (event: BatchRejectedEvent) => void;
  onConflictReset?: (event: ConflictResetEvent) => void;
  onRollbackAll?: (event: RollbackAllEvent) => void;
  onSheetInit?: (event: SheetInitEvent) => void;
}

export interface SheetStoreOptions {
  api?: SyncApiClient;
  notify?: SyncNotifier;
  retryDelaysMs?: readonly number[];
}

export interface SheetStoreState {
  confirmed: SheetBundle | null;
  pending: PendingBatch[];
  doc: SheetBundle | null;
  result: EngineResult | null;
  saveState: SaveState;
  hasSavedSinceInit: boolean;
  lastSaveError: string | null;
  initSheet: (bundle: SheetBundle) => void;
  dispatch: (input: DispatchInput) => DispatchResult;
  updateSheetName: (sheetId: Id, name: string) => void;
  upsertSavedFilter: (filter: SavedFilter) => void;
  removeSavedFilter: (sheetId: Id, filterId: Id) => void;
  upsertConditionalRule: (rule: ConditionalRule) => void;
  removeConditionalRule: (sheetId: Id, ruleId: Id) => void;
  setConditionalRules: (sheetId: Id, rules: ConditionalRule[]) => void;
  subscribeLifecycle: (hooks: SheetLifecycleHooks) => () => void;
  reset: () => void;
}

function formatRollbackError(reason: RollbackReason): string {
  switch (reason) {
    case 'network_or_server':
      return 'Your unsaved changes could not reach the server after retrying and were rolled back to the last saved version.';
    case 'conflict_refetch_failed':
      return 'This sheet was updated elsewhere and could not be reloaded. Unsaved changes were rolled back.';
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

interface DerivedBase {
  doc: SheetBundle;
  result: EngineResult | null;
  error: DomainError | null;
}

interface RebaseResult {
  doc: SheetBundle;
  result: EngineResult | null;
  pending: PendingBatch[];
  droppedBatches: BatchRejectedEvent[];
  baseError: DomainError | null;
}

function toSheetBundle(doc: SheetDocument, base: SheetBundle): SheetBundle {
  if (doc === base) {
    return base;
  }
  return {
    ...doc,
    savedFilters: base.savedFilters,
    conditionalRules: base.conditionalRules,
  };
}

function computeInitialDerived(confirmed: SheetBundle): DerivedBase {
  const rec = recalculateDocument(confirmed);
  if (rec.ok) {
    return {
      doc: toSheetBundle(rec.value.doc, confirmed),
      result: rec.value.result,
      error: null,
    };
  }
  return {
    doc: confirmed,
    result: null,
    error: {
      code: rec.error.code,
      message: rec.error.message,
      ...(rec.error.rowIds !== undefined ? { details: rec.error.rowIds } : {}),
    },
  };
}

function rebasePending(confirmed: SheetBundle, pending: readonly PendingBatch[]): RebaseResult {
  const base = computeInitialDerived(confirmed);
  let currentDoc = base.doc;
  let currentResult = base.result;
  const surviving: PendingBatch[] = [];
  const droppedBatches: BatchRejectedEvent[] = [];

  for (const batch of pending) {
    const outcome = applyOpsAndRecalculate(currentDoc, batch.ops);
    if (outcome.ok) {
      currentDoc = toSheetBundle(outcome.value.doc, confirmed);
      currentResult = outcome.value.result;
      surviving.push(batch);
    } else {
      droppedBatches.push({
        clientBatchId: batch.clientBatchId,
        commandIds: batch.commandIds,
        error: outcome.error,
      });
    }
  }

  return {
    doc: currentDoc,
    result: currentResult,
    pending: surviving,
    droppedBatches,
    baseError: base.error,
  };
}

export function createSheetStore(options?: SheetStoreOptions) {
  const notify = options?.notify ?? defaultSyncNotifier;
  const listeners = new Set<SheetLifecycleHooks>();

  const emitDispatched = (event: DispatchedEvent): void => {
    for (const listener of listeners) {
      listener.onDispatched?.(event);
    }
  };
  const emitBatchRejected = (event: BatchRejectedEvent): void => {
    for (const listener of listeners) {
      listener.onBatchRejected?.(event);
    }
  };
  const emitConflictReset = (event: ConflictResetEvent): void => {
    for (const listener of listeners) {
      listener.onConflictReset?.(event);
    }
  };
  const emitRollbackAll = (event: RollbackAllEvent): void => {
    for (const listener of listeners) {
      listener.onRollbackAll?.(event);
    }
  };
  const emitSheetInit = (event: SheetInitEvent): void => {
    for (const listener of listeners) {
      listener.onSheetInit?.(event);
    }
  };

  let queue!: SyncQueue;

  const store = create<SheetStoreState>((set, get) => {
    const handleBatchSuccess = (clientBatchId: string, response: OpsResponse): void => {
      const { confirmed, pending } = get();
      if (!confirmed) {
        return;
      }
      const patched = applyPatch(confirmed, response.patch);
      const nextConfirmed: SheetBundle =
        patched.sheet.version === response.version
          ? patched
          : { ...patched, sheet: { ...patched.sheet, version: response.version } };
      const remaining = pending.filter((b) => b.clientBatchId !== clientBatchId);
      const rebased = rebasePending(nextConfirmed, remaining);

      set({
        confirmed: nextConfirmed,
        pending: rebased.pending,
        doc: rebased.doc,
        result: rebased.result,
        saveState:
          rebased.pending.length > 0 ? 'saving' : rebased.baseError !== null ? 'error' : 'idle',
        hasSavedSinceInit: true,
        lastSaveError: rebased.baseError !== null ? rebased.baseError.message : null,
      });

      for (const dropped of rebased.droppedBatches) {
        emitBatchRejected(dropped);
      }
    };

    const handleBatch422 = (clientBatchId: string, error: ApiClientError): void => {
      const { confirmed, pending } = get();
      if (!confirmed) {
        return;
      }
      const failedBatch = pending.find((b) => b.clientBatchId === clientBatchId);
      const remaining = pending.filter((b) => b.clientBatchId !== clientBatchId);
      const rebased = rebasePending(confirmed, remaining);

      set({
        pending: rebased.pending,
        doc: rebased.doc,
        result: rebased.result,
        saveState:
          rebased.pending.length > 0 ? 'saving' : rebased.baseError !== null ? 'error' : 'idle',
        lastSaveError: rebased.baseError !== null ? rebased.baseError.message : null,
      });

      if (failedBatch) {
        emitBatchRejected({
          clientBatchId: failedBatch.clientBatchId,
          commandIds: failedBatch.commandIds,
          error,
        });
      }
      for (const dropped of rebased.droppedBatches) {
        emitBatchRejected(dropped);
      }
    };

    const handleBatch409 = (freshBundle: SheetBundle): void => {
      const derived = computeInitialDerived(freshBundle);
      set({
        confirmed: freshBundle,
        pending: [],
        doc: derived.doc,
        result: derived.result,
        saveState: derived.error !== null ? 'error' : 'idle',
        lastSaveError: derived.error !== null ? derived.error.message : null,
      });
      emitConflictReset({ sheetId: freshBundle.sheet.id, bundle: freshBundle });
    };

    const handleRollbackAll = (reason: RollbackReason): void => {
      const { confirmed, pending } = get();
      if (!confirmed) {
        return;
      }
      const commandIds = pending.flatMap((batch) => batch.commandIds);
      const derived = computeInitialDerived(confirmed);
      set({
        pending: [],
        doc: derived.doc,
        result: derived.result,
        saveState: 'error',
        lastSaveError: formatRollbackError(reason),
      });
      emitRollbackAll({ sheetId: confirmed.sheet.id, commandIds, reason });
    };

    queue = new SyncQueue(
      {
        getState: () => {
          const s = get();
          return { confirmed: s.confirmed, pending: s.pending };
        },
        markBatchInFlight: (clientBatchId) => {
          set((s) => ({
            pending: s.pending.map((batch) =>
              batch.clientBatchId === clientBatchId ? { ...batch, inFlight: true } : batch,
            ),
          }));
        },
        handleBatchSuccess,
        handleBatch422,
        handleBatch409,
        handleRollbackAll,
        setSaveState: (saveState) => {
          set({ saveState });
        },
      },
      {
        ...(options?.api !== undefined ? { api: options.api } : {}),
        notify,
        ...(options?.retryDelaysMs !== undefined ? { retryDelaysMs: options.retryDelaysMs } : {}),
      },
    );

    return {
      confirmed: null,
      pending: [],
      doc: null,
      result: null,
      saveState: 'idle',
      hasSavedSinceInit: false,
      lastSaveError: null,

      initSheet: (bundle) => {
        const { confirmed, pending } = get();
        if (confirmed !== null && confirmed.sheet.id === bundle.sheet.id) {
          if (pending.length > 0 || bundle.sheet.version < confirmed.sheet.version) {
            return;
          }
          const derived = computeInitialDerived(bundle);
          set({
            confirmed: bundle,
            doc: derived.doc,
            result: derived.result,
            saveState: derived.error !== null ? 'error' : 'idle',
            lastSaveError: derived.error !== null ? derived.error.message : null,
          });
          if (derived.error !== null) {
            notify.error(derived.error.message);
          }
          return;
        }

        const previousSheetId = confirmed?.sheet.id ?? null;
        queue.cancel();
        const derived = computeInitialDerived(bundle);
        set({
          confirmed: bundle,
          pending: [],
          doc: derived.doc,
          result: derived.result,
          saveState: derived.error !== null ? 'error' : 'idle',
          hasSavedSinceInit: false,
          lastSaveError: derived.error !== null ? derived.error.message : null,
        });
        if (derived.error !== null) {
          notify.error(derived.error.message);
        }
        emitSheetInit({ sheetId: bundle.sheet.id, previousSheetId });
      },

      dispatch: (input) => {
        const { confirmed, doc, pending } = get();
        if (!confirmed || !doc) {
          return {
            ok: false,
            error: { code: 'NOT_FOUND', message: 'No sheet loaded.' },
          };
        }
        if (input.ops.length === 0) {
          return { ok: true, commandId: null };
        }
        const shouldNotifyError = input.notifyError !== false;
        if (input.ops.length > MAX_OPS_PER_BATCH) {
          const error: DomainError = {
            code: 'VALIDATION_ERROR',
            message: `Batch exceeds maximum of ${MAX_OPS_PER_BATCH} operations.`,
          };
          if (shouldNotifyError) {
            notify.error(error.message);
          }
          return { ok: false, error };
        }

        const outcome = applyOpsAndRecalculate(doc, input.ops);
        if (!outcome.ok) {
          if (shouldNotifyError) {
            notify.error(outcome.error.message);
          }
          return { ok: false, error: outcome.error };
        }

        const commandId = input.id ?? crypto.randomUUID();
        const label = input.label ?? 'Edit sheet';
        const recordUndo = input.recordUndo ?? true;
        const nextDoc = toSheetBundle(outcome.value.doc, confirmed);

        const last = pending[pending.length - 1];
        let nextPending: PendingBatch[];
        if (
          queue.isCoalescingOpen() &&
          last !== undefined &&
          !last.inFlight &&
          last.ops.length + input.ops.length <= MAX_OPS_PER_BATCH
        ) {
          nextPending = [
            ...pending.slice(0, -1),
            {
              ...last,
              ops: [...last.ops, ...input.ops],
              commandIds: [...last.commandIds, commandId],
            },
          ];
        } else {
          nextPending = [
            ...pending,
            {
              clientBatchId: crypto.randomUUID(),
              ops: [...input.ops],
              commandIds: [commandId],
              inFlight: false,
            },
          ];
        }

        set({
          doc: nextDoc,
          result: outcome.value.result,
          pending: nextPending,
          saveState: 'saving',
          lastSaveError: null,
        });

        emitDispatched({
          commandId,
          label,
          ops: input.ops,
          before: doc,
          after: nextDoc,
          recordUndo,
        });

        queue.openCoalescingAndScheduleFlush();
        return { ok: true, commandId };
      },

      updateSheetName: (sheetId, name) => {
        const { confirmed, doc } = get();
        if (!confirmed || confirmed.sheet.id !== sheetId) {
          return;
        }
        if (confirmed.sheet.name === name && doc?.sheet.name === name) {
          return;
        }
        set({
          confirmed: { ...confirmed, sheet: { ...confirmed.sheet, name } },
          doc: doc ? { ...doc, sheet: { ...doc.sheet, name } } : null,
        });
      },

      upsertSavedFilter: (filter) => {
        const { confirmed, doc } = get();
        if (!confirmed || confirmed.sheet.id !== filter.sheetId) {
          return;
        }
        const exists = confirmed.savedFilters.some((f) => f.id === filter.id);
        const nextFilters = (
          exists
            ? confirmed.savedFilters.map((f) => (f.id === filter.id ? filter : f))
            : [...confirmed.savedFilters, filter]
        ).sort(compareByPosition);
        set({
          confirmed: { ...confirmed, savedFilters: nextFilters },
          doc: doc ? { ...doc, savedFilters: nextFilters } : null,
        });
      },

      removeSavedFilter: (sheetId, filterId) => {
        const { confirmed, doc } = get();
        if (!confirmed || confirmed.sheet.id !== sheetId) {
          return;
        }
        const nextFilters = confirmed.savedFilters.filter((f) => f.id !== filterId);
        const clearConfirmedActive = confirmed.viewConfig.activeSavedFilterId === filterId;
        const nextConfirmed: SheetBundle = {
          ...confirmed,
          savedFilters: nextFilters,
          ...(clearConfirmedActive
            ? { viewConfig: { ...confirmed.viewConfig, activeSavedFilterId: null } }
            : {}),
        };
        const nextDoc: SheetBundle | null = doc
          ? {
              ...doc,
              savedFilters: nextFilters,
              ...(doc.viewConfig.activeSavedFilterId === filterId
                ? { viewConfig: { ...doc.viewConfig, activeSavedFilterId: null } }
                : {}),
            }
          : null;
        set({
          confirmed: nextConfirmed,
          doc: nextDoc,
        });
      },

      upsertConditionalRule: (rule) => {
        const { confirmed, doc } = get();
        if (!confirmed || confirmed.sheet.id !== rule.sheetId) {
          return;
        }
        const exists = confirmed.conditionalRules.some((r) => r.id === rule.id);
        const nextRules = (
          exists
            ? confirmed.conditionalRules.map((r) => (r.id === rule.id ? rule : r))
            : [...confirmed.conditionalRules, rule]
        ).sort(compareByPosition);
        set({
          confirmed: { ...confirmed, conditionalRules: nextRules },
          doc: doc ? { ...doc, conditionalRules: nextRules } : null,
        });
      },

      removeConditionalRule: (sheetId, ruleId) => {
        const { confirmed, doc } = get();
        if (!confirmed || confirmed.sheet.id !== sheetId) {
          return;
        }
        const nextRules = confirmed.conditionalRules.filter((r) => r.id !== ruleId);
        set({
          confirmed: { ...confirmed, conditionalRules: nextRules },
          doc: doc ? { ...doc, conditionalRules: nextRules } : null,
        });
      },

      setConditionalRules: (sheetId, rules) => {
        const { confirmed, doc } = get();
        if (!confirmed || confirmed.sheet.id !== sheetId) {
          return;
        }
        const nextRules = [...rules].sort(compareByPosition);
        set({
          confirmed: { ...confirmed, conditionalRules: nextRules },
          doc: doc ? { ...doc, conditionalRules: nextRules } : null,
        });
      },

      subscribeLifecycle: (hooks) => {
        listeners.add(hooks);
        return () => {
          listeners.delete(hooks);
        };
      },

      reset: () => {
        queue.cancel();
        set({
          confirmed: null,
          pending: [],
          doc: null,
          result: null,
          saveState: 'idle',
          hasSavedSinceInit: false,
          lastSaveError: null,
        });
      },
    };
  });

  return store;
}

export const useSheetStore = createSheetStore();

export type { PendingBatch, RollbackReason, SaveState, SyncApiClient, SyncNotifier };
