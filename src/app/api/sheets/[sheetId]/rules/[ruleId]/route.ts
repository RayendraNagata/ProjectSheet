import { handleRoute, jsonOk, noContent, parseJsonBody } from '@/lib/api/http';
import { deleteConditionalRule, updateConditionalRule } from '@/lib/db/repositories/rule-repo';
import { updateRuleSchema } from '@/lib/validation/api-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 64 * 1024;

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ sheetId: string; ruleId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId, ruleId } = await params;
    const body = await parseJsonBody(req, updateRuleSchema, { maxBytes: MAX_BODY_BYTES });
    const updated = updateConditionalRule(sheetId, ruleId, body);
    return jsonOk(updated, 200);
  });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ sheetId: string; ruleId: string }> },
) {
  return handleRoute(async () => {
    const { sheetId, ruleId } = await params;
    deleteConditionalRule(sheetId, ruleId);
    return noContent();
  });
}
