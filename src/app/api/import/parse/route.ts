import { AppError } from '@/lib/api/errors';
import { handleRoute, jsonOk } from '@/lib/api/http';
import { parseImportFile } from '@/lib/import-export/import-parse';
import { IMPORT_MAX_FILE_BYTES } from '@/lib/sheet/import-helpers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MULTIPART_OVERHEAD_BYTES = 256 * 1024;

export async function POST(req: Request) {
  return handleRoute(async () => {
    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader !== null) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > IMPORT_MAX_FILE_BYTES + MULTIPART_OVERHEAD_BYTES) {
        throw new AppError('PAYLOAD_TOO_LARGE', 'File exceeds the 10 MB maximum size limit.');
      }
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      throw new AppError('VALIDATION_ERROR', 'Expected multipart/form-data upload.');
    }

    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new AppError('VALIDATION_ERROR', 'Missing "file" field in upload.');
    }

    if (file.size > IMPORT_MAX_FILE_BYTES) {
      throw new AppError('PAYLOAD_TOO_LARGE', 'File exceeds the 10 MB maximum size limit.');
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength > IMPORT_MAX_FILE_BYTES) {
      throw new AppError('PAYLOAD_TOO_LARGE', 'File exceeds the 10 MB maximum size limit.');
    }

    const parsed = await parseImportFile({
      fileName: file.name,
      mimeType: file.type,
      bytes,
    });
    return jsonOk(parsed, 200);
  });
}
