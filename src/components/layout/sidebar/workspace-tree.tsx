'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FileSpreadsheet,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { updateFolderApi, updateSheetApi } from '@/lib/api/client';
import {
  applyOptimisticFolderReorder,
  applyOptimisticSheetMove,
  computeFolderReorderPosition,
  computeSheetDropTarget,
  getFallbackSheetIdAfterDelete,
} from '@/lib/sheet/sidebar-tree';
import type { FolderSummary, Id, SheetSummary, WorkspaceTree } from '@/lib/sheet/types';
import { cn } from '@/lib/utils';
import { ImportWizard } from '@/components/import-export/import-wizard';
import { DuplicateSheetDialog } from './duplicate-sheet-dialog';
import {
  CreateFolderDialog,
  DeleteFolderDialog,
  DeleteSheetDialog,
  MoveSheetDialog,
  RenameItemDialog,
  type RenameTarget,
} from './folder-sheet-dialogs';
import { writeLastSheetId } from './last-sheet-storage';
import { NewSheetDialog } from './new-sheet-dialog';

const folderDragId = (id: Id) => `folder:${id}`;
const sheetDragId = (id: Id) => `sheet:${id}`;
const ROOT_DROP_ID = 'root-dropzone';

type DragItem =
  | { kind: 'folder'; folder: FolderSummary }
  | { kind: 'sheet'; sheet: SheetSummary };

