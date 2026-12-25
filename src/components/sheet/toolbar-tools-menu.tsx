'use client';

import {
  Bell,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Keyboard,
  ListChevronsDownUp,
  ListChevronsUpDown,
  ListIndentDecrease,
  ListIndentIncrease,
  Loader2,
  MoreHorizontal,
  Paintbrush,
  Settings,
} from 'lucide-react';
import { useState } from 'react';
import {
  downloadSheetExport,
  type ExportFormat,
} from '@/components/import-export/export-menu';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Column, Id } from '@/lib/sheet/types';
import { formatModShortcut, useIsMacPlatform } from './keyboard-shortcuts';

export interface ToolbarToolsMenuProps {
  sheetId?: Id;
  sheetName?: string;
  disabled?: boolean;
  hasPendingOps?: boolean;
  isViewGated?: boolean;
  isKanbanView?: boolean;
  showGanttControls?: boolean;
  canIndent?: boolean;
  canOutdent?: boolean;
  isHierarchyLocked?: boolean;
  canExpandAll?: boolean;
  canCollapseAll?: boolean;
  isCollapseLocked?: boolean;
  onIndent?: () => void;
  onOutdent?: () => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  hiddenColumns?: readonly Column[];
  onShowColumn?: (columnId: Id) => void;
  onShowAllHiddenColumns?: () => void;
  showAlerts?: boolean;
  hasEndDateMapping?: boolean;
  onToggleShowAlerts?: (showAlerts: boolean) => void;
  enabledRuleCount?: number;
  onOpenFormattingRules?: () => void;
  onOpenSettings?: () => void;
  onOpenShortcuts?: () => void;
}

