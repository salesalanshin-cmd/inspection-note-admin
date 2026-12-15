import { withInspectionAdmin } from '../../../../../lib/inspection/adminHttp.js';
import { queryReadingDetail } from '../../../../../lib/inspection/readingQueries.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request, { params }) {
  return withInspectionAdmin(request, ({ supabase, companyId }) =>
    queryReadingDetail(supabase, companyId, params.photoId, new URL(request.url).searchParams.get('before'))
  );
}
