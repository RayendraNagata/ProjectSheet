import {
  addWorkingDays,
  endFromStartDuration,
  snapForward,
  startFromEndDuration,
  type IsoDate,
  type WorkingCalendar,
} from '@/engine';
import { nKeysBetween } from '@/lib/fractional-index';
import { recalculateDocument } from '@/lib/sheet/engine-adapter';
import type {
  Column,
  ConditionalRule,
  Dependency,
  Id,
  Row,
  RowCells,
  RowLink,
  SavedFilter,
  SelectOption,
  SheetBundle,
} from '@/lib/sheet/types';
import { dueSoonWorkingDate, mondayOfWeek, todayLocalIsoDate } from './demo-project';
import { instantiateTemplate } from './index';

export const LARGE_SHEET_NAME = 'Performance Test — 500 Rows';
export const LARGE_SHEET_ROW_COUNT = 500;
export const LARGE_SHEET_COLUMN_COUNT = 12;
export const LARGE_SHEET_DEPENDENCY_COUNT = 600;

const MON_FRI: WorkingCalendar = { enabled: true, workingWeekdays: [1, 2, 3, 4, 5] };

const PHASE_NAMES = [
  'Phase 1 — Discovery & Planning',
  'Phase 2 — Architecture & Design',
  'Phase 3 — Core Implementation',
  'Phase 4 — Integration & QA',
  'Phase 5 — Rollout & Operations',
] as const;

const WORKSTREAM_NAMES = [
  'Platform Core',
  'User Experience',
  'Data & APIs',
  'Security & Release',
] as const;

const PACKAGE_NAMES = ['Foundation', 'Buildout', 'Hardening'] as const;

const SUBTASK_VERBS = [
  'Audit requirements',
  'Draft specification',
  'Implement workflow',
  'Wire telemetry',
  'Add validation',
  'Write tests',
  'Review sign-off',
] as const;

const ASSIGNEES = [
  'Maya Chen',
  'Liam Brooks',
  'Elena Rossi',
  'Noah Patel',
  'Chloe Park',
  'Samira Ali',
  'Owen Kim',
  'Priya Nair',
] as const;

const TAG_DEFS: readonly { key: string; label: string; color: SelectOption['color'] }[] = [
  { key: 'frontend', label: 'Frontend', color: 'blue' },
  { key: 'backend', label: 'Backend', color: 'indigo' },
  { key: 'infra', label: 'Infra', color: 'purple' },
  { key: 'qa', label: 'QA', color: 'teal' },
  { key: 'docs', label: 'Docs', color: 'gray' },
];

export interface LargeProjectBundleParams {
  workspaceId: Id;
  folderId: Id | null;
  position: string;
  referenceDate?: IsoDate;
  now?: number;
  createId?: () => Id;
}

