import { NextResponse } from 'next/server';
import { resolveAskAuth } from '../../../lib/askAuth.js';
import { getCompanyCode, getCompanyId } from '../../../lib/company.js';
import { createServiceRoleClient } from '../../../lib/supabaseAdmin.js';
import { suggestions } from '../../../lib/warehouse.js';

export const dynamic = 'force-dynamic';
const reply = (obj,status=200) => NextResponse.json(obj,{status,headers:{'Cache-Control':'no-store, private',Vary:'Cookie, x-company-key'}});
const fail = (error,status=400)=>reply({error},status);
const clean = (v,max=100)=>typeof v==='string' && v.trim().length>0 && v.length<=max && !/[\u0000-\u001f]/.test(v);
function allowed(b,admin){
  if (!clean(b?.requestId,128) || !clean(b.action,16)) return false;
  const addr=/^[A-Z][1-3][1-9]$/.test(b.locCode);
  if (b.action==='check') return addr && clean(b.auditId) && typeof b.match==='boolean' &&
    (b.match?b.difference==null:['qty','missing','unexpected'].includes(b.difference));
  if (!admin) return false;
  switch(b.action) {
    case 'start':return true;
    case 'close':return clean(b.auditId);
    case 'resolve':return clean(b.auditId)&&addr;
    case 'capacity':return Number.isInteger(b.capacity)&&b.capacity>0&&b.capacity<=999;
    case 'location':return addr&&typeof b.active==='boolean'&&typeof b.note==='string'&&b.note.length<=200;
    case 'adjust':return addr&&clean(b.lotId,180)&&[b.qty,b.expected].every(v=>Number.isSafeInteger(v)&&v>=0)&&clean(b.reason,240);
    case 'review':return clean(b.key,600)&&['idle','signal','missing','double'].includes(b.rule)&&['verify','ignore'].includes(b.decision);
    default:return false;
  }
}
async function history(db,id,q){
  let req=db.from('location_move').select('move_id,event_id,kind,loc_code,lot_no,item_code,qty,before_qty,after_qty,destination,worker_name,occurred_at,fifo_violation,note,source_id')
    .eq('company_id',id).order('occurred_at',{ascending:false}).order('move_id',{ascending:false});
  for(const [name,key] of [['loc','loc_code'],['item','item_code'],['lot','lot_no'],['worker','worker_name']]){
    const v=q.get(name)?.trim();
    if (!v) continue;
    if(!clean(v))return fail('검색 조건을 확인하세요.');
    req=req.ilike(key,'%'+v.replace(/[\\%_]/g,'\\$&')+'%');
  }
  for(const name of ['from','to']){
    if(!q.get(name))continue;
    const v=q.get(name);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return fail('기간을 확인하세요.');
    req=name==='from'?req.gte('occurred_at',v+'T00:00:00+09:00'):req.lte('occurred_at',v+'T23:59:59.999999+09:00');
  }
  const offset=Number(q.get('offset')||0),size=q.get('download')==='1'?500:40;
  if(!Number.isSafeInteger(offset)||offset<0)return fail('페이지를 확인하세요.');
  const {data,error}=await req.range(offset,offset+size);
  if(error) throw error;
  return reply({rows:data.slice(0,size),more:data.length>size});
}
async function handle(request,write){
  try {
    if(getCompanyCode()!=='dkmetal')return fail('사용할 수 없는 메뉴입니다.',404);
    const auth=await resolveAskAuth(request);
    if(!auth)return fail('로그인 또는 앱 설정을 확인하세요.',401);
    const company=await getCompanyId();
    if(!company||auth.companyId!==company)return fail('회사 설정을 확인하세요.',403);
    const admin=auth.authMethod==='session',db=createServiceRoleClient({noStore:true});
    const url=new URL(request.url),q=url.searchParams;
    let body;
    if(write){
      if(admin&&(request.headers.get('origin')!==(request.headers.get('x-forwarded-proto')||url.protocol.slice(0,-1))+'://'+request.headers.get('host')||
        request.headers.get('sec-fetch-site')==='cross-site'))return fail('관리자 웹에서 다시 요청하세요.',403);
      if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')||Number(request.headers.get('content-length'))>5000)return fail('요청 형식을 확인하세요.');
      const s=await request.text();
      if(s.length>5000)return fail('입력 길이를 확인하세요.');
      try{body=JSON.parse(s);}catch{return fail('요청 형식을 확인하세요.');}
      if(!admin&&body?.action!=='check')return fail('관리자만 처리할 수 있습니다.',403);
      if(!allowed(body,admin))return fail('입력값이나 실사 상태를 확인하세요.');
    }
    const name=admin?'관리자':(write?body.name:q.get('name'));
    if(!clean(name))return fail('작업자를 선택하세요.');
    if(!write&&q.get('view')==='history')return admin?await history(db,company,q):fail('관리자 전용입니다.',403);
    const {data,error}=write?
      await db.rpc('warehouse_act',{p_company_id:company,p_admin:admin,p_actor:name,p_body:body}):
      await db.rpc('warehouse_map',{p_company_id:company,p_admin:admin,p_name:name,p_lot:q.get('lotId')||null,p_item:q.get('itemCode')||null});
    if(error){
      if(error.message==='invalid actor')return fail('현재 등록된 작업자를 선택하세요.',403);
      const messages={'already open':'진행 중인 실사가 있습니다.','occupied':'재고가 남아 있는 위치입니다.',
        'stock changed':'수량이 변경됐습니다. 새로고침 후 다시 확인하세요.','exceeds MES':'MES 창고 잔량을 초과합니다. 기존 위치의 수량을 먼저 조정하세요.',
        'stale audit':'종료된 실사입니다. 다시 조회하세요.','unknown address':'사용 중인 위치를 선택하세요.',
        'unresolved differences':'실사 차이를 모두 확인한 후 종료하세요.'};
      if(messages[error.message])return fail(messages[error.message],409);
      throw error;
    }
    if(!write&&admin){
      data.issues=suggestions(data);
      delete data.reviews;delete data.signals;
    }
    return reply(data);
  } catch {
    return fail(write?'저장 결과를 확인하지 못했습니다. 새로고침으로 처리 내역을 확인하세요.':'물류창고를 조회할 수 없습니다. 다시 시도하세요.',503);
  }
}
export const GET=request=>handle(request,false);
export const POST=request=>handle(request,true);
