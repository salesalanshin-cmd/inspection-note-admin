import { NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../lib/company.js';
import { requireInspectionAdmin } from '../../../../../lib/inspection/adminHttp.js';
import { processReadingRequest } from '../../../../../lib/inspection/readingOcrService.js';
import { createServiceRoleClient } from '../../../../../lib/supabaseAdmin.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 40;

function reply(status, body) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request) {
  const companyKey = request.headers.get('x-company-key')?.trim();
  const isAdmin = !companyKey && Boolean(requireInspectionAdmin(request));
  if (!companyKey && !isAdmin) return reply(401, { error: '인증이 필요합니다.' });
  if (isAdmin && request.headers.get('sec-fetch-site') === 'cross-site') {
    return reply(403, { error: '관리자웹에서 다시 시도해주세요.' });
  }
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    return reply(415, { error: 'JSON 요청이 필요합니다.' });
  }
  const body = await request.json().catch(() => null);
  if (!body) return reply(400, { error: '요청 형식을 확인해주세요.' });
  try {
    const response = await processReadingRequest({
      db: createServiceRoleClient({ noStore: true }), companyId: await getCompanyId(), isAdmin, companyKey, body,
    });
    return reply(response.status, response.body);
  } catch {
    return reply(503, { error: '자동 판독에 연결할 수 없습니다. 사진은 그대로 보관됩니다.' });
  }
}
