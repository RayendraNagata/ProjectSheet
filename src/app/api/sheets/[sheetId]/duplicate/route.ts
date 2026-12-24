import { handleRoute, jsonOk, parseJsonBody } from '@/lib/api/http';
import { duplicateSheet } from '@/lib/db/repositories/sheet-repo';
import { duplicateSheetSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

export async function POST(
  req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    const body = await parseJsonBody(req, duplicateSheetSchema, { maxBytes: MAX_BODY_BYTES });
    const result = duplicateSheet(sheetId, body);
    return jsonOk(result, 201);
  });
}
