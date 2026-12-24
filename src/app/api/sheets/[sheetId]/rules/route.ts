import { handleRoute, jsonOk, parseJsonBody } from '@/lib/api/http';
import { createConditionalRule, listConditionalRules } from '@/lib/db/repositories/rule-repo';
import { createRuleSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    const rules = listConditionalRules(sheetId);
    return jsonOk(rules, 200);
  });
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ sheetId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId } = await params;
    const body = await parseJsonBody(req, createRuleSchema, { maxBytes: MAX_BODY_BYTES });
    const created = createConditionalRule(sheetId, body);
    return jsonOk(created, 201);
  });
}