export function buildLargeProjectBundle(params: LargeProjectBundleParams): SheetBundle {
  const createId = params.createId ?? (() => crypto.randomUUID());
  const now = params.now ?? Date.now();
  const referenceDate = params.referenceDate ?? todayLocalIsoDate();
  const baseMonday = mondayOfWeek(referenceDate);
  const projectStart = snapForward(addWorkingDays(baseMonday, -15, MON_FRI), MON_FRI);
  const overdueEnd = addWorkingDays(baseMonday, -2, MON_FRI);
  const dueSoonEnd = dueSoonWorkingDate(referenceDate);

  const { bundle, columnIdByKey, optionIdByKey } = instantiateTemplate({
    templateId: 'project-plan-gantt',
    workspaceId: params.workspaceId,
    folderId: params.folderId,
    name: LARGE_SHEET_NAME,
    position: params.position,
    now,
    createId,
  });

  const lastColPos = bundle.columns[bundle.columns.length - 1]!.position;
  const [tagsPos, budgetPos, approvedPos] = nKeysBetween(lastColPos, null, 3);
  const tagsColId = createId();
  const budgetColId = createId();
  const approvedColId = createId();

  const tagOptions: SelectOption[] = TAG_DEFS.map((def) => {
    const id = createId();
    optionIdByKey[`tags.${def.key}`] = id;
    return { id, label: def.label, color: def.color };
  });

  const extraColumns: Column[] = [
    {
      id: tagsColId,
      sheetId: bundle.sheet.id,
      name: 'Tags',
      type: 'MULTI_SELECT',
      config: { options: tagOptions },
      position: tagsPos!,
      width: 150,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: budgetColId,
      sheetId: bundle.sheet.id,
      name: 'Budget',
      type: 'NUMBER',
      config: { format: 'CURRENCY', decimals: 0, currencyCode: 'USD' },
      position: budgetPos!,
      width: 110,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: approvedColId,
      sheetId: bundle.sheet.id,
      name: 'Approved',
      type: 'CHECKBOX',
      config: {},
      position: approvedPos!,
      width: 90,
      hidden: false,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const columns: Column[] = [...bundle.columns, ...extraColumns];
  const col = (key: string): Id => columnIdByKey[key]!;
  const opt = (colKey: string, optKey: string): Id => optionIdByKey[`${colKey}.${optKey}`]!;
  const tagIds = TAG_DEFS.map((def) => opt('tags', def.key));

  type StatusKey = 'notStarted' | 'inProgress' | 'blocked' | 'done';
  const priorityKeys = ['low', 'medium', 'high'] as const;

  const rows: Row[] = [];
  const dependencies: Dependency[] = [];
  const seenDepPairs = new Set<string>();

  const wpSubtasks: Id[][][] = [];
  const wsDirect0: Id[][] = [];
  const wsDirect1: Id[][] = [];
  const phaseMilestones: Id[] = [];

  const addDependency = (predecessorRowId: Id, successorRowId: Id, lagDays = 0): void => {
    const key = `${predecessorRowId}\0${successorRowId}`;
    if (seenDepPairs.has(key)) {
      return;
    }
    seenDepPairs.add(key);
    dependencies.push({
      id: createId(),
      sheetId: bundle.sheet.id,
      predecessorRowId,
      successorRowId,
      type: 'FS',
      lagDays,
      createdAt: now,
    });
  };

  const phasePositions = nKeysBetween(null, null, 5);
  let wpGlobalIndex = 0;
  let leafSerial = 0;

  const populateLeafExtras = (cells: RowCells, phaseIdx: number, seed: number): void => {
    cells[col('assignedTo')] = ASSIGNEES[seed % ASSIGNEES.length]!;
    cells[col('priority')] = opt('priority', priorityKeys[seed % 3]!);

    const firstTag = tagIds[seed % tagIds.length]!;
    const secondTag = tagIds[(seed + 2) % tagIds.length]!;
    cells[tagsColId] = seed % 3 === 0 ? [firstTag, secondTag] : [firstTag];
    cells[budgetColId] = 2500 + ((seed * 750) % 27500);
    if (phaseIdx === 0 || seed % 4 === 0) {
      cells[approvedColId] = true;
    }
  };

  // Exact 4-level tree: 5 phases + 20 workstreams + 5 milestones + 60 packages + 40 direct + 370 subtasks = 500 rows.
  for (let p = 0; p < 5; p++) {
    const phaseId = createId();
    rows.push({
      id: phaseId,
      sheetId: bundle.sheet.id,
      parentId: null,
      position: phasePositions[p]!,
      cells: { [col('taskName')]: PHASE_NAMES[p]! },
      notes: p === 0 ? '## Phase 1\nBaseline performance benchmark phase.' : '',
      links: [],
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    });

    const phaseChildPositions = nKeysBetween(null, null, 5); // 4 workstreams + 1 milestone
    const currentPhaseWps: Id[][] = [];
    const currentDirect0: Id[] = [];
    const currentDirect1: Id[] = [];

    for (let w = 0; w < 4; w++) {
      const wsId = createId();
      rows.push({
        id: wsId,
        sheetId: bundle.sheet.id,
        parentId: phaseId,
        position: phaseChildPositions[w]!,
        cells: { [col('taskName')]: `${p + 1}.${w + 1} ${WORKSTREAM_NAMES[w]!}` },
        notes: '',
        links: [],
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      });

      const wsChildPositions = nKeysBetween(null, null, 5); // 3 packages + 2 direct items

      for (let k = 0; k < 3; k++) {
        const wpId = createId();
        rows.push({
          id: wpId,
          sheetId: bundle.sheet.id,
          parentId: wsId,
          position: wsChildPositions[k]!,
          cells: {
            [col('taskName')]: `${p + 1}.${w + 1}.${k + 1} ${PACKAGE_NAMES[k]!}`,
          },
          notes: '',
          links: [],
          collapsed: false,
          createdAt: now,
          updatedAt: now,
        });

        const subtaskCount = wpGlobalIndex < 10 ? 7 : 6;
        wpGlobalIndex += 1;
        const subtaskPositions = nKeysBetween(null, null, subtaskCount);
        const subtaskIds: Id[] = [];

        for (let t = 0; t < subtaskCount; t++) {
          const taskId = createId();
          const seed = ++leafSerial;
          const duration = 2 + ((p + w + k + t) % 4);
          const isOverduePin = p === 0 && w === 0 && k === 0 && t === 0;
          const isDueSoonPin = p === 0 && w === 1 && k === 0 && t === 0;

          let statusKey: StatusKey;
          let percentComplete: number;
          if (isOverduePin) {
            statusKey = 'blocked';
            percentComplete = 40;
          } else if (isDueSoonPin) {
            statusKey = 'inProgress';
            percentComplete = 65;
          } else if (p === 0) {
            statusKey = t < 4 ? 'done' : t === 4 ? 'inProgress' : 'notStarted';
            percentComplete = statusKey === 'done' ? 100 : statusKey === 'inProgress' ? 50 : 0;
          } else if (p === 1) {
            statusKey = t < 2 ? 'inProgress' : t === 5 ? 'blocked' : 'notStarted';
            percentComplete = statusKey === 'inProgress' ? 35 : 0;
          } else {
            statusKey = 'notStarted';
            percentComplete = 0;
          }

          const cells: RowCells = {
            [col('taskName')]: `${SUBTASK_VERBS[t % SUBTASK_VERBS.length]!} — ${p + 1}.${w + 1}.${k + 1}.${t + 1}`,
            [col('status')]: opt('status', statusKey),
            [col('percentComplete')]: percentComplete,
            [col('duration')]: duration,
          };
          populateLeafExtras(cells, p, seed);

          if (isOverduePin) {
            cells[col('endDate')] = overdueEnd;
            cells[col('startDate')] = startFromEndDuration(overdueEnd, duration, MON_FRI);
          } else if (isDueSoonPin) {
            cells[col('endDate')] = dueSoonEnd;
            cells[col('startDate')] = startFromEndDuration(dueSoonEnd, duration, MON_FRI);
          } else if (p === 0 && t === 0) {
            const start = addWorkingDays(projectStart, w + k, MON_FRI);
            cells[col('startDate')] = start;
            cells[col('endDate')] = endFromStartDuration(start, duration, MON_FRI);
          }

          const links: RowLink[] =
            seed % 25 === 0
              ? [{ id: createId(), url: `https://docs.example.com/perf/task-${seed}`, label: 'Reference Spec' }]
              : [];
          const notes =
            seed % 30 === 0
              ? `### Task Notes\n- Performance fixture leaf #${seed}\n- Verify rollup and arrow culling`
              : '';

          rows.push({
            id: taskId,
            sheetId: bundle.sheet.id,
            parentId: wpId,
            position: subtaskPositions[t]!,
            cells,
            notes,
            links,
            collapsed: false,
            createdAt: now,
            updatedAt: now,
          });
          subtaskIds.push(taskId);

          // Skip incoming predecessor on the two pinned alert tasks so auto-schedule keeps them overdue/due-soon.
          if (t > 0 && !isOverduePin && !isDueSoonPin) {
            const lag = t % 5 === 0 ? 2 : t % 7 === 0 ? -1 : 0;
            addDependency(subtaskIds[t - 1]!, taskId, lag);
          }
        }

        currentPhaseWps.push(subtaskIds);
      }

      // Two direct workstream leaf rows (second alternates milestone / task).
      const direct0Id = createId();
      const seed0 = ++leafSerial;
      const direct0Cells: RowCells = {
        [col('taskName')]: `Integration Check ${p + 1}.${w + 1}`,
        [col('status')]: opt('status', p === 0 ? 'done' : 'notStarted'),
        [col('percentComplete')]: p === 0 ? 100 : 0,
        [col('duration')]: 2,
      };
      populateLeafExtras(direct0Cells, p, seed0);
      rows.push({
        id: direct0Id,
        sheetId: bundle.sheet.id,
        parentId: wsId,
        position: wsChildPositions[3]!,
        cells: direct0Cells,
        notes: '',
        links: [],
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      });
      currentDirect0.push(direct0Id);

      const direct1Id = createId();
      const seed1 = ++leafSerial;
      const isDirectMilestone = w % 2 === 1;
      const direct1Cells: RowCells = {
        [col('taskName')]: isDirectMilestone
          ? `Workstream Gate ${p + 1}.${w + 1}`
          : `Readiness Review ${p + 1}.${w + 1}`,
        [col('status')]: opt('status', p === 0 ? 'done' : 'notStarted'),
        [col('percentComplete')]: p === 0 ? 100 : 0,
        [col('duration')]: isDirectMilestone ? 0 : 2,
      };
      populateLeafExtras(direct1Cells, p, seed1);
      rows.push({
        id: direct1Id,
        sheetId: bundle.sheet.id,
        parentId: wsId,
        position: wsChildPositions[4]!,
        cells: direct1Cells,
        notes: '',
        links: [],
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      });
      currentDirect1.push(direct1Id);
    }

    const phaseMsId = createId();
    const msSeed = ++leafSerial;
    const msCells: RowCells = {
      [col('taskName')]: `Phase ${p + 1} Sign-off`,
      [col('status')]: opt('status', p === 0 ? 'done' : 'notStarted'),
      [col('percentComplete')]: p === 0 ? 100 : 0,
      [col('duration')]: 0,
    };
    populateLeafExtras(msCells, p, msSeed);
    rows.push({
      id: phaseMsId,
      sheetId: bundle.sheet.id,
      parentId: phaseId,
      position: phaseChildPositions[4]!,
      cells: msCells,
      notes: '',
      links: [],
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    });

    wpSubtasks.push(currentPhaseWps);
    wsDirect0.push(currentDirect0);
    wsDirect1.push(currentDirect1);
    phaseMilestones.push(phaseMsId);
  }

  // Intra-workstream convergence (80 deps)
  for (let p = 0; p < 5; p++) {
    for (let w = 0; w < 4; w++) {
      const wp0 = wpSubtasks[p]![w * 3]!;
      const wp1 = wpSubtasks[p]![w * 3 + 1]!;
      const wp2 = wpSubtasks[p]![w * 3 + 2]!;
      const d0 = wsDirect0[p]![w]!;
      const d1 = wsDirect1[p]![w]!;
      addDependency(wp0[wp0.length - 1]!, d0);
      addDependency(wp1[wp1.length - 1]!, d0, 1);
      addDependency(wp2[wp2.length - 1]!, d1);
      addDependency(d0, d1);
    }
  }

  // Phase sign-off fan-in (20 deps)
  for (let p = 0; p < 5; p++) {
    for (let w = 0; w < 4; w++) {
      addDependency(wsDirect1[p]![w]!, phaseMilestones[p]!);
    }
  }

  // Phase handoffs (48 deps)
  for (let p = 1; p < 5; p++) {
    const prevMs = phaseMilestones[p - 1]!;
    for (let wp = 0; wp < 12; wp++) {
      addDependency(prevMs, wpSubtasks[p]![wp]![0]!, wp % 4 === 0 ? 1 : 0);
    }
  }

  // Forward cross-package links within each phase (strictly t -> t + 1 guarantees acyclic DAG)
  for (let p = 0; p < 5 && dependencies.length < LARGE_SHEET_DEPENDENCY_COUNT; p++) {
    const phaseWps = wpSubtasks[p]!;
    for (let t = 0; t < 5 && dependencies.length < LARGE_SHEET_DEPENDENCY_COUNT; t++) {
      for (let wp = 0; wp < 12 && dependencies.length < LARGE_SHEET_DEPENDENCY_COUNT; wp++) {
        const pred = phaseWps[wp]![t];
        const targetWp = (wp + 1 + (t % 3)) % 12;
        const succ = phaseWps[targetWp]![t + 1];
        if (!pred || !succ) continue;
        addDependency(pred, succ, t === 2 ? 1 : t === 4 ? -1 : 0);
      }
    }
  }

  const draft = { ...bundle, columns, rows, dependencies };
  const rec = recalculateDocument(draft);
  if (!rec.ok) {
    throw new Error(`Large project seed failed recalculation: ${rec.error.message}`);
  }
  if (rec.value.warnings.length > 0) {
    throw new Error(
      `Large project seed produced unexpected engine warnings: ${rec.value.warnings.map((w) => w.code).join(', ')}`,
    );
  }

  const [filterPos1, filterPos2] = nKeysBetween(null, null, 2);
  const savedFilters: SavedFilter[] = [
    {
      id: createId(),
      sheetId: bundle.sheet.id,
      name: 'High Priority — Open',
      position: filterPos1!,
      definition: {
        search: '',
        match: 'ALL',
        conditions: [
          {
            columnId: col('priority'),
            operator: 'IS_ANY_OF',
            value: [opt('priority', 'high')],
          },
          {
            columnId: col('status'),
            operator: 'IS_NONE_OF',
            value: [opt('status', 'done')],
          },
        ],
        sort: [{ columnId: col('endDate'), direction: 'ASC' }],
      },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: createId(),
      sheetId: bundle.sheet.id,
      name: 'In Progress',
      position: filterPos2!,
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

  const [rulePos1, rulePos2] = nKeysBetween(null, null, 2);
  const conditionalRules: ConditionalRule[] = [
    {
      id: createId(),
      sheetId: bundle.sheet.id,
      position: rulePos1!,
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
    {
      id: createId(),
      sheetId: bundle.sheet.id,
      position: rulePos2!,
      enabled: true,
      condition: {
        columnId: col('status'),
        operator: 'IS_ANY_OF',
        value: [opt('status', 'blocked')],
      },
      target: 'CELL',
      targetColumnId: col('status'),
      style: {
        background: null,
        textColor: 'red',
        bold: true,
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
