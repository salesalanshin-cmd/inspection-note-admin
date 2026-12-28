import {NextResponse} from 'next/server';
import {resolveAskAuth} from '../../../../lib/askAuth.js';
import {getCompanyCode,getCompanyId} from '../../../../lib/company.js';
import {createServiceRoleClient} from '../../../../lib/supabaseAdmin.js';
import {DaybookError} from '../../../../lib/daybook/stops.js';
import {deliveryBody} from '../../../../lib/daybook/logisticsDelivery.js';

export const dynamic='force-dynamic';
export const runtime='nodejs';
const reply=(body,status)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request) {
  try {
    if (getCompanyCode()!=='dkmetal') return reply({ok:false},404);
    const auth=await resolveAskAuth(request);
    if (auth?.authMethod!=='api_key') return reply({ok:false},401);
    const companyId=await getCompanyId();
    if (!companyId || auth.companyId!==companyId) return reply({ok:false},403);
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json') ||
        Number(request.headers.get('content-length'))>100000) return reply({ok:false},400);
    const raw=await request.text();
    if(raw.length>100000) return reply({ok:false},400);
    let body;
    try {body=JSON.parse(raw);} catch {return reply({ok:false},400);}
    const {name,rows}=deliveryBody(body);
    const db=createServiceRoleClient({noStore:true});
    const {data,error}=await db.rpc('daybook_note_delivery',{p_company_id:companyId,p_name:name,p_rows:rows});
    if(error?.message==='INVALID_DELIVERY') return reply({ok:false},403);
    return data===true && !error ? reply({ok:true},200) : reply({ok:false},503);
  } catch(error) {
    return reply({ok:false},error instanceof DaybookError ? error.status : 503);
  }
}
