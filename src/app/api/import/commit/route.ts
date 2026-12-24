import { handleRoute, jsonOk, parseJsonBody } from '@/lib/api/http';
import { commitImport } from '@/lib/import-export/import-commit';
import { IMPORT_COMMIT_MAX_BODY_BYTES } from '@/lib/sheet/import-helpers';
import { importCommitSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  return handleRoute(async () => {
    const body = await parseJsonBody(req, importCommitSchema, {
      maxBytes: IMPORT_COMMIT_MAX_BODY_BYTES,
    });
    const result = commitImport(body);
    return jsonOk(result, 201);
  });
}
