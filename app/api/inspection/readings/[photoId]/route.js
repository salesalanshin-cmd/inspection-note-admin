import { withInspectionAdmin } from '../../../../../lib/inspection/adminHttp.js';
import { queryReadingDetail } from '../../../../../lib/inspection/readingQueries.js';
import { correctConditionReading } from '../../../../../lib/inspection/adminCondition.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request, { params }) {
  return withInspectionAdmin(request, ({ supabase, companyId }) =>
    queryReadingDetail(supabase, companyId, params.photoId, new URL(request.url).searchParams.get('before'))
  );
}

export async function PATCH(request, { params }) {
  return withInspectionAdmin(request, async ({ supabase, companyId }) => {
    const origin = request.headers.get('origin');
    // Next can normalize the URL hostname (for example 127.0.0.1 to localhost).
    const protocol = request.headers.get('x-forwarded-proto') || new URL(request.url).protocol.slice(0, -1);
    const host = request.headers.get('host');
    if (!origin || !host || !['http', 'https'].includes(protocol) || origin !== protocol + '://' + host ||
        request.headers.get('sec-fetch-site') === 'cross-site')
      throw Object.assign(new Error('요청 출처를 확인해주세요.'), { status: 403 });
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      throw Object.assign(new Error('JSON 요청이 필요합니다.'), { status: 415 });
    return correctConditionReading(supabase, companyId, params.photoId, await request.json().catch(() => null));
  });
}
