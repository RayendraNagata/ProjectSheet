import { compareByPosition, keyBetween } from '@/lib/fractional-index';
import type { FolderSummary, Id, SheetSummary, WorkspaceTree } from './types';

export const LAST_SHEET_STORAGE_KEY = 'projectsheet:lastSheetId';

export type SheetDropTarget =
  | { kind: 'sheet'; sheetId: Id }
  | { kind: 'folder'; folderId: Id | null };

export function collectAllSheetIds(tree: WorkspaceTree): Id[] {
  const ids: Id[] = [];
  for (const folder of tree.folders) {
    for (const sheet of folder.sheets) {
      ids.push(sheet.id);
    }
  }
  for (const sheet of tree.rootSheets) {
    ids.push(sheet.id);
  }
  return ids;
}

export function findFirstSheetId(tree: WorkspaceTree): Id | null {
  return collectAllSheetIds(tree)[0] ?? null;
}

export function findSheetById(tree: WorkspaceTree, sheetId: Id): SheetSummary | null {
  for (const folder of tree.folders) {
    const found = folder.sheets.find((s) => s.id === sheetId);
    if (found) {
      return found;
    }
  }
  return tree.rootSheets.find((s) => s.id === sheetId) ?? null;
}

export function resolveLaunchSheetId(
  tree: WorkspaceTree,
  lastVisitedId: string | null,
): Id | null {
  if (lastVisitedId !== null && findSheetById(tree, lastVisitedId) !== null) {
    return lastVisitedId;
  }
  return findFirstSheetId(tree);
}

export function getFallbackSheetIdAfterDelete(
  tree: WorkspaceTree,
  deletedSheetIds: ReadonlySet<Id>,
): Id | null {
  for (const id of collectAllSheetIds(tree)) {
    if (!deletedSheetIds.has(id)) {
      return id;
    }
  }
  return null;
}

function getContainerSheets(tree: WorkspaceTree, folderId: Id | null): readonly SheetSummary[] {
  if (folderId === null) {
    return tree.rootSheets;
  }
  return tree.folders.find((f) => f.id === folderId)?.sheets ?? [];
}

export function computeFolderReorderPosition(
  folders: readonly FolderSummary[],
  activeFolderId: Id,
  overFolderId: Id,
): string | null {
  if (activeFolderId === overFolderId) {
    return null;
  }
  const oldIndex = folders.findIndex((f) => f.id === activeFolderId);
  const overIndex = folders.findIndex((f) => f.id === overFolderId);
  if (oldIndex === -1 || overIndex === -1 || oldIndex === overIndex) {
    return null;
  }

  const prevPos =
    oldIndex < overIndex
      ? folders[overIndex]!.position
      : (folders[overIndex - 1]?.position ?? null);
  const nextPos =
    oldIndex < overIndex
      ? (folders[overIndex + 1]?.position ?? null)
      : folders[overIndex]!.position;
  return keyBetween(prevPos, nextPos);
}

export function computeSheetDropTarget(
  tree: WorkspaceTree,
  activeSheetId: Id,
  target: SheetDropTarget,
): { folderId: Id | null; position: string } | null {
  const activeSheet = findSheetById(tree, activeSheetId);
  if (!activeSheet) {
    return null;
  }

  if (target.kind === 'folder') {
    if (activeSheet.folderId === target.folderId) {
      return null;
    }
    const list = getContainerSheets(tree, target.folderId);
    const lastPos = list.length > 0 ? list[list.length - 1]!.position : null;
    return { folderId: target.folderId, position: keyBetween(lastPos, null) };
  }

  if (target.sheetId === activeSheetId) {
    return null;
  }
  const overSheet = findSheetById(tree, target.sheetId);
  if (!overSheet) {
    return null;
  }

  const targetFolderId = overSheet.folderId;
  const list = getContainerSheets(tree, targetFolderId);
  const overIndex = list.findIndex((s) => s.id === overSheet.id);
  if (overIndex === -1) {
    return null;
  }

  if (activeSheet.folderId === targetFolderId) {
    const oldIndex = list.findIndex((s) => s.id === activeSheetId);
    if (oldIndex === -1 || oldIndex === overIndex) {
      return null;
    }
    const prevPos =
      oldIndex < overIndex ? list[overIndex]!.position : (list[overIndex - 1]?.position ?? null);
    const nextPos =
      oldIndex < overIndex ? (list[overIndex + 1]?.position ?? null) : list[overIndex]!.position;
    return { folderId: targetFolderId, position: keyBetween(prevPos, nextPos) };
  }

  const prevPos = list[overIndex - 1]?.position ?? null;
  return { folderId: targetFolderId, position: keyBetween(prevPos, overSheet.position) };
}

export function applyOptimisticFolderReorder(
  tree: WorkspaceTree,
  folderId: Id,
  position: string,
): WorkspaceTree {
  const nextFolders = tree.folders
    .map((f) => (f.id === folderId ? { ...f, position } : f))
    .sort(compareByPosition);
  return { ...tree, folders: nextFolders };
}

export function applyOptimisticSheetMove(
  tree: WorkspaceTree,
  sheetId: Id,
  targetFolderId: Id | null,
  position: string,
): WorkspaceTree {
  const activeSheet = findSheetById(tree, sheetId);
  if (!activeSheet) {
    return tree;
  }
  const moved: SheetSummary = { ...activeSheet, folderId: targetFolderId, position };

  const nextFolders = tree.folders.map((folder) => {
    const filtered = folder.sheets.filter((s) => s.id !== sheetId);
    if (folder.id === targetFolderId) {
      return { ...folder, sheets: [...filtered, moved].sort(compareByPosition) };
    }
    return filtered.length === folder.sheets.length ? folder : { ...folder, sheets: filtered };
  });

  const filteredRoot = tree.rootSheets.filter((s) => s.id !== sheetId);
  const nextRootSheets =
    targetFolderId === null
      ? [...filteredRoot, moved].sort(compareByPosition)
      : filteredRoot;

  return { ...tree, folders: nextFolders, rootSheets: nextRootSheets };
}
