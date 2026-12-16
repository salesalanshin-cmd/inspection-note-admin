import { getCodeSetCodes } from './constants.js';
import { normalizeProcessHint } from './processHint.js';
import { checked, field, getSampleImage, requireValue, validId } from './defectSamples.js';
import { prepareDefectPhoto, scoreDefectSimilarity, DEFECT_SIMILARITY_MIN } from './defectVision.js';
import { readCatalogPhoto } from './limitPhoto.js';
import { createHash } from 'node:crypto';
import { resolveFrame } from './limitFrames.js';
import { renderLimitCrop } from './limitCrop.js';

export const DEFECT_PROMPT_VERSION = 'defect-visual-3';
const known = new Set(getCodeSetCodes('defect'));
const targetFields='id,company_id,image_url,file_name,marking_data,product_name,item_id,defect_stage';
const catalogFields='id,company_id,item_id,kind,process,defect_code,note,revision,active,source_hash,source_type,version,priority,image_url,file_name,marking_data,crop,crop_source,stamp,review_version,low_resolution,deleted';
const asText=text=>({type:'text',text});
const asImage=buffer=>({type:'image',source:{type:'base64',media_type:'image/jpeg',data:buffer.toString('base64')}});
const safeText=v=>String(v||'').replace(/[\u0000-\u001f]/g,' ').trim();
const partKey=(row,role)=>[role,row.company_id,row.source_type,row.id,row.version,row.stamp,row.image_url].join(':');

// Keep only in-flight and prepared references in this one request, never across tenants.
export function referenceLoader(db,companyId) {
  const pending=new Map();
  // Leave time for classification even when many optional references are slow.
  const deadline=Date.now()+15000;
  let running=0;
  const queue=[];
  async function run(row,role) {
    if(running>=3)await new Promise(resolve=>queue.push(resolve));
    running++;
    try {
      if(role!=='target' && Date.now()>deadline)throw new Error('REFERENCE_TIMEOUT');
      if(role==='sample')requireValue(row.company_id===companyId && !row.deleted &&
        ['defect','good','manual'].includes(row.source_type),'견본의 출처를 확인해 주세요.');
      const bytes=role==='sample'&&row.source_type==='manual'?await getSampleImage(db,companyId,row.id):
        await readCatalogPhoto(db,{...row,source_type:role==='sample'?row.source_type:'defect'},{forDisplay:true});
      const frame=await resolveFrame(db,row,bytes);
      const {crop}=frame;
      const image=await renderLimitCrop(bytes,crop,{side:role==='target'?1920:900,quality:94,blur:frame.blur});
      // Re-project marks to the frame so comparison and focus tiles never reintroduce excluded margins.
      const marks=frame.marks.flatMap(m=>{
        const x=Math.max(0,(m.left-crop.x)/crop.w), y=Math.max(0,(m.top-crop.y)/crop.h);
        const right=Math.min(1,(m.left+m.width-crop.x)/crop.w);
        const bottom=Math.min(1,(m.top+m.height-crop.y)/crop.h);
        return right>x && bottom>y?[{type:'rect',ratio:true,x,y,width:right-x,height:bottom-y}]:[];
      });
      const photo=await prepareDefectPhoto(image,marks,{role:role==='target'?'target':'history'});
      return {...photo,hash:createHash('sha256').update(bytes).digest('hex'),crop,lowResolution:frame.low_resolution};
    } finally {
      running--;
      queue.shift()?.();
    }
  }
  return (row,role)=>{
    if(role==='target')return run(row,role);
    const key=partKey(row,role);
    if(!pending.has(key))pending.set(key,run(row,role));
    return pending.get(key);
  };
}

export async function loadTarget(db,companyId,{reportId,imageUrl,markingData,itemId,productName}) {
  // Older open browser tabs only know the image URL. In either case fetch the
  // authoritative report before accessing private images with server credentials.
  requireValue(reportId==null || validId(reportId),'불량 기록 번호를 확인해 주세요.');
  requireValue(reportId || (typeof imageUrl==='string' && imageUrl.length<=4096),'사진을 확인해 주세요.');
  let query=db.from('defect_reports').select(targetFields).eq('company_id',companyId)
    .or('is_deleted.is.null,is_deleted.eq.false');
  query=reportId ? query.eq('id',reportId) : query.eq('image_url',imageUrl);
  const report=checked(await query.maybeSingle());
  requireValue(report?.company_id===companyId && report?.image_url,'해당 회사의 불량 기록을 찾지 못했습니다.',404);
  requireValue(!imageUrl || report.image_url===imageUrl,'사진이 변경되었습니다. 다시 조회해 주세요.',409);
  const saved=(report.item_id||'').trim();
  const entered=field(itemId,'품번',80);
  requireValue(!saved || !entered || saved===entered,'저장된 품번을 먼저 확인해 주세요.',409);
  // A supervisor may have assigned a part only to the automatic sample.
  // Never fetch its verdict or reason as evidence for its own classification.
  const reviewed=!saved && checked(await db.from('defect_limit_catalog').select('item_id')
    .eq('company_id',companyId).eq('source_type','defect').eq('id',report.id)
    .eq('active',true).gt('version',0).maybeSingle())?.item_id;
  requireValue(!reviewed || !entered || reviewed===entered,'한도견본에서 관리자가 확인한 품번과 다릅니다. 품번을 확인해 주세요.',409);
  let part=saved || reviewed || entered;
  let partSource=saved?'record':reviewed?'reviewed':entered?'input':'none';
  const name=typeof productName==='string'?productName.trim():String(report.product_name||'').trim();
  if(!part && name){
    const alias=checked(await db.from('defect_product_aliases').select('item_id')
      .eq('company_id',companyId).eq('product_name',name).maybeSingle());
    if(alias?.item_id){part=alias.item_id;partSource='mapping';}
  }
  const marks=markingData===undefined?report.marking_data:markingData;
  return {report:{...report,marking_data:marks},itemId:part||null,partSource};
}

