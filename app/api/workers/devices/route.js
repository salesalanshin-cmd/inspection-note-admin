import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { withInspectionAdmin } from '../../../../lib/inspection/adminHttp';
import { deviceIdPattern, validPolicy } from '../../../../lib/inspection/deviceHealth';

export const dynamic = 'force-dynamic';
const fail = (error, status) => NextResponse.json({error}, {status,headers:{'Cache-Control':'no-store'}});
const dbFailure = () => fail('기기 상태를 확인할 수 없습니다. 목록을 새로고침해주세요.', 503);
const fields = 'id,worker_name,info,server_master,last_seen,last_scan,requested_at,received_at,pending';

export async function GET(request) {
  return withInspectionAdmin(request, async ({supabase, companyId}) => {
    const params = request.nextUrl.searchParams;
    if (params.has('id')) {
      const id = params.get('id');
      if (!deviceIdPattern.test(id)) return fail('기기를 확인해주세요.',400);
      const {data,error} = await supabase.from('inspection_devices').select('id,received_at,events')
        .eq('company_id',companyId).eq('id',id).maybeSingle();
      return error ? dbFailure() : data || fail('기기를 찾지 못했습니다.',404);
    }
    const policies = await supabase.from('inspection_device_policy').select('platform,min_version').eq('company_id',companyId);
    if (policies.error) return dbFailure();
    const devices = [];
    let cursor;
    do {
      let query = supabase.from('inspection_devices').select(fields).eq('company_id',companyId).order('id').limit(250);
      if (cursor) query = query.gt('id',cursor);
      const {data,error} = await query;
      if (error || !Array.isArray(data)) return dbFailure();
      devices.push(...data.map(({pending,...rest}) => ({...rest,requested:Boolean(pending)})));
      cursor = data.length === 250 ? data[data.length-1].id : null;
    } while (cursor);
    return {devices,policies:Object.fromEntries(policies.data.map(p => [p.platform,p.min_version]))};
  });
}

export async function POST(request) {
  return withInspectionAdmin(request, async ({supabase, companyId}) => {
    let origin;
    try { origin = new URL(request.headers.get('origin')); } catch { return fail('요청 출처를 확인해주세요.',403); }
    if (!['https:','http:'].includes(origin.protocol) || origin.host !== request.headers.get('host')) return fail('요청 출처를 확인해주세요.',403);
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return fail('JSON 요청이 필요합니다.',415);
    const input = await request.json().catch(() => null);
    if (input?.action === 'request' && deviceIdPattern.test(input.id)) {
      const {data,error} = await supabase.from('inspection_devices')
        .update({pending:randomUUID(),requested_at:new Date().toISOString()})
        .eq('company_id',companyId).eq('id',input.id).is('pending',null).select('id').maybeSingle();
      if (error) return dbFailure();
      return data ? {ok:true} : fail('이미 요청했거나 기기를 찾지 못했습니다. 새로고침해주세요.',409);
    }
    if (input?.action === 'policy' && validPolicy(input)) {
      const {data,error} = await supabase.from('inspection_device_policy')
        .upsert({company_id:companyId,platform:input.platform,min_version:input.minVersion},{onConflict:'company_id,platform'})
        .select('min_version').single();
      return error || data?.min_version !== input.minVersion ? dbFailure() : {ok:true};
    }
    return fail('기기 또는 설치 가능한 스토어 버전 확인이 필요합니다.',400);
  });
}
