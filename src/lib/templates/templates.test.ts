import { describe, expect, it } from 'vitest';
import { toDayNum } from '@/engine';
import { validateColumnMapping } from '@/lib/sheet/column-mapping';
import { recalculateDocument } from '@/lib/sheet/engine-adapter';
import {
  buildDemoProjectBundle,
  buildDemoTaskTrackerBundle,
  buildDemoTeamBoardBundle,
  dueSoonWorkingDate,
  mondayOfWeek,
} from './demo-project';
import { TEMPLATE_IDS, TEMPLATES, instantiateTemplate } from './index';

const FIXED_NOW = 1_799_000_000_000;

function seqId(prefix = 'id'): () => string {
  let i = 0;
  return () => `${prefix}-${++i}`;
}

describe('sheet templates (PRD §5.2)', () => {
  it('exposes all 4 documented templates with valid column mappings', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual([...TEMPLATE_IDS]);

    for (const id of TEMPLATE_IDS) {
      const { bundle } = instantiateTemplate({
        templateId: id,
        workspaceId: 'ws-1',
        folderId: null,
        name: `Test ${id}`,
        position: 'a0',
        now: FIXED_NOW,
        createId: seqId(id),
      });

      const check = validateColumnMapping(bundle.viewConfig, bundle.columns, {
        autoStatusRollupEnabled: bundle.sheet.autoStatusRollupEnabled,
      });
      expect(check).toEqual({ ok: true });
    }
  });

  it('matches exact column sets and view defaults for each template', () => {
    const blank = instantiateTemplate({
      templateId: 'blank',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Blank',
      position: 'a0',
      createId: seqId('b'),
    }).bundle;
    expect(blank.columns.map((c) => [c.name, c.type])).toEqual([['Name', 'TEXT']]);
    expect(blank.rows).toHaveLength(1);
    expect(blank.viewConfig.activeView).toBe('GRID');

    const gantt = instantiateTemplate({
      templateId: 'project-plan-gantt',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Plan',
      position: 'a1',
      createId: seqId('g'),
    }).bundle;
    expect(gantt.columns.map((c) => [c.name, c.type])).toEqual([
      ['Task Name', 'TEXT'],
      ['Status', 'SINGLE_SELECT'],
      ['Assigned To', 'TEXT'],
      ['Start Date', 'DATE'],
      ['End Date', 'DATE'],
      ['Duration', 'DURATION'],
      ['Predecessors', 'PREDECESSOR'],
      ['% Complete', 'PROGRESS'],
      ['Priority', 'SINGLE_SELECT'],
    ]);
    expect(gantt.viewConfig.activeView).toBe('GANTT');
    expect(gantt.sheet.autoStatusRollupEnabled).toBe(true);
    expect(gantt.sheet.autoScheduleEnabled).toBe(true);
    expect(gantt.sheet.workingDaysEnabled).toBe(true);

    const tracker = instantiateTemplate({
      templateId: 'simple-task-tracker',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Tracker',
      position: 'a2',
      createId: seqId('t'),
    }).bundle;
    expect(tracker.columns.map((c) => [c.name, c.type])).toEqual([
      ['Task', 'TEXT'],
      ['Status', 'SINGLE_SELECT'],
      ['Assigned To', 'TEXT'],
      ['Due Date', 'DATE'],
      ['Priority', 'SINGLE_SELECT'],
      ['Tags', 'MULTI_SELECT'],
    ]);
    expect(tracker.viewConfig.activeView).toBe('GRID');
    expect(tracker.viewConfig.endDateColId).toBe(tracker.columns[3]!.id);

    const kanban = instantiateTemplate({
      templateId: 'kanban-board',
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Board',
      position: 'a3',
      createId: seqId('k'),
    }).bundle;
    expect(kanban.columns.map((c) => [c.name, c.type])).toEqual([
      ['Card', 'TEXT'],
      ['Stage', 'SINGLE_SELECT'],
      ['Assigned To', 'TEXT'],
      ['Due Date', 'DATE'],
      ['Tags', 'MULTI_SELECT'],
      ['% Complete', 'PROGRESS'],
    ]);
    expect(kanban.viewConfig.activeView).toBe('KANBAN');
    expect(kanban.viewConfig.kanbanGroupByColId).toBe(kanban.columns[1]!.id);
    expect(kanban.viewConfig.statusColId).toBe(kanban.columns[1]!.id);
  });
});

