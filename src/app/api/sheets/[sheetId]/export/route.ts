import { AppError } from '@/lib/api/errors';
import { handleRoute } from '@/lib/api/http';
import { loadSheetDocument } from '@/lib/db/repositories/sheet-repo';
import { exportSheetToCsv } from '@/lib/import-export/csv';
import { buildExportContentDisposition } from '@/lib/import-export/export-model';
import { exportSheetToXlsx } from '@/lib/import-export/xlsx';
import { exportQuerySchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';
const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    const rawFormat = new URL(req.url).searchParams.get('format');
    const { format } = exportQuerySchema.parse({ format: rawFormat });

    const doc = loadSheetDocument(sheetId);
    if (!doc) {
      throw new AppError('NOT_FOUND', `Sheet "${sheetId}" not found.`);
    }

    const contentDisposition = buildExportContentDisposition(doc.sheet.name, format);

    if (format === 'csv') {
      const csv = exportSheetToCsv(doc);
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': CSV_CONTENT_TYPE,
          'Content-Disposition': contentDisposition,
          'Cache-Control': 'no-store',
        },
      });
    }

    const xlsxBytes = await exportSheetToXlsx(doc);
    return new Response(xlsxBytes, {
      status: 200,
      headers: {
        'Content-Type': XLSX_CONTENT_TYPE,
        'Content-Disposition': contentDisposition,
        'Cache-Control': 'no-store',
      },
    });
  });
}
