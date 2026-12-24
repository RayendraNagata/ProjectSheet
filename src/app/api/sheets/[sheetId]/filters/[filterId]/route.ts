import { handleRoute, jsonOk, noContent, parseJsonBody } from '@/lib/api/http';
import { deleteSavedFilter, updateSavedFilter } from '@/lib/db/repositories/filter-repo';
import { updateFilterSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ sheetId: string; filterId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId, filterId } = await params;
    const body = await parseJsonBody(req, updateFilterSchema, { maxBytes: MAX_BODY_BYTES });
    const updated = updateSavedFilter(sheetId, filterId, body);
    return jsonOk(updated, 200);
  });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ sheetId: string; filterId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId, filterId } = await params;
    deleteSavedFilter(sheetId, filterId);
    return noContent();
  });
}
