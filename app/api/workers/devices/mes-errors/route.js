import { NextResponse } from 'next/server';
import { getCompanyCode } from '../../../../../lib/company';
import { withInspectionAdmin } from '../../../../../lib/inspection/adminHttp';
import { deviceIdPattern } from '../../../../../lib/inspection/deviceHealth';

export const dynamic = 'force-dynamic';
const pageSize = 50;
const fields = 'device_id,event_id,occurred_at,received_at,worker_name,kind,stage,equipment_code,method,elapsed_ms,timeout_ms,platform,app_version,build,update_id';
const fail = (error,status) => NextResponse.json({error},{status,headers:{'Cache-Control':'no-store'}});

export async function GET(request) {
  return withInspectionAdmin(request, async ({supabase,companyId}) => {
    if (getCompanyCode()!=='dkmetal' || (process.env.COMPANY_CODE && process.env.COMPANY_CODE.trim()!=='dkmetal')) {
      return fail('디케이메탈 전용 화면입니다.',403);
    }
    const params = request.nextUrl.searchParams;
    const id = params.get('device'), kind = params.get('kind'), date = params.get('date');
    const page = params.get('page') ?? '0';
    if ((id!==null && !deviceIdPattern.test(id)) ||
        (kind!==null && !['network','timeout'].includes(kind)) || !/^\d{1,5}$/.test(page)) {
      return fail('조회 조건을 확인해 주세요.',400);
    }
    const midnight = Date.parse(date+'T00:00:00Z');
    if (date!==null && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(midnight) ||
        new Date(midnight).toISOString().slice(0,10)!==date)) return fail('발생일을 확인해 주세요.',400);

    // Keep newly received offline batches out of subsequent pages until refresh.
    const anchor = params.get('asOf') ?? new Date().toISOString();
    if (anchor.length!==24 || !Number.isFinite(Date.parse(anchor)) ||
        new Date(anchor).toISOString()!==anchor) return fail('조회 시각을 확인해 주세요.',400);
    let query = supabase.from('inspection_mes_errors').select(fields)
      .eq('company_id',companyId).lte('received_at',anchor);
    if (id) query = query.eq('device_id',id);
    if (kind) query = query.eq('kind',kind);
    if (date) {
      const start = midnight-9*3600000;
      query = query.gte('occurred_at',new Date(start).toISOString())
        .lt('occurred_at',new Date(start+86400000).toISOString());
    }
    const offset = Number(page)*pageSize;
    const {data,error} = await query.order('occurred_at',{ascending:false})
      .order('device_id').order('event_id').range(offset,offset+pageSize);
    if (error || !Array.isArray(data)) return fail('MES 통신 오류 이력을 불러오지 못했습니다.',503);
    return {rows:data.slice(0,pageSize),more:data.length>pageSize,asOf:anchor};
  });
}
