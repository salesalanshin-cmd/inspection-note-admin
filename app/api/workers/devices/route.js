import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { withInspectionAdmin } from '../../../../lib/inspection/adminHttp';
import { getCompanyCode } from '../../../../lib/company';
import { getDeviceReleases } from '../../../../lib/inspection/deviceRelease.server';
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
    const now = new Date().toISOString();
    const [policies, releases, updates] = await Promise.all([
      supabase.from('inspection_device_policy').select('platform,min_version,install_version').eq('company_id',companyId),
      supabase.from('inspection_verified_install').select('platform,native_version,native_build,install_url,field_install_verified_at,valid_until')
        .eq('company_id',companyId).lte('verified_at',now).gt('valid_until',now).order('verified_at',{ascending:false}),
      getDeviceReleases(getCompanyCode()),
    ]);
    if (policies.error || releases.error) return dbFailure();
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
    const targets = releases.data.map(r => ({...r,eligible:!!r.field_install_verified_at && Date.parse(r.field_install_verified_at)<=Date.parse(now)}));
    const effective = policies.data.filter(p => targets.some(r => r.eligible &&
      r.platform === p.platform && r.native_version === p.install_version));
    return {devices, updates, checkedAt:new Date().toISOString(), policies:Object.fromEntries(effective.map(p => [p.platform,p.min_version])),
      configured:Object.fromEntries(policies.data.map(p => [p.platform,p])), releases:targets};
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
        .upsert({company_id:companyId,platform:input.platform,min_version:input.minVersion,install_version:input.installVersion},
          {onConflict:'company_id,platform'}).select('min_version,install_version').single();
      if (['23503','23514'].includes(error?.code)) return fail('이 플랫폼의 검증된 설치 버전과 유효 기간을 확인해주세요.',409);
      return error || data?.min_version !== input.minVersion || data?.install_version !== input.installVersion ? dbFailure() : {ok:true};
    }
    return fail('최소 버전은 검증된 설치 버전을 넘을 수 없습니다.',400);
  });
}