describe('demo project & sample bundles', () => {
  it('I-01 demo-project fixture satisfies PRD §10 invariants and matches deterministic snapshot', () => {
    const bundle = buildDemoProjectBundle({
      workspaceId: 'ws-1',
      folderId: 'f-1',
      position: 'a0',
      referenceDate: '2027-01-06', // Wednesday
      now: FIXED_NOW,
      createId: seqId('demo'),
    });

    expect(
      validateColumnMapping(bundle.viewConfig, bundle.columns, {
        autoStatusRollupEnabled: bundle.sheet.autoStatusRollupEnabled,
      }),
    ).toEqual({ ok: true });

    const rec = recalculateDocument(bundle);
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;

    expect(rec.value.warnings).toEqual([]);
    // Already recalculated during build -> strict idempotent reference equality
    expect(rec.value.doc).toBe(bundle);
    expect(rec.value.result.changedRowIds).toEqual([]);

    const rows = bundle.rows;
    const topSections = rows.filter((r) => r.parentId === null);
    expect(topSections.map((r) => r.cells[bundle.viewConfig.primaryColId])).toEqual([
      '1. Analysis',
      '2. Design',
      '3. Development',
      '4. Testing & Launch',
    ]);

    const depths = [...rec.value.result.rows.values()].map((r) => r.depth);
    expect(Math.max(...depths)).toBe(2); // 3 levels (0, 1, 2)

    const milestones = rows.filter((r) => rec.value.result.rows.get(r.id)?.isMilestone);
    expect(milestones.map((r) => r.cells[bundle.viewConfig.primaryColId])).toEqual([
      'Analysis Sign-off',
      'Design Review',
      'Go-Live',
    ]);

    expect(bundle.dependencies.some((d) => d.lagDays === 2)).toBe(true); // +2d lag
    expect(bundle.dependencies.some((d) => d.lagDays === -1)).toBe(true); // -1d lead

    expect(bundle.savedFilters).toHaveLength(1);
    expect(bundle.savedFilters[0]?.name).toBe('In Progress');
    expect(bundle.conditionalRules).toHaveLength(1);
    expect(bundle.conditionalRules[0]?.style.background).toBe('red');

    // Deterministic I-01 snapshot of top-level section rollups & milestones for 2027-01-06
    const startCol = bundle.viewConfig.startDateColId!;
    const endCol = bundle.viewConfig.endDateColId!;
    const durCol = bundle.viewConfig.durationColId!;
    const pctCol = bundle.viewConfig.percentCompleteColId!;
    const nameCol = bundle.viewConfig.primaryColId;

    const summary = [...topSections, ...milestones].map((r) => ({
      name: r.cells[nameCol],
      start: r.cells[startCol],
      end: r.cells[endCol],
      duration: r.cells[durCol],
      percent: r.cells[pctCol],
    }));

    expect(summary).toEqual([
      { name: '1. Analysis', start: '2026-12-21', end: '2026-12-31', duration: 9, percent: 93 },
      { name: '2. Design', start: '2027-01-01', end: '2027-01-14', duration: 10, percent: 65 },
      { name: '3. Development', start: '2027-01-15', end: '2027-02-03', duration: 14, percent: 0 },
      { name: '4. Testing & Launch', start: '2027-02-02', end: '2027-02-16', duration: 11, percent: 0 },
      { name: 'Analysis Sign-off', start: '2026-12-31', end: '2026-12-31', duration: 0, percent: 100 },
      { name: 'Design Review', start: '2027-01-14', end: '2027-01-14', duration: 0, percent: 0 },
      { name: 'Go-Live', start: '2027-02-15', end: '2027-02-15', duration: 0, percent: 0 },
    ]);
  });

  it('maintains overdue and due-soon invariants across all 7 weekdays', () => {
    const weekdays = [
      '2027-01-04', // Mon
      '2027-01-05', // Tue
      '2027-01-06', // Wed
      '2027-01-07', // Thu
      '2027-01-08', // Fri
      '2027-01-09', // Sat
      '2027-01-10', // Sun
    ];

    for (const ref of weekdays) {
      expect(mondayOfWeek(ref)).toBe('2027-01-04');
      const dueSoon = dueSoonWorkingDate(ref);
      const delta = toDayNum(dueSoon) - toDayNum(ref);
      expect(delta).toBeGreaterThanOrEqual(0);
      expect(delta).toBeLessThanOrEqual(2);

      const bundle = buildDemoProjectBundle({
        workspaceId: 'ws-1',
        folderId: 'f-1',
        position: 'a0',
        referenceDate: ref,
        now: FIXED_NOW,
        createId: seqId('wd'),
      });
      const rec = recalculateDocument(bundle);
      expect(rec.ok).toBe(true);
      if (!rec.ok) return;
      expect(rec.value.warnings).toEqual([]);

      const doneSet = new Set(bundle.viewConfig.doneOptionIds);
      const endCol = bundle.viewConfig.endDateColId!;
      const pctCol = bundle.viewConfig.percentCompleteColId!;
      const statusCol = bundle.viewConfig.statusColId!;
      const refNum = toDayNum(ref);

      const leaves = bundle.rows.filter((r) => !rec.value.result.rows.get(r.id)?.isParent);
      const incomplete = leaves.filter((r) => {
        const pct = typeof r.cells[pctCol] === 'number' ? r.cells[pctCol] : 0;
        const st = typeof r.cells[statusCol] === 'string' ? r.cells[statusCol] : '';
        return pct < 100 && !doneSet.has(st);
      });

      const hasOverdue = incomplete.some((r) => {
        const end = r.cells[endCol];
        return typeof end === 'string' && toDayNum(end) < refNum;
      });
      const hasDueSoon = incomplete.some((r) => {
        const end = r.cells[endCol];
        if (typeof end !== 'string') return false;
        const diff = toDayNum(end) - refNum;
        return diff >= 0 && diff <= bundle.sheet.dueSoonDays;
      });

      expect(hasOverdue).toBe(true);
      expect(hasDueSoon).toBe(true);
    }
  });

  it('builds valid 10-row Task Tracker and Team Board sample bundles', () => {
    const tracker = buildDemoTaskTrackerBundle({
      workspaceId: 'ws-1',
      folderId: 'f-1',
      position: 'a1',
      referenceDate: '2027-01-06',
      now: FIXED_NOW,
      createId: seqId('tt'),
    });
    expect(tracker.rows).toHaveLength(10);
    expect(
      validateColumnMapping(tracker.viewConfig, tracker.columns, {
        autoStatusRollupEnabled: tracker.sheet.autoStatusRollupEnabled,
      }),
    ).toEqual({ ok: true });

    const board = buildDemoTeamBoardBundle({
      workspaceId: 'ws-1',
      folderId: 'f-1',
      position: 'a2',
      referenceDate: '2027-01-06',
      now: FIXED_NOW,
      createId: seqId('tb'),
    });
    expect(board.rows).toHaveLength(10);
    expect(
      validateColumnMapping(board.viewConfig, board.columns, {
        autoStatusRollupEnabled: board.sheet.autoStatusRollupEnabled,
      }),
    ).toEqual({ ok: true });
  });
});
