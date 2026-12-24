import { isValidIsoDate, toDayNum, type EngineResult } from '@/engine';
import { isValidPercentColumn } from './column-mapping';
import type { ColumnMapping, Id, IsoDate, Row, SheetDocument } from './types';

export type RowAlert = 'OVERDUE' | 'DUE_SOON' | 'COMPLETE';

export const ROW_ALERT_LABELS: Readonly<Record<RowAlert, string>> = {
  OVERDUE: 'Overdue',
  DUE_SOON: 'Due soon',
  COMPLETE: 'Complete',
};

export const EMPTY_ROW_ALERTS: ReadonlyMap<Id, RowAlert> = new Map();

export function hasAlertEndDateMapping(
  doc: Pick<SheetDocument, 'columns' | 'viewConfig'>,
): boolean {
  const endDateColId = doc.viewConfig.endDateColId;
  if (endDateColId === null) {
    return false;
  }
  return doc.columns.find((col) => col.id === endDateColId)?.type === 'DATE';
}

function readFiniteNumber(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

export function getRowAlert(
  row: Row,
  result: EngineResult | null,
  mapping: ColumnMapping,
  today: IsoDate,
  dueSoonDays: number,
  doneOptionIdSet?: ReadonlySet<Id>,
): RowAlert | null {
  if (mapping.endDateColId === null || !isValidIsoDate(today)) {
    return null;
  }

  const computed = result?.rows.get(row.id);

  // Treat EngineResult fields as authoritative when present so an explicit null never falls back to stale cells.
  const rawEnd = computed !== undefined ? computed.end : row.cells[mapping.endDateColId];
  const end: IsoDate | null = typeof rawEnd === 'string' && isValidIsoDate(rawEnd) ? rawEnd : null;

  const percentComplete =
    mapping.percentCompleteColId === null
      ? null
      : computed !== undefined
        ? readFiniteNumber(computed.percentComplete)
        : readFiniteNumber(row.cells[mapping.percentCompleteColId]);

  const doneSet = doneOptionIdSet ?? new Set(mapping.doneOptionIds);
  let isDoneStatus = false;
  if (doneSet.size > 0) {
    if (mapping.statusColId !== null) {
      const statusVal =
        computed !== undefined ? computed.statusOptionId : row.cells[mapping.statusColId];
      if (typeof statusVal === 'string' && doneSet.has(statusVal)) {
        isDoneStatus = true;
      }
    }
    if (
      !isDoneStatus &&
      mapping.kanbanGroupByColId !== null &&
      mapping.kanbanGroupByColId !== mapping.statusColId
    ) {
      const kanbanVal = row.cells[mapping.kanbanGroupByColId];
      if (typeof kanbanVal === 'string' && doneSet.has(kanbanVal)) {
        isDoneStatus = true;
      }
    }
  }

  if ((percentComplete !== null && percentComplete >= 100) || isDoneStatus) {
    return 'COMPLETE';
  }

  if (end === null) {
    return null;
  }

  const todayDay = toDayNum(today);
  const endDay = toDayNum(end);
  const safeDueSoonDays = Number.isFinite(dueSoonDays) ? Math.max(0, Math.trunc(dueSoonDays)) : 0;

  if (endDay < todayDay) {
    return 'OVERDUE';
  }
  if (endDay <= todayDay + safeDueSoonDays) {
    return 'DUE_SOON';
  }
  return null;
}

export function computeRowAlertsByRowId(
  doc: Pick<SheetDocument, 'sheet' | 'viewConfig' | 'columns' | 'rows'>,
  result: EngineResult | null,
  today: IsoDate,
): ReadonlyMap<Id, RowAlert> {
  if (!doc.viewConfig.showAlerts || !hasAlertEndDateMapping(doc) || !isValidIsoDate(today)) {
    return EMPTY_ROW_ALERTS;
  }

  const columnsById = new Map(doc.columns.map((col) => [col.id, col]));
  const vc = doc.viewConfig;

  const effectiveMapping: ColumnMapping = {
    primaryColId: vc.primaryColId,
    startDateColId: vc.startDateColId,
    endDateColId: vc.endDateColId,
    durationColId: vc.durationColId,
    percentCompleteColId:
      vc.percentCompleteColId !== null &&
      isValidPercentColumn(columnsById.get(vc.percentCompleteColId))
        ? vc.percentCompleteColId
        : null,
    predecessorColId: vc.predecessorColId,
    statusColId:
      vc.statusColId !== null && columnsById.get(vc.statusColId)?.type === 'SINGLE_SELECT'
        ? vc.statusColId
        : null,
    kanbanGroupByColId:
      vc.kanbanGroupByColId !== null &&
      columnsById.get(vc.kanbanGroupByColId)?.type === 'SINGLE_SELECT'
        ? vc.kanbanGroupByColId
        : null,
    doneOptionIds: vc.doneOptionIds,
    statusNotStartedOptionId: vc.statusNotStartedOptionId,
    statusInProgressOptionId: vc.statusInProgressOptionId,
    statusDoneOptionId: vc.statusDoneOptionId,
  };

  const doneOptionIdSet = new Set(effectiveMapping.doneOptionIds);
  const alerts = new Map<Id, RowAlert>();

  for (const row of doc.rows) {
    const alert = getRowAlert(
      row,
      result,
      effectiveMapping,
      today,
      doc.sheet.dueSoonDays,
      doneOptionIdSet,
    );
    if (alert !== null) {
      alerts.set(row.id, alert);
    }
  }

  return alerts.size === 0 ? EMPTY_ROW_ALERTS : alerts;
}
