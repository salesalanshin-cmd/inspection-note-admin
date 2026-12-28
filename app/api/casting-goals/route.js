import { NextResponse } from 'next/server';
import { getCompanyCode, getCompanyId } from '../../../lib/company.js';
import { isValidSession, SESSION_COOKIE_NAME } from '../../../lib/session.js';
import { createServiceRoleClient } from '../../../lib/supabaseAdmin.js';
import { DaybookError } from '../../../lib/daybook/stops.js';
import { readGoals, readCounterStatus, saveGoals } from '../../../lib/daybook/castingGoals.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function reply(data, status = 200) {
  return NextResponse.json(data, { status, headers:{ 'Cache-Control':'private, no-store', Vary:'Cookie' } });
}

async function serve(request, write) {
  try {
    if (getCompanyCode() !== 'dkmetal') throw new DaybookError(404,'사용할 수 없는 메뉴입니다.');
    if (!isValidSession(request.cookies.get(SESSION_COOKIE_NAME)?.value))
      throw new DaybookError(401,'관리자 로그인이 필요합니다.');
    const ctx = {companyId:await getCompanyId(),db:createServiceRoleClient({noStore:true})};
    if (!write) {
      const [settings,counters] = await Promise.all([readGoals(ctx), readCounterStatus(ctx).catch(()=>null)]);
      return reply({...settings,counters});
    }
    const protocol = request.headers.get('x-forwarded-proto') || new URL(request.url).protocol.slice(0,-1);
    const host = request.headers.get('host');
    if (!host || !['http','https'].includes(protocol) || request.headers.get('origin') !== protocol + '://' + host ||
        request.headers.get('sec-fetch-site') === 'cross-site')
      throw new DaybookError(403, '관리자 웹에서 다시 시도해 주세요.');
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json') ||
        Number(request.headers.get('content-length')) > 4096) throw new DaybookError();
    const raw = await request.text();
    if (raw.length > 4096) throw new DaybookError();
    let body;
    try { body = JSON.parse(raw); } catch { throw new DaybookError(); }
    return reply(await saveGoals(ctx,body));
  } catch (error) {
    if (error instanceof DaybookError) return reply({error:error.message},error.status);
    return reply({error:write ? '저장 결과를 확인할 수 없습니다. 새로고침 후 확인해 주세요.' : '주조 기준 샷 불러오기 실패'},503);
  }
}

export function GET(request) { return serve(request,false); }
export function POST(request) { return serve(request,true); }
