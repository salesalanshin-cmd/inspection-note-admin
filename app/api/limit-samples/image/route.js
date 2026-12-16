import { NextResponse } from 'next/server';
import { withInspectionAdmin } from '../../../../lib/inspection/adminHttp.js';
import { getSample, getSampleImage } from '../../../../lib/defectSamples.js';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(request) {
  return withInspectionAdmin(request,async ({supabase,companyId})=>{
    const sample=await getSample(supabase,companyId,request.nextUrl.searchParams.get('id'));
    const image=await getSampleImage(supabase,companyId,sample.id);
    return new NextResponse(image,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  });
}
