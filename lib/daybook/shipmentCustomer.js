import { DaybookError, UUID } from './stops.js';

const validId = s => typeof s==='string' && UUID.test(s);
const validString = (s,max) => typeof s==='string' && s.trim()!=='' && s.length<=max && !/[\u0000-\u001f\u007f]/.test(s);

export function shipmentRequest(body) {
  const {action,eventId,requestId,customerId,reason}=body||{};
  if (!validId(eventId)) throw new DaybookError(400,'출하 기록을 다시 선택해 주세요.');
  if (action==='shipmentCustomers') return {action,eventId};
  if (action!=='assignShipmentCustomer' || !validId(requestId) || eventId===requestId ||
      !validString(customerId,100) || !validString(reason,250)) {
    throw new DaybookError(400,'고객사와 지정 사유를 확인해 주세요.');
  }
  // The shared administrator session has no per-person identity. Never forward
  // a supplied actor, tenant, stock, price, shipment quantity or any other action.
  return {action,eventId,requestId,customerId:customerId.trim(),reason:reason.trim(),actor:'검사노트 관리자웹'};
}

export function shipmentResult(body,result) {
  const failed=()=>{throw new DaybookError(502,'MES의 고객사 지정 상태를 다시 조회해 주세요.');};
  if (!result || typeof result!=='object') return failed();
  const {eventId,customerId,customerName}=result;
  if (body.action==='shipmentCustomers') {
    if (!Array.isArray(result.customers) || (customerId && !validString(customerId,100))) return failed();
    const customers=result.customers.map(c=>{
      if (!validString(c?.id,100) || !validString(c.name,300)) return failed();
      return {id:c.id,name:c.name};
    });
    return {customers,customerId:customerId||null,customerName:customerName||null};
  }
  if (eventId!==body.eventId || customerId!==body.customerId || !validString(customerName,300)) return failed();
  return {eventId,customerId,customerName};
}
