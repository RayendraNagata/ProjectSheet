import { create } from 'zustand';
import { buildInverse } from '@/lib/sheet/inverse-ops';
import type { SheetOp } from '@/lib/sheet/ops';
import type { ViewConfig, ViewState } from '@/lib/sheet/types';
import { useSheetStore, type DispatchResult } from './sheet-store';

export const UNDO_STACK_CAP = 100;

export interface Command {
  id: string;
  label: string;
  ops: SheetOp[];
  inverse: SheetOp[];
}

export function canUndoCommand(
  past: readonly Pick<Command, 'id'>[],
  commandId: string | null,
): boolean {
  return commandId !== null && past.length > 0 && past[past.length - 1]!.id === commandId;
}

export interface UndoStoreState {
  past: Command[];
  future: Command[];
  undo: () => DispatchResult | null;
  redo: () => DispatchResult | null;
  clear: () => void;
  dispose: () => void;
}

const VIEW_STATE_KEY_MAP: Record<keyof ViewState, true> = {
  activeView: true,
  ganttZoom: true,
  showCriticalPath: true,
  showAlerts: true,
  kanbanAutoCompleteOnDone: true,
  kanbanHideParentRows: true,
  gridPaneWidth: true,
  activeSavedFilterId: true,
};

export function extractUndoableOps(ops: readonly SheetOp[]): SheetOp[] {
  const undoable: SheetOp[] = [];

  for (const op of ops) {
    if (op.type !== 'viewConfig.update') {
      undoable.push(op);
      continue;
    }

    const mappingPatch: Partial<Omit<ViewConfig, 'sheetId' | 'updatedAt'>> = {};
    const target = mappingPatch as Record<string, unknown>;
    let hasMappingKey = false;

    for (const [key, value] of Object.entries(op.patch)) {
      if (value !== undefined && !(key in VIEW_STATE_KEY_MAP)) {
        target[key] = value;
        hasMappingKey = true;
      }
    }

    if (hasMappingKey) {
      undoable.push({ type: 'viewConfig.update', patch: mappingPatch });
    }
  }

  return undoable;
}

export function createUndoStore(
  sheetStore: Pick<typeof useSheetStore, 'getState'> = useSheetStore,
) {
  let unsubscribe: (() => void) | null = null;

  const store = create<UndoStoreState>((set, get) => ({
    past: [],
    future: [],

    undo: () => {
      const { past } = get();
      if (past.length === 0) {
        return null;
      }
      const command = past[past.length - 1]!;
      const result = sheetStore.getState().dispatch({
        ops: command.inverse,
        label: `Undo: ${command.label}`,
        recordUndo: false,
      });
      if (!result.ok) {
        return result;
      }
      set((state) => ({
        past: state.past.slice(0, -1),
        future: [...state.future, command].slice(-UNDO_STACK_CAP),
      }));
      return result;
    },

    redo: () => {
      const { future } = get();
      if (future.length === 0) {
        return null;
      }
      const command = future[future.length - 1]!;
      const result = sheetStore.getState().dispatch({
        ops: command.ops,
        label: `Redo: ${command.label}`,
        recordUndo: false,
      });
      if (!result.ok) {
        return result;
      }
      set((state) => ({
        past: [...state.past, command].slice(-UNDO_STACK_CAP),
        future: state.future.slice(0, -1),
      }));
      return result;
    },

    clear: () => {
      set((state) => (state.past.length === 0 && state.future.length === 0 ? state : { past: [], future: [] }));
    },

    dispose: () => {
      unsubscribe?.();
      unsubscribe = null;
      set((state) => (state.past.length === 0 && state.future.length === 0 ? state : { past: [], future: [] }));
    },
  }));

  const clearIfNonEmpty = (): void => {
    store.getState().clear();
  };

  unsubscribe = sheetStore.getState().subscribeLifecycle({
    onDispatched: (event) => {
      if (!event.recordUndo) {
        return;
      }
      const undoableOps = extractUndoableOps(event.ops);
      if (undoableOps.length === 0) {
        return;
      }
      const inverse = buildInverse(event.before, event.after, undoableOps);
      if (inverse.length === 0) {
        return;
      }
      const command: Command = {
        id: event.commandId,
        label: event.label,
        ops: undoableOps,
        inverse,
      };
      store.setState((state) => ({
        past: [...state.past, command].slice(-UNDO_STACK_CAP),
        future: [],
      }));
    },

    onBatchRejected: (event) => {
      if (event.commandIds.length === 0) {
        return;
      }
      const rejected = new Set(event.commandIds);
      store.setState((state) => {
        const nextPast = state.past.filter((cmd) => !rejected.has(cmd.id));
        const nextFuture = state.future.filter((cmd) => !rejected.has(cmd.id));
        if (nextPast.length === state.past.length && nextFuture.length === state.future.length) {
          return state;
        }
        return { past: nextPast, future: nextFuture };
      });
    },

    onConflictReset: clearIfNonEmpty,
    onRollbackAll: clearIfNonEmpty,
    onSheetInit: clearIfNonEmpty,
  });

  return store;
}

export const useUndoStore = createUndoStore(useSheetStore);
