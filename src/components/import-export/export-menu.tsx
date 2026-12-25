'use client';

import { Download, FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { ErrorEnvelope } from '@/lib/api/errors';
import type { Id } from '@/lib/sheet/types';

export type ExportFormat = 'csv' | 'xlsx';

function fallbackFilename(sheetName: string, format: ExportFormat): string {
  const cleaned = sheetName
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
    .replace(/[.\s]+$/g, '');
  return `${cleaned.length > 0 ? cleaned : 'sheet'}.${format}`;
}

function parseFilenameFromContentDisposition(
  header: string | null,
  sheetName: string,
  format: ExportFormat,
): string {
  if (header) {
    const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(header);
    if (utf8Match?.[1]) {
      try {
        const decoded = decodeURIComponent(utf8Match[1].trim());
        if (decoded.length > 0) {
          return decoded;
        }
      } catch {
        // Fall through to quoted filename fallback.
      }
    }
    const quotedMatch = /filename="([^"]+)"/i.exec(header);
    if (quotedMatch?.[1]) {
      return quotedMatch[1];
    }
  }
  return fallbackFilename(sheetName, format);
}

export async function downloadSheetExport(
  sheetId: Id,
  sheetName: string,
  format: ExportFormat,
): Promise<boolean> {
  try {
    const res = await fetch(`/api/sheets/${encodeURIComponent(sheetId)}/export?format=${format}`, {
      method: 'GET',
      cache: 'no-store',
    });

    if (!res.ok) {
      let message = `Failed to export ${format.toUpperCase()}.`;
      try {
        const envelope = (await res.json()) as Partial<ErrorEnvelope>;
        if (envelope.error?.message) {
          message = envelope.error.message;
        }
      } catch {
        // Keep generic error message when response body is not JSON.
      }
      toast.error(message);
      return false;
    }

    const blob = await res.blob();
    const filename = parseFilenameFromContentDisposition(
      res.headers.get('content-disposition'),
      sheetName,
      format,
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Delay revocation so browsers do not cancel the download before reading the blob.
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
    return true;
  } catch {
    toast.error('Failed to export sheet.');
    return false;
  }
}

export interface ExportMenuProps {
  sheetId: Id;
  sheetName: string;
  disabled?: boolean;
  hasPendingOps?: boolean;
}

export function ExportMenu({
  sheetId,
  sheetName,
  disabled = false,
  hasPendingOps = false,
}: ExportMenuProps) {
  const [downloadingFormat, setDownloadingFormat] = useState<ExportFormat | null>(null);
  const isDownloading = downloadingFormat !== null;
  const isUnavailable = disabled || hasPendingOps || isDownloading;

  const handleExport = async (format: ExportFormat) => {
    if (isUnavailable) {
      return;
    }
    setDownloadingFormat(format);
    try {
      await downloadSheetExport(sheetId, sheetName, format);
    } finally {
      setDownloadingFormat(null);
    }
  };

  if (disabled || hasPendingOps) {
    const tooltipText = hasPendingOps
      ? 'Wait for pending edits to finish saving before exporting'
      : 'Export sheet';
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            aria-label={tooltipText}
            className="focus-visible:ring-ring inline-flex rounded-md focus-visible:ring-2 focus-visible:outline-none"
          >
            <Button type="button" variant="outline" size="xs" disabled aria-label="Export sheet">
              <Download className="size-3.5" aria-hidden="true" />
              <span className="hidden 2xl:inline">Export</span>
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent>{tooltipText}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={isDownloading}
          aria-label="Export sheet"
        >
          {isDownloading ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Download className="size-3.5" aria-hidden="true" />
          )}
          <span className="hidden 2xl:inline">Export</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onSelect={() => void handleExport('csv')}>
          <FileText className="size-4" aria-hidden="true" />
          <span>Export CSV (.csv)</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void handleExport('xlsx')}>
          <FileSpreadsheet className="size-4" aria-hidden="true" />
          <span>Export XLSX (.xlsx)</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
