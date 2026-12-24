import { NextResponse } from 'next/server';
import { getDb, getSchemaVersion } from '@/lib/db/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    getDb();
    const schemaVersion = getSchemaVersion();
    return NextResponse.json({ ok: true, schemaVersion }, { status: 200 });
  } catch (err) {
    console.error('Database health check failed:', err);
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Database health check failed' } },
      { status: 500 },
    );
  }
}
