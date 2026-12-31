import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { getCompanyCode } from '../../../../lib/company';
import { createServiceRoleClient } from '../../../../lib/supabaseAdmin';
import { getOcrClassifyModel } from '../../../../lib/ocrDocTypes.js';
import { readCertificate, signedCertificate } from '../../../../lib/outsourceCertificate.server.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=25;

const reply=(status,body={})=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request){
  const sig=request.headers.get('x-certificate-signature');
  const size=Number(request.headers.get('content-length'));
  if(getCompanyCode()!=='dkmetal'||(process.env.COMPANY_CODE&&process.env.COMPANY_CODE.trim()!=='dkmetal')||
     !/^[a-f0-9]{64}$/.test(sig||'')||!Number.isInteger(size)||size<1||size>1200)return reply(401);
  let stage='authorization';
  try {
    const db=()=>createServiceRoleClient({noStore:true});
    const {data,error}=await db().from('mes_production_review_access')
      .select('signing_key').eq('company_code','dkmetal').single();
    if(error)return reply(503);
    const source=signedCertificate(await request.text(),sig,data?.signing_key);
    if(!source)return reply(401);
    const apiKey=process.env.ANTHROPIC_API_KEY?.trim();
    if(!apiKey)return reply(503);
    if(source.check)return reply(200,{ready:true});
    const model=process.env.INSPECTION_READING_OCR_MODEL?.trim()||getOcrClassifyModel();
    const reader=new Anthropic({apiKey,maxRetries:0,timeout:14000});
    stage='storage';
    const resize=async bytes=>{
      stage='image';
      const image=await sharp(bytes,{limitInputPixels:50000000}).rotate()
        .resize(2000,2000,{fit:'inside',withoutEnlargement:true}).jpeg({quality:92}).toBuffer();
      stage='recognition';
      return image;
    };
    return reply(200,{measurements:await readCertificate(source,db,reader,model,resize)});
  }catch(error){
    if(stage==='authorization')return reply(503);
    const status=Number.isInteger(error?.status)?error.status:null;
    console.warn('supplier certificate read unavailable',{stage,status});
    return reply(503,{stage,status});
  }
}