export function ToolbarToolsMenu({
  sheetId,
  sheetName,
  disabled = false,
  hasPendingOps = false,
  isViewGated = false,
  isKanbanView = false,
  showGanttControls = false,
  canIndent = false,
  canOutdent = false,
  isHierarchyLocked = false,
  canExpandAll = false,
  canCollapseAll = false,
  isCollapseLocked = false,
  onIndent,
  onOutdent,
  onExpandAll,
  onCollapseAll,
  hiddenColumns = [],
  onShowColumn,
  onShowAllHiddenColumns,
  showAlerts = true,
  hasEndDateMapping = false,
  onToggleShowAlerts,
  enabledRuleCount = 0,
  onOpenFormattingRules,
  onOpenSettings,
  onOpenShortcuts,
}: ToolbarToolsMenuProps) {
  const isMac = useIsMacPlatform();
  const [downloadingFormat, setDownloadingFormat] = useState<ExportFormat | null>(null);
  const isDownloading = downloadingFormat !== null;

  const hasGridHierarchySection =
    !isViewGated &&
    !isKanbanView &&
    !showGanttControls &&
    Boolean(onOutdent || onIndent || onExpandAll || onCollapseAll);

  const hasAlertsItem = !isViewGated && hasEndDateMapping && onToggleShowAlerts !== undefined;
  const hasHiddenColumnsItem =
    !isViewGated && !isKanbanView && hiddenColumns.length > 0 && onShowColumn !== undefined;
  const hasDisplaySection =
    !isViewGated && (onOpenFormattingRules !== undefined || hasAlertsItem || hasHiddenColumnsItem);
  const hasExportSection = !isViewGated && sheetId !== undefined && sheetName !== undefined;
  const hasSettingsItem = onOpenSettings !== undefined;

  if (!hasGridHierarchySection && !hasDisplaySection && !hasExportSection && !hasSettingsItem) {
    return null;
  }

  const handleExport = async (format: ExportFormat) => {
    if (!sheetId || !sheetName || hasPendingOps || isDownloading) {
      return;
    }
    setDownloadingFormat(format);
    try {
      await downloadSheetExport(sheetId, sheetName, format);
    } finally {
      setDownloadingFormat(null);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={disabled}
          aria-label="More sheet tools"
          className="relative"
        >
          <MoreHorizontal className="size-3.5" aria-hidden="true" />
          {enabledRuleCount > 0 ? (
            <span
              aria-hidden="true"
              className="bg-primary absolute -top-0.5 -right-0.5 size-1.5 rounded-full"
            />
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {hasGridHierarchySection ? (
          <>
            <DropdownMenuGroup className="xl:hidden">
              <DropdownMenuLabel>Hierarchy</DropdownMenuLabel>
              {onOutdent ? (
                <DropdownMenuItem
                  disabled={disabled || !canOutdent || isHierarchyLocked}
                  onSelect={onOutdent}
                >
                  <ListIndentDecrease className="size-4" aria-hidden="true" />
                  <span>Outdent</span>
                  <DropdownMenuShortcut>{formatModShortcut('[', isMac)}</DropdownMenuShortcut>
                </DropdownMenuItem>
              ) : null}
              {onIndent ? (
                <DropdownMenuItem
                  disabled={disabled || !canIndent || isHierarchyLocked}
                  onSelect={onIndent}
                >
                  <ListIndentIncrease className="size-4" aria-hidden="true" />
                  <span>Indent</span>
                  <DropdownMenuShortcut>{formatModShortcut(']', isMac)}</DropdownMenuShortcut>
                </DropdownMenuItem>
              ) : null}
              {onExpandAll ? (
                <DropdownMenuItem
                  disabled={disabled || !canExpandAll || isCollapseLocked}
                  onSelect={onExpandAll}
                >
                  <ListChevronsUpDown className="size-4" aria-hidden="true" />
                  <span>Expand all</span>
                </DropdownMenuItem>
              ) : null}
              {onCollapseAll ? (
                <DropdownMenuItem
                  disabled={disabled || !canCollapseAll || isCollapseLocked}
                  onSelect={onCollapseAll}
                >
                  <ListChevronsDownUp className="size-4" aria-hidden="true" />
                  <span>Collapse all</span>
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
            {hasDisplaySection || hasExportSection ? (
              <DropdownMenuSeparator className="xl:hidden" />
            ) : null}
          </>
        ) : null}

        {hasDisplaySection ? (
          <DropdownMenuGroup>
            {onOpenFormattingRules ? (
              <DropdownMenuItem disabled={disabled} onSelect={onOpenFormattingRules}>
                <Paintbrush className="size-4" aria-hidden="true" />
                <span>Conditional formatting</span>
                {enabledRuleCount > 0 ? (
                  <span className="bg-primary text-primary-foreground ml-auto rounded-full px-1.5 text-[10px] leading-4 font-semibold tabular-nums">
                    {enabledRuleCount}
                  </span>
                ) : null}
              </DropdownMenuItem>
            ) : null}

            {hasAlertsItem && onToggleShowAlerts ? (
              <DropdownMenuCheckboxItem
                checked={showAlerts}
                disabled={disabled}
                onCheckedChange={(checked) => onToggleShowAlerts(checked === true)}
              >
                <Bell className="size-4" aria-hidden="true" />
                <span>Visual alerts</span>
              </DropdownMenuCheckboxItem>
            ) : null}

            {hasHiddenColumnsItem && onShowColumn ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={disabled}>
                  <EyeOff className="size-4" aria-hidden="true" />
                  <span>Hidden columns ({hiddenColumns.length})</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-64 w-56 overflow-y-auto">
                  {onShowAllHiddenColumns ? (
                    <>
                      <DropdownMenuItem onSelect={onShowAllHiddenColumns}>
                        <Eye className="size-4" aria-hidden="true" />
                        <span>Show all hidden columns</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  ) : null}
                  {hiddenColumns.map((col) => (
                    <DropdownMenuItem key={col.id} onSelect={() => onShowColumn(col.id)}>
                      <Eye className="size-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{col.name}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : null}
          </DropdownMenuGroup>
        ) : null}

        {hasExportSection && sheetId && sheetName ? (
          <>
            {hasDisplaySection ? <DropdownMenuSeparator /> : null}
            <DropdownMenuGroup>
              <DropdownMenuLabel>
                Export{hasPendingOps ? ' (saving edits…)' : ''}
              </DropdownMenuLabel>
              <DropdownMenuItem
                disabled={disabled || hasPendingOps || isDownloading}
                onSelect={() => void handleExport('csv')}
              >
                {downloadingFormat === 'csv' ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <FileText className="size-4" aria-hidden="true" />
                )}
                <span>Export CSV (.csv)</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={disabled || hasPendingOps || isDownloading}
                onSelect={() => void handleExport('xlsx')}
              >
                {downloadingFormat === 'xlsx' ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <FileSpreadsheet className="size-4" aria-hidden="true" />
                )}
                <span>Export XLSX (.xlsx)</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        ) : null}

        {hasSettingsItem && onOpenSettings ? (
          <>
            {hasDisplaySection || hasExportSection ? (
              <DropdownMenuSeparator className="xl:hidden" />
            ) : null}
            <DropdownMenuItem
              className="xl:hidden"
              disabled={disabled}
              onSelect={onOpenSettings}
            >
              <Settings className="size-4" aria-hidden="true" />
              <span>Sheet settings</span>
            </DropdownMenuItem>
          </>
        ) : null}

        {onOpenShortcuts ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={disabled} onSelect={onOpenShortcuts}>
              <Keyboard className="size-4" aria-hidden="true" />
              <span>Keyboard shortcuts</span>
              <DropdownMenuShortcut>?</DropdownMenuShortcut>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
