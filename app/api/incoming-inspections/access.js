import { getCompanyCode } from '../../../lib/company';
import { isValidSession, SESSION_COOKIE_NAME } from '../../../lib/session';

export const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
  'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer'};

export function failure(error,status) {
  return Response.json({error},{status,headers});
}

export function deny(request) {
  if(!isValidSession(request.cookies.get(SESSION_COOKIE_NAME)?.value))return failure('관리자 로그인이 필요합니다.',401);
  if(getCompanyCode()!=='dkmetal'||(process.env.COMPANY_CODE&&process.env.COMPANY_CODE.trim()!=='dkmetal'))return failure('디케이메탈 전용 화면입니다.',403);
  const origin=request.headers.get('origin');
  try {
    const host=request.headers.get('host')||new URL(request.url).host;
    if((origin&&new URL(origin).host!==host)||request.headers.get('sec-fetch-site')==='cross-site')return failure('요청 출처를 확인해 주세요.',403);
  }catch{return failure('요청 출처를 확인해 주세요.',403);}
  return null;
}
