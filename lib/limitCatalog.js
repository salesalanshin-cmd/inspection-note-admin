import { getCodeSetCodes } from './constants.js';
import { checked, field, requireValue, validId } from './defectSamples.js';
import { readCatalogPhoto } from './limitPhoto.js';
import sharp from 'sharp';

const sources=['good','defect','manual'];
const channels=['training','mes'];
const kinds=['ok','ng'];
const galleryFields='id,source_type,worker_name,created_at,product_name,item_id,fixed_item_id,lot_no,process,kind,original_kind,defect_code,note,version,stamp,reviewed_at';
const historyFields='id,source_type,source_id,previous_kind,kind,previous_code,defect_code,previous_item_id,item_id,product_name,process,lot_no,version,manager,reason,created_at,worker_name,available,training_at,training_manager,training_comment,mes_at,mes_manager,mes_comment';
const pageSize=24;

function catalogQuery(db,companyId,params,history,withCount) {
  const table=history?'defect_limit_mes_feedback':'defect_limit_catalog';
  let query=db.from(table).select(history?historyFields:galleryFields,withCount?{count:'exact'}:{})
    .eq('company_id',companyId);
  const q=field(params.get('q'),'검색어',120);
  const source=params.get('source'), kind=params.get('kind'), id=params.get('source_id');
  const pending=params.get('pending');
  requireValue(!source || (sources.includes(source) && (history || source!=='manual')),'출처를 확인해 주세요.');
  requireValue(!kind || kinds.includes(kind),'판정을 확인해 주세요.');
  requireValue(!id || validId(id),'기록을 확인해 주세요.');
  requireValue(!pending || (history && channels.includes(pending)),'조치 구분을 확인해 주세요.');
  if(!history)query=query.in('source_type',['good','defect']).eq('active',true);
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
  requireValue(sources.includes(body.source_type) && validId(body.id) && typeof body.stamp==='string'
    && /^[a-f0-9]{32}$/.test(body.stamp),'대상 견본을 다시 확인해 주세요.');
  requireValue(kinds.includes(body.kind),'양품 또는 불량을 선택해 주세요.');
  const code=body.kind==='ng'&&body.defect_code?body.defect_code:null;
  requireValue(!code||getCodeSetCodes('defect').includes(code),'불량 코드를 확인해 주세요.');
  const result=await db.rpc('review_defect_limit',{
    p_company_id:companyId,p_source:body.source_type,p_id:body.id,p_stamp:body.stamp,
    p_kind:body.kind,p_code:code,p_item_id:field(body.item_id,'품번',80)||null,
    p_manager:field(body.manager,'관리자',60,true),p_reason:longText(body.reason,'판정 근거')
  });
  requireValue(!['P0001','P0002','23505'].includes(result.error?.code),'다른 변경이 있습니다. 목록을 다시 조회하세요.',409);
  requireValue(result.error?.code!=='23514','고정 품번과 판정 정보를 확인해 주세요.',409);
  return {ok:true,id:checked(result)};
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

export async function catalogImage(db,companyId,params){
  const source=params.get('source'), id=params.get('id'), event=params.get('event');
  requireValue(sources.includes(source)&&validId(id)&&(!event||validId(event)),'사진을 확인해 주세요.');
  let query=db.from('defect_limit_sources').select('company_id,id,source_type,image_url,file_name')
    .eq('company_id',companyId).eq('source_type',source).eq('id',id);
  if(event){
    const snapshot=checked(await db.from('defect_limit_events').select('media_key').eq('company_id',companyId)
      .eq('id',event).eq('source_type',source).eq('source_id',id).maybeSingle());
    requireValue(snapshot,'이력을 확인해 주세요.',404);
    query=query.eq('media_key',snapshot.media_key);
  }
  const row=checked(await query.maybeSingle());
  requireValue(row && row.company_id===companyId,'사진을 찾지 못했습니다.',404);
  const bytes=await readCatalogPhoto(db,row,{forDisplay:true});
  const side=params.get('size')==='thumb'?420:1920;
  // Allow nonstandard camera JPEG scan headers while still rejecting truncated or invalid images.
  const image=await sharp(bytes,{limitInputPixels:24000000,failOn:'error'}).autoOrient().resize(side,side,{fit:'inside',withoutEnlargement:true})
    .jpeg({quality:side===420?80:92}).toBuffer();
  return new Response(new Uint8Array(image),{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}

const title=['관리번호','변경일시(KST)','출처','원본번호','판정회차','이전 품번','품번','품명','LOT','공정','변경 전','변경 후',
  '이전 불량코드','불량코드','판정자','판정 근거','교육일시(KST)','교육 담당','교육 내용','MES 전달일시(KST)','MES 담당','피드백 내용'];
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
    .select('source_type,source_id,media_key,version,item_id,product_name,kind,process,defect_code,reason')
    .eq('company_id',companyId).eq('id',id).maybeSingle());
  requireValue(event,'이력을 찾을 수 없습니다.',404);
  const current=checked(await db.from('defect_limit_catalog').select('version,item_id')
    .eq('company_id',companyId).eq('source_type',event.source_type).eq('id',event.source_id)
    .eq('active',true).eq('media_key',event.media_key).maybeSingle());
  requireValue(current && current.version===event.version && current.item_id===event.item_id,
    '현재 사용 중인 최신 판정으로 교육 공지를 작성해 주세요.',409);
  const title='[품질 교육] '+(event.item_id||event.product_name||'외관 검사')+' '+kindName(event.kind)+' 판정 기준';
  const body=[event.process!=='없음'?event.process+' 공정':'',event.defect_code?'불량코드 '+event.defect_code:'',
    '판정 기준 및 확인 사항',event.reason].filter(Boolean).join('\n');
  return {title,body};
}
export function feedbackCsv(rows){
  const body=rows.map(r=>[r.id,kst(r.created_at),({manual:'수동',good:'자주검사',defect:'불량기록'})[r.source_type],
    r.source_id,r.version,r.previous_item_id,r.item_id,r.product_name,r.lot_no,r.process,
    kindName(r.previous_kind),kindName(r.kind),r.previous_code,r.defect_code,r.manager,r.reason,
    kst(r.training_at),r.training_manager,r.training_comment,kst(r.mes_at),r.mes_manager,r.mes_comment]);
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
