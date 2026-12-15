import { withInspectionAdmin } from '../../../../lib/inspection/adminHttp.js';
import { queryReadingReport } from '../../../../lib/inspection/readingQueries.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request) {
  return withInspectionAdmin(request, ({ supabase, companyId }) =>
    queryReadingReport(supabase, companyId, new URL(request.url).searchParams)
  );
}
