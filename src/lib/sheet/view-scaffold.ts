import { needsRebalance, nKeysBetween, rebalance } from '@/lib/fractional-index';
import {
  getOrderedNonPrimaryColumns,
  instantiateSelectOptionPreset,
  pickUniqueColumnName,
} from './column-ops';
import type { OpsOutcome, SheetOp } from './ops';
import { getViewGatingState } from './sheet-settings-ops';
import type { Column, Id, SheetDocument, ViewConfig } from './types';

export type ScaffoldableView = 'GANTT' | 'KANBAN';

export type ViewScaffoldPlan =
  | { needed: false }
  | {
      needed: true;
      activeView: ScaffoldableView;
      hasEligibleExistingColumns: boolean;
      plannedColumnNames: string[];
      ctaLabel: string;
    };

export interface ScaffoldViewColumnsResult {
  ops: SheetOp[];
  createdColumnIds: Id[];
  label: string;
}

export interface ScaffoldViewColumnsOptions {
  createId?: () => Id;
}

const DATE_COLUMN_WIDTH = 120;
const STATUS_COLUMN_WIDTH = 140;

function computeEndPositions(
  doc: SheetDocument,
  count: number,
): { rebalanceOps: SheetOp[]; positions: string[] } {
  const primaryCol = doc.columns.find((col) => col.id === doc.viewConfig.primaryColId);
  const allNonPrimary = getOrderedNonPrimaryColumns(doc.columns, doc.viewConfig.primaryColId);
  const lastExisting = allNonPrimary[allNonPrimary.length - 1];
  const anchor = lastExisting?.position ?? primaryCol?.position ?? null;

  if (anchor !== null && needsRebalance(anchor)) {
    const keys = rebalance(allNonPrimary.length + count);
    const rebalanceOps: SheetOp[] = [];
    for (let i = 0; i < allNonPrimary.length; i++) {
      const col = allNonPrimary[i]!;
      const key = keys[i]!;
      if (col.position !== key) {
        rebalanceOps.push({ type: 'column.update', columnId: col.id, patch: { position: key } });
      }
    }
    return { rebalanceOps, positions: keys.slice(allNonPrimary.length) };
  }

  return { rebalanceOps: [], positions: nKeysBetween(anchor, null, count) };
}

function getPlannedNamesForMissingSlots(
  doc: SheetDocument,
  activeView: ScaffoldableView,
): { names: string[]; missingStart: boolean; missingEnd: boolean } {
  const existingCols: Column[] = [...doc.columns];
  const names: string[] = [];

  if (activeView === 'GANTT') {
    const missingStart = doc.viewConfig.startDateColId === null;
    const missingEnd = doc.viewConfig.endDateColId === null;
    if (missingStart) {
      const startName = pickUniqueColumnName('Start Date', existingCols);
      names.push(startName);
      existingCols.push({
        id: '__planned_start__',
        sheetId: doc.sheet.id,
        name: startName,
        type: 'DATE',
        config: {},
        position: '',
        width: DATE_COLUMN_WIDTH,
        hidden: false,
        createdAt: 0,
        updatedAt: 0,
      });
    }
    if (missingEnd) {
      const endName = pickUniqueColumnName('End Date', existingCols);
      names.push(endName);
    }
    return { names, missingStart, missingEnd };
  }

  const statusName = pickUniqueColumnName('Status', existingCols);
  names.push(statusName);
  return { names, missingStart: false, missingEnd: false };
}

function hasEligibleColumnsForView(doc: SheetDocument, activeView: ScaffoldableView): boolean {
  if (activeView === 'GANTT') {
    const { startDateColId, endDateColId } = doc.viewConfig;
    const missingCount = (startDateColId === null ? 1 : 0) + (endDateColId === null ? 1 : 0);
    if (missingCount === 0) {
      return true;
    }
    const availableDates = doc.columns.filter(
      (col) => col.type === 'DATE' && col.id !== startDateColId && col.id !== endDateColId,
    );
    return availableDates.length >= missingCount;
  }

  return doc.columns.some((col) => col.type === 'SINGLE_SELECT');
}

