import { describe, expect, it } from 'vitest';
import { recalculateDocument } from './engine-adapter';
import {
  ROW_LINKS_MAX,
  ROW_LINK_LABEL_MAX,
  ROW_NOTES_MAX,
  getDrawerFieldColumns,
  getLinkDisplayLabel,
  getPredecessorCandidates,
  getPredecessorItems,
  getRowAncestorBreadcrumbs,
  getRowTitle,
  getSafeMarkdownHref,
  planAddPredecessor,
  planAddRowLink,
  planRemovePredecessor,
  planRemoveRowLink,
  planUpdatePredecessorLag,
  planUpdateRowLink,
  planUpdateRowNotes,
} from './row-detail-ops';
import type { Column, Dependency, Row, RowLink, SheetDocument } from './types';

const NOW = 1_700_000_000_000;
const SHEET_ID = 'sheet-1';

function makeRow(
  id: string,
  parentId: string | null,
  position: string,
  options?: {
    title?: string;
    collapsed?: boolean;
    notes?: string;
    links?: RowLink[];
  },
): Row {
  return {
    id,
    sheetId: SHEET_ID,
    parentId,
    position,
    cells: options?.title !== undefined ? { primary: options.title } : {},
    notes: options?.notes ?? '',
    links: options?.links ?? [],
    collapsed: options?.collapsed ?? false,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makeDep(
  id: string,
  predecessorRowId: string,
  successorRowId: string,
  lagDays = 0,
): Dependency {
  return {
    id,
    sheetId: SHEET_ID,
    predecessorRowId,
    successorRowId,
    type: 'FS',
    lagDays,
    createdAt: NOW,
  };
}

function makeDoc(overrides?: {
  columns?: Column[];
  rows?: Row[];
  dependencies?: Dependency[];
}): SheetDocument {
  const columns: Column[] = overrides?.columns ?? [
    {
      id: 'primary',
      sheetId: SHEET_ID,
      name: 'Task Name',
      type: 'TEXT',
      config: {},
      position: 'a0',
      width: 240,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'hidden-note',
      sheetId: SHEET_ID,
      name: 'Hidden Field',
      type: 'TEXT',
      config: {},
      position: 'a2',
      width: 140,
      hidden: true,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'start',
      sheetId: SHEET_ID,
      name: 'Start',
      type: 'DATE',
      config: {},
      position: 'a1',
      width: 120,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
    {
      id: 'pred',
      sheetId: SHEET_ID,
      name: 'Predecessors',
      type: 'PREDECESSOR',
      config: {},
      position: 'a3',
      width: 140,
      hidden: false,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ];

  // Full-tree pre-order:
  // 1: p1 (collapsed parent)
  // 2: c1 (child of p1)
  // 3: g1 (child of c1)
  // 4: r4 (top-level leaf)
  // 5: r5 (top-level leaf)
  const rows = overrides?.rows ?? [
    makeRow('p1', null, 'a0', { title: 'Phase 1', collapsed: true }),
    makeRow('c1', 'p1', 'a0', { title: 'Design' }),
    makeRow('g1', 'c1', 'a0', { title: 'Wireframes' }),
    makeRow('r4', null, 'a1', { title: 'Review' }),
    makeRow('r5', null, 'a2'),
  ];

  return {
    sheet: {
      id: SHEET_ID,
      workspaceId: 'ws-1',
      folderId: null,
      name: 'Plan',
      position: 'a0',
      version: 1,
      workingDaysEnabled: true,
      workingWeekdays: [1, 2, 3, 4, 5],
      autoScheduleEnabled: true,
      percentRollupMode: 'DURATION_WEIGHTED',
      autoStatusRollupEnabled: false,
      dueSoonDays: 2,
      createdAt: NOW,
      updatedAt: NOW,
    },
    viewConfig: {
      sheetId: SHEET_ID,
      primaryColId: 'primary',
      startDateColId: 'start',
      endDateColId: null,
      durationColId: null,
      percentCompleteColId: null,
      predecessorColId: 'pred',
      statusColId: null,
      kanbanGroupByColId: null,
      doneOptionIds: [],
      statusNotStartedOptionId: null,
      statusInProgressOptionId: null,
      statusDoneOptionId: null,
      activeView: 'GRID',
      ganttZoom: 'WEEK',
      showCriticalPath: false,
      showAlerts: true,
      kanbanAutoCompleteOnDone: true,
      kanbanHideParentRows: true,
      gridPaneWidth: 520,
      activeSavedFilterId: null,
      updatedAt: NOW,
    },
    columns,
    rows,
    dependencies: overrides?.dependencies ?? [],
  };
}

describe('row-detail-ops', () => {
  describe('getRowTitle and getRowAncestorBreadcrumbs', () => {
    it('returns trimmed title or Untitled row fallback', () => {
      expect(getRowTitle(makeRow('a', null, 'a0', { title: '  Spec  ' }), 'primary')).toBe('Spec');
      expect(getRowTitle(makeRow('b', null, 'a1', { title: '   ' }), 'primary')).toBe(
        'Untitled row',
      );
      expect(getRowTitle(makeRow('c', null, 'a2'), 'primary')).toBe('Untitled row');
    });

    it('returns root-to-parent breadcrumbs using full-tree display numbers even when collapsed', () => {
      const doc = makeDoc();
      const rec = recalculateDocument(doc);
      expect(rec.ok).toBe(true);
      if (!rec.ok) return;

      expect(getRowAncestorBreadcrumbs(doc, rec.value.result, 'p1')).toEqual([]);
      expect(getRowAncestorBreadcrumbs(doc, rec.value.result, 'missing')).toEqual([]);

      const expected = [
        { rowId: 'p1', displayNumber: 1, title: 'Phase 1' },
        { rowId: 'c1', displayNumber: 2, title: 'Design' },
      ];
      expect(getRowAncestorBreadcrumbs(doc, rec.value.result, 'g1')).toEqual(expected);
      expect(getRowAncestorBreadcrumbs(doc, null, 'g1')).toEqual(expected);
    });
  });

  describe('getDrawerFieldColumns', () => {
    it('excludes primary and PREDECESSOR columns while keeping hidden columns sorted by position', () => {
      const doc = makeDoc();
      expect(getDrawerFieldColumns(doc.columns, 'primary').map((c) => c.id)).toEqual([
        'start',
        'hidden-note',
      ]);
    });
  });

  describe('getSafeMarkdownHref and getLinkDisplayLabel', () => {
    it('allows http, https, and mailto URLs and rejects unsafe or malformed URLs', () => {
      expect(getSafeMarkdownHref('https://example.com/a')).toBe('https://example.com/a');
      expect(getSafeMarkdownHref('  http://example.com  ')).toBe('http://example.com');
      expect(getSafeMarkdownHref('mailto:test@example.com')).toBe('mailto:test@example.com');
      expect(getSafeMarkdownHref('javascript:alert(1)')).toBeNull();
      expect(getSafeMarkdownHref('data:text/html,<script>alert(1)</script>')).toBeNull();
      expect(getSafeMarkdownHref('not-a-url')).toBeNull();
      expect(getSafeMarkdownHref(undefined)).toBeNull();
    });

    it('uses trimmed label, hostname, mailto recipient, or raw URL fallback', () => {
      expect(getLinkDisplayLabel({ url: 'https://www.figma.com/file/1', label: ' Figma ' })).toBe(
        'Figma',
      );
      expect(getLinkDisplayLabel({ url: 'https://www.figma.com/file/1', label: '   ' })).toBe(
        'www.figma.com',
      );
      expect(getLinkDisplayLabel({ url: 'mailto:hi@example.com', label: '' })).toBe(
        'hi@example.com',
      );
      expect(getLinkDisplayLabel({ url: 'not-a-url', label: '' })).toBe('not-a-url');
    });
  });

  describe('planUpdateRowNotes', () => {
    it('normalizes CRLF, preserves multiline markdown, skips no-ops, and enforces length limit', () => {
      const doc = makeDoc({
        rows: [makeRow('r1', null, 'a0', { notes: 'Line 1\n  - nested' })],
      });

      expect(planUpdateRowNotes({ doc, rowId: 'r1', notes: 'Line 1\r\n  - nested' })).toEqual({
        ok: true,
        skipped: true,
      });

      expect(planUpdateRowNotes({ doc, rowId: 'r1', notes: '## Heading\r\n\r\nBody' })).toEqual({
        ok: true,
        skipped: false,
        op: { type: 'row.update', rowId: 'r1', patch: { notes: '## Heading\n\nBody' } },
        label: 'Edit notes',
      });

      expect(planUpdateRowNotes({ doc, rowId: 'r1', notes: '' })).toEqual({
        ok: true,
        skipped: false,
        op: { type: 'row.update', rowId: 'r1', patch: { notes: '' } },
        label: 'Clear notes',
      });

      expect(
        planUpdateRowNotes({ doc, rowId: 'r1', notes: 'x'.repeat(ROW_NOTES_MAX + 1) }),
      ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });

      expect(planUpdateRowNotes({ doc, rowId: 'missing', notes: 'Hi' })).toEqual({
        ok: false,
        code: 'NOT_FOUND',
        message: 'Row not found.',
      });
    });
  });

  describe('link planners', () => {
    it('adds, updates, and removes links while enforcing URL, label, and count limits', () => {
      const existing: RowLink = { id: 'l1', url: 'https://example.com', label: 'Home' };
      const doc = makeDoc({
        rows: [makeRow('r1', null, 'a0', { links: [existing] })],
      });

      expect(
        planAddRowLink({
          doc,
          rowId: 'r1',
          url: '  https://figma.com/file/1  ',
          label: '  Design  ',
          createLinkId: () => 'l2',
        }),
      ).toEqual({
        ok: true,
        skipped: false,
        op: {
          type: 'row.update',
          rowId: 'r1',
          patch: {
            links: [existing, { id: 'l2', url: 'https://figma.com/file/1', label: 'Design' }],
          },
        },
        label: 'Add link',
      });

      expect(
        planAddRowLink({ doc, rowId: 'r1', url: 'javascript:alert(1)', label: 'Bad' }),
      ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
      expect(
        planAddRowLink({
          doc,
          rowId: 'r1',
          url: 'https://example.com/2',
          label: 'a'.repeat(ROW_LINK_LABEL_MAX + 1),
        }),
      ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });

      const fullLinks: RowLink[] = Array.from({ length: ROW_LINKS_MAX }, (_, idx) => ({
        id: `l-${idx}`,
        url: `https://example.com/${idx}`,
        label: `Link ${idx}`,
      }));
      const fullDoc = makeDoc({ rows: [makeRow('r1', null, 'a0', { links: fullLinks })] });
      expect(
        planAddRowLink({ doc: fullDoc, rowId: 'r1', url: 'https://example.com/extra', label: '' }),
      ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });

      // Update: no-op, valid update, missing link
      expect(
        planUpdateRowLink({
          doc,
          rowId: 'r1',
          linkId: 'l1',
          url: 'https://example.com',
          label: 'Home',
        }),
      ).toEqual({ ok: true, skipped: true });
      expect(
        planUpdateRowLink({
          doc,
          rowId: 'r1',
          linkId: 'l1',
          url: 'mailto:team@example.com',
          label: 'Email',
        }),
      ).toEqual({
        ok: true,
        skipped: false,
        op: {
          type: 'row.update',
          rowId: 'r1',
          patch: { links: [{ id: 'l1', url: 'mailto:team@example.com', label: 'Email' }] },
        },
        label: 'Edit link',
      });
      expect(
        planUpdateRowLink({
          doc,
          rowId: 'r1',
          linkId: 'missing',
          url: 'https://example.com',
          label: '',
        }),
      ).toMatchObject({ ok: false, code: 'NOT_FOUND' });

      // Remove: valid and no-op
      expect(planRemoveRowLink({ doc, rowId: 'r1', linkId: 'l1' })).toEqual({
        ok: true,
        skipped: false,
        op: { type: 'row.update', rowId: 'r1', patch: { links: [] } },
        label: 'Remove link',
      });
      expect(planRemoveRowLink({ doc, rowId: 'r1', linkId: 'missing' })).toEqual({
        ok: true,
        skipped: true,
      });
      expect(planRemoveRowLink({ doc, rowId: 'no-row', linkId: 'l1' })).toMatchObject({
        ok: false,
        code: 'NOT_FOUND',
      });
    });
  });

  describe('structured predecessor helpers', () => {
    it('lists current items sorted by display number and excludes self & existing from candidates', () => {
      const doc = makeDoc({
        dependencies: [makeDep('d1', 'r4', 'r5', 2), makeDep('d2', 'c1', 'r5', -1)],
      });

      expect(getPredecessorItems(doc, null, 'r5')).toEqual([
        { dependencyId: 'd2', predecessorRowId: 'c1', displayNumber: 2, title: 'Design', lagDays: -1 },
        { dependencyId: 'd1', predecessorRowId: 'r4', displayNumber: 4, title: 'Review', lagDays: 2 },
      ]);

      // Keeps p1 (1) and g1 (3); excludes existing c1 (2), r4 (4), and self r5 (5).
      expect(getPredecessorCandidates(doc, null, 'r5').map((c) => c.rowId)).toEqual(['p1', 'g1']);
    });

    it('adds, updates lag, and removes predecessors while enforcing parent lock and lag bounds', () => {
      const doc = makeDoc({
        dependencies: [makeDep('d1', 'r4', 'r5', 1)],
      });

      expect(
        planAddPredecessor({ doc, result: null, successorRowId: 'r5', predecessorRowId: 'g1', lagDays: 3 }),
      ).toEqual({
        ok: true,
        skipped: false,
        op: {
          type: 'dependencies.set',
          successorRowId: 'r5',
          predecessors: [
            { predecessorRowId: 'r4', lagDays: 1 },
            { predecessorRowId: 'g1', lagDays: 3 },
          ],
        },
        label: 'Add predecessor',
      });

      // Validation errors
      expect(
        planAddPredecessor({ doc, result: null, successorRowId: 'p1', predecessorRowId: 'r4', lagDays: 0 }),
      ).toEqual({
        ok: false,
        code: 'PARENT_CANNOT_BE_SUCCESSOR',
        message: 'Parent row 1 cannot have predecessors',
      });
      expect(
        planAddPredecessor({
          doc,
          result: null,
          successorRowId: 'r5',
          predecessorRowId: 'g1',
          lagDays: 3651,
        }),
      ).toEqual({
        ok: false,
        code: 'INVALID_PREDECESSOR_REF',
        message: 'Lag must be between -3650 and 3650 days',
      });
      expect(
        planAddPredecessor({ doc, result: null, successorRowId: 'r5', predecessorRowId: 'r5', lagDays: 0 }),
      ).toEqual({
        ok: false,
        code: 'SELF_DEPENDENCY',
        message: 'Row 5 cannot depend on itself',
      });
      expect(
        planAddPredecessor({ doc, result: null, successorRowId: 'r5', predecessorRowId: 'r4', lagDays: 0 }),
      ).toEqual({
        ok: false,
        code: 'DUPLICATE_DEPENDENCY',
        message: 'Duplicate predecessor: row 4',
      });
      expect(
        planAddPredecessor({
          doc,
          result: null,
          successorRowId: 'r5',
          predecessorRowId: 'missing',
          lagDays: 0,
        }),
      ).toMatchObject({ ok: false, code: 'UNKNOWN_ROW' });

      // Update lag
      expect(
        planUpdatePredecessorLag({
          doc,
          result: null,
          successorRowId: 'r5',
          predecessorRowId: 'r4',
          lagDays: 1,
        }),
      ).toEqual({ ok: true, skipped: true });
      expect(
        planUpdatePredecessorLag({
          doc,
          result: null,
          successorRowId: 'r5',
          predecessorRowId: 'r4',
          lagDays: -2,
        }),
      ).toEqual({
        ok: true,
        skipped: false,
        op: {
          type: 'dependencies.set',
          successorRowId: 'r5',
          predecessors: [{ predecessorRowId: 'r4', lagDays: -2 }],
        },
        label: 'Edit predecessor lag',
      });
      expect(
        planUpdatePredecessorLag({
          doc,
          result: null,
          successorRowId: 'r5',
          predecessorRowId: 'g1',
          lagDays: 2,
        }),
      ).toMatchObject({ ok: false, code: 'NOT_FOUND' });

      // Remove
      expect(
        planRemovePredecessor({ doc, result: null, successorRowId: 'r5', predecessorRowId: 'r4' }),
      ).toEqual({
        ok: true,
        skipped: false,
        op: { type: 'dependencies.set', successorRowId: 'r5', predecessors: [] },
        label: 'Remove predecessor',
      });
      expect(
        planRemovePredecessor({ doc, result: null, successorRowId: 'r5', predecessorRowId: 'g1' }),
      ).toEqual({ ok: true, skipped: true });
    });
  });
});
