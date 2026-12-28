import {DaybookError,UUID} from './stops.js';

const invalid=()=>{throw new DaybookError(400,'물류 전송 상태를 확인해 주세요.');};
function field(value,max,required=false) {
  if(value==null && !required) return null;
  if(typeof value!=='string' || /[\u0000-\u001f\u007f]/.test(value) || value.length>max) invalid();
  const text=value.trim();
  if(!text && required) invalid();
  return text || null;
}

// Whitelist only non-sensitive fields needed for the read-only note. Never use
// a client-provided worker, MES approval flag, arbitrary title or quantity in scores.
export function deliveryBody(body) {
  const name=field(body?.name,100,true);
  if (!Array.isArray(body.rows) || !body.rows.length || body.rows.length>30) invalid();
  const seen=new Set();
  const rows=body.rows.map(r=>{
    const requestId=field(r?.requestId,36,true);
    if(!UUID.test(requestId) || seen.has(requestId)) invalid();
    seen.add(requestId);
    if(!['pending','rejected','cancelled','done'].includes(r.state)) invalid();
    const time=field(r.at,40,true);
    if (!/^20\d\d-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,7})?)?(Z|[+-]\d\d:\d\d)$/.test(time) ||
        !Number.isFinite(Date.parse(time)) || Date.parse(time)>Date.now()+172800000) invalid();
    const base={requestId,at:new Date(time).toISOString(),state:r.state};
    if (r.state==='done'||r.state==='cancelled') return base;
    const store=r.action==='lot-warehouse';
    if(!store && r.action!=='lot-move') invalid();
    if(!Number.isSafeInteger(r.quantity)||r.quantity<=0) invalid();
    const fromStage=field(r.fromStage,6,true),toStage=field(r.toStage,6,true);
    const stages=['P1','P2','P3','P4','OUT'];
    if(store ? (fromStage!=='P1' || toStage!=='P1B2') :
        (!stages.includes(fromStage)||![...stages,'CUST'].includes(toStage)||fromStage===toStage)) invalid();
    return {...base,action:r.action,lotId:field(r.lotId,150,true),lotNo:field(r.lotNo,150),
      itemId:field(r.itemId,150),itemName:field(r.itemName,300),quantity:r.quantity,fromStage,toStage,
      locCode:store?field(r.locCode,80,true):null,
      customerName:toStage==='CUST'?field(r.customerName,200):null,
      vendorName:toStage==='OUT'?field(r.vendorName,80):null};
  });
  return {name,rows};
}
