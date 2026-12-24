import { handleRoute, jsonOk, parseJsonBody } from '@/lib/api/http';
import { createFolder } from '@/lib/db/repositories/workspace-repo';
import { createFolderSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

export async function POST(req: Request) {
  return handleRoute(async () => {
    const body = await parseJsonBody(req, createFolderSchema, { maxBytes: MAX_BODY_BYTES });
    const folder = createFolder(body);
    return jsonOk(folder, 201);
  });
}