function extractActiveSheetId(pathname: string): Id | null {
  const match = /^\/sheets\/([^/]+)/.exec(pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

function SortableSheetRow({
  sheet,
  isActive,
  indented,
  onRename,
  onDuplicate,
  onMove,
  onDelete,
}: {
  sheet: SheetSummary;
  isActive: boolean;
  indented: boolean;
  onRename: (sheet: SheetSummary) => void;
  onDuplicate: (sheet: SheetSummary) => void;
  onMove: (sheet: SheetSummary) => void;
  onDelete: (sheet: SheetSummary) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sheetDragId(sheet.id),
    data: { kind: 'sheet', sheetId: sheet.id },
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        'group flex h-7 items-center gap-0.5 rounded-md pr-1 text-xs',
        indented ? 'pl-5' : 'pl-1',
        isActive
          ? 'bg-accent text-accent-foreground font-medium'
          : 'text-foreground/85 hover:bg-muted/80',
        isDragging && 'opacity-40',
      )}
    >
      <button
        type="button"
        aria-label={`Drag sheet ${sheet.name}`}
        className="text-muted-foreground/60 hover:text-foreground focus-visible:ring-ring/50 flex size-4 shrink-0 cursor-grab items-center justify-center rounded opacity-0 outline-none group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-3" />
      </button>
      <Link
        href={`/sheets/${sheet.id}`}
        aria-current={isActive ? 'page' : undefined}
        className="focus-visible:ring-ring/50 flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 outline-none focus-visible:ring-2"
      >
        <FileSpreadsheet className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{sheet.name}</span>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Actions for sheet ${sheet.name}`}
            className="text-muted-foreground opacity-70 focus-visible:opacity-100 data-[state=open]:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-40">
          <DropdownMenuItem onSelect={() => onRename(sheet)}>
            <Pencil />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onDuplicate(sheet)}>
            <Copy />
            Duplicate…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onMove(sheet)}>
            <FolderInput />
            Move to…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => onDelete(sheet)}>
            <Trash2 />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function SortableFolderRow({
  folder,
  collapsed,
  activeSheetId,
  draggingSheet,
  onToggle,
  onNewSheet,
  onImportSheet,
  onRenameFolder,
  onDeleteFolder,
  onRenameSheet,
  onDuplicateSheet,
  onMoveSheet,
  onDeleteSheet,
}: {
  folder: FolderSummary;
  collapsed: boolean;
  activeSheetId: Id | null;
  draggingSheet: boolean;
  onToggle: (folderId: Id) => void;
  onNewSheet: (folderId: Id) => void;
  onImportSheet: (folderId: Id) => void;
  onRenameFolder: (folder: FolderSummary) => void;
  onDeleteFolder: (folder: FolderSummary) => void;
  onRenameSheet: (sheet: SheetSummary) => void;
  onDuplicateSheet: (sheet: SheetSummary) => void;
  onMoveSheet: (sheet: SheetSummary) => void;
  onDeleteSheet: (sheet: SheetSummary) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging, isOver } =
    useSortable({
      id: folderDragId(folder.id),
      data: { kind: 'folder', folderId: folder.id },
    });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('flex flex-col', isDragging && 'opacity-40')}
    >
      <div
        className={cn(
          'group flex h-7 items-center gap-0.5 rounded-md pr-1 pl-1 text-xs transition-colors',
          draggingSheet && isOver
            ? 'bg-accent ring-ring/60 ring-1'
            : 'text-foreground hover:bg-muted/80',
        )}
      >
        <button
          type="button"
          aria-label={`Drag folder ${folder.name}`}
          className="text-muted-foreground/60 hover:text-foreground focus-visible:ring-ring/50 flex size-4 shrink-0 cursor-grab items-center justify-center rounded opacity-0 outline-none group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-3" />
        </button>
        <button
          type="button"
          onClick={() => onToggle(folder.id)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${folder.name}` : `Collapse ${folder.name}`}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex size-4 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-2"
        >
          {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </button>
        <button
          type="button"
          onClick={() => onToggle(folder.id)}
          className="focus-visible:ring-ring/50 flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left font-medium outline-none focus-visible:ring-2"
        >
          {collapsed ? (
            <Folder className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <FolderOpen className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{folder.name}</span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Actions for folder ${folder.name}`}
              className="text-muted-foreground opacity-70 focus-visible:opacity-100 data-[state=open]:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
            >
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuItem onSelect={() => onNewSheet(folder.id)}>
              <Plus />
              New sheet in folder
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onImportSheet(folder.id)}>
              <Upload />
              Import into folder…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onRenameFolder(folder)}>
              <Pencil />
              Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => onDeleteFolder(folder)}>
              <Trash2 />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {!collapsed ? (
        <div className="flex flex-col gap-0.5 py-0.5">
          <SortableContext
            items={folder.sheets.map((s) => sheetDragId(s.id))}
            strategy={verticalListSortingStrategy}
          >
            {folder.sheets.map((sheet) => (
              <SortableSheetRow
                key={sheet.id}
                sheet={sheet}
                isActive={sheet.id === activeSheetId}
                indented
                onRename={onRenameSheet}
                onDuplicate={onDuplicateSheet}
                onMove={onMoveSheet}
                onDelete={onDeleteSheet}
              />
            ))}
          </SortableContext>
          {folder.sheets.length === 0 ? (
            <p className="text-muted-foreground/70 py-1 pr-2 pl-9 text-[11px] italic">
              Empty folder
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function RootDropZone({
  sheets,
  activeSheetId,
  showHint,
  onRenameSheet,
  onDuplicateSheet,
  onMoveSheet,
  onDeleteSheet,
}: {
  sheets: readonly SheetSummary[];
  activeSheetId: Id | null;
  showHint: boolean;
  onRenameSheet: (sheet: SheetSummary) => void;
  onDuplicateSheet: (sheet: SheetSummary) => void;
  onMoveSheet: (sheet: SheetSummary) => void;
  onDeleteSheet: (sheet: SheetSummary) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: ROOT_DROP_ID,
    data: { kind: 'root' },
  });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'mt-1 flex min-h-6 flex-col gap-0.5 rounded-md transition-colors',
        showHint && 'border border-dashed px-1 py-1',
        showHint && (isOver ? 'border-ring bg-accent/60' : 'border-border'),
      )}
    >
      <SortableContext
        items={sheets.map((s) => sheetDragId(s.id))}
        strategy={verticalListSortingStrategy}
      >
        {sheets.map((sheet) => (
          <SortableSheetRow
            key={sheet.id}
            sheet={sheet}
            isActive={sheet.id === activeSheetId}
            indented={false}
            onRename={onRenameSheet}
            onDuplicate={onDuplicateSheet}
            onMove={onMoveSheet}
            onDelete={onDeleteSheet}
          />
        ))}
      </SortableContext>
      {showHint && sheets.length === 0 ? (
        <p className="text-muted-foreground px-2 py-0.5 text-[11px]">Drop here for root level</p>
      ) : null}
    </div>
  );
}

export function WorkspaceTree({ tree }: { tree: WorkspaceTree }) {
  const router = useRouter();
  const pathname = usePathname();
  const activeSheetId = extractActiveSheetId(pathname);

  // Scoped to the server prop reference so router.refresh() automatically clears the optimistic override.
  const [optimistic, setOptimistic] = useState<{ base: WorkspaceTree; value: WorkspaceTree } | null>(
    null,
  );
  const displayTree = optimistic?.base === tree ? optimistic.value : tree;

  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<Id>>(() => new Set());
  const [activeDrag, setActiveDrag] = useState<DragItem | null>(null);

  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newSheetState, setNewSheetState] = useState<{ open: boolean; folderId: Id | null }>({
    open: false,
    folderId: null,
  });
  const [importState, setImportState] = useState<{ open: boolean; folderId: Id | null }>({
    open: false,
    folderId: null,
  });
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [duplicateSheet, setDuplicateSheet] = useState<SheetSummary | null>(null);
  const [moveSheet, setMoveSheet] = useState<SheetSummary | null>(null);
  const [deleteFolder, setDeleteFolder] = useState<FolderSummary | null>(null);
  const [deleteSheet, setDeleteSheet] = useState<SheetSummary | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function toggleFolder(folderId: Id) {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  }

  function handleDeletedSheets(deletedSheetIds: ReadonlySet<Id>) {
    if (activeSheetId !== null && deletedSheetIds.has(activeSheetId)) {
      const fallbackId = getFallbackSheetIdAfterDelete(displayTree, deletedSheetIds);
      writeLastSheetId(fallbackId);
      router.push(fallbackId ? `/sheets/${fallbackId}` : '/');
    }
    router.refresh();
  }

  function handleDragStart(event: DragStartEvent) {
    const data = event.active.data.current;
    if (data?.kind === 'folder') {
      const folder = displayTree.folders.find((f) => f.id === data.folderId);
      if (folder) setActiveDrag({ kind: 'folder', folder });
    } else if (data?.kind === 'sheet') {
      const sheetId = data.sheetId as Id;
      for (const f of displayTree.folders) {
        const s = f.sheets.find((item) => item.id === sheetId);
        if (s) {
          setActiveDrag({ kind: 'sheet', sheet: s });
          return;
        }
      }
      const rootSheet = displayTree.rootSheets.find((s) => s.id === sheetId);
      if (rootSheet) setActiveDrag({ kind: 'sheet', sheet: rootSheet });
    }
  }

  async function handleDragEnd(event: DragEndEvent) {
    setActiveDrag(null);
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }

    const activeData = active.data.current;
    const overData = over.data.current;

    if (activeData?.kind === 'folder' && overData?.kind === 'folder') {
      const activeFolderId = activeData.folderId as Id;
      const overFolderId = overData.folderId as Id;
      const position = computeFolderReorderPosition(
        displayTree.folders,
        activeFolderId,
        overFolderId,
      );
      if (position === null) {
        return;
      }
      setOptimistic({
        base: tree,
        value: applyOptimisticFolderReorder(displayTree, activeFolderId, position),
      });
      try {
        await updateFolderApi(activeFolderId, { position });
        router.refresh();
      } catch (err) {
        setOptimistic(null);
        toast.error(err instanceof Error ? err.message : 'Failed to reorder folder.');
      }
      return;
    }

    if (activeData?.kind === 'sheet') {
      const activeSheetId = activeData.sheetId as Id;
      const target =
        overData?.kind === 'sheet'
          ? ({ kind: 'sheet', sheetId: overData.sheetId as Id } as const)
          : overData?.kind === 'folder'
            ? ({ kind: 'folder', folderId: overData.folderId as Id } as const)
            : over.id === ROOT_DROP_ID
              ? ({ kind: 'folder', folderId: null } as const)
              : null;
      if (!target) {
        return;
      }
      const move = computeSheetDropTarget(displayTree, activeSheetId, target);
      if (!move) {
        return;
      }
      setOptimistic({
        base: tree,
        value: applyOptimisticSheetMove(displayTree, activeSheetId, move.folderId, move.position),
      });
      try {
        await updateSheetApi(activeSheetId, move);
        router.refresh();
      } catch (err) {
        setOptimistic(null);
        toast.error(err instanceof Error ? err.message : 'Failed to move sheet.');
      }
    }
  }

  const draggingSheet = activeDrag?.kind === 'sheet';
  const showRootHint = draggingSheet && activeDrag.sheet.folderId !== null;
  const hasAnyItems = displayTree.folders.length > 0 || displayTree.rootSheets.length > 0;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex h-7 items-center justify-between px-2">
        <span className="text-muted-foreground truncate text-[11px] font-medium tracking-wider uppercase">
          {displayTree.workspace.name}
        </span>
        <div className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="New folder"
                onClick={() => setCreateFolderOpen(true)}
                className="text-muted-foreground hover:text-foreground"
              >
                <FolderPlus className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">New folder</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Import CSV or XLSX"
                onClick={() => setImportState({ open: true, folderId: null })}
                className="text-muted-foreground hover:text-foreground"
              >
                <Upload className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">Import CSV / XLSX</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="New sheet"
                onClick={() => setNewSheetState({ open: true, folderId: null })}
                className="text-muted-foreground hover:text-foreground"
              >
                <Plus className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">New sheet</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {!hasAnyItems ? (
        <p className="text-muted-foreground px-2 py-2 text-xs">No sheets yet.</p>
      ) : (
        <DndContext
          id="workspace-tree-dnd"
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={() => setActiveDrag(null)}
        >
          <nav aria-label="Folders and sheets" className="flex flex-col gap-0.5">
            <SortableContext
              items={displayTree.folders.map((f) => folderDragId(f.id))}
              strategy={verticalListSortingStrategy}
            >
              {displayTree.folders.map((folder) => (
                <SortableFolderRow
                  key={folder.id}
                  folder={folder}
                  collapsed={collapsedFolders.has(folder.id)}
                  activeSheetId={activeSheetId}
                  draggingSheet={draggingSheet}
                  onToggle={toggleFolder}
                  onNewSheet={(folderId) => setNewSheetState({ open: true, folderId })}
                  onImportSheet={(folderId) => setImportState({ open: true, folderId })}
                  onRenameFolder={(f) =>
                    setRenameTarget({ kind: 'folder', id: f.id, currentName: f.name })
                  }
                  onDeleteFolder={setDeleteFolder}
                  onRenameSheet={(s) =>
                    setRenameTarget({ kind: 'sheet', id: s.id, currentName: s.name })
                  }
                  onDuplicateSheet={setDuplicateSheet}
                  onMoveSheet={setMoveSheet}
                  onDeleteSheet={setDeleteSheet}
                />
              ))}
            </SortableContext>

            <RootDropZone
              sheets={displayTree.rootSheets}
              activeSheetId={activeSheetId}
              showHint={showRootHint}
              onRenameSheet={(s) =>
                setRenameTarget({ kind: 'sheet', id: s.id, currentName: s.name })
              }
              onDuplicateSheet={setDuplicateSheet}
              onMoveSheet={setMoveSheet}
              onDeleteSheet={setDeleteSheet}
            />
          </nav>

          <DragOverlay>
            {activeDrag ? (
              <div className="bg-popover text-popover-foreground ring-border flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium shadow-md ring-1">
                {activeDrag.kind === 'folder' ? (
                  <>
                    <Folder className="text-muted-foreground size-3.5 shrink-0" />
                    <span className="truncate">{activeDrag.folder.name}</span>
                  </>
                ) : (
                  <>
                    <FileSpreadsheet className="text-muted-foreground size-3.5 shrink-0" />
                    <span className="truncate">{activeDrag.sheet.name}</span>
                  </>
                )}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      <CreateFolderDialog open={createFolderOpen} onOpenChange={setCreateFolderOpen} />
      <NewSheetDialog
        open={newSheetState.open}
        onOpenChange={(open) => setNewSheetState((prev) => ({ ...prev, open }))}
        folders={displayTree.folders}
        defaultFolderId={newSheetState.folderId}
      />
      <ImportWizard
        open={importState.open}
        onOpenChange={(open) => setImportState((prev) => ({ ...prev, open }))}
        folders={displayTree.folders}
        defaultFolderId={importState.folderId}
      />
      <RenameItemDialog target={renameTarget} onClose={() => setRenameTarget(null)} />
      <DuplicateSheetDialog
        sheet={duplicateSheet}
        folders={displayTree.folders}
        onClose={() => setDuplicateSheet(null)}
      />
      <MoveSheetDialog
        sheet={moveSheet}
        folders={displayTree.folders}
        onClose={() => setMoveSheet(null)}
      />
      <DeleteFolderDialog
        folder={deleteFolder}
        onClose={() => setDeleteFolder(null)}
        onDeleted={handleDeletedSheets}
      />
      <DeleteSheetDialog
        sheet={deleteSheet}
        onClose={() => setDeleteSheet(null)}
        onDeleted={handleDeletedSheets}
      />
    </div>
  );
}
