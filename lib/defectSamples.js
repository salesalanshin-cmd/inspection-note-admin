import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { getCodeSetCodes } from './constants.js';
import { PROCESS_HINTS } from './processHint.js';

export const SAMPLE_BUCKET = 'defect-limit-samples';
export const SAMPLE_FIELDS = 'id,item_id,product_name,kind,process,defect_code,note,revision,active,created_at,replaces_id';
export const samplePath = (company, id) => company + '/' + id + '.jpg';
export function requireValue(ok, message, status=400) {
  if (!ok) throw Object.assign(new Error(message), {status});
}
export function validId(id) {
  return typeof id === 'string' && /^[0-9a-f]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
}
export function field(raw, name, limit, required=false) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const printable = name==='설명' ? value.replace(/\r?\n/g,' ') : value;
  requireValue((!required || value) && value.length <= limit && !/\p{Cc}/u.test(printable),
    name+' 입력을 확인해 주세요. (최대 '+limit+'자)');
  return value;
}
export function sampleValues(form) {
  const item_id = field(form.get('item_id'), '품번', 80, true);
  const product_name = field(form.get('product_name'), '제품명', 120);
  const kind = form.get('kind');
  const process = form.get('process') || '없음';
  const defect_code = form.get('defect_code') || null;
  const revision = field(form.get('revision'), '개정 번호', 40, true);
  const note = field(form.get('note'), '설명', 500);
  const replaces_id = form.get('replaces_id') || null;
  requireValue(['ok','ng'].includes(kind) && PROCESS_HINTS.includes(process), '구분과 공정을 확인해 주세요.');
  requireValue(!defect_code || getCodeSetCodes('defect').includes(defect_code), '불량코드를 확인해 주세요.');
  requireValue(!replaces_id || validId(replaces_id), '개정할 견본을 확인해 주세요.');
  return {item_id, product_name, kind, process, defect_code, revision, note, replaces_id};
}
export function checked(result) {
  requireValue(!result.error, '자료를 처리하지 못했습니다. 목록을 다시 확인해 주세요.', 503);
  return result.data;
}
export async function getSample(db, companyId, id) {
  requireValue(validId(id), '견본을 확인해 주세요.');
  const row=checked(await db.from('defect_limit_samples').select(SAMPLE_FIELDS+',source_hash')
    .eq('company_id',companyId).eq('id',id).maybeSingle());
  requireValue(row, '견본을 찾을 수 없습니다.',404);
  return row;
}
export async function getSampleImage(db,companyId,id) {
  const blob=checked(await db.storage.from(SAMPLE_BUCKET).download(samplePath(companyId,id),{}, {signal:AbortSignal.timeout(6000)}));
  requireValue(blob?.size && blob.size<=4194304,'견본 사진을 읽지 못했습니다.',404);
  return Buffer.from(await blob.arrayBuffer());
}
export async function sampleJpeg(file) {
  requireValue(file?.size>0 && file.size<=4194304 && typeof file.arrayBuffer==='function','4MB 이하의 사진이 필요합니다.');
  try {
    const src=sharp(Buffer.from(await file.arrayBuffer()),{limitInputPixels:24000000});
    const meta=await src.metadata();
    if(!['jpeg','png','webp'].includes(meta.format) || meta.pages>1) throw Error();
    const jpeg=await src.autoOrient().flatten({background:'#fff'}).resize(1920,1920,{fit:'inside',withoutEnlargement:true})
      .jpeg({quality:90}).toBuffer();
    if(jpeg.length>4194304) throw Error();
    return jpeg;
  } catch {
    requireValue(false,'JPEG·PNG·WebP 단일 사진만 등록할 수 있습니다. 해상도와 사진을 확인해 주세요.');
  }
}
export async function saveSample(db,companyId,form) {
  const row=sampleValues(form);
  if(row.replaces_id) {
    const old=await getSample(db,companyId,row.replaces_id);
    row.source_hash=old.source_hash;
    requireValue(old.active && old.item_id===row.item_id && old.kind===row.kind,'사용 중인 동일 품번·구분의 견본만 개정할 수 있습니다.',409);
  }
  const file=form.get('file');
  const bytes=!file && row.replaces_id ? await getSampleImage(db,companyId,row.replaces_id) : await sampleJpeg(file);
  if(file)row.source_hash=createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex');
  const id=randomUUID();
  const storage=db.storage.from(SAMPLE_BUCKET);
  const path=samplePath(companyId,id);
  checked(await storage.upload(path,bytes,{upsert:false,contentType:'image/jpeg',cacheControl:'0'}));
  const {error}=await db.from('defect_limit_samples').insert({...row,id,company_id:companyId});
  // A confirmed constraint failure is safe to clean up. Never repeat an ambiguous write.
  if (error?.code?.startsWith('23')) {
    await storage.remove([path]).catch(()=>{});
    requireValue(false,'견본이 변경되었습니다. 목록을 새로 조회해 주세요.',409);
  }
  checked({error});
  return {ok:true,id};
}
export async function listSamples(db,companyId,raw) {
  const q=field(raw,'검색어',120);
  let query=db.from('defect_limit_catalog').select(SAMPLE_FIELDS+',version,stamp,original_kind,source_type,reviewed_at')
    .eq('company_id',companyId).eq('source_type','manual').eq('deleted',false);
  if(q){
    const term=q.replace(/[\\%_*"]/g,'\\$&');
    query=query.or('item_id.ilike."%'+term+'%",product_name.ilike."%'+term+'%"');
  }
  async function all(create) {
    const rows=[];
    for(let start=0;;start+=500){
      const page=checked(await create().range(start,start+499));
      rows.push(...page);
      if(page.length<500)return rows;
    }
  }
  const [result,mappings,products]=await Promise.all([
    query.order('created_at',{ascending:false}).limit(201),
    all(()=>db.from('defect_product_aliases').select('product_name,item_id').eq('company_id',companyId).order('product_name')),
    all(()=>db.rpc('defect_product_names',{p_company_id:companyId}))
  ]);
  const samples=checked(result);
  return {samples:samples.slice(0,200),truncated:samples.length>200,mappings,products};
}
export async function updateMapping(db,companyId,body) {
  const product_name=field(body?.product_name,'제품명',120,true);
  requireValue(typeof body.item_id==='string','품번을 확인해 주세요.');
  const item_id=field(body.item_id,'품번',80);
  const table=db.from('defect_product_aliases');
  checked(await (item_id
    ? table.upsert({company_id:companyId,product_name,item_id,updated_at:new Date().toISOString()},{onConflict:'company_id,product_name'})
    : table.delete().eq('company_id',companyId).eq('product_name',product_name)));
  return {ok:true};
}
export async function toggleSample(db,companyId,{id,active}) {
  requireValue(validId(id)&&typeof active==='boolean','견본과 사용 여부를 확인해 주세요.');
  const result=await db.from('defect_limit_samples').update({active}).eq('company_id',companyId).eq('id',id)
    .select('id').maybeSingle();
  requireValue(result.error?.code!=='23514','개정된 이전 견본은 다시 활성화할 수 없습니다.',409);
  requireValue(checked(result),'견본을 찾을 수 없습니다.',404);
  return {ok:true};
}
