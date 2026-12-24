import { handleRoute, jsonOk, parseJsonBody } from '@/lib/api/http';
import { applySheetOps } from '@/lib/db/repositories/sheet-repo';
import { OPS_MAX_BODY_BYTES, opsRequestSchema } from '@/lib/validation/ops-schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    const body = await parseJsonBody(req, opsRequestSchema, { maxBytes: OPS_MAX_BODY_BYTES });
    const result = applySheetOps(sheetId, {
      baseVersion: body.baseVersion,
      ops: body.ops,
    });
    return jsonOk(result, 200);
  });
}
