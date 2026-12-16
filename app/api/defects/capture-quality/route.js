import { createServiceRoleClient } from '../../../../lib/supabaseAdmin.js';
import { getCompanyId } from '../../../../lib/company.js';
import { captureHint } from '../../../../lib/limitFrames.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=25;
const reply=(data,status)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});

export async function POST(request){
  const key=request.headers.get('x-company-key')?.trim();
  if(!key || key.length>512)return reply({},401);
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return reply({},415);
  try {
    const db=createServiceRoleClient({noStore:true});
    const companyId=await getCompanyId();
    const tenant=await db.rpc('company_id_from_key',{p_key:key});
    if(tenant.error || !companyId || tenant.data!==companyId)return reply({},403);
    const body=await request.json().catch(()=>null);
    return reply(await captureHint(db,companyId,body),200);
  }catch(error){
    return reply({},[400,404,415].includes(error?.status)?error.status:503);
  }
}
