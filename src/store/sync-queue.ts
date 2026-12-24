import { toast } from 'sonner';
import {
  getSheetBundleApi,
  isApiClientError,
  postSheetOpsApi,
  type ApiClientError,
} from '@/lib/api/client';
import type { OpsRequest, OpsResponse, SheetOp } from '@/lib/sheet/ops';
import type { Id, SheetBundle } from '@/lib/sheet/types';

export type SaveState = 'idle' | 'saving' | 'error';

export type RollbackReason = 'network_or_server' | 'conflict_refetch_failed';

export interface PendingBatch {
  clientBatchId: string;
  ops: SheetOp[];
  commandIds: string[];
  inFlight: boolean;
}

export interface SyncNotifier {
  error: (message: string) => void;
  warning: (message: string) => void;
}

export interface SyncApiClient {
  postOps: (sheetId: Id, body: OpsRequest, signal?: AbortSignal) => Promise<OpsResponse>;
  getBundle: (sheetId: Id, signal?: AbortSignal) => Promise<SheetBundle>;
}

export interface SyncQueueHost {
  getState: () => { confirmed: SheetBundle | null; pending: readonly PendingBatch[] };
  markBatchInFlight: (clientBatchId: string) => void;
  handleBatchSuccess: (clientBatchId: string, response: OpsResponse) => void;
  handleBatch422: (clientBatchId: string, error: ApiClientError) => void;
  handleBatch409: (bundle: SheetBundle) => void;
  handleRollbackAll: (reason: RollbackReason) => void;
  setSaveState: (saveState: SaveState) => void;
}

export interface SyncQueueOptions {
  api?: SyncApiClient;
  notify?: SyncNotifier;
  retryDelaysMs?: readonly number[];
}

export const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000] as const;

const defaultApiClient: SyncApiClient = {
  postOps: postSheetOpsApi,
  getBundle: getSheetBundleApi,
};

export const defaultSyncNotifier: SyncNotifier = {
  error: (message) => {
    toast.error(message);
  },
  warning: (message) => {
    toast.warning(message);
  },
};

function isAbortError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') {
    return true;
  }
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name: unknown }).name === 'AbortError'
  );
}

export class SyncQueue {
  private readonly host: SyncQueueHost;
  private readonly api: SyncApiClient;
  private readonly notify: SyncNotifier;
  private readonly retryDelaysMs: readonly number[];

  private generation = 0;
  private processing = false;
  private coalescingOpen = false;
  private scheduledGeneration: number | null = null;
  private activeController: AbortController | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(host: SyncQueueHost, options?: SyncQueueOptions) {
    this.host = host;
    this.api = options?.api ?? defaultApiClient;
    this.notify = options?.notify ?? defaultSyncNotifier;
    this.retryDelaysMs = options?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  }

  isCoalescingOpen(): boolean {
    return this.coalescingOpen;
  }

  openCoalescingAndScheduleFlush(): void {
    this.coalescingOpen = true;
    const gen = this.generation;
    if (this.scheduledGeneration === gen) {
      return;
    }
    this.scheduledGeneration = gen;
    queueMicrotask(() => {
      if (this.scheduledGeneration === gen) {
        this.scheduledGeneration = null;
      }
      if (gen !== this.generation) {
        return;
      }
      this.coalescingOpen = false;
      void this.flush();
    });
  }

  cancel(): void {
    this.generation += 1;
    this.coalescingOpen = false;
    this.scheduledGeneration = null;
    this.processing = false;
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.activeController !== null) {
      const controller = this.activeController;
      this.activeController = null;
      controller.abort();
    }
  }

  async flush(): Promise<void> {
    if (this.processing || this.retryTimer !== null) {
      return;
    }
    const { confirmed, pending } = this.host.getState();
    const batch = pending[0];
    if (!confirmed || !batch) {
      return;
    }

    const gen = this.generation;
    this.processing = true;
    this.host.markBatchInFlight(batch.clientBatchId);
    this.host.setSaveState('saving');
    await this.sendAttempt(gen, confirmed.sheet.id, confirmed.sheet.version, batch, 0);
  }

  private async sendAttempt(
    gen: number,
    sheetId: Id,
    baseVersion: number,
    batch: PendingBatch,
    attempt: number,
  ): Promise<void> {
    const controller = new AbortController();
    this.activeController = controller;

    try {
      const response = await this.api.postOps(
        sheetId,
        {
          baseVersion,
          clientBatchId: batch.clientBatchId,
          ops: batch.ops,
        },
        controller.signal,
      );

      if (this.activeController === controller) {
        this.activeController = null;
      }
      if (gen !== this.generation) {
        return;
      }

      this.processing = false;
      this.host.handleBatchSuccess(batch.clientBatchId, response);
      const seenWarnings = new Set<string>();
      for (const warning of response.warnings) {
        const key = `${warning.code}\0${warning.message}`;
        if (seenWarnings.has(key)) {
          continue;
        }
        seenWarnings.add(key);
        this.notify.warning(warning.message);
      }

      if (!this.coalescingOpen && this.host.getState().pending.length > 0) {
        void this.flush();
      }
    } catch (err) {
      if (this.activeController === controller) {
        this.activeController = null;
      }
      if (gen !== this.generation || isAbortError(err)) {
        return;
      }

      if (isApiClientError(err) && err.status === 409 && err.code === 'VERSION_CONFLICT') {
        await this.handleConflict(gen, sheetId);
        return;
      }

      if (isApiClientError(err) && err.status >= 400 && err.status < 500) {
        this.processing = false;
        this.host.handleBatch422(batch.clientBatchId, err);
        this.notify.error(err.message);
        if (!this.coalescingOpen && this.host.getState().pending.length > 0) {
          void this.flush();
        }
        return;
      }

      const delay = this.retryDelaysMs[attempt];
      if (delay !== undefined) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = null;
          if (gen !== this.generation) {
            return;
          }
          void this.sendAttempt(gen, sheetId, baseVersion, batch, attempt + 1);
        }, delay);
        return;
      }

      this.processing = false;
      this.host.handleRollbackAll('network_or_server');
      this.notify.error('Could not save changes. Reverted to the last saved version.');
    }
  }

  private async handleConflict(gen: number, sheetId: Id): Promise<void> {
    const refetchController = new AbortController();
    this.activeController = refetchController;

    try {
      const fresh = await this.api.getBundle(sheetId, refetchController.signal);
      if (this.activeController === refetchController) {
        this.activeController = null;
      }
      if (gen !== this.generation) {
        return;
      }
      this.processing = false;
      this.host.handleBatch409(fresh);
      this.notify.error('Sheet was updated elsewhere. Reloaded the latest version.');
    } catch (refetchErr) {
      if (this.activeController === refetchController) {
        this.activeController = null;
      }
      if (gen !== this.generation || isAbortError(refetchErr)) {
        return;
      }
      this.processing = false;
      this.host.handleRollbackAll('conflict_refetch_failed');
      this.notify.error(
        'Sheet changed elsewhere and could not be reloaded. Reverted unsaved changes.',
      );
    }
  }
}
