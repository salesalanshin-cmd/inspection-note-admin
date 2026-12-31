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
const returnLabels=['포장 상태','샘플 X1 외관','샘플 X2 외관','샘플 X3 외관','샘플 X4 외관','공정이동표 바코드','공급사 출하검사 성적서'];
const returnPhotoSlots=slots.filter(n=>n!==6);
export function isOutsourceReturn(row) {
  return row.kind==='OM' && (row.outsourceReturn?.version===1 || !!row.photos?.some(p=>p.evidenceKind==='outsourceReturn'));
}
export const photoSlots = row => isOutsourceReturn(row) ? returnPhotoSlots : slots;
export function returnLot(row) {
  return row.outsourceReturn?.lotNo || row.outsourceReturn?.lotId || row.lot || '';
}
export const receiptPlant = data => data?.plant ? data.plant.slice(1)+'공장' : '';
export const lotSource = data => data?.manual===true ? '수기 입력' : data?.manual===false ? '바코드 스캔' : '';
export const measurementSource = m => m.source==='supplier' ? '공급사 성적서' : m.source==='manual' ? '직접 입력' : '';
export function slotName(row, slot) {
  if (isOutsourceReturn(row)) return returnLabels[slot-1];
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
export function linkedReceipt(fragment) {
  const m=/^#receipt=(\d{4}-\d{2}-\d{2})\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(fragment);
  if (!m||!day(m[1])) return null;
  return {start:m[1],end:m[1],kind:'OM',documentId:m[2]};
}

export function listQuery(criteria) {
  if (!criteria || typeof criteria!=='object' || Array.isArray(criteria)) throw Error('조회 조건을 확인해 주세요.');
  const { start, end, kind='', offset=0, limit=pageSize }=criteria;
  if (!day(start)||!day(end)||start>end) throw Error('시작일과 종료일을 확인해 주세요.');
  if (Date.parse(end)-Date.parse(start)>=366*86400000) throw Error('한 번에 최대 366일까지 조회할 수 있습니다.');
  if (typeof kind!=='string' || (kind!=='' && !Object.hasOwn(kinds,kind)) ||
      !Number.isInteger(offset)||offset<0||offset>2147483647||!Number.isInteger(limit)||limit<1||limit>100) throw Error('조회 조건을 확인해 주세요.');
  const q={action:'incomingList',start,end,kind,offset,limit};
  if(criteria.documentId!=null) {
    if(kind!=='OM'||start!==end||!linkedReceipt('#receipt='+start+'/'+criteria.documentId))throw Error('입고 문서 번호를 확인해 주세요.');
    q.requestId=criteria.documentId;
  }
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
  const summary=[],photos=[],measurements=[];
  const hasReturns=records.some(isOutsourceReturn);
  for (const r of records) {
    const data=isOutsourceReturn(r) ? r.outsourceReturn : null;
    const numbers=photoSlots(r);
    const common={'입고일 또는 촬영일':r.date,'구분':kindName(r.kind),'입고번호':r.receiptId||'','LOT(당사)':r.lot||'',
      'LOT(공급사)':r.supplierLot||'','품번':r.itemCode||'','품명':r.itemName||'','공급사':r.supplier||'','작업자':r.worker||''};
    const availability={};
    for(const n of slots){
      if (!numbers.includes(n)) { availability['사진 '+n]=''; continue; }
      const photo=r.photos.find(p=>p.slot===n);
      availability['사진 '+n]=photo?slotName(r,n):'';
      if(photo)photos.push({...common,'번호':n,'사진 항목':slotName(r,n),'촬영자':photo.worker||'','촬영일시(한국시간)':captureTime(photo.at),'기록 ID':r.id});
    }
    const returnFields=hasReturns ? {
      '공정이동표 LOT':isOutsourceReturn(r) ? returnLot(r) : '','LOT 입력 방식':lotSource(data),
      '입고 공장':receiptPlant(data),'외주 업체':data?.vendorName||'','외주 출고일시(한국시간)':captureTime(data?.sentAt),
      '입고 예정 수량':data?.quantity??'','입고 전 외주 재고':data?.externalQuantity??'','재고 이동 수량':data?.movedQuantity??'',
      '수량 차이':data?.quantityMismatch?'수량 차이':'','위치 불일치':data?.locationMismatch?'위치 불일치':'',
    } : {};
    summary.push({...common,'입고수량':r.quantity??'','단위':r.unit||'','입고상태':receiptStatus(r.status),
      '검사판정':judgment(r),'사진 수':r.photos.filter(p=>numbers.includes(p.slot)).length,...availability,...returnFields,'기록 ID':r.id});
    for (const m of data?.measurements || []) {
      measurements.push({...common,'공정이동표 LOT':returnLot(r),'측정 항목':m.name,'측정값':m.value??'',
        '단위':m.unit||'','출처':measurementSource(m),'기록 ID':r.id});
    }
  }
  const sheets=[{name:'수입검사대장',rows:summary},{name:'사진 목록',rows:photos}];
  if (measurements.length) sheets.push({name:'외주품 측정값',rows:measurements});
  return sheets;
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
