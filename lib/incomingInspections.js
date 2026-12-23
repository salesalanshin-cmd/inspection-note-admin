import { addKstDays, formatKstISODate, toKstDate } from './kst.js';

export const kinds = { RM:'원재료', PM:'구매품', OM:'외주품', UN:'구분 미정' };
export const kindName = code => kinds[code] || kinds.UN;
export const slots = [1, 2, 3, 4, 5, 6, 7];
export const pageSize = 12;

const labels = {
  RM:['입고 상태','잉곳 외관','파단면','거래명세표','계량증명서','공급사 출하검사성적서','자체 성분분석표'],
  PM:['입고 상태','구매품 외관','검사 부위 근접','거래명세표','계량증명서','공급사 출하검사성적서','자체 성분분석표'],
  OM:['적재 상태','제품외관+단중','파단면','거래명세표','LOT 번호','외주사 검사성적서','자체 검사 결과'],
  UN:['입고 상태','외관','파단면·검사 부위','거래명세표','계량증명서','공급사 출하검사성적서','자체 성분분석표'],
};
export function slotName(row, slot) {
  if (row.kind==='OM' && slot===5 && row.receiptId && row.photos.find(p=>p.slot===5)?.evidenceKind!=='outsourceLot') return '수량표';
  return (labels[row.kind] || labels.UN)[slot-1];
}
export function photoUrl(row,photo,size) {
  return '/api/incoming-inspections/photo?' + new URLSearchParams({ ref:photo.ref, size });
}
export function judgment(row) {
  const code = String(row.judgment || '').toLowerCase();
  if (row.kind==='PM' && ['pass','fail'].includes(code)) return code==='pass'?'적합':'부적합';
  return ({pass:'합격', fail:'불합격', hold:'보류', conditional:'조건부 합격', missing:'미입력'})[code] || (code || '미입력');
}
export function receiptStatus(code) {
  return ({DRAFT:'작성 중', RECEIPT:'입고 완료', RETURN:'반품', COMPLETE:'입고 대기', READY:'입고 대기', INVALID:'입고 확인 필요'})[code] || code || '미확인';
}

export function initialSearch(now=new Date()) {
  return { start:formatKstISODate(addKstDays(now,-29)), end:formatKstISODate(now), kind:'', item:'', lot:'', supplier:'', worker:'' };
}

function day(value) {
  if (typeof value!=='string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value)) return false;
  const n = Date.parse(value);
  return Number.isFinite(n) && new Date(n).toISOString().slice(0,10)===value;
}

// Construct a fresh allow-listed read query. Never delegate arbitrary review actions to MES.
export function listQuery(criteria) {
  if (!criteria || typeof criteria!=='object' || Array.isArray(criteria)) throw Error('조회 조건을 확인해 주세요.');
  const { start, end, kind='', offset=0, limit=pageSize }=criteria;
  if (!day(start)||!day(end)||start>end) throw Error('시작일과 종료일을 확인해 주세요.');
  if (Date.parse(end)-Date.parse(start)>=366*86400000) throw Error('한 번에 최대 366일까지 조회할 수 있습니다.');
  if (typeof kind!=='string' || (kind!=='' && !Object.hasOwn(kinds,kind)) ||
      !Number.isInteger(offset)||offset<0||offset>2147483647||!Number.isInteger(limit)||limit<1||limit>100) throw Error('조회 조건을 확인해 주세요.');
  const q={action:'incomingList',start,end,kind,offset,limit};
  for (const key of ['lot','item','worker','supplier']) {
    const value=criteria[key]??'';
    if (typeof value!=='string'||value.length>100) throw Error('검색어는 100자 이내로 입력해 주세요.');
    q[key]=value.trim();
  }
  return q;
}

export function captureTime(at) {
  return Number.isFinite(Date.parse(at)) ? toKstDate(at).toISOString().slice(0,19).replace('T',' ') : '';
}

export function receiptSheets(records) {
  const summary=[],photos=[];
  for (const r of records) {
    const common={'입고일 또는 촬영일':r.date,'구분':kindName(r.kind),'입고번호':r.receiptId||'','LOT(당사)':r.lot||'',
      'LOT(공급사)':r.supplierLot||'','품번':r.itemCode||'','품명':r.itemName||'','공급사':r.supplier||'','작업자':r.worker||''};
    const availability={};
    for(const n of slots){
      const photo=r.photos.find(p=>p.slot===n);
      availability['사진 '+n]=photo?slotName(r,n):'';
      if(photo)photos.push({...common,'번호':n,'사진 항목':slotName(r,n),'촬영자':photo.worker||'','촬영일시(한국시간)':captureTime(photo.at),'기록 ID':r.id});
    }
    summary.push({...common,'입고수량':r.quantity??'','단위':r.unit||'','입고상태':receiptStatus(r.status),
      '검사판정':judgment(r),'사진 수':r.photos.length,...availability,'기록 ID':r.id});
  }
  return [{name:'수입검사대장',rows:summary},{name:'사진 목록',rows:photos}];
}

export async function collectReceipts(query, fetchList) {
  const rows=[], ids=new Set();
  let total;
  do {
    const part=await fetchList({...query,offset:rows.length,limit:100});
    if ((total!=null && total!==part.total)||(!part.rows.length && part.total>rows.length)) throw Error('조회 중 입고 내역이 변경됐습니다. 다시 조회해 주세요.');
    total=part.total;
    for (const r of part.rows) {
      if(ids.has(r.id))throw Error('조회 중 입고 순서가 변경됐습니다. 다시 조회해 주세요.');
      rows.push(r);ids.add(r.id);
    }
  } while (rows.length<total);
  if(rows.length!==total)throw Error('조회 건수를 확인할 수 없습니다. 다시 조회해 주세요.');
  return rows;
}
