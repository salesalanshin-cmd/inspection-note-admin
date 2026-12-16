import { withInspectionAdmin } from '../../../lib/inspection/adminHttp.js';
import { getCodeSetCodes } from '../../../lib/constants.js';
import { DEFECT_PROMPT_VERSION } from '../../../lib/defectEvidence.js';
import { requireValue, validId, checked } from '../../../lib/defectSamples.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request) {
  return withInspectionAdmin(request,async ({supabase,companyId})=>{
    const body=await request.json().catch(()=>null);
    const codes=getCodeSetCodes('defect');
    requireValue(validId(body?.source_id) && codes.includes(body?.final_code),'불량 기록과 코드를 확인해 주세요.');
    requireValue(!body.ai_suggested_code || codes.includes(body.ai_suggested_code),'제안 코드를 확인해 주세요.');
    const data={
      final_code:body.final_code,ai_suggested_code:body.ai_suggested_code||null,
      ai_confidence:body.ai_confidence,ai_reason:body.ai_reason,
      was_ai_accepted:body.was_ai_accepted,correction_reason:body.correction_reason,ai_run_at:body.ai_run_at
    };
    requireValue(JSON.stringify(data).length<=4096,'판정 기록이 너무 깁니다.');
    checked(await supabase.rpc('save_defect_decision',{
      p_company_id:companyId,p_report_id:body.source_id,p_decision:data,
      p_version:body.ai_run_at ? DEFECT_PROMPT_VERSION : null,
    }));
    return {ok:true};
  });
}
