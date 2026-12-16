import { getCompanyCode } from '../../../../../lib/company.js';
import { installerResponse } from '../../../../../lib/androidInstaller.js';
import { createServiceRoleClient } from '../../../../../lib/supabaseAdmin.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=120;

export async function GET(request,{params}){
  const {key}=await params;
  return installerResponse(request,key,getCompanyCode(),()=>createServiceRoleClient({noStore:true}).storage);
}
export const HEAD=GET;
