import { resolveAskAuth } from '../../../../lib/askAuth.js';
import { getCompanyCode,getCompanyId } from '../../../../lib/company.js';
import { createServiceRoleClient } from '../../../../lib/supabaseAdmin.js';
import { fetchMesReview } from '../../../../lib/mesProductionReview.js';
import { refreshDaily } from '../../../../lib/inspection/dailyMes.js';

export const dynamic='force-dynamic';
const send=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie, x-company-key'}});
export async function GET(request) {
  try {
    const auth=await resolveAskAuth(request);
    if (!auth || getCompanyCode()!=='dkmetal' || !auth.companyId || auth.companyId!==await getCompanyId())
      return send({error:'접근 권한을 확인해 주세요.'},403);
    const query=new URL(request.url).searchParams;
    const code=query.get('equipmentCode')?.trim().toUpperCase();
    if (!code) {
      if (auth.authMethod!=='session') return send({error:'설비를 선택해 주세요.'},403);
      const {equipment}=await fetchMesReview({action:'dailyCriteria'});
      if (!Array.isArray(equipment) || !equipment.length || equipment.some(row=>!Array.isArray(row.items))) throw Error('criteria');
      return send({equipment});
    }
    const db=createServiceRoleClient({noStore:true});
    const {data:process,error}=await db.rpc('inspection_equipment_process',{
      p_company_id:auth.companyId,p_worker_name:query.get('workerName')?.trim() || '',p_equipment_code:code,
    });
    if (error) throw error;
    if (!process || (query.get('process') && query.get('process')!==process))
      return send({error:'작업자와 설비를 다시 확인해 주세요.'},403);
    const {equipment}=await fetchMesReview({action:'dailyCriteria',equipmentId:code});
    const row=equipment.find(m=>m.code===code);
    if (!row) return send({error:'MES에서 사용 중인 설비인지 확인해 주세요.'},404);
    return send({equipmentCode:code,process,...await refreshDaily(db,auth.companyId,row,process,query.get('headerId'))});
  } catch (e) {
    console.error('daily-items',e?.code || e?.status || 'criteria');
    return send({error:'설비 점검 기준을 불러오지 못했습니다. 다시 조회해 주세요.'},503);
  }
}
