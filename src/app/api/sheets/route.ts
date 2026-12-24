import { handleRoute, jsonOk, parseJsonBody } from '@/lib/api/http';
import { createSheetFromTemplate } from '@/lib/db/repositories/sheet-repo';
import { createSheetSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

export async function POST(req: Request) {
  return handleRoute(async () => {
    const body = await parseJsonBody(req, createSheetSchema, { maxBytes: MAX_BODY_BYTES });
    const result = createSheetFromTemplate(body);
    return jsonOk(result, 201);
  });
}
