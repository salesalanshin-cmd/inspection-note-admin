// REQ-18. Group only within one operator's work date. A group is a display
// convenience, never a stock transaction or a unit of performance ranking.
import { addIsoDays } from '../inspectionStats.js';

const text = x => typeof x === 'string' && !/^(null|undefined)$/i.test(x.trim()) ? x.trim() : '';
const order = (a,b) => Date.parse(a.at)-Date.parse(b.at) || a.requestId.localeCompare(b.requestId);
const verified = r => r.state === 'done' && r.mesApplied === true;
// Only a lookup. Production scans, stock postings and their audit trails are separate.
export const isLookupOnly = r => r.kind==='scan' || (r.kind==='mobile' && text(r.title)==='LOT 스캔');

// R1 groups distinct lots per part in display order. Never use a LOT number
// as a missing part, and never treat a second transfer of one LOT as two LOTs.
export function summarizeParts(rows) {
  const parts=new Map();
  for (const row of rows) {
    const label=text(row.itemId) || '품번 미확인';
    if (!parts.has(label)) parts.set(label,new Set());
    const lot=text(row.lotId)||text(row.lotNo);
    if (lot) parts.get(label).add(lot);
  }
  return [...parts].map(([part,lots])=>lots.size>1 ? part+' ×'+lots.size : part);
}
function destination(r) {
  if (r.action==='lot-warehouse') return ['storage','2동 보관',r.locCode];
  if (r.toStage==='CUST') return ['customer','고객사',r.customerName];
  if (r.toStage==='OUT') return ['outsource','외주',r.vendorName];
  return ['plant','',/^P[1-4]$/.test(r.toStage) ? r.toStage.slice(1)+'공장' : null];
}

export function groupLogistics(rows) {
  const open = new Map(), result = [];
  for (const row of [...rows].sort(order)) {
    const [type,prefix,place] = destination(row);
    const pending = !verified(row);
    const label = [prefix,text(place)].filter(Boolean).join(' ') || '목적지 미확인';
    // A missing partner or bin is not evidence of a shared destination.
    const key = JSON.stringify([type,text(place) || row.requestId,pending]);
    let event = open.get(key);
    if (!event || Date.parse(row.at)-Date.parse(event.at)>600000) {
      event = {id:'logistics:'+row.requestId,kind:'logistics',at:row.at,
        title:(type==='storage'?'▣ ':'→ ')+label,
        logistics:{rows:[],destination:label,type,pending}};
      open.set(key,event);
      result.push(event);
    }
    event.logistics.rows.push(row);
  }
  for (const event of result) event.summary = summarizeParts(event.logistics.rows).join(', ');
  return result;
}

function distinct(rows) {
  const ids = new Set();
  let count=0;
  for (const r of rows) if (verified(r)) {
    count++;
    ids.add(r.lotId || r.lotNo);
  }
  return {count,lots:ids.size};
}

// A pending phone receipt is never allowed to declare its own MES status.
// Warehouse auto-debits use the originating request id and are not additional moves.
export function attachLogistics(days, options, locations, failed, resolve, workDate) {
  const index = new Map(), receipts = new Map(), shadow = new Set();
  const bins = new Map();
  const legacy = new Set();
  const unavailable = failed.some(k=>['location_move','inspections','daybook_logistics_pending','attendance_daily'].includes(k));
  const issues = new Map();
  function mark(r) {
    const name = resolve(r.worker_name);
    if (!name || !Number.isFinite(Date.parse(r.at))) return;
    if (!issues.has(name)) issues.set(name,new Set());
    issues.get(name).add(workDate(name,r.at));
  }
  for (const l of locations || []) {
    if (l.kind==='in' && l.event_id) bins.set(l.event_id,l);
  }
  for (const r of options.transports || []) {
    const id = text(r.id).replace(/^req:/,'');
    const v = r.logistics;
    if (!v) {
      // Old snapshots retain their original line until MES refreshes that time window.
      if (r.kind==='move') { legacy.add(id); mark(r); }
      continue;
    }
    if (v.requestId!==id || v.mesApplied!==true || !['lot-move','lot-warehouse'].includes(v.action)) {
      mark(r); continue;
    }
    const loc=bins.get(id);
    const row = {...v,at:r.at,workerName:r.worker_name,state:'done',mesApplied:true};
    if (row.toStage==='CUST') {
      row.customerName=text(row.customerName)||null;
      row.customerUnassigned=row.customerUnassigned===true || !row.customerName;
      row.missingInspection=row.missingInspection===true;
    }
    if (row.action==='lot-warehouse') {
      row.locCode=loc?.loc_code || row.locCode || null;
      if (!row.locCode) mark(r);
    }
    receipts.set(id,row);
    shadow.add('mes:'+r.id);
  }
  for (const l of locations || []) {
    const id=l.event_id;
    if (!id) continue;
    if (l.kind==='in' && !receipts.has(id)) {
      receipts.set(id,{requestId:id,at:l.occurred_at,action:'lot-warehouse',workerName:l.worker_name,
        lotId:l.lot_id,lotNo:l.lot_no,itemId:l.item_code,quantity:l.qty,fromStage:'P1',toStage:'P1B2',
        locCode:l.loc_code,mesApplied:true,state:'done'});
    }
    if (l.kind==='in' || receipts.has(id) || receipts.has(l.source_id) || legacy.has(id)) shadow.add('warehouse:'+l.move_id);
  }
  for (const r of options.pendingLogistics || []) {
    if (receipts.has(r.id) || legacy.has(r.id) || !['pending','rejected'].includes(r.state)) continue;
    receipts.set(r.id,{...r.payload,requestId:r.id,at:r.at,workerName:r.worker_name,state:r.state,mesApplied:false});
  }
  for (const row of receipts.values()) {
    const n = resolve(row.workerName);
    if (!n || !Number.isFinite(Date.parse(row.at))) continue;
    const date=workDate(n,row.at);
    if (!index.has(n)) index.set(n,new Map());
    const dates=index.get(n);
    if (!dates.has(date)) dates.set(date,[]);
    dates.get(date).push(row);
  }
  for (const day of days) {
    const dates=index.get(day.name);
    const today=dates?.get(day.date) || [];
    const weekStart=addIsoDays(day.date,-((new Date(day.date).getUTCDay()+6)%7));
    const monthStart=day.date.slice(0,7)+'-01';
    const week=[],month=[];
    if (dates) for (const [date,rows] of dates) {
      if (date>day.date) continue;
      if (date>=weekStart) week.push(...rows);
      if (date>=monthStart) month.push(...rows);
    }
    const incomplete=unavailable || [...(issues.get(day.name)||[])].some(d=>d<=day.date && (d>=weekStart || d>=monthStart));
    day.logistics={day:distinct(today),week:distinct(week),month:distinct(month),incomplete};
    if (day.events) {
      day.events=day.events.filter(e=>!shadow.has(e.id)).concat(groupLogistics(today))
        .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    } else if (options.admin && options.view==='range') day.logisticsEvents=groupLogistics(today);
  }
}
