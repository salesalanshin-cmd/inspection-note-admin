import { applyWorklogRetro, previewWorklogRetro } from '../../../../lib/worklogRetro.js';
import { runWorklogAdmin } from '../../../../lib/worklogReviewHttp.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get('mode') === 'apply' ? 'apply' : 'preview';
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  return runWorklogAdmin(request, ({ supabase, companyId }) => (
    mode === 'apply'
      ? applyWorklogRetro(supabase, companyId, body)
      : previewWorklogRetro(supabase, companyId, body)
  ));
}