function formatCtaLabel(activeView: ScaffoldableView, names: readonly string[]): string {
  if (activeView === 'KANBAN') {
    return `Create & map ${names[0] ?? 'Status'} column`;
  }
  if (names.length === 2) {
    return `Create & map ${names[0]} & ${names[1]}`;
  }
  return `Create & map ${names[0] ?? 'Date'} column`;
}

export function getViewScaffoldPlan(
  doc: SheetDocument,
  activeView: ScaffoldableView,
): ViewScaffoldPlan {
  const gating = getViewGatingState({
    ...doc,
    viewConfig: { ...doc.viewConfig, activeView },
  });
  if (!gating.gated) {
    return { needed: false };
  }

  const { names } = getPlannedNamesForMissingSlots(doc, activeView);
  return {
    needed: true,
    activeView,
    hasEligibleExistingColumns: hasEligibleColumnsForView(doc, activeView),
    plannedColumnNames: names,
    ctaLabel: formatCtaLabel(activeView, names),
  };
}

export function buildScaffoldViewColumnsOps(
  doc: SheetDocument,
  activeView: ScaffoldableView,
  options?: ScaffoldViewColumnsOptions,
): OpsOutcome<ScaffoldViewColumnsResult> {
  const gating = getViewGatingState({
    ...doc,
    viewConfig: { ...doc.viewConfig, activeView },
  });
  if (!gating.gated) {
    return { ok: true, value: { ops: [], createdColumnIds: [], label: '' } };
  }

  const createId = options?.createId ?? (() => crypto.randomUUID());
  const { names, missingStart, missingEnd } = getPlannedNamesForMissingSlots(doc, activeView);
  const { rebalanceOps, positions } = computeEndPositions(doc, names.length);

  const insertOps: SheetOp[] = [];
  const createdColumnIds: Id[] = [];
  const viewConfigPatch: Partial<Omit<ViewConfig, 'sheetId' | 'updatedAt'>> = {};

  if (activeView === 'GANTT') {
    let idx = 0;
    if (missingStart) {
      const id = createId();
      createdColumnIds.push(id);
      viewConfigPatch.startDateColId = id;
      insertOps.push({
        type: 'column.insert',
        column: {
          id,
          name: names[idx]!,
          type: 'DATE',
          config: {},
          position: positions[idx]!,
          width: DATE_COLUMN_WIDTH,
          hidden: false,
        },
      });
      idx += 1;
    }
    if (missingEnd) {
      const id = createId();
      createdColumnIds.push(id);
      viewConfigPatch.endDateColId = id;
      insertOps.push({
        type: 'column.insert',
        column: {
          id,
          name: names[idx]!,
          type: 'DATE',
          config: {},
          position: positions[idx]!,
          width: DATE_COLUMN_WIDTH,
          hidden: false,
        },
      });
    }
  } else {
    const id = createId();
    const statusOptions = instantiateSelectOptionPreset('status', createId);
    const doneOption = statusOptions.find((opt) => opt.label === 'Done');
    createdColumnIds.push(id);
    viewConfigPatch.kanbanGroupByColId = id;
    // Only bind statusColId and doneOptionIds when statusColId is unmapped so we never
    // attach an option ID from the new Kanban column to a different existing status column.
    if (doc.viewConfig.statusColId === null) {
      viewConfigPatch.statusColId = id;
      if (doneOption) {
        viewConfigPatch.doneOptionIds = [doneOption.id];
      }
    }
    insertOps.push({
      type: 'column.insert',
      column: {
        id,
        name: names[0]!,
        type: 'SINGLE_SELECT',
        config: { options: statusOptions },
        position: positions[0]!,
        width: STATUS_COLUMN_WIDTH,
        hidden: false,
      },
    });
  }

  return {
    ok: true,
    value: {
      ops: [...rebalanceOps, ...insertOps, { type: 'viewConfig.update', patch: viewConfigPatch }],
      createdColumnIds,
      label: formatCtaLabel(activeView, names),
    },
  };
}
