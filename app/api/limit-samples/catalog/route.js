import { withInspectionAdmin } from '../../../../lib/inspection/adminHttp.js';
import { requireValue } from '../../../../lib/defectSamples.js';
import { listCatalog, reviewLimit, recordFollowup } from '../../../../lib/limitCatalog.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(request){
  return withInspectionAdmin(request,({supabase,companyId})=>listCatalog(supabase,companyId,request.nextUrl.searchParams));
}
function post(request,action){
  return withInspectionAdmin(request,async({supabase,companyId})=>{
    const origin=request.headers.get('origin');
    requireValue(!origin||new URL(origin).host===request.headers.get('host'),'요청 출처를 확인해 주세요.',403);
    requireValue(request.headers.get('content-type')?.split(';')[0]==='application/json','JSON 요청이 필요합니다.',415);
    const body=await request.json().catch(()=>null);
    requireValue(body&&typeof body==='object','입력 자료를 확인해 주세요.');
    return action(supabase,companyId,body);
  });
}
export function POST(request){return post(request,reviewLimit);}
export function PATCH(request){return post(request,recordFollowup);}
