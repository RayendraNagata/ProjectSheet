import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppError, errorCodeToHttpStatus } from '@/lib/api/errors';
import { errorResponse, handleRoute, jsonOk, parseJsonBody } from '@/lib/api/http';
import {
  createRuleSchema,
  createSheetSchema,
  updateFolderSchema,
} from '@/lib/validation/api-schemas';
import { OPS_MAX_BATCH_SIZE, opsRequestSchema } from '@/lib/validation/ops-schema';

describe('errorCodeToHttpStatus & errorResponse', () => {
  it('maps error codes to documented HTTP statuses', () => {
    expect(errorCodeToHttpStatus('VALIDATION_ERROR')).toBe(400);
    expect(errorCodeToHttpStatus('NOT_FOUND')).toBe(404);
    expect(errorCodeToHttpStatus('VERSION_CONFLICT')).toBe(409);
    expect(errorCodeToHttpStatus('PAYLOAD_TOO_LARGE')).toBe(413);
    expect(errorCodeToHttpStatus('CYCLE_DEPENDENCY')).toBe(422);
    expect(errorCodeToHttpStatus('READ_ONLY_CELL')).toBe(422);
    expect(errorCodeToHttpStatus('INVALID_COLUMN_MAPPING')).toBe(422);
    expect(errorCodeToHttpStatus('IMPORT_PARSE_FAILED')).toBe(422);
    expect(errorCodeToHttpStatus('INTERNAL_ERROR')).toBe(500);
  });

  it('formats AppError, ZodError, SyntaxError, and unknown Error envelopes', async () => {
    const appRes = errorResponse(
      AppError.fromDomainError({
        code: 'CYCLE_DEPENDENCY',
        message: 'Cycle detected',
        details: ['r1', 'r2', 'r1'],
      }),
    );
    expect(appRes.status).toBe(422);
    expect(await appRes.json()).toEqual({
      error: { code: 'CYCLE_DEPENDENCY', message: 'Cycle detected', details: ['r1', 'r2', 'r1'] },
    });

    const parsed = z.object({ name: z.string().min(2) }).safeParse({ name: '' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const zodRes = errorResponse(parsed.error);
      expect(zodRes.status).toBe(400);
      const body = await zodRes.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(body.error.details.issues)).toBe(true);
      expect(body.error.details.issues[0].path).toBe('name');
    }

    const synRes = errorResponse(new SyntaxError('bad json'));
    expect(synRes.status).toBe(400);
    expect((await synRes.json()).error.code).toBe('VALIDATION_ERROR');

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unkRes = errorResponse(new Error('secret db detail'));
    consoleSpy.mockRestore();
    expect(unkRes.status).toBe(500);
    const unkBody = await unkRes.json();
    expect(unkBody.error.code).toBe('INTERNAL_ERROR');
    expect(unkBody.error.message).not.toContain('secret');
  });
});

describe('parseJsonBody & handleRoute', () => {
  const schema = z.object({ text: z.string() });

  it('parses valid JSON and returns 400 on malformed JSON or schema failure', async () => {
    const okReq = new Request('http://localhost/test', {
      method: 'POST',
      body: JSON.stringify({ text: 'hello' }),
    });
    expect(await parseJsonBody(okReq, schema)).toEqual({ text: 'hello' });

    const badJsonRes = await handleRoute(async () =>
      jsonOk(
        await parseJsonBody(
          new Request('http://localhost/test', { method: 'POST', body: '{oops' }),
          schema,
        ),
      ),
    );
    expect(badJsonRes.status).toBe(400);
    expect((await badJsonRes.json()).error.code).toBe('VALIDATION_ERROR');

    const badSchemaRes = await handleRoute(async () =>
      jsonOk(
        await parseJsonBody(
          new Request('http://localhost/test', { method: 'POST', body: JSON.stringify({ text: 123 }) }),
          schema,
        ),
      ),
    );
    expect(badSchemaRes.status).toBe(400);
    expect((await badSchemaRes.json()).error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces maxBytes against both Content-Length and actual UTF-8 byte length', async () => {
    // Declared header exceeds limit
    const headerReq = new Request('http://localhost/test', {
      method: 'POST',
      headers: { 'content-length': '100' },
      body: JSON.stringify({ text: 'hi' }),
    });
    const headerRes = await handleRoute(async () =>
      jsonOk(await parseJsonBody(headerReq, schema, { maxBytes: 10 })),
    );
    expect(headerRes.status).toBe(413);
    expect((await headerRes.json()).error.code).toBe('PAYLOAD_TOO_LARGE');

    // No Content-Length header; multibyte UTF-8 pushes actual byte size over limit (JS .length <= 16, bytes > 16)
    const body = JSON.stringify({ text: '🎉🎉' }); // 12 chars + JSON overhead = 20 UTF-8 bytes
    expect(body.length).toBeLessThan(20);
    expect(Buffer.byteLength(body, 'utf8')).toBeGreaterThan(16);

    const streamReq = new Request('http://localhost/test', { method: 'POST', body });
    const streamRes = await handleRoute(async () =>
      jsonOk(await parseJsonBody(streamReq, schema, { maxBytes: 16 })),
    );
    expect(streamRes.status).toBe(413);
    expect((await streamRes.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('validation schemas', () => {
  it('validates opsRequestSchema batch bounds and op variants', () => {
    expect(
      opsRequestSchema.safeParse({
        baseVersion: 0,
        clientBatchId: 'batch-1',
        ops: [{ type: 'cell.set', rowId: 'r1', columnId: 'c1', value: 'hello' }],
      }).success,
    ).toBe(true);

    expect(
      opsRequestSchema.safeParse({ baseVersion: 0, clientBatchId: 'b', ops: [] }).success,
    ).toBe(false);

    const tooMany = Array.from({ length: OPS_MAX_BATCH_SIZE + 1 }, () => ({
      type: 'column.delete' as const,
      columnId: 'c1',
    }));
    expect(
      opsRequestSchema.safeParse({ baseVersion: 0, clientBatchId: 'b', ops: tooMany }).success,
    ).toBe(false);
  });

  it('validates api-schemas constraints', () => {
    expect(
      createSheetSchema.safeParse({
        name: 'Plan',
        folderId: null,
        templateId: 'project-plan-gantt',
      }).success,
    ).toBe(true);

    expect(updateFolderSchema.safeParse({}).success).toBe(false);

    expect(
      createRuleSchema.safeParse({
        condition: { columnId: 'c1', operator: 'IS_NOT_EMPTY', value: null },
        target: 'CELL',
        targetColumnId: null,
        style: { background: 'red', textColor: null, bold: false, strikethrough: false },
      }).success,
    ).toBe(false);
  });
});
