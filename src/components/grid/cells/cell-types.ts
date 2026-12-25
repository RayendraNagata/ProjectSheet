import type { CellValue, Column, Id } from '@/lib/sheet/types';

export type CellCommitMove = 'down' | 'next' | 'prev' | null;
export type CellCommitTrigger = 'keyboard' | 'blur' | 'action';

export interface CellCommitOptions {
  moveAfter?: CellCommitMove;
  trigger?: CellCommitTrigger;
}

export type CellCommitResult =
  | { ok: true; skipped: boolean }
  | { ok: false; message: string };

export interface GridCellRenderProps<T extends Column = Column> {
  column: T;
  value: CellValue | undefined;
  rowId: Id;
  displayNumber: number;
  predecessorText?: string;
  placeholder?: string;
  isParent: boolean;
  isReadOnly: boolean;
  isEditing?: boolean;
  initialInput?: string;
  onCommit?: (nextValue: CellValue | undefined, options?: CellCommitOptions) => CellCommitResult;
  onCancel?: (options?: { restoreFocus?: boolean }) => void;
  onStartEdit?: (rowId: Id, columnId: Id) => void;
  onEditSelectOptions?: (columnId: Id) => void;
}
