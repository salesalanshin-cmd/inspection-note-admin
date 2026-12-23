import { createQtyLimitRule, listQtyLimitRules } from '../../../../lib/ocrAliasAdmin.js';
import { runWorklogAdmin } from '../../../../lib/worklogReviewHttp.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request) {
  return runWorklogAdmin(request, ({ supabase, companyId }) => listQtyLimitRules(supabase, companyId));
}

export async function POST(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  return runWorklogAdmin(request, ({ supabase, companyId }) => createQtyLimitRule(supabase, companyId, body));
}
