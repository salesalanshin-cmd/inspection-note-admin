import { deleteQtyLimitRule, patchQtyLimitRule } from '../../../../../lib/ocrAliasAdmin.js';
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
    patchQtyLimitRule(supabase, companyId, params.id, body)
  ));
}

export async function DELETE(request, { params }) {
  return runWorklogAdmin(request, ({ supabase, companyId }) => (
    deleteQtyLimitRule(supabase, companyId, params.id)
  ));
}
