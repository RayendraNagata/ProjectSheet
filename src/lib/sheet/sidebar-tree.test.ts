import { describe, expect, it } from 'vitest';
import {
  applyOptimisticFolderReorder,
  applyOptimisticSheetMove,
  collectAllSheetIds,
  computeFolderReorderPosition,
  computeSheetDropTarget,
  findFirstSheetId,
  getFallbackSheetIdAfterDelete,
  resolveLaunchSheetId,
} from './sidebar-tree';
import type { WorkspaceTree } from './types';

function makeTree(): WorkspaceTree {
  return {
    workspace: { id: 'ws-1', name: 'My Workspace' },
    folders: [
      {
        id: 'f-1',
        workspaceId: 'ws-1',
        name: 'Alpha',
        position: 'a0',
        sheets: [
          { id: 's-1', folderId: 'f-1', name: 'One', position: 'a0', version: 0 },
          { id: 's-2', folderId: 'f-1', name: 'Two', position: 'a1', version: 0 },
          { id: 's-3', folderId: 'f-1', name: 'Three', position: 'a2', version: 0 },
        ],
      },
      {
        id: 'f-2',
        workspaceId: 'ws-1',
        name: 'Beta',
        position: 'a1',
        sheets: [{ id: 's-4', folderId: 'f-2', name: 'Four', position: 'a0', version: 0 }],
      },
      {
        id: 'f-3',
        workspaceId: 'ws-1',
        name: 'Empty',
        position: 'a2',
        sheets: [],
      },
    ],
    rootSheets: [
      { id: 's-5', folderId: null, name: 'Root A', position: 'a0', version: 0 },
      { id: 's-6', folderId: null, name: 'Root B', position: 'a1', version: 0 },
    ],
  };
}