function priority(process,hint) {
  const normalized=normalizeProcessHint(process);
  if(normalized==='없음')return 0;
  if(hint==='없음')return 0;
  return normalized===hint?1:-1;
}
const reviewedVersion=row=>row.review_version??row.version;
function samplePriority(row) {
  if(reviewedVersion(row)>0)return 3;
  return row.source_type==='manual'?2:1;
}
async function candidates(db,companyId,target,hint,warnings) {
  const {report,itemId}=target;
  if(!itemId)return {samples:[],history:[]};
  // Bound each side independently so a large NG gallery cannot displace every OK sample.
  const kinds=['ok','ng'];
  const [oks,ngs,logs]=await Promise.allSettled([
    ...kinds.map(kind=>db.from('defect_limit_catalog').select(catalogFields)
      .eq('company_id',companyId).eq('item_id',itemId).eq('active',true).eq('kind',kind)
      .order('priority',{ascending:false}).order('updated_at',{ascending:false}).limit(120)),
    db.rpc('defect_review_candidates_cropped',{p_company_id:companyId,p_item_id:itemId,p_target:report.id})
  ]);
  const rows=[oks,ngs];
  if(rows.some(r=>r.status!=='fulfilled'||r.value.error))warnings.push('한도견본 목록 중 일부를 불러오지 못했습니다.');
  if(logs.status!=='fulfilled'||logs.value.error)warnings.push('과거 관리자 판정 목록을 불러오지 못했습니다.');
  const correctedIds=new Set(),correctedUrls=new Set();
  const candidateSamples=rows.map((result,i)=>(result.value?.data||[]).filter(s=>{
    if(s.company_id!==companyId || s.item_id!==itemId || !s.active || s.deleted || s.kind!==kinds[i] ||
      !['manual','defect','good'].includes(s.source_type) || s.id===report.id || s.image_url===report.image_url)return false;
    if(s.source_type==='defect' && reviewedVersion(s)>0){
      correctedIds.add(s.id);
      if(s.image_url)correctedUrls.add(s.image_url);
    }
    return priority(s.process,hint)>=0;
  }));
  // Suppress stale decisions even if the correction was saved between the two reads.
  const history=(logs.value?.data||[]).filter(row=>!row.deleted && row.active!==false && (!row.company_id || row.company_id===companyId) && row.id!==report.id && row.image_url!==report.image_url
    && !correctedIds.has(row.id) && !correctedUrls.has(row.image_url)
    && known.has(row.final_code) && priority(row.defect_stage,hint)>=0)
    .sort((a,b)=>priority(b.defect_stage,hint)-priority(a.defect_stage,hint)).slice(0,12);
  // If already confirmed by an administrator, let the history entry represent
  // that photo instead of calling the very same image an unconfirmed sample.
  const samples=candidateSamples.flatMap(group=>group
    .filter(s=>samplePriority(s)>1 || !history.some(h=>h.id===s.id || h.image_url===s.image_url))
    .sort((a,b)=>samplePriority(b)-samplePriority(a)||priority(b.process,hint)-priority(a.process,hint))
    .slice(0,3));
  return {samples,history};
}

