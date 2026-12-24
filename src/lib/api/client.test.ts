import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  getSheetBundleApi,
  isApiClientError,
  postSheetOpsApi,
} from './client';

describe('api/client', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls GET /api/sheets/:sheetId with optional AbortSignal', async () => {
    const bundle = { sheet: { id: 'sheet-1', version: 3 } };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(bundle), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const controller = new AbortController();
    const res = await getSheetBundleApi('sheet-1', controller.signal);

    expect(res).toEqual(bundle);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/sheets/sheet-1');
    expect(init?.signal).toBe(controller.signal);
  });

  it('calls POST /api/sheets/:sheetId/ops with JSON content type and body', async () => {
    const payload = { version: 4, patch: {}, warnings: [] };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const body = {
      baseVersion: 3,
      clientBatchId: 'batch-1',
      ops: [{ type: 'row.update' as const, rowId: 'r1', patch: { collapsed: true } }],
    };
    const res = await postSheetOpsApi('sheet-1', body);

    expect(res).toEqual(payload);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/sheets/sheet-1/ops');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify(body));
    const headers = new Headers(init?.headers);
    expect(headers.get('content-type')).toBe('application/json');
  });

  it('preserves HTTP status, ErrorCode, message, and details for JSON 409 and 422 errors', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 'VERSION_CONFLICT',
            message: 'Stale version',
            details: { currentVersion: 5 },
          },
        }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      ),
    );

    await expect(getSheetBundleApi('sheet-1')).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 409,
      code: 'VERSION_CONFLICT',
      message: 'Stale version',
      details: { currentVersion: 5 },
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: 'CYCLE_DEPENDENCY', message: 'Cycle detected' },
        }),
        { status: 422, headers: { 'content-type': 'application/json' } },
      ),
    );

    try {
      await postSheetOpsApi('sheet-1', { baseVersion: 1, clientBatchId: 'b1', ops: [] });
      expect.unreachable('Expected ApiClientError');
    } catch (err) {
      expect(isApiClientError(err)).toBe(true);
      expect((err as ApiClientError).status).toBe(422);
      expect((err as ApiClientError).code).toBe('CYCLE_DEPENDENCY');
      expect((err as ApiClientError).message).toBe('Cycle detected');
    }
  });

  it('throws ApiClientError preserving HTTP status for empty or non-JSON 5xx responses', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 502 }));
    await expect(
      postSheetOpsApi('sheet-1', { baseVersion: 1, clientBatchId: 'b1', ops: [] }),
    ).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 502,
      code: 'INTERNAL_ERROR',
      message: 'Request failed with status 502.',
    });

    fetchMock.mockResolvedValueOnce(
      new Response('<html>503 Service Unavailable</html>', {
        status: 503,
        headers: { 'content-type': 'text/html' },
      }),
    );
    await expect(getSheetBundleApi('sheet-1')).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 503,
      code: 'INTERNAL_ERROR',
      message: 'Request failed with status 503.',
    });
  });

  it('propagates network errors without wrapping in ApiClientError', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    try {
      await getSheetBundleApi('sheet-1');
      expect.unreachable('Expected TypeError');
    } catch (err) {
      expect(isApiClientError(err)).toBe(false);
      expect(err).toBeInstanceOf(TypeError);
    }
  });
});