describe('sidebar-tree', () => {
  it('resolves launch sheet and fallback IDs after deletion', () => {
    const tree = makeTree();
    expect(collectAllSheetIds(tree)).toEqual(['s-1', 's-2', 's-3', 's-4', 's-5', 's-6']);
    expect(findFirstSheetId(tree)).toBe('s-1');

    expect(resolveLaunchSheetId(tree, 's-4')).toBe('s-4');
    expect(resolveLaunchSheetId(tree, 'stale-id')).toBe('s-1');
    expect(resolveLaunchSheetId(tree, null)).toBe('s-1');

    const emptyTree: WorkspaceTree = {
      workspace: { id: 'ws-1', name: 'My Workspace' },
      folders: [],
      rootSheets: [],
    };
    expect(resolveLaunchSheetId(emptyTree, 's-1')).toBeNull();

    expect(getFallbackSheetIdAfterDelete(tree, new Set(['s-1']))).toBe('s-2');
    expect(getFallbackSheetIdAfterDelete(tree, new Set(['s-1', 's-2', 's-3']))).toBe('s-4');
    expect(getFallbackSheetIdAfterDelete(tree, new Set(collectAllSheetIds(tree)))).toBeNull();
  });

  it('computes folder reorder positions and optimistic ordering', () => {
    const tree = makeTree();
    expect(computeFolderReorderPosition(tree.folders, 'f-1', 'f-1')).toBeNull();
    expect(computeFolderReorderPosition(tree.folders, 'missing', 'f-1')).toBeNull();

    const downPos = computeFolderReorderPosition(tree.folders, 'f-1', 'f-2')!;
    expect(downPos > 'a1' && downPos < 'a2').toBe(true);
    expect(
      applyOptimisticFolderReorder(tree, 'f-1', downPos).folders.map((f) => f.id),
    ).toEqual(['f-2', 'f-1', 'f-3']);

    const upPos = computeFolderReorderPosition(tree.folders, 'f-3', 'f-1')!;
    expect(upPos < 'a0').toBe(true);
    expect(
      applyOptimisticFolderReorder(tree, 'f-3', upPos).folders.map((f) => f.id),
    ).toEqual(['f-3', 'f-1', 'f-2']);
  });

  it('computes sheet drop targets for same-folder, cross-folder, folder header, root zone, and no-ops', () => {
    const tree = makeTree();

    // No-ops
    expect(computeSheetDropTarget(tree, 's-1', { kind: 'sheet', sheetId: 's-1' })).toBeNull();
    expect(computeSheetDropTarget(tree, 's-1', { kind: 'folder', folderId: 'f-1' })).toBeNull();
    expect(computeSheetDropTarget(tree, 's-5', { kind: 'folder', folderId: null })).toBeNull();
    expect(computeSheetDropTarget(tree, 'missing', { kind: 'folder', folderId: null })).toBeNull();

    // Same folder move down: s-1 after s-2 (between a1 and a2)
    const sameDown = computeSheetDropTarget(tree, 's-1', { kind: 'sheet', sheetId: 's-2' })!;
    expect(sameDown.folderId).toBe('f-1');
    expect(sameDown.position > 'a1' && sameDown.position < 'a2').toBe(true);
    expect(
      applyOptimisticSheetMove(tree, 's-1', sameDown.folderId, sameDown.position).folders[0]!.sheets.map(
        (s) => s.id,
      ),
    ).toEqual(['s-2', 's-1', 's-3']);

    // Same folder move up: s-3 before s-1 (< a0)
    const sameUp = computeSheetDropTarget(tree, 's-3', { kind: 'sheet', sheetId: 's-1' })!;
    expect(sameUp.folderId).toBe('f-1');
    expect(sameUp.position < 'a0').toBe(true);
    expect(
      applyOptimisticSheetMove(tree, 's-3', sameUp.folderId, sameUp.position).folders[0]!.sheets.map(
        (s) => s.id,
      ),
    ).toEqual(['s-3', 's-1', 's-2']);

    // Cross folder onto sheet s-4 (inserts before s-4)
    const crossSheet = computeSheetDropTarget(tree, 's-2', { kind: 'sheet', sheetId: 's-4' })!;
    expect(crossSheet.folderId).toBe('f-2');
    expect(crossSheet.position < 'a0').toBe(true);
    const movedCross = applyOptimisticSheetMove(tree, 's-2', crossSheet.folderId, crossSheet.position);
    expect(movedCross.folders[0]!.sheets.map((s) => s.id)).toEqual(['s-1', 's-3']);
    expect(movedCross.folders[1]!.sheets.map((s) => s.id)).toEqual(['s-2', 's-4']);

    // Drop onto non-empty folder header appends at end
    const ontoBeta = computeSheetDropTarget(tree, 's-1', { kind: 'folder', folderId: 'f-2' })!;
    expect(ontoBeta.folderId).toBe('f-2');
    expect(ontoBeta.position > 'a0').toBe(true);

    // Drop onto empty folder header succeeds
    const ontoEmpty = computeSheetDropTarget(tree, 's-5', { kind: 'folder', folderId: 'f-3' })!;
    expect(ontoEmpty.folderId).toBe('f-3');
    const movedEmpty = applyOptimisticSheetMove(tree, 's-5', ontoEmpty.folderId, ontoEmpty.position);
    expect(movedEmpty.folders[2]!.sheets.map((s) => s.id)).toEqual(['s-5']);
    expect(movedEmpty.rootSheets.map((s) => s.id)).toEqual(['s-6']);

    // Drop onto root zone appends after s-6
    const ontoRoot = computeSheetDropTarget(tree, 's-4', { kind: 'folder', folderId: null })!;
    expect(ontoRoot.folderId).toBeNull();
    expect(ontoRoot.position > 'a1').toBe(true);
    const movedRoot = applyOptimisticSheetMove(tree, 's-4', ontoRoot.folderId, ontoRoot.position);
    expect(movedRoot.folders[1]!.sheets).toEqual([]);
    expect(movedRoot.rootSheets.map((s) => s.id)).toEqual(['s-5', 's-6', 's-4']);
  });
});
