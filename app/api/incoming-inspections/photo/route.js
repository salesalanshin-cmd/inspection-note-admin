import sharp from 'sharp';
import { createServiceRoleClient } from '../../../../lib/supabaseAdmin';
import { fetchMesReview } from '../../../../lib/mesProductionReview';
import { openRef, readOriginal, photoStream } from '../../../../lib/incomingEvidence.server.js';
import { deny, failure, headers } from '../access';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const widths={thumb:288,preview:1800};
// Bounded in-memory thumbnails only. No extra photo objects or original file cache.
const thumbs=new Map();

async function picture(source,size) {
  if(size==='thumb'&&thumbs.has(source.hash))return thumbs.get(source.hash);
  const bytes=await readOriginal(source,()=>createServiceRoleClient({noStore:true}),fetchMesReview);
  const px=widths[size];
  if(!px)return bytes;
  const scaled=await sharp(bytes).rotate().resize(px,px,{fit:'inside',withoutEnlargement:true})
    .jpeg({quality:size==='thumb'?78:90}).toBuffer();
  if(size==='thumb'){
    if(thumbs.size>=128)thumbs.delete(thumbs.keys().next().value);
    thumbs.set(source.hash,scaled);
  }
  return scaled;
}

export async function GET(request) {
  const denied=deny(request);
  if(denied)return denied;
  const params=new URL(request.url).searchParams;
  const size=params.get('size');
  if(!['thumb','preview','original','download'].includes(size))return failure('사진 형식을 확인해 주세요.',400);
  const source=openRef(params.get('ref'));
  if(!source)return failure('사진 조회 시간이 지났습니다. 목록을 다시 조회해 주세요.',403);
  try {
    const bytes=await picture(source,size);
    const filename='inspection-'+source.id+'-'+source.slot+'.jpg';
    return new Response(photoStream(bytes),{headers:{...headers,'Content-Type':'image/jpeg',
      'Content-Disposition':(size==='download'?'attachment':'inline')+'; filename="'+filename+'"'}});
  } catch {
    return failure('검사 사진을 불러올 수 없습니다. 목록을 다시 조회해 주세요.',502);
  }
}
