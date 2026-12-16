import { withInspectionAdmin } from '../../../../../lib/inspection/adminHttp.js';
import { previewFrame } from '../../../../../lib/limitFrames.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(request){
  return withInspectionAdmin(request,({supabase,companyId})=>previewFrame(supabase,companyId,request.nextUrl.searchParams));
}
