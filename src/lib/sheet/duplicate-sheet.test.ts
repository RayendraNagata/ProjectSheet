import { describe, expect, it } from 'vitest';
import { addDays, buildTree } from '@/engine';
import { buildDemoProjectBundle } from '@/lib/templates/demo-project';
import { buildDuplicatedSheetBundle } from './duplicate-sheet';
import { toEngineInput } from './engine-adapter';
import type { Column, Id, SheetBundle } from './types';

function collectAllIds(bundle: SheetBundle): Set<Id> {
  const ids = new Set<Id>();
  ids.add(bundle.sheet.id);
  for (const col of bundle.columns) {
    ids.add(col.id);
    if (col.type === 'SINGLE_SELECT' || col.type === 'MULTI_SELECT') {
      for (const opt of col.config.options) {
        ids.add(opt.id);
      }
    }
  }
  for (const row of bundle.rows) {
    ids.add(row.id);
    for (const link of row.links) {
      ids.add(link.id);
    }
  }
  for (const dep of bundle.dependencies) {
    ids.add(dep.id);
  }
  for (const filter of bundle.savedFilters) {
    ids.add(filter.id);
  }
  for (const rule of bundle.conditionalRules) {
    ids.add(rule.id);
  }
  return ids;
}

function makeDemo(): SheetBundle {
  return buildDemoProjectBundle({
    workspaceId: 'ws-1',
    folderId: 'folder-1',
    position: 'a0',
    referenceDate: '2026-12-24',
    now: 1_700_000_000_000,
  });
}

