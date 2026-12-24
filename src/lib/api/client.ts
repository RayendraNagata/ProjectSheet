import type { Condition, FilterDefinition, HighlightStyle } from '@/lib/sheet/conditions';
import type {
  ImportCommitRequest,
  ImportCommitResponse,
  ParsedTable,
} from '@/lib/sheet/import-helpers';
import type { OpsRequest, OpsResponse } from '@/lib/sheet/ops';
import type {
  ConditionalRule,
  FolderSummary,
  Id,
  IsoDate,
  SavedFilter,
  Sheet,
  SheetBundle,
} from '@/lib/sheet/types';
import type { TemplateId } from '@/lib/templates/types';
import type { ErrorCode, ErrorEnvelope } from './errors';

export function isApiClientError(err: unknown): err is ApiClientError {
  return err instanceof ApiClientError;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(status: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (
    init?.body !== undefined &&
    !(init.body instanceof FormData) &&
    !headers.has('content-type')
  ) {
    headers.set('content-type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  if (res.status === 204) {
    return undefined as T;
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // Handled below via status fallback.
  }

  if (!res.ok) {
    const envelope = data as Partial<ErrorEnvelope> | null;
    const err = envelope?.error;
    throw new ApiClientError(
      res.status,
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? `Request failed with status ${res.status}.`,
      err?.details,
    );
  }

  return data as T;
}

export function createFolderApi(name: string): Promise<Omit<FolderSummary, 'sheets'>> {
  return requestJson<Omit<FolderSummary, 'sheets'>>('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
}

export function updateFolderApi(
  folderId: Id,
  patch: { name?: string; position?: string },
): Promise<Omit<FolderSummary, 'sheets'>> {
  return requestJson<Omit<FolderSummary, 'sheets'>>(`/api/folders/${folderId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteFolderApi(folderId: Id): Promise<void> {
  return requestJson<void>(`/api/folders/${folderId}`, {
    method: 'DELETE',
  });
}

export function createSheetApi(input: {
  name: string;
  folderId: Id | null;
  templateId: TemplateId;
}): Promise<{ sheetId: Id }> {
  return requestJson<{ sheetId: Id }>('/api/sheets', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateSheetApi(
  sheetId: Id,
  patch: { name?: string; folderId?: Id | null; position?: string },
): Promise<Sheet> {
  return requestJson<Sheet>(`/api/sheets/${sheetId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteSheetApi(sheetId: Id): Promise<void> {
  return requestJson<void>(`/api/sheets/${sheetId}`, {
    method: 'DELETE',
  });
}

export function duplicateSheetApi(
  sheetId: Id,
  input: {
    name: string;
    folderId: Id | null;
    includeRows: boolean;
    newStartDate: IsoDate | null;
  },
): Promise<{ sheetId: Id }> {
  return requestJson<{ sheetId: Id }>(`/api/sheets/${sheetId}/duplicate`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function getSheetBundleApi(sheetId: Id, signal?: AbortSignal): Promise<SheetBundle> {
  return requestJson<SheetBundle>(
    `/api/sheets/${sheetId}`,
    signal !== undefined ? { signal } : undefined,
  );
}

export function postSheetOpsApi(
  sheetId: Id,
  body: OpsRequest,
  signal?: AbortSignal,
): Promise<OpsResponse> {
  return requestJson<OpsResponse>(`/api/sheets/${sheetId}/ops`, {
    method: 'POST',
    body: JSON.stringify(body),
    ...(signal !== undefined ? { signal } : {}),
  });
}

export function listSavedFiltersApi(sheetId: Id): Promise<SavedFilter[]> {
  return requestJson<SavedFilter[]>(`/api/sheets/${sheetId}/filters`);
}

export function createSavedFilterApi(
  sheetId: Id,
  input: { name: string; definition: FilterDefinition },
): Promise<SavedFilter> {
  return requestJson<SavedFilter>(`/api/sheets/${sheetId}/filters`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateSavedFilterApi(
  sheetId: Id,
  filterId: Id,
  patch: { name?: string; definition?: FilterDefinition; position?: string },
): Promise<SavedFilter> {
  return requestJson<SavedFilter>(`/api/sheets/${sheetId}/filters/${filterId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteSavedFilterApi(sheetId: Id, filterId: Id): Promise<void> {
  return requestJson<void>(`/api/sheets/${sheetId}/filters/${filterId}`, {
    method: 'DELETE',
  });
}

export function listConditionalRulesApi(sheetId: Id): Promise<ConditionalRule[]> {
  return requestJson<ConditionalRule[]>(`/api/sheets/${sheetId}/rules`);
}

export function createConditionalRuleApi(
  sheetId: Id,
  input: {
    condition: Condition;
    target: 'ROW' | 'CELL';
    targetColumnId: Id | null;
    style: HighlightStyle;
    enabled?: boolean;
  },
): Promise<ConditionalRule> {
  return requestJson<ConditionalRule>(`/api/sheets/${sheetId}/rules`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateConditionalRuleApi(
  sheetId: Id,
  ruleId: Id,
  patch: {
    condition?: Condition;
    target?: 'ROW' | 'CELL';
    targetColumnId?: Id | null;
    style?: HighlightStyle;
    enabled?: boolean;
    position?: string;
  },
): Promise<ConditionalRule> {
  return requestJson<ConditionalRule>(`/api/sheets/${sheetId}/rules/${ruleId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function deleteConditionalRuleApi(sheetId: Id, ruleId: Id): Promise<void> {
  return requestJson<void>(`/api/sheets/${sheetId}/rules/${ruleId}`, {
    method: 'DELETE',
  });
}

export function parseImportFileApi(file: File): Promise<ParsedTable> {
  const formData = new FormData();
  formData.append('file', file);
  return requestJson<ParsedTable>('/api/import/parse', {
    method: 'POST',
    body: formData,
  });
}

export function commitImportApi(payload: ImportCommitRequest): Promise<ImportCommitResponse> {
  return requestJson<ImportCommitResponse>('/api/import/commit', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