export async function buildDefectEvidence(db,companyId,options) {
  const warnings=[];
  const target=await loadTarget(db,companyId,options);
  const stage=normalizeProcessHint(target.report.defect_stage);
  const hint=stage==='없음'?normalizeProcessHint(options.processHint):stage;
  const load=options.loadReference||referenceLoader(db,companyId);
  const current=await load(target.report,'target');
  const references={itemId:target.itemId,partSource:target.partSource,markCount:current.markCount,
    focusCount:current.focusCount,samples:[],history:[],warnings,promptVersion:DEFECT_PROMPT_VERSION};
  const content=[asText('판정 대상 사진(자동으로 자른 범위). 아래의 참조 사진과 구분하세요.'),asImage(current.image)];
  if(current.lowResolution){
    warnings.push('세부 해상도가 낮습니다. 가까이 찍어 주세요.');
    content.push(asText('확대해도 세부가 불명확하면 추정하지 말고 확신도를 낮추세요.'));
  }
  if(current.focus){
    content.push(asText('판정 대상의 작업자 마킹 확대 사진. 표시 영역 '+current.focusCount+'개를 왼쪽부터 순서대로 배치했습니다. 이곳을 중심으로 판단하세요.'),asImage(current.focus));
    if(current.markCount>current.focusCount)warnings.push('처음 3개 마킹만 확대했습니다. 나머지는 판정 대상 사진에서 확인해 주세요.');
  }else warnings.push('유효한 마킹이 없어 제품 중심 사진을 사용했습니다.');
  if(!target.itemId)warnings.push('품번을 입력하거나 제품명을 매핑하면 해당 품번의 사진을 비교할 수 있습니다.');
  else content.push(asText('비교 품번 '+JSON.stringify(target.itemId)));
  const {samples,history}=await candidates(db,companyId,target,hint,warnings);
  const used=new Set([current.hash]);
  const accepted=new Map();
  async function rank(rows,role){
    const ranked=await Promise.all(rows.map(async row=>{
      try {
        const photo=await load(row,role);
        return {row,photo,score:scoreDefectSimilarity(current.signature,photo.signature)};
      } catch {return null;}
    }));
    if(ranked.includes(null))warnings.push(role==='sample'?'읽지 못한 한도견본을 제외했습니다.':'읽지 못한 과거 사진을 제외했습니다.');
    return ranked.filter(Boolean).sort((a,b)=>{
      const processKey=role==='sample'?'process':'defect_stage';
      return (role==='sample' && samplePriority(b.row)-samplePriority(a.row)) ||
        priority(b.row[processKey],hint)-priority(a.row[processKey],hint)||b.score-a.score;
    });
  }
  const rankedSamples=await rank(samples,'sample');
  const rankedHistory=await rank(history,'history');
  const reviewedHashes=new Set(rankedHistory.filter(h=>h.score>=DEFECT_SIMILARITY_MIN).map(h=>h.photo.hash));
  for(const {row,photo,score} of rankedSamples){
    if(accepted.has(row.kind)||used.has(photo.hash)||used.has(row.source_hash))continue;
    if(samplePriority(row)===1 && reviewedHashes.has(photo.hash))continue;
    if(row.source_hash)used.add(row.source_hash);
    accepted.set(row.kind,row);
    used.add(photo.hash);
    const {id,kind,source_type:source,version}=row;
    const confirmed=reviewedVersion(row)>0;
    const provisional=!confirmed && source!=='manual';
    const revision=source==='manual'?row.revision:null;
    const note=provisional?'':safeText(row.note).slice(0,500);
    const code=kind==='ng' && known.has(row.defect_code)?row.defect_code:null;
    references.samples.push({id,kind,source,version,revision,note,code,confirmed,similarity:Number(score.toFixed(3))});
    const label=provisional?'자동 수집 미확정 사례':confirmed?'관리자 확인 견본':'수동 등록 한도견본';
    const verdict=provisional?(kind==='ok'?'양품 추정':'불량 추정'):(kind==='ok'?'양품 허용 한도견본':'불량 한도견본');
    content.push(asText('참고용 '+verdict+' '+JSON.stringify({
      구분:label,공정:normalizeProcessHint(row.process),불량코드:code,개정:revision,
      [confirmed?'판정사유':'설명']:note
    })),asImage(photo.image));
  }
  if(references.samples.some(s=>s.source!=='manual' && !s.confirmed)){
    warnings.push('관리자 확인 전인 자동 견본은 참고용으로만 사용했습니다.');
  }
  for(const {row,photo} of rankedSamples){
    // The same photo can occur in more than one legacy report.
    if(reviewedVersion(row)>0){used.add(photo.hash);if(row.source_hash)used.add(row.source_hash);}
  }
  if(target.itemId && !references.samples.length)warnings.push('적용할 한도견본이 없습니다.');
  for(const {row,photo,score} of rankedHistory){
    if(score<DEFECT_SIMILARITY_MIN||used.has(photo.hash))continue;
    used.add(photo.hash);
    references.history.push({id:row.id,code:row.final_code,similarity:Number(score.toFixed(3))});
    content.push(asText('참고용 과거 사진 '+references.history.length+' · 관리자 최종 불량코드 '+row.final_code),asImage(photo.image));
    if(references.history.length===3)break;
  }
  if(target.itemId && !references.history.length)warnings.push('일치하는 관리자 확정 유사 사진이 없습니다.');
  content.push(asText('판정 대상 사진만 분석하세요. 위치와 비교 근거를 포함하고 JSON 한 개로 응답하세요.'));
  return {content,references};
}
