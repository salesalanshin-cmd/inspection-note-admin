import { patchOcrAlias } from '../../../../../lib/ocrAliasAdmin.js';
import { runWorklogAdmin } from '../../../../../lib/worklogReviewHttp.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function PATCH(request, { params }) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  return runWorklogAdmin(request, ({ supabase, companyId }) => (
    patchOcrAlias(supabase, companyId, params.id, body)
  ));
}
