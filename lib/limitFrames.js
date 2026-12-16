import sharp from 'sharp';
import { checked, requireValue, validId } from './defectSamples.js';
import { regions } from './defectVision.js';
import { detectLimitCrop, isLowResolution, isValidLimitCrop, renderLimitCrop } from './limitCrop.js';
import { readCatalogPhoto } from './limitPhoto.js';

const frameFields='company_id,id,source_type,image_url,file_name,marking_data,crop,crop_source,low_resolution,stamp,active,deleted';
const sources=['good','defect','manual'];

// The cache is keyed by the server's current media/marking identity. Never save image bytes.
export async function resolveFrame(db,row,bytes,{preview=false}={}) {
  const meta=await sharp(bytes,{limitInputPixels:24_000_000,failOn:'error'}).metadata();
  requireValue(['jpeg','png','webp'].includes(meta.format) && !(meta.pages>1) &&
    Math.max(meta.width,meta.height)<=16384,'지원하지 않는 사진입니다.',415);
  const {width,height}=meta.autoOrient;
  const marks=regions(row.marking_data,width,height);
  const manual=row.crop_source==='manual' && isValidLimitCrop(row.crop);
  const cached=isValidLimitCrop(row.crop);
  let auto=null;
  if(!cached || (manual && preview)){
    auto=await detectLimitCrop(bytes,row.marking_data);
    if(!cached && row.stamp && row.active && !row.deleted){
      // A cache failure must not block viewing an original or repeat an ambiguous write.
      try {
        const result=await db.rpc('cache_defect_limit_crop',{
          p_company_id:row.company_id,p_source:row.source_type,p_id:row.id,p_stamp:row.stamp,
          p_crop:auto.crop,p_low_resolution:auto.low_resolution
        });
        if(result.error)console.warn('[limit crop cache]',result.error.code);
      } catch { console.warn('[limit crop cache] unavailable'); }
    }
  }
  const crop=cached?row.crop:auto.crop;
  return {crop,crop_source:manual?'manual':'auto',
    auto_crop:auto?.crop || (!manual?crop:null),
    low_resolution:manual?isLowResolution(width,height,crop):
      (auto?.low_resolution ?? row.low_resolution ?? isLowResolution(width,height,crop)),
    stamp:row.stamp,blur:!manual && !marks.length,marks};
}

async function lookup(db,companyId,params) {
  const source=params.get('source'), id=params.get('id'), event=params.get('event');
  requireValue(sources.includes(source)&&validId(id)&&(!event||validId(event)),'사진을 확인해 주세요.');
  let query=db.from('defect_limit_catalog').select(frameFields)
    .eq('company_id',companyId).eq('source_type',source).eq('id',id);
  let snapshot=null;
  if(event){
    snapshot=checked(await db.from('defect_limit_events').select('media_key,crop,crop_source').eq('company_id',companyId)
      .eq('id',event).eq('source_type',source).eq('source_id',id).maybeSingle());
    requireValue(snapshot,'이력을 확인해 주세요.',404);
    query=query.eq('media_key',snapshot.media_key);
  }else query=query.eq('active',true);
  const row=checked(await query.maybeSingle());
  requireValue(row && row.company_id===companyId && row.id===id && row.source_type===source,'사진을 찾지 못했습니다.',404);
  if(snapshot) return {...row,stamp:null,crop:snapshot.crop,crop_source:snapshot.crop_source||'auto'};
  requireValue(!row.deleted && row.active,'이 견본은 사용 중이 아닙니다.',404);
  return row;
}

export async function previewFrame(db,companyId,params) {
  requireValue(!params.has('event'),'현재 견본만 편집할 수 있습니다.');
  const row=await lookup(db,companyId,params);
  const bytes=await readCatalogPhoto(db,row,{forDisplay:true});
  const {crop,crop_source,auto_crop,stamp,low_resolution}=await resolveFrame(db,row,bytes,{preview:true});
  return {crop,crop_source,auto_crop,stamp,low_resolution};
}

export async function catalogImage(db,companyId,params){
  const row=await lookup(db,companyId,params);
  const bytes=await readCatalogPhoto(db,row,{forDisplay:true});
  const size=params.get('size'), thumb=size==='thumb';
  const frame=size==='original'?{crop:{x:0,y:0,w:1,h:1},blur:false}:await resolveFrame(db,row,bytes);
  const image=await renderLimitCrop(bytes,frame.crop,{side:thumb?420:1920,quality:thumb?80:92,blur:frame.blur});
  return new Response(new Uint8Array(image),{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}

// The mobile client can request a quality hint for a just-saved photo. It never supplies a URL or crop.
export async function captureHint(db,companyId,body){
  const {source,fileName,workerName}=body||{};
  requireValue(['good','defect'].includes(source)&&typeof fileName==='string'&&
    /^[a-zA-Z0-9_.-]{1,160}\.jpg$/i.test(fileName)&&typeof workerName==='string'&&
    workerName.trim()&&workerName.length<=120,'사진 정보가 필요합니다.');
  const row=checked(await db.from('defect_limit_catalog').select(frameFields)
    .eq('company_id',companyId).eq('source_type',source).eq('file_name',fileName)
    .eq('worker_name',workerName).eq('active',true)
    .gte('created_at',new Date(Date.now()-24*3600*1000).toISOString()).maybeSingle());
  requireValue(row?.company_id===companyId && row.active && !row.deleted,'최근 등록 사진을 찾을 수 없습니다.',404);
  if(isValidLimitCrop(row.crop)&&typeof row.low_resolution==='boolean')return {low_resolution:row.low_resolution};
  const bytes=await readCatalogPhoto(db,row,{forDisplay:true});
  const {low_resolution}=await resolveFrame(db,row,bytes);
  return {low_resolution};
}
