import { NextResponse } from 'next/server';
import { ZodError, type z } from 'zod';
import { AppError, type ErrorEnvelope } from './errors';

export function jsonOk<T>(data: T, status = 200): NextResponse<T> {
  return NextResponse.json(data, { status });
}

export function noContent(): NextResponse {
  return new NextResponse(null, { status: 204 });
}

export function errorResponse(err: unknown): NextResponse<ErrorEnvelope> {
  if (err instanceof AppError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      },
      { status: err.status },
    );
  }

  if (err instanceof ZodError) {
    const issues = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    const firstMessage = issues[0]?.message ?? 'Invalid request payload.';
    return NextResponse.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: firstMessage,
          details: { issues },
        },
      },
      { status: 400 },
    );
  }

  if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'Invalid JSON body.' } },
      { status: 400 },
    );
  }

  console.error('Unhandled API error:', err);
  return NextResponse.json(
    { error: { code: 'INTERNAL_ERROR', message: 'An unexpected internal error occurred.' } },
    { status: 500 },
  );
}

export async function parseJsonBody<T>(
  req: Request,
  schema: z.ZodType<T>,
  options?: { maxBytes?: number },
): Promise<T> {
  if (options?.maxBytes !== undefined) {
    const header = req.headers.get('content-length');
    if (header !== null) {
      const declared = Number(header);
      if (Number.isFinite(declared) && declared > options.maxBytes) {
        throw new AppError(
          'PAYLOAD_TOO_LARGE',
          `Request body exceeds ${options.maxBytes} bytes.`,
        );
      }
    }
  }

  const text = await req.text();
  if (options?.maxBytes !== undefined && Buffer.byteLength(text, 'utf8') > options.maxBytes) {
    throw new AppError('PAYLOAD_TOO_LARGE', `Request body exceeds ${options.maxBytes} bytes.`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Invalid JSON body.');
  }

  return schema.parse(parsed);
}

export async function handleRoute(handler: () => Promise<Response> | Response): Promise<Response> {
  try {
    return await handler();
  } catch (err) {
    return errorResponse(err);
  }
}
