import { handleRoute, jsonOk, parseJsonBody } from '@/lib/api/http';
import { createSavedFilter, listSavedFilters } from '@/lib/db/repositories/filter-repo';
import { createFilterSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    const filters = listSavedFilters(sheetId);
    return jsonOk(filters, 200);
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    const body = await parseJsonBody(req, createFilterSchema, { maxBytes: MAX_BODY_BYTES });
    const created = createSavedFilter(sheetId, body);
    return jsonOk(created, 201);
  });
}
