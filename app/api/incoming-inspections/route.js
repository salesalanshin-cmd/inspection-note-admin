import { listQuery } from '../../../lib/incomingInspections';
import { publicRegister } from '../../../lib/incomingEvidence.server.js';
import { fetchMesReview } from '../../../lib/mesProductionReview';
import { deny, failure, headers } from './access';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;

export async function POST(request) {
  const denied=deny(request);
  if(denied)return denied;
  if(!request.headers.get('content-type')?.startsWith('application/json'))return failure('JSON 요청이 필요합니다.',415);
  const body=await request.json().catch(()=>null);
  let query;
  try {query=listQuery(body);} catch(e){return failure(e.message,400);}
  try {
    return Response.json(publicRegister(await fetchMesReview(query)),{headers});
  }catch{
    return failure('MES 수입검사 내역을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.',503);
  }
}
