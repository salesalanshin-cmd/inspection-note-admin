import { withInspectionAdmin } from '../../../../../lib/inspection/adminHttp.js';
import { trainingDraft } from '../../../../../lib/limitCatalog.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(request){
  return withInspectionAdmin(request,({supabase,companyId})=>
    trainingDraft(supabase,companyId,request.nextUrl.searchParams.get('id')));
}
