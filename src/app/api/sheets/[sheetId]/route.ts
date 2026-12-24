import { AppError } from '@/lib/api/errors';
import { handleRoute, jsonOk, noContent, parseJsonBody } from '@/lib/api/http';
import {
  deleteSheet,
  loadBundle,
  updateSheetMetadata,
} from '@/lib/db/repositories/sheet-repo';
import { updateSheetSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    const bundle = loadBundle(sheetId);
    if (!bundle) {
      throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
    }
    return jsonOk(bundle, 200);
  });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    const body = await parseJsonBody(req, updateSheetSchema, { maxBytes: MAX_BODY_BYTES });
    const sheet = updateSheetMetadata(sheetId, body);
    return jsonOk(sheet, 200);
  });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    deleteSheet(sheetId);
    return noContent();
  });
}
