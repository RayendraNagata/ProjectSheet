import { handleRoute, jsonOk, noContent, parseJsonBody } from '@/lib/api/http';
import { deleteFolder, updateFolder } from '@/lib/db/repositories/workspace-repo';
import { updateFolderSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ folderId: string }> },
) {
  return handleRoute(async () => {
    const { folderId } = await params;
    const body = await parseJsonBody(req, updateFolderSchema, { maxBytes: MAX_BODY_BYTES });
    const folder = updateFolder(folderId, body);
    return jsonOk(folder, 200);
  });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ folderId: string }> },
) {
  return handleRoute(async () => {
    const { folderId } = await params;
    deleteFolder(folderId);
    return noContent();
  });
}
