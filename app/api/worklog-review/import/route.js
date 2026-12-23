import { applyWorklogImport, previewWorklogImport } from '../../../../lib/worklogImport.js';
import { runWorklogAdmin } from '../../../../lib/worklogReviewHttp.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function readUpload(request) {
  const form = await request.formData();
  const file = form.get('file');
  if (!file || typeof file.arrayBuffer !== 'function') {
    const error = new Error('엑셀 파일이 필요합니다.');
    error.status = 400;
    throw error;
  }
  return file.arrayBuffer();
}

export async function POST(request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get('mode') === 'apply' ? 'apply' : 'preview';
  return runWorklogAdmin(request, async ({ supabase, companyId }) => {
    const buffer = await readUpload(request);
    return mode === 'apply'
      ? applyWorklogImport(supabase, companyId, buffer)
      : previewWorklogImport(supabase, companyId, buffer);
  });
}
