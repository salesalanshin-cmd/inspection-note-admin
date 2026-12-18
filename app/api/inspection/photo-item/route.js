import { withInspectionAdmin } from '../../../../lib/inspection/adminHttp.js';
import { requireValue } from '../../../../lib/defectSamples.js';
import { editDefectPhoto, setInspectionPhotoItem } from '../../../../lib/photoItemAdmin.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function handle(request, save) {
  return withInspectionAdmin(request, async ({ supabase, companyId }) => {
    const origin = request.headers.get('origin');
    requireValue(!origin || new URL(origin).host === request.headers.get('host'), '요청 출처를 확인해 주세요.', 403);
    requireValue(request.headers.get('content-type')?.split(';')[0] === 'application/json', 'JSON 요청이 필요합니다.', 415);
    return save(supabase, companyId, await request.json().catch(() => null));
  });
}

export function PATCH(request) { return handle(request, setInspectionPhotoItem); }
export function PUT(request) { return handle(request, editDefectPhoto); }
