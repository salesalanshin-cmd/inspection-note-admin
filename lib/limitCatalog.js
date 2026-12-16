import { getCodeSetCodes } from './constants.js';
import { checked, field, requireValue, validId } from './defectSamples.js';
import { isValidLimitCrop } from './limitCrop.js';
export { catalogImage } from './limitFrames.js';

const sources=['good','defect','manual'];
const channels=['training','mes'];
const kinds=['ok','ng'];
const galleryFields='id,source_type,worker_name,created_at,product_name,item_id,fixed_item_id,lot_no,process,kind,original_kind,defect_code,note,version,stamp,reviewed_at,crop,crop_source,low_resolution,changed_by,changed_at,deleted,review_version';
const historyFields='id,source_type,source_id,previous_kind,kind,previous_code,defect_code,previous_item_id,item_id,product_name,process,lot_no,version,manager,reason,created_at,worker_name,available,training_at,training_manager,training_comment,mes_at,mes_manager,mes_comment,action,deleted,previous_crop,crop,crop_source';
const pageSize=24;

function catalogQuery(db,companyId,params,history,withCount) {
  const table=history?'defect_limit_mes_feedback':'defect_limit_catalog';
  let query=db.from(table).select(history?historyFields:galleryFields,withCount?{count:'exact'}:{})
    .eq('company_id',companyId);
  const q=field(params.get('q'),'검색어',120);
  const source=params.get('source'), kind=params.get('kind'), id=params.get('source_id');
  const pending=params.get('pending');
  requireValue(!source || sources.includes(source),'출처를 확인해 주세요.');
  requireValue(!kind || kinds.includes(kind),'판정을 확인해 주세요.');
  requireValue(!id || validId(id),'기록을 확인해 주세요.');
  requireValue(!pending || (history && channels.includes(pending)),'조치 구분을 확인해 주세요.');
  const item=field(params.get('item_id'),'품번',80);
  const start=params.get('from'),end=params.get('to');
  function midnight(date){
    requireValue(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0,10)===date,'조회 날짜를 확인해 주세요.');
    return Date.parse(date+'T00:00:00+09:00');
  }
  if(item)query=query.eq('item_id',item);
  if(start)query=query.gte('created_at',new Date(midnight(start)).toISOString());
  if(end)query=query.lt('created_at',new Date(midnight(end)+86400000).toISOString());
  requireValue(!start || !end || start<=end,'시작일과 종료일을 확인해 주세요.');
  if(!history)query=query.eq('active',true);
  if(source)query=query.eq('source_type',source);
  if(kind)query=query.eq('kind',kind);
  if(id)query=query.eq(history?'source_id':'id',id);
  if(pending)query=query.is(pending+'_at',null);
  if(params.get('unassigned')==='1')query=query.is('item_id',null);
  if(q)query=query.ilike('search_text','%'+q.replace(/[\\%_*]/g,'\\$&')+'%');
  return query.order('created_at',{ascending:false}).order('id',{ascending:false}).order('source_type');
}

export async function listCatalog(db,companyId,params){
  const page=Number(params.get('page')||1);
  requireValue(Number.isInteger(page)&&page>=1&&page<=100000,'페이지를 확인해 주세요.');
  const start=(page-1)*pageSize;
  const result=await catalogQuery(db,companyId,params,params.get('view')==='history',true)
    .range(start,start+pageSize-1);
  return {rows:checked(result),total:result.count,page,pageSize};
}

function longText(value,label){
  requireValue(typeof value==='string'&&value.trim() && value.trim().length<=500 &&
    !/\p{Cc}/u.test(value.trim().replace(/\r?\n/g,' ')),label+'을 500자 이내로 입력해 주세요.');
  return value.trim();
}

export async function reviewLimit(db,companyId,body){
  const action=body.action===undefined?'review':body.action;
  requireValue(['review','delete','crop'].includes(action),'작업을 확인해 주세요.');
  const raw=body.items===undefined?[body]:body.items;
  requireValue(Array.isArray(raw)&&raw.length>=1&&raw.length<=pageSize,'견본을 1~24장 선택해 주세요.');
  const ids=new Set();
  const items=raw.map(r=>{
    requireValue(sources.includes(r?.source_type)&&validId(r.id)&&typeof r.stamp==='string'&&
      /^[a-f0-9]{32}$/.test(r.stamp),'대상 견본을 다시 확인해 주세요.');
    const key=r.source_type+':'+r.id.toLowerCase();
    requireValue(!ids.has(key),'같은 견본을 두 번 선택할 수 없습니다.');
    ids.add(key);
    return {source_type:r.source_type,id:r.id,stamp:r.stamp};
  });
  const item=field(body.item_id,'품번',80)||null;
  requireValue(!item || (items.length===1&&action==='review'),'품번은 한 장씩 지정해 주세요.');
  const kind=action==='review'?body.kind:null;
  requireValue(action!=='review'||kinds.includes(kind),'양품 또는 불량을 선택해 주세요.');
  const code=kind==='ng'?body.defect_code:null;
  requireValue(kind!=='ng'||getCodeSetCodes('defect').includes(code),'불량 코드를 선택해 주세요.');
  const crop=action==='crop'?body.crop:null;
  requireValue(action!=='crop'||(items.length===1&&(crop===null||
    (isValidLimitCrop(crop)&&Object.keys(crop).length===4&&crop.w>=0.01&&crop.h>=0.01))),'자를 사진 영역을 확인해 주세요.');
  const result=await db.rpc('review_defect_limits',{
    p_company_id:companyId,p_action:action,p_items:items,p_kind:kind,p_code:code,p_item_id:item,
    p_manager:field(body.manager,'변경자',60,true),p_reason:field(body.reason,'사유',500,true),p_crop:crop
  });
  requireValue(!['P0001','P0002','23505'].includes(result.error?.code),'다른 변경이 있습니다. 목록을 다시 조회하세요.',409);
  requireValue(result.error?.code!=='23514','고정 품번과 판정 정보를 확인해 주세요.',409);
  const saved=checked(result);
  return {ok:true,id:saved[0],count:saved.length};
}

