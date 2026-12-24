import { NextResponse } from 'next/server';
import { getCompanyCode, getCompanyId } from '../../../../lib/company';
import { authorizeCron } from '../../../../lib/cronAuth';
import { createServiceRoleClient } from '../../../../lib/supabaseAdmin';
import { readBook } from '../../../../lib/daybook/service';
import { formatKstISODate } from '../../../../lib/kst';
import { addIsoDays } from '../../../../lib/inspectionStats';

export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=60;

// The snapshot records yesterday's standings. On-demand queries always recalculate
// from source facts, including late scans, corrected names and reviewed OCR rows.
export async function GET(request) {
  if (!authorizeCron(request))return NextResponse.json({error:'Unauthorized'},{status:401});
  if (getCompanyCode()!=='dkmetal')return NextResponse.json({skipped:true});
  try {
    const db=createServiceRoleClient({noStore:true});
    const companyId=await getCompanyId();
    const date=addIsoDays(formatKstISODate(new Date()),-1);
    const result=await readBook({db,companyId,admin:true},{start:date,end:date,r1:true,r14:true,view:'range',batch:true});
    if(result.warningCodes?.some(code=>code!=='plcGap'))throw Error();
    const standings=result.days.map(d=>({name:d.name,process:d.process,metrics:d.metrics.map(
      ({key,unit,averageUnit,average,rank,percent,sampleSize,workDays})=>({key,unit:averageUnit||unit,average,rank,percent,sampleSize,workDays}))}));
    const {error}=await db.from('daybook_r1_daily').upsert({company_id:companyId,work_date:date,standings,
      calculated_at:new Date().toISOString()},{onConflict:'company_id,work_date'});
    if(error)throw Error();
    return NextResponse.json({date,workers:standings.length});
  }catch{
    return NextResponse.json({error:'일일 순위 집계에 실패했습니다.'},{status:503});
  }
}
