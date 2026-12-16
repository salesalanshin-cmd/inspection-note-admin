import { withInspectionAdmin } from '../../../lib/inspection/adminHttp.js';
import { listSamples, requireValue, saveSample, toggleSample, updateMapping } from '../../../lib/defectSamples.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(request) {
  return withInspectionAdmin(request,({supabase,companyId})=>listSamples(supabase,companyId,request.nextUrl.searchParams.get('q')));
}
function mutate(request,action) {
  return withInspectionAdmin(request,async ({supabase,companyId})=>{
    const origin=request.headers.get('origin');
    requireValue(!origin || new URL(origin).host===request.headers.get('host'),'요청 출처를 확인해 주세요.',403);
    const body=await (action===saveSample?request.formData():request.json()).catch(()=>null);
    requireValue(body,'입력 자료를 확인해 주세요.');
    return action(supabase,companyId,body);
  });
}
export function POST(request){return mutate(request,saveSample);}
export function PATCH(request){return mutate(request,toggleSample);}
export function PUT(request){return mutate(request,updateMapping);}