describe('buildDuplicatedSheetBundle', () => {
  it('assigns completely fresh UUIDs and remaps every reference when copying verbatim', () => {
    const source = makeDemo();
    const withActiveFilter: SheetBundle = {
      ...source,
      sheet: { ...source.sheet, version: 7 },
      viewConfig: { ...source.viewConfig, activeSavedFilterId: source.savedFilters[0]!.id },
    };

    const res = buildDuplicatedSheetBundle(withActiveFilter, {
      name: 'Copy of Demo',
      folderId: 'folder-2',
      includeRows: true,
      newStartDate: null,
      position: 'a1',
      now: 1_700_000_500_000,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const dup = res.value;

    const sourceIds = collectAllIds(withActiveFilter);
    const dupIds = collectAllIds(dup);
    for (const id of dupIds) {
      expect(sourceIds.has(id)).toBe(false);
    }

    expect(dup.sheet.name).toBe('Copy of Demo');
    expect(dup.sheet.folderId).toBe('folder-2');
    expect(dup.sheet.position).toBe('a1');
    expect(dup.sheet.version).toBe(0);
    expect(dup.rows).toHaveLength(withActiveFilter.rows.length);
    expect(dup.dependencies).toHaveLength(withActiveFilter.dependencies.length);
    expect(dup.savedFilters).toHaveLength(1);
    expect(dup.conditionalRules).toHaveLength(1);
    expect(dup.viewConfig.activeSavedFilterId).toBe(dup.savedFilters[0]!.id);

    // Filter condition and conditional rule reference remapped column & option IDs
    const dupStatusCol = dup.columns.find((c) => c.name === 'Status')!;
    const dupPriorityCol = dup.columns.find((c) => c.name === 'Priority')!;
    expect(dup.savedFilters[0]!.definition.conditions[0]!.columnId).toBe(dupStatusCol.id);
    expect(dup.conditionalRules[0]!.condition.columnId).toBe(dupPriorityCol.id);
    if (dupStatusCol.type === 'SINGLE_SELECT') {
      const optIds = new Set(dupStatusCol.config.options.map((o) => o.id));
      for (const id of dup.savedFilters[0]!.definition.conditions[0]!.value as string[]) {
        expect(optIds.has(id)).toBe(true);
      }
    }
    if (dupPriorityCol.type === 'SINGLE_SELECT') {
      const optIds = new Set(dupPriorityCol.config.options.map((o) => o.id));
      for (const id of dup.conditionalRules[0]!.condition.value as string[]) {
        expect(optIds.has(id)).toBe(true);
      }
    }
  });

  it('creates 0 rows and 0 dependencies when includeRows is false while preserving structure', () => {
    const source = makeDemo();
    const res = buildDuplicatedSheetBundle(source, {
      name: 'Empty Copy',
      folderId: null,
      includeRows: false,
      newStartDate: '2027-03-01', // ignored when includeRows is false
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.rows).toEqual([]);
    expect(res.value.dependencies).toEqual([]);
    expect(res.value.columns).toHaveLength(source.columns.length);
    expect(res.value.savedFilters).toHaveLength(source.savedFilters.length);
    expect(res.value.conditionalRules).toHaveLength(source.conditionalRules.length);
    expect(res.value.viewConfig.startDateColId).not.toBeNull();
    expect(res.value.viewConfig.endDateColId).not.toBeNull();
  });

  it('AC-SH-02: shifts demo plan to a Monday start, preserving leaf durations, dependencies, and recomputing rollups', () => {
    const source = makeDemo();
    const targetMonday = '2027-03-01';

    const res = buildDuplicatedSheetBundle(source, {
      name: 'Demo 2027',
      folderId: source.sheet.folderId,
      includeRows: true,
      newStartDate: targetMonday,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const dup = res.value;

    const srcTree = buildTree(toEngineInput(source).rows);
    const dupTree = buildTree(toEngineInput(dup).rows);
    expect(srcTree.ok && dupTree.ok).toBe(true);
    if (!srcTree.ok || !dupTree.ok) return;

    const srcStartColId = source.viewConfig.startDateColId!;
    const srcDurColId = source.viewConfig.durationColId!;
    const dupStartColId = dup.viewConfig.startDateColId!;
    const dupEndColId = dup.viewConfig.endDateColId!;
    const dupDurColId = dup.viewConfig.durationColId!;

    const srcLeafStarts = source.rows
      .filter((r) => (srcTree.value.children.get(r.id)?.length ?? 0) === 0)
      .map((r) => r.cells[srcStartColId])
      .filter((v): v is string => typeof v === 'string')
      .sort();
    const dupLeafStarts = dup.rows
      .filter((r) => (dupTree.value.children.get(r.id)?.length ?? 0) === 0)
      .map((r) => r.cells[dupStartColId])
      .filter((v): v is string => typeof v === 'string')
      .sort();

    expect(dupLeafStarts[0]).toBe(targetMonday);
    expect(srcLeafStarts.length).toBe(dupLeafStarts.length);

    // Every leaf duration (including 3 milestones = 0) matches in pre-order
    const srcLeafDurs = srcTree.value.order
      .filter((id) => (srcTree.value.children.get(id)?.length ?? 0) === 0)
      .map((id) => source.rows.find((r) => r.id === id)!.cells[srcDurColId]);
    const dupLeafDurs = dupTree.value.order
      .filter((id) => (dupTree.value.children.get(id)?.length ?? 0) === 0)
      .map((id) => dup.rows.find((r) => r.id === id)!.cells[dupDurColId]);
    expect(dupLeafDurs).toEqual(srcLeafDurs);
    expect(dupLeafDurs.filter((d) => d === 0)).toHaveLength(3);

    expect(dup.dependencies).toHaveLength(source.dependencies.length);

    // Parent rollups match children's MIN/MAX
    const dupRowById = new Map(dup.rows.map((r) => [r.id, r]));
    for (const row of dup.rows) {
      const children = dupTree.value.children.get(row.id) ?? [];
      if (children.length === 0) continue;
      const childStarts = children
        .map((id) => dupRowById.get(id)!.cells[dupStartColId])
        .filter((v): v is string => typeof v === 'string')
        .sort();
      const childEnds = children
        .map((id) => dupRowById.get(id)!.cells[dupEndColId])
        .filter((v): v is string => typeof v === 'string')
        .sort();
      expect(row.cells[dupStartColId]).toBe(childStarts[0]);
      expect(row.cells[dupEndColId]).toBe(childEnds[childEnds.length - 1]);
    }
  });

  it('shifts other DATE columns by the exact same calendar offset and rejects out-of-range dates', () => {
    const source = makeDemo();
    const extraDateCol: Column = {
      id: 'extra-date-col',
      sheetId: source.sheet.id,
      name: 'Deadline',
      type: 'DATE',
      config: {},
      position: 'zz',
      width: 120,
      hidden: false,
      createdAt: 0,
      updatedAt: 0,
    };
    const withExtraDate: SheetBundle = {
      ...source,
      columns: [...source.columns, extraDateCol],
      rows: source.rows.map((row, idx) =>
        idx === 0 || idx === 1
          ? { ...row, cells: { ...row.cells, 'extra-date-col': '2027-01-15' } }
          : row,
      ),
    };

    const srcTree = buildTree(toEngineInput(withExtraDate).rows);
    if (!srcTree.ok) throw new Error('tree failed');
    const srcEarliestStart = withExtraDate.rows
      .filter((r) => (srcTree.value.children.get(r.id)?.length ?? 0) === 0)
      .map((r) => r.cells[withExtraDate.viewConfig.startDateColId!])
      .filter((v): v is string => typeof v === 'string')
      .sort()[0]!;

    const targetMonday = '2027-03-01';
    const dayDiff = Math.round(
      (Date.parse(`${targetMonday}T00:00:00Z`) - Date.parse(`${srcEarliestStart}T00:00:00Z`)) /
        86_400_000,
    );

    const okRes = buildDuplicatedSheetBundle(withExtraDate, {
      name: 'Extra Date Shift',
      folderId: null,
      includeRows: true,
      newStartDate: targetMonday,
    });
    expect(okRes.ok).toBe(true);
    if (!okRes.ok) return;

    const dupExtraColId = okRes.value.columns.find((c) => c.name === 'Deadline')!.id;
    const expectedExtra = addDays('2027-01-15', dayDiff);
    const shiftedExtras = okRes.value.rows
      .map((r) => r.cells[dupExtraColId])
      .filter((v): v is string => typeof v === 'string');
    expect(shiftedExtras).toEqual([expectedExtra, expectedExtra]);

    // Pushing dates past 2199 returns INVALID_DATE
    const overflowRes = buildDuplicatedSheetBundle(withExtraDate, {
      name: 'Overflow',
      folderId: null,
      includeRows: true,
      newStartDate: '2199-12-20',
    });
    expect(overflowRes).toMatchObject({ ok: false, error: { code: 'INVALID_DATE' } });
  });
});
