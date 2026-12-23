import { createOcrAlias, listOcrAliases } from '../../../../lib/ocrAliasAdmin.js';
import { runWorklogAdmin } from '../../../../lib/worklogReviewHttp.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request) {
  const url = new URL(request.url);
  return runWorklogAdmin(request, ({ supabase, companyId }) => listOcrAliases(supabase, companyId, {
    kind: url.searchParams.get('kind') || '',
    status: url.searchParams.get('status') || 'all',
    q: url.searchParams.get('q') || '',
    page: url.searchParams.get('page') || '1',
    pageSize: url.searchParams.get('pageSize') || '50',
  }));
}

export async function POST(request) {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  return runWorklogAdmin(request, ({ supabase, companyId }) => createOcrAlias(supabase, companyId, body));
}
