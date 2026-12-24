import {
  addDays,
  addWorkingDays,
  endFromStartDuration,
  isWorkingDay,
  snapForward,
  startFromEndDuration,
  toDayNum,
  type IsoDate,
  type WorkingCalendar,
} from '@/engine';
import { nKeysBetween } from '@/lib/fractional-index';
import { recalculateDocument } from '@/lib/sheet/engine-adapter';
import type {
  ConditionalRule,
  Dependency,
  Id,
  Row,
  RowCells,
  RowLink,
  SavedFilter,
  SheetBundle,
} from '@/lib/sheet/types';
import { instantiateTemplate } from './index';

const MON_FRI: WorkingCalendar = { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] };

export interface DemoBundleParams {
  workspaceId: Id;
  folderId: Id | null;
  position: string;
  referenceDate?: IsoDate;
  now?: number;
  createId?: () => Id;
}

export function todayLocalIsoDate(date = new Date()): IsoDate {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function mondayOfWeek(date: IsoDate): IsoDate {
  // 1970-01-01 (day 0) was Thursday (4); shift so Monday = 0 … Sunday = 6.
  const weekday = (((toDayNum(date) + 4) % 7) + 7) % 7;
  const daysSinceMonday = (weekday + 6) % 7;
  return addDays(date, -daysSinceMonday);
}

/** Returns a Mon–Fri date within [referenceDate, referenceDate + 2] (always due soon). */
export function dueSoonWorkingDate(referenceDate: IsoDate): IsoDate {
  const d1 = addDays(referenceDate, 1);
  if (isWorkingDay(d1, MON_FRI)) {
    return d1;
  }
  const d2 = addDays(referenceDate, 2);
  if (isWorkingDay(d2, MON_FRI)) {
    return d2;
  }
  return referenceDate;
}

interface DemoTaskSpec {
  key: string;
  parentKey: string | null;
  name: string;
  status?: 'notStarted' | 'inProgress' | 'blocked' | 'done';
  assignee?: string;
  priority?: 'low' | 'medium' | 'high';
  duration?: number;
  percent?: number;
  pinnedStart?: IsoDate;
  pinnedEnd?: IsoDate;
  preds?: readonly { key: string; lagDays?: number }[];
  notes?: string;
  links?: readonly { url: string; label: string }[];
}

export function buildDemoProjectBundle(params: DemoBundleParams): SheetBundle {
  const createId = params.createId ?? (() => crypto.randomUUID());
  const now = params.now ?? Date.now();
  const referenceDate = params.referenceDate ?? todayLocalIsoDate();
  const baseMonday = mondayOfWeek(referenceDate);
  const projectStart = addWorkingDays(baseMonday, -10, MON_FRI);
  const overdueEnd = addWorkingDays(baseMonday, -2, MON_FRI);
  const dueSoonEnd = dueSoonWorkingDate(referenceDate);

  const { bundle, columnIdByKey, optionIdByKey } = instantiateTemplate({
    templateId: 'project-plan-gantt',
    workspaceId: params.workspaceId,
    folderId: params.folderId,
    name: 'Website Redesign — Project Plan',
    position: params.position,
    now,
    createId,
  });

  const col = (key: string): Id => columnIdByKey[key]!;
  const opt = (colKey: string, optKey: string): Id => optionIdByKey[`${colKey}.${optKey}`]!;

  const specs: readonly DemoTaskSpec[] = [
    // 1. Analysis (3 levels via System Spec Draft)
    { key: 's1', parentKey: null, name: '1. Analysis' },
    {
      key: 'req',
      parentKey: 's1',
      name: 'Requirement Gathering',
      status: 'done',
      assignee: 'Maya Chen',
      priority: 'high',
      duration: 3,
      percent: 100,
      pinnedStart: projectStart,
      notes: '## Scope\n- Consolidate goals with **Product** and **Marketing**\n- Capture launch KPIs and browser matrix',
      links: [{ url: 'https://docs.example.com/redesign-brief', label: 'Project Brief' }],
    },
    {
      key: 'interviews',
      parentKey: 's1',
      name: 'Stakeholder Interviews',
      status: 'done',
      assignee: 'Liam Brooks',
      priority: 'medium',
      duration: 3,
      percent: 100,
      preds: [{ key: 'req' }],
    },
    { key: 'spec', parentKey: 's1', name: 'System Spec Draft' },
    {
      key: 'funcSpec',
      parentKey: 'spec',
      name: 'Functional Spec',
      status: 'done',
      assignee: 'Maya Chen',
      priority: 'high',
      duration: 2,
      percent: 100,
      preds: [{ key: 'interviews' }],
    },
    {
      key: 'techSpec',
      parentKey: 'spec',
      name: 'Technical Spec',
      status: 'blocked',
      assignee: 'Noah Patel',
      priority: 'high',
      duration: 2,
      percent: 60,
      pinnedEnd: overdueEnd,
      notes: 'Waiting on CDN cache invalidation review from infrastructure team.',
    },
    {
      key: 'm1',
      parentKey: 's1',
      name: 'Analysis Sign-off',
      status: 'done',
      assignee: 'Maya Chen',
      priority: 'high',
      duration: 0,
      percent: 100,
      preds: [{ key: 'funcSpec' }],
    },

    // 2. Design
    { key: 's2', parentKey: null, name: '2. Design' },
    {
      key: 'ia',
      parentKey: 's2',
      name: 'Information Architecture',
      status: 'done',
      assignee: 'Elena Rossi',
      priority: 'medium',
      duration: 3,
      percent: 100,
      preds: [{ key: 'm1' }],
    },
    {
      key: 'wireframes',
      parentKey: 's2',
      name: 'Wireframes',
      status: 'inProgress',
      assignee: 'Elena Rossi',
      priority: 'high',
      duration: 4,
      percent: 80,
      preds: [{ key: 'ia' }],
      notes: 'Review responsive breakpoints before locking navigation.',
      links: [{ url: 'https://www.figma.com/file/demo-wireframes', label: 'Wireframes (Figma)' }],
    },
    {
      key: 'styleGuide',
      parentKey: 's2',
      name: 'Visual Style Guide',
      status: 'inProgress',
      assignee: 'Elena Rossi',
      priority: 'medium',
      duration: 3,
      percent: 50,
      pinnedEnd: dueSoonEnd,
    },
    {
      key: 'prototype',
      parentKey: 's2',
      name: 'Interactive Prototype',
      status: 'inProgress',
      assignee: 'Liam Brooks',
      priority: 'high',
      duration: 3,
      percent: 25,
      preds: [{ key: 'wireframes' }],
    },
    {
      key: 'm2',
      parentKey: 's2',
      name: 'Design Review',
      status: 'notStarted',
      assignee: 'Maya Chen',
      priority: 'high',
      duration: 0,
      percent: 0,
      preds: [{ key: 'prototype', lagDays: -1 }],
    },

    // 3. Development (3 levels via Frontend)
    { key: 's3', parentKey: null, name: '3. Development' },
    {
      key: 'backend',
      parentKey: 's3',
      name: 'Backend API & CMS',
      status: 'notStarted',
      assignee: 'Noah Patel',
      priority: 'high',
      duration: 6,
      percent: 0,
      preds: [{ key: 'm2', lagDays: 2 }],
      links: [{ url: 'https://github.com/acme/website-redesign', label: 'GitHub Repository' }],
    },
    {
      key: 'content',
      parentKey: 's3',
      name: 'Content Migration',
      status: 'notStarted',
      assignee: 'Liam Brooks',
      priority: 'low',
      duration: 4,
      percent: 0,
      preds: [{ key: 'm2' }],
    },
    { key: 'frontend', parentKey: 's3', name: 'Frontend' },
    {
      key: 'designSys',
      parentKey: 'frontend',
      name: 'Design System Components',
      status: 'notStarted',
      assignee: 'Chloe Park',
      priority: 'high',
      duration: 4,
      percent: 0,
      preds: [{ key: 'm2' }],
    },
    {
      key: 'templates',
      parentKey: 'frontend',
      name: 'Responsive Page Templates',
      status: 'notStarted',
      assignee: 'Chloe Park',
      priority: 'medium',
      duration: 5,
      percent: 0,
      preds: [{ key: 'designSys' }],
    },
    {
      key: 'a11y',
      parentKey: 'frontend',
      name: 'Accessibility & Performance',
      status: 'notStarted',
      assignee: 'Chloe Park',
      priority: 'medium',
      duration: 3,
      percent: 0,
      preds: [{ key: 'templates' }],
    },
    {
      key: 'integration',
      parentKey: 's3',
      name: 'API Integration',
      status: 'notStarted',
      assignee: 'Noah Patel',
      priority: 'high',
      duration: 3,
      percent: 0,
      preds: [{ key: 'backend' }, { key: 'templates' }],
    },
    {
      key: 'analytics',
      parentKey: 's3',
      name: 'Analytics & Tracking Setup',
      status: 'notStarted',
      assignee: 'Liam Brooks',
      priority: 'low',
      duration: 2,
      percent: 0,
      preds: [{ key: 'integration' }],
    },

    // 4. Testing & Launch
    { key: 's4', parentKey: null, name: '4. Testing & Launch' },
    {
      key: 'qa',
      parentKey: 's4',
      name: 'QA & Cross-Browser Testing',
      status: 'notStarted',
      assignee: 'Samira Ali',
      priority: 'high',
      duration: 4,
      percent: 0,
      preds: [{ key: 'integration' }],
    },
    {
      key: 'seo',
      parentKey: 's4',
      name: 'Security & SEO Audit',
      status: 'notStarted',
      assignee: 'Noah Patel',
      priority: 'medium',
      duration: 2,
      percent: 0,
      preds: [{ key: 'a11y' }],
    },
    {
      key: 'uat',
      parentKey: 's4',
      name: 'User Acceptance Testing',
      status: 'notStarted',
      assignee: 'Maya Chen',
      priority: 'high',
      duration: 3,
      percent: 0,
      preds: [{ key: 'qa' }, { key: 'seo' }],
    },
    {
      key: 'deployPrep',
      parentKey: 's4',
      name: 'Production Deployment Prep',
      status: 'notStarted',
      assignee: 'Noah Patel',
      priority: 'medium',
      duration: 2,
      percent: 0,
      preds: [{ key: 'uat' }],
    },
    {
      key: 'm3',
      parentKey: 's4',
      name: 'Go-Live',
      status: 'notStarted',
      assignee: 'Maya Chen',
      priority: 'high',
      duration: 0,
      percent: 0,
      preds: [{ key: 'deployPrep' }],
    },
    {
      key: 'smokeCheck',
      parentKey: 's4',
      name: 'Post-Launch Smoke Check',
      status: 'notStarted',
      assignee: 'Samira Ali',
      priority: 'medium',
      duration: 1,
      percent: 0,
      preds: [{ key: 'm3' }],
    },
  ];

  const rowIdByKey = new Map<string, Id>();
  const childrenByParentKey = new Map<string | null, DemoTaskSpec[]>();
  for (const spec of specs) {
    rowIdByKey.set(spec.key, createId());
    const bucket = childrenByParentKey.get(spec.parentKey);
    if (bucket) {
      bucket.push(spec);
    } else {
      childrenByParentKey.set(spec.parentKey, [spec]);
    }
  }

  const posByKey = new Map<string, string>();
  for (const [, siblings] of childrenByParentKey) {
    const keys = nKeysBetween(null, null, siblings.length);
    siblings.forEach((sib, idx) => posByKey.set(sib.key, keys[idx]!));
  }

  const endByKey = new Map<string, IsoDate>();
  const rows: Row[] = [];
  const dependencies: Dependency[] = [];

  for (const spec of specs) {
    const id = rowIdByKey.get(spec.key)!;
    const parentId = spec.parentKey !== null ? rowIdByKey.get(spec.parentKey)! : null;
    const cells: RowCells = { [col('taskName')]: spec.name };

    if (spec.status) cells[col('status')] = opt('status', spec.status);
    if (spec.assignee) cells[col('assignedTo')] = spec.assignee;
    if (spec.priority) cells[col('priority')] = opt('priority', spec.priority);
    if (spec.percent !== undefined) cells[col('percentComplete')] = spec.percent;

    if (spec.duration !== undefined) {
      let start: IsoDate | null = null;
      let end: IsoDate | null = null;

      if (spec.pinnedStart) {
        start = snapForward(spec.pinnedStart, MON_FRI);
        end = endFromStartDuration(start, spec.duration, MON_FRI);
      } else if (spec.pinnedEnd) {
        end = spec.pinnedEnd;
        start = startFromEndDuration(end, spec.duration, MON_FRI);
      } else if (spec.preds && spec.preds.length > 0) {
        for (const p of spec.preds) {
          const predEnd = endByKey.get(p.key);
          if (!predEnd) continue;
          const cand = snapForward(addWorkingDays(predEnd, 1 + (p.lagDays ?? 0), MON_FRI), MON_FRI);
          if (start === null || cand > start) {
            start = cand;
          }
        }
        if (start !== null) {
          end = endFromStartDuration(start, spec.duration, MON_FRI);
        }
      }

      if (start !== null && end !== null) {
        cells[col('startDate')] = start;
        cells[col('endDate')] = end;
        cells[col('duration')] = spec.duration;
        endByKey.set(spec.key, end);
      }
    }

    const links: RowLink[] = (spec.links ?? []).map((link) => ({
      id: createId(),
      url: link.url,
      label: link.label,
    }));

    rows.push({
      id,
      sheetId: bundle.sheet.id,
      parentId,
      position: posByKey.get(spec.key)!,
      cells,
      notes: spec.notes ?? '',
      links,
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    });

    for (const p of spec.preds ?? []) {
      dependencies.push({
        id: createId(),
        sheetId: bundle.sheet.id,
        predecessorRowId: rowIdByKey.get(p.key)!,
        successorRowId: id,
        type: 'FS',
        lagDays: p.lagDays ?? 0,
        createdAt: now,
      });
    }
  }

  const draft = { ...bundle, rows, dependencies };
  const rec = recalculateDocument(draft);
  if (!rec.ok) {
    throw new Error(`Demo project seed failed recalculation: ${rec.error.message}`);
  }
  if (rec.value.warnings.length > 0) {
    throw new Error(
      `Demo project seed produced unexpected engine warnings: ${rec.value.warnings.map((w) => w.code).join(', ')}`,
    );
  }

  const savedFilters: SavedFilter[] = [
    {
      id: createId(),
      sheetId: bundle.sheet.id,
      name: 'In Progress',
      position: 'a0',
      definition: {
        search: '',
        match: 'ALL',
        conditions: [
          {
            columnId: col('status'),
            operator: 'IS_ANY_OF',
            value: [opt('status', 'inProgress')],
          },
        ],
        sort: [],
      },
      createdAt: now,
      updatedAt: now,
    },
  ];

  const conditionalRules: ConditionalRule[] = [
    {
      id: createId(),
      sheetId: bundle.sheet.id,
      position: 'a0',
      enabled: true,
      condition: {
        columnId: col('priority'),
        operator: 'IS_ANY_OF',
        value: [opt('priority', 'high')],
      },
      target: 'ROW',
      targetColumnId: null,
      style: {
        background: 'red',
        textColor: null,
        bold: false,
        strikethrough: false,
      },
      createdAt: now,
      updatedAt: now,
    },
  ];

  return {
    ...rec.value.doc,
    savedFilters,
    conditionalRules,
  };
}

export function buildDemoTaskTrackerBundle(params: DemoBundleParams): SheetBundle {
  const createId = params.createId ?? (() => crypto.randomUUID());
  const now = params.now ?? Date.now();
  const referenceDate = params.referenceDate ?? todayLocalIsoDate();
  const dueSoon = dueSoonWorkingDate(referenceDate);

  const { bundle, columnIdByKey, optionIdByKey } = instantiateTemplate({
    templateId: 'simple-task-tracker',
    workspaceId: params.workspaceId,
    folderId: params.folderId,
    name: 'Task Tracker',
    position: params.position,
    now,
    createId,
  });

  const col = (key: string): Id => columnIdByKey[key]!;
  const opt = (colKey: string, optKey: string): Id => optionIdByKey[`${colKey}.${optKey}`]!;

  const items: readonly {
    task: string;
    status: 'notStarted' | 'inProgress' | 'blocked' | 'done';
    assignee: string;
    dueOffset: number;
    useDueSoon?: boolean;
    priority: 'low' | 'medium' | 'high';
    tags: readonly string[];
  }[] = [
    { task: 'Finalize Q1 roadmap milestones', status: 'done', assignee: 'Maya Chen', dueOffset: -5, priority: 'high', tags: ['ops'] },
    { task: 'Fix mobile header overflow', status: 'inProgress', assignee: 'Chloe Park', dueOffset: 0, useDueSoon: true, priority: 'high', tags: ['frontend', 'bug'] },
    { task: 'Audit SQLite backup script', status: 'inProgress', assignee: 'Noah Patel', dueOffset: 2, priority: 'medium', tags: ['backend', 'ops'] },
    { task: 'Refresh button contrast tokens', status: 'notStarted', assignee: 'Elena Rossi', dueOffset: 4, priority: 'medium', tags: ['design', 'frontend'] },
    { task: 'Document API error envelope', status: 'done', assignee: 'Liam Brooks', dueOffset: -3, priority: 'low', tags: ['backend'] },
    { task: 'Investigate flaky date import test', status: 'blocked', assignee: 'Samira Ali', dueOffset: -1, priority: 'high', tags: ['backend', 'bug'] },
    { task: 'Design empty-state illustrations', status: 'notStarted', assignee: 'Elena Rossi', dueOffset: 6, priority: 'low', tags: ['design'] },
    { task: 'Optimize virtual scroll overscan', status: 'inProgress', assignee: 'Chloe Park', dueOffset: 3, priority: 'medium', tags: ['frontend'] },
    { task: 'Review staging CSP headers', status: 'notStarted', assignee: 'Noah Patel', dueOffset: 5, priority: 'high', tags: ['ops'] },
    { task: 'Prepare release notes template', status: 'done', assignee: 'Liam Brooks', dueOffset: -2, priority: 'low', tags: ['ops'] },
  ];

  const positions = nKeysBetween(null, null, items.length);
  const rows: Row[] = items.map((item, idx) => ({
    id: createId(),
    sheetId: bundle.sheet.id,
    parentId: null,
    position: positions[idx]!,
    cells: {
      [col('task')]: item.task,
      [col('status')]: opt('status', item.status),
      [col('assignedTo')]: item.assignee,
      [col('dueDate')]: item.useDueSoon ? dueSoon : addDays(referenceDate, item.dueOffset),
      [col('priority')]: opt('priority', item.priority),
      [col('tags')]: item.tags.map((tag) => opt('tags', tag)),
    },
    notes: '',
    links: [],
    collapsed: false,
    createdAt: now,
    updatedAt: now,
  }));

  return { ...bundle, rows };
}

export function buildDemoTeamBoardBundle(params: DemoBundleParams): SheetBundle {
  const createId = params.createId ?? (() => crypto.randomUUID());
  const now = params.now ?? Date.now();
  const referenceDate = params.referenceDate ?? todayLocalIsoDate();
  const dueSoon = dueSoonWorkingDate(referenceDate);

  const { bundle, columnIdByKey, optionIdByKey } = instantiateTemplate({
    templateId: 'kanban-board',
    workspaceId: params.workspaceId,
    folderId: params.folderId,
    name: 'Team Board',
    position: params.position,
    now,
    createId,
  });

  const col = (key: string): Id => columnIdByKey[key]!;
  const opt = (colKey: string, optKey: string): Id => optionIdByKey[`${colKey}.${optKey}`]!;

  const items: readonly {
    card: string;
    stage: 'todo' | 'inProgress' | 'review' | 'done';
    assignee: string;
    dueOffset: number;
    useDueSoon?: boolean;
    tags: readonly string[];
    percent: number;
  }[] = [
    { card: 'Set up local dev onboarding doc', stage: 'done', assignee: 'Liam Brooks', dueOffset: -4, tags: ['docs'], percent: 100 },
    { card: 'Build CSV export formula guard', stage: 'done', assignee: 'Noah Patel', dueOffset: -2, tags: ['feature'], percent: 100 },
    { card: 'Refine Kanban card badge spacing', stage: 'review', assignee: 'Elena Rossi', dueOffset: 0, useDueSoon: true, tags: ['design'], percent: 90 },
    { card: 'Add keyboard shortcut cheatsheet', stage: 'review', assignee: 'Chloe Park', dueOffset: 2, tags: ['docs', 'feature'], percent: 85 },
    { card: 'Implement saved filter menu', stage: 'inProgress', assignee: 'Chloe Park', dueOffset: 3, tags: ['feature'], percent: 60 },
    { card: 'Fix tooltip clip inside drawer', stage: 'inProgress', assignee: 'Samira Ali', dueOffset: 1, tags: ['bug'], percent: 45 },
    { card: 'Draft release checklist v1.0', stage: 'todo', assignee: 'Maya Chen', dueOffset: 5, tags: ['docs'], percent: 0 },
    { card: 'Design conditional rule editor', stage: 'todo', assignee: 'Elena Rossi', dueOffset: 6, tags: ['design', 'feature'], percent: 0 },
    { card: 'Profile 500-row Gantt scroll', stage: 'todo', assignee: 'Noah Patel', dueOffset: 7, tags: ['feature'], percent: 0 },
    { card: 'Resolve Safari date picker quirk', stage: 'todo', assignee: 'Samira Ali', dueOffset: 4, tags: ['bug'], percent: 0 },
  ];

  const positions = nKeysBetween(null, null, items.length);
  const rows: Row[] = items.map((item, idx) => ({
    id: createId(),
    sheetId: bundle.sheet.id,
    parentId: null,
    position: positions[idx]!,
    cells: {
      [col('card')]: item.card,
      [col('stage')]: opt('stage', item.stage),
      [col('assignedTo')]: item.assignee,
      [col('dueDate')]: item.useDueSoon ? dueSoon : addDays(referenceDate, item.dueOffset),
      [col('tags')]: item.tags.map((tag) => opt('tags', tag)),
      [col('percentComplete')]: item.percent,
    },
    notes: '',
    links: [],
    collapsed: false,
    createdAt: now,
    updatedAt: now,
  }));

  return { ...bundle, rows };
}
