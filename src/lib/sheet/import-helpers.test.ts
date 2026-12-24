import { describe, expect, it } from 'vitest';
import {
  buildImportHierarchy,
  buildInitialImportDraft,
  deduplicateColumnNames,
  inferImportSuggestions,
  unsanitizeFormulaString,
  updateDraftColumnInclude,
  updateDraftColumnRole,
  updateDraftColumnType,
  validateImportSpec,
  type ImportColumnSpec,
  type ParsedTable,
} from './import-helpers';

describe('import-helpers', () => {
  it('reverses formula-injection prefixes without modifying regular apostrophes', () => {
    expect(unsanitizeFormulaString("'=SUM(A1)")).toBe('=SUM(A1)');
    expect(unsanitizeFormulaString("'+1+1")).toBe('+1+1');
    expect(unsanitizeFormulaString("'-2+3")).toBe('-2+3');
    expect(unsanitizeFormulaString("'@cmd")).toBe('@cmd');
    expect(unsanitizeFormulaString("'\ttab")).toBe('\ttab');
    expect(unsanitizeFormulaString("'\rcr")).toBe('\rcr');
    expect(unsanitizeFormulaString("'90s retro")).toBe("'90s retro");
    expect(unsanitizeFormulaString("'")).toBe("'");
    expect(unsanitizeFormulaString('plain text')).toBe('plain text');
  });

  it('infers types and roles accurately and prefers trailing metadata columns', () => {
    const headers = [
      'Task Name',
      'Status',
      'Assigned To',
      'Start Date',
      'End Date',
      'Duration',
      'Predecessors',
      '% Complete',
      'Notes',
      'Outline Level',
      'Notes',
      'Links',
    ];
    const rows = [
      ['1. Phase', 'In Progress', 'Maya Chen', '2026-01-05', '2026-01-09', '5d', '', '50%', 'user data', '1', 'meta note', 'https://example.com'],
      ['Task A', 'Done', 'Noah Patel', '2026-01-05', '2026-01-07', '3d', '', '100%', 'user data 2', '2', '', ''],
      ['Task B', 'In Progress', 'Maya Chen', '2026-01-08', '2026-01-09', '2d', '2FS', '0%', 'user data 3', '2', '', ''],
      ['Task C', 'Done', 'Elena Rossi', '2026-01-08', '2026-01-08', '0d', '2FS+1d', '100%', 'user data 4', '2', '', ''],
      ['Task D', 'Done', 'Liam Brooks', '2026-01-08', '2026-01-09', '2d', '3FS', '100%', 'user data 5', '2', '', ''],
    ];

    const { suggestedTypes, suggestedRoles, detectedOutlineColIndex } = inferImportSuggestions(
      headers,
      rows,
    );

    expect(detectedOutlineColIndex).toBe(9);
    expect(suggestedTypes).toEqual([
      'TEXT',
      'SINGLE_SELECT',
      'TEXT', // Assigned To stays TEXT despite repeated names
      'DATE',
      'DATE',
      'DURATION',
      'PREDECESSOR',
      'PROGRESS',
      'TEXT', // Earlier "Notes" is treated as data column
      'NUMBER',
      'TEXT', // Trailing "Notes" is detected as row notes
      'URL',
    ]);
    expect(suggestedRoles).toEqual([
      'PRIMARY',
      'STATUS',
      'NONE',
      'START_DATE',
      'END_DATE',
      'DURATION',
      'PREDECESSOR',
      'PERCENT_COMPLETE',
      'NONE',
      'NONE',
      'NOTES',
      'LINKS',
    ]);
  });

  it('builds hierarchy for flat, XLSX outline, 1-based column, and clamps jumping levels', () => {
    const ids = ['r1', 'r2', 'r3', 'r4', 'r5'];

    const flat = buildImportHierarchy(ids, { mode: 'NONE' }, []);
    expect(flat.parentIds).toEqual([null, null, null, null, null]);
    expect(flat.depths).toEqual([0, 0, 0, 0, 0]);
    expect([...flat.positions].sort()).toEqual(flat.positions);

    // Jumping outline levels: 0 -> 3 -> 2 -> 0 -> 1
    const xlsxJump = buildImportHierarchy(
      ids,
      { mode: 'XLSX_OUTLINE', outlineLevels: [0, 3, 2, 0, 1] },
      [],
    );
    expect(xlsxJump.depths).toEqual([0, 1, 2, 0, 1]);
    expect(xlsxJump.parentIds).toEqual([null, 'r1', 'r2', null, 'r4']);

    // 1-based Outline Level column with an invalid value defaulting to root
    const colRows = [['1'], ['2'], ['5'], ['bad'], ['2']];
    const fromCol = buildImportHierarchy(ids, { mode: 'COLUMN', outlineColumnIndex: 0 }, colRows);
    expect(fromCol.depths).toEqual([0, 1, 2, 0, 1]);
    expect(fromCol.parentIds).toEqual([null, 'r1', 'r2', null, 'r4']);
    // Siblings r1 and r4 are ordered correctly
    expect(fromCol.positions[0]! < fromCol.positions[3]!).toBe(true);
  });

  it('manages wizard draft state transitions and primary protection', () => {
    const parsed: ParsedTable = {
      fileName: 'project.xlsx',
      headers: ['Task', 'Status', 'Outline Level'],
      rows: [['Root', 'Open', '1']],
      outlineLevels: [0],
      suggestedTypes: ['TEXT', 'SINGLE_SELECT', 'NUMBER'],
      suggestedRoles: ['PRIMARY', 'STATUS', 'NONE'],
      detectedOutlineColIndex: 2,
    };

    const draft = buildInitialImportDraft(parsed, 'folder-1');
    expect(draft.name).toBe('project');
    expect(draft.columns[2]?.include).toBe(false);
    expect(draft.hierarchy).toEqual({ mode: 'COLUMN', outlineColumnIndex: 2 });

    // Primary cannot be unchecked
    const afterUncheckPrimary = updateDraftColumnInclude(draft.columns, 0, false);
    expect(afterUncheckPrimary[0]?.include).toBe(true);
    expect(afterUncheckPrimary[0]?.role).toBe('PRIMARY');

    // Unchecking non-primary clears its role
    const afterUncheckStatus = updateDraftColumnInclude(draft.columns, 1, false);
    expect(afterUncheckStatus[1]?.include).toBe(false);
    expect(afterUncheckStatus[1]?.role).toBe('NONE');

    // Assigning role auto-includes and adjusts type
    const afterRoleDate = updateDraftColumnRole(afterUncheckStatus, 1, 'START_DATE');
    expect(afterRoleDate[1]?.include).toBe(true);
    expect(afterRoleDate[1]?.type).toBe('DATE');
    expect(afterRoleDate[1]?.role).toBe('START_DATE');

    // Changing primary type away from TEXT is refused
    const afterRetypePrimary = updateDraftColumnType(afterRoleDate, 0, 'NUMBER');
    expect(afterRetypePrimary[0]?.type).toBe('TEXT');

    // Changing column type to PREDECESSOR sets role and clears duplicates
    const afterPred1 = updateDraftColumnType(afterRoleDate, 1, 'PREDECESSOR');
    expect(afterPred1[1]?.role).toBe('PREDECESSOR');
    const afterPred2 = updateDraftColumnType(afterPred1, 2, 'PREDECESSOR');
    expect(afterPred1[1]?.role).toBe('PREDECESSOR');
    expect(afterPred2[1]?.role).toBe('NONE');
    expect(afterPred2[2]?.role).toBe('PREDECESSOR');
  });

  it('validates import specs and deduplicates column names', () => {
    const deduped = deduplicateColumnNames([
      { sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'PRIMARY' },
      { sourceIndex: 1, include: true, name: 'task', type: 'TEXT', role: 'NONE' },
      { sourceIndex: 2, include: true, name: 'Notes', type: 'TEXT', role: 'NOTES' },
    ]);
    expect(deduped[1]?.name).toBe('task (2)');
    expect(deduped[2]?.name).toBe('Notes');

    const baseCols: ImportColumnSpec[] = [
      { sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'PRIMARY' },
      { sourceIndex: 1, include: true, name: 'Start', type: 'DATE', role: 'START_DATE' },
    ];

    expect(
      validateImportSpec({
        name: 'Ok',
        folderId: null,
        columns: baseCols,
        rows: [['A', '2026-01-01']],
        hierarchy: { mode: 'NONE' },
      }).ok,
    ).toBe(true);

    expect(
      validateImportSpec({
        name: 'No Primary',
        folderId: null,
        columns: [{ sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'NONE' }],
        rows: [['A']],
        hierarchy: { mode: 'NONE' },
      }),
    ).toMatchObject({ ok: false, code: 'PRIMARY_COLUMN_REQUIRED' });

    expect(
      validateImportSpec({
        name: 'Dupes',
        folderId: null,
        columns: [
          { sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'PRIMARY' },
          { sourceIndex: 1, include: true, name: 'task', type: 'TEXT', role: 'NONE' },
        ],
        rows: [['A', 'B']],
        hierarchy: { mode: 'NONE' },
      }),
    ).toMatchObject({ ok: false, code: 'DUPLICATE_COLUMN_NAME' });

    expect(
      validateImportSpec({
        name: 'MultiPred',
        folderId: null,
        columns: [
          { sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'PRIMARY' },
          { sourceIndex: 1, include: true, name: 'P1', type: 'PREDECESSOR', role: 'PREDECESSOR' },
          { sourceIndex: 2, include: true, name: 'P2', type: 'PREDECESSOR', role: 'NONE' },
        ],
        rows: [['A', '', '']],
        hierarchy: { mode: 'NONE' },
      }),
    ).toMatchObject({ ok: false, code: 'PREDECESSOR_COLUMN_EXISTS' });

    expect(
      validateImportSpec({
        name: 'BadRole',
        folderId: null,
        columns: [
          { sourceIndex: 0, include: true, name: 'Task', type: 'TEXT', role: 'PRIMARY' },
          { sourceIndex: 1, include: true, name: 'Start', type: 'TEXT', role: 'START_DATE' },
        ],
        rows: [['A', '2026-01-01']],
        hierarchy: { mode: 'NONE' },
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_COLUMN_MAPPING' });

    expect(
      validateImportSpec({
        name: 'BadHierarchy',
        folderId: null,
        columns: baseCols,
        rows: [['A', '2026-01-01']],
        hierarchy: { mode: 'XLSX_OUTLINE', outlineLevels: [0, 1] },
      }),
    ).toMatchObject({ ok: false, code: 'VALIDATION_ERROR' });
  });
});
