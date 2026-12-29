import { NextResponse } from 'next/server';
import { getCompanyCode } from '../../../../lib/company';
import { isValidSession, SESSION_COOKIE_NAME } from '../../../../lib/session';
import { fetchMesReview } from '../../../../lib/mesProductionReview';
import { shipmentRequest, shipmentResult } from '../../../../lib/daybook/shipmentCustomer.js';
import { DaybookError } from '../../../../lib/daybook/stops.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;
const reply=(body,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}});

// A phone's company key permits neither customer enumeration nor assignment.
export async function POST(request) {
  if (!isValidSession(request.cookies.get(SESSION_COOKIE_NAME)?.value))
    return reply({error:'관리자 로그인이 필요합니다.'},401);
  const origin=request.headers.get('origin'), host=request.headers.get('host');
  if (getCompanyCode()!=='dkmetal'||(process.env.COMPANY_CODE && process.env.COMPANY_CODE.trim()!=='dkmetal'))
    return reply({error:'디케이메탈 전용 화면입니다.'},403);
  if (!host || !['https://'+host,'http://'+host].includes(origin) || request.headers.get('sec-fetch-site')==='cross-site')
    return reply({error:'요청 출처를 확인해 주세요.'},403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    return reply({error:'JSON 요청이 필요합니다.'},415);
  if (Number(request.headers.get('content-length'))>4096) return reply({error:'입력 내용을 확인해 주세요.'},413);
  try {
    const body=shipmentRequest(await request.json().catch(()=>null));
    const result=await fetchMesReview(body);
    return reply(shipmentResult(body,result));
  } catch (err) {
    if (err instanceof DaybookError) return reply({error:err.message},err.status);
    if (err.status===404) return reply({error:'유효한 고객사 출하 건을 찾지 못했습니다. 목록을 새로고침해 주세요.'},404);
    if (err.status===409) return reply({error:'출하 정보가 변경되었습니다. 고객사 지정 상태를 다시 조회해 주세요.'},409);
    if (err.status===400) return reply({error:'출하 건과 선택한 고객사를 확인해 주세요.'},400);
    return reply({error:'MES 처리 결과를 확인하지 못했습니다. 고객사 지정 상태를 먼저 조회해 주세요.'},503);
  }
}