export async function recordFollowup(db,companyId,body){
  requireValue(validId(body.id)&&channels.includes(body.channel),'이력과 조치 유형을 확인해 주세요.');
  const result=await db.from('defect_limit_followups').insert({
    company_id:companyId,event_id:body.id,channel:body.channel,
    manager:field(body.manager,'담당자',60,true),comment:longText(body.comment,'조치 내용')
  });
  requireValue(result.error?.code!=='23503','변경 이력을 찾지 못했습니다.',404);
  requireValue(result.error?.code!=='23505','이미 완료된 조치입니다. 목록을 다시 조회하세요.',409);
  checked(result);
  return {ok:true};
}

const title=['관리번호','변경일시(KST)','출처','원본번호','판정회차','이전 품번','품번','품명','LOT','공정','변경 전','변경 후',
  '이전 불량코드','불량코드','판정자','판정 근거','교육일시(KST)','교육 담당','교육 내용','MES 전달일시(KST)','MES 담당','피드백 내용','변경 구분'];
function quote(cell){
  let text=String(cell??'').replace(/[\u0000-\u001f\u007f]+/g,' ');
  if(/^\s*[=+\-@＝＋－＠]/u.test(text))text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
const kst=date=>date?new Date(Date.parse(date)+32400000).toISOString().slice(0,19).replace('T',' '):'';
const kindName=kind=>kind==='ok'?'양품':'불량';
export async function trainingDraft(db,companyId,id){
  requireValue(validId(id),'교육 이력을 확인해 주세요.');
  const event=checked(await db.from('defect_limit_events')
    .select('source_type,source_id,media_key,version,item_id,product_name,kind,process,defect_code,reason,action')
    .eq('company_id',companyId).eq('id',id).maybeSingle());
  requireValue(event&&(!event.action||event.action==='review'),'판정 이력을 찾을 수 없습니다.',404);
  const current=checked(await db.from('defect_limit_catalog').select('version,item_id,review_version')
    .eq('company_id',companyId).eq('source_type',event.source_type).eq('id',event.source_id)
    .eq('active',true).eq('media_key',event.media_key).maybeSingle());
  requireValue(current && (current.review_version??current.version)===event.version && current.item_id===event.item_id,
    '현재 사용 중인 최신 판정으로 교육 공지를 작성해 주세요.',409);
  const title='[품질 교육] '+(event.item_id||event.product_name||'외관 검사')+' '+kindName(event.kind)+' 판정 기준';
  const body=[event.process!=='없음'?event.process+' 공정':'',event.defect_code?'불량코드 '+event.defect_code:'',
    '판정 기준 및 확인 사항',event.reason].filter(Boolean).join('\n');
  return {title,body};
}
export function feedbackCsv(rows){
  const body=rows.map(r=>[r.id,kst(r.created_at),({manual:'수동',good:'자주검사',defect:'불량기록'})[r.source_type],
    r.source_id,r.version,r.previous_item_id,r.item_id,r.product_name,r.lot_no,r.process,
    kindName(r.previous_kind),r.deleted?'삭제':kindName(r.kind),r.previous_code,r.defect_code,r.manager,r.reason,
    kst(r.training_at),r.training_manager,r.training_comment,kst(r.mes_at),r.mes_manager,r.mes_comment,({delete:'견본 삭제',crop:'사진 영역 변경',review:'판정'})[r.action]||'판정']);
  return '\ufeff'+[title,...body].map(cols=>cols.map(quote).join(',')).join('\r\n')+'\r\n';
}

export async function exportFeedback(db,companyId,params){
  const rows=[];
  const until=new Date().toISOString();
  for(let start=0;;start+=500){
    const page=checked(await catalogQuery(db,companyId,params,true,false).lte('created_at',until).range(start,start+499));
    rows.push(...page);
    if(page.length<500)break;
  }
  const filename='한도견본_MES피드백_'+kst(until).slice(0,10).replace(/-/g,'')+'.csv';
  return new Response(feedbackCsv(rows),{headers:{
    'Content-Type':'text/csv; charset=utf-8','Cache-Control':'private, no-store',
    'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(filename),
  }});
}
