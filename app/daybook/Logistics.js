'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { groupLogistics, summarizeParts } from '../../lib/daybook/logistics.js';
import { ChevronDown, ChevronRight, RefreshCw, Truck } from 'lucide-react';
import { button, dayLabel, field, formatValue, time, wall } from './ui';
import ShipmentCustomer from './ShipmentCustomer';

const stages = { P1:'1공장', P2:'2공장', P3:'3공장', P4:'4공장', P1B2:'2동 창고', OUT:'외주', CUST:'고객사' };
const detailsPerPage = 40;
const validText = value => typeof value === 'string' && !/^(null|undefined)$/i.test(value.trim()) ? value.trim() : '';
const missing = row => row.toStage==='CUST' && row.missingInspection===true;
const unassigned = row => row.toStage==='CUST' && (row.customerUnassigned===true || !validText(row.customerName));
const applied = row => row.state === 'done' && row.mesApplied === true;

export function movementCount(stats) {
  return stats?.count == null || stats?.lots == null ? '—' :
    formatValue(stats.count, '건') + ' · LOT ' + formatValue(stats.lots, '개');
}

export function LogisticsSummary({ stats }) {
  if (!stats) return null;
  return <section aria-label="물류 이동 집계" className="rounded-xl border border-border bg-surface p-4">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-1">
      <h3 className="flex items-center gap-2 text-sm font-bold"><Truck size={17} aria-hidden/>물류 이동 <span className="text-xs font-normal text-muted">MES 반영 기준</span></h3>
      {stats.incomplete && <span className="text-xs font-semibold text-warn">일부 기록 미확인</span>}
    </div>
    <dl className="grid gap-2 sm:grid-cols-3">
      {[['day','조회일'],['week','주초(월) ~ 조회일'],['month','월초 ~ 조회일']].map(([key,label])=>
        <div key={key} className="flex items-center justify-between gap-1 sm:block">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="text-sm font-bold tabular-nums sm:mt-1 sm:text-base">{movementCount(stats[key])}</dd>
        </div>)}
    </dl>
  </section>;
}

// Leave room for the omitted group count. Measure the actual typeface so
// changing the viewport, customer name or warning badge never hides that count.
function PartPreview({ rows }) {
  const parts = useMemo(()=>summarizeParts(rows),[rows]);
  const box = useRef(null);
  const ruler = useRef(null);
  const [limit,setLimit] = useState(1);
  useEffect(()=>{
    const line = box.current, measure = ruler.current;
    if (!measure) return;
    const fit = () => {
      const width = line.clientWidth;
      const suffix = measure.lastElementChild.offsetWidth;
      if (measure.offsetWidth-suffix <= width) return setLimit(parts.length);
      let used = suffix, n = 0;
      for (const label of measure.children) {
        used += label.getBoundingClientRect().width;
        if (used > width) break;
        n++;
      }
      setLimit(Math.max(1,n));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(line);
    observer.observe(measure);
    return ()=>observer.disconnect();
  },[parts]);

  const hidden = parts.length-limit;
  return <span ref={box} className="relative flex min-w-0 items-baseline gap-1 overflow-hidden whitespace-nowrap">
    <span className="truncate">{parts.slice(0,limit).join(', ') || '품번 미확인'}</span>
    {hidden>0 && <span className="shrink-0 font-semibold">… 외 {hidden}건</span>}
    {parts.length>1 && <span ref={ruler} aria-hidden="true" className="invisible absolute flex w-max whitespace-pre">
      {parts.map((part,i)=><span key={i}>{i?', ':''}{part}</span>)}
      <span className="pl-1 font-semibold">… 외 {parts.length-1}건</span>
    </span>}
  </span>;
}

function MissingBadge() {
  return <span className="shrink-0 rounded bg-warnSoft px-1.5 py-0.5 text-xs font-semibold text-warn">실적 누락 출하</span>;
}

function LotDetail({ row, destination, onAssign }) {
  const ok = applied(row);
  const status = ok ? 'MES 반영' : row.state==='rejected' ? 'MES 미반영 · 반려' : 'MES 미반영';
  const from = stages[row.fromStage] || validText(row.fromStage) || '출발지 미확인';
  const to = unassigned(row) ? '고객사 미지정' : destination;
  const bin = validText(row.locCode);
  const quantity = Number(row.quantity);
  const lotNo = validText(row.lotNo) || validText(row.lotId) || '미확인';
  const itemId = validText(row.itemId) || '품번 미확인';
  const itemName = validText(row.itemName) || '품명 미확인';
  return <li className="space-y-1 py-3">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <strong className="break-all font-semibold">
        LOT {lotNo} · {itemId}
      </strong>
      <span className="text-xs tabular-nums text-muted">{wall(row.at).replace('T',' ') || '등록 시각 미확인'}</span>
    </div>
    <p>{itemName} · <span className="font-semibold">
      {Number.isFinite(quantity) && quantity>0 ? formatValue(quantity,' EA') : '수량 미확인'}
    </span></p>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span>{from} → {to}{bin && !to.includes(bin) ? ' · 칸 '+bin : ''}</span>
      {missing(row) && <MissingBadge/>}
      {onAssign && ok && unassigned(row) && !!row.requestId && <button type="button"
        className="min-h-9 rounded-lg border border-accent/30 bg-accentSoft px-3 font-semibold text-accent hover:underline"
        onClick={()=>onAssign({requestId:row.requestId,at:row.at,lotNo,itemId,itemName})}>고객사 지정</button>}
      <span className={'ml-auto font-semibold '+(ok ? 'text-good' : 'rounded bg-slate-200 px-2 py-0.5 text-slate-600')}>{status}</span>
    </div>
  </li>;
}

function destinationLabel({type,rows,destination}) {
  if (type==='customer' && unassigned(rows[0])) return '고객사';
  return validText(destination) || stages[rows[0].toStage] || '도착지 미확인';
}

export function LogisticsEntry({ event, date, onAssign }) {
  const { rows, type, pending } = event.logistics;
  const destination = destinationLabel(event.logistics);
  const unconfirmed = pending || rows.some(row=>!applied(row));
  const muted = unconfirmed ? 'border-slate-300 bg-slate-100 text-slate-600' : 'border-border bg-surface';
  return <details className={'group min-w-0 rounded-xl border text-xs sm:text-sm '+muted}>
    <summary className="flex cursor-pointer list-none items-center gap-1 rounded-xl px-2 py-3 sm:gap-2 sm:px-3 hover:bg-black/[0.03] [&::-webkit-details-marker]:hidden">
      <span className="flex min-w-0 flex-1 flex-col gap-y-1 md:flex-row md:items-center md:gap-x-3">
        <span className="flex min-w-0 items-center gap-1.5 md:gap-x-3">
          <time className="shrink-0 font-bold tabular-nums text-muted md:w-[8.5rem]">{time(event.at,date)}</time>
          <span className={'truncate font-bold md:max-w-[13rem] '+(unconfirmed?'':'text-accent')} title={destination}>
            {type==='storage'?'▣':'→'} {destination}
          </span>
          {rows.some(missing) && <MissingBadge/>}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2 text-xs md:text-sm">
          <span className="min-w-0 flex-1"><PartPreview rows={rows}/></span>
          {unconfirmed && <span className="shrink-0 text-xs font-semibold">MES 미반영</span>}
        </span>
      </span>
      <ChevronDown className="shrink-0 text-muted transition-transform group-open:rotate-180" size={16} aria-hidden/>
    </summary>
    <div className="border-t border-border px-3">
      <h5 className="mt-3 font-semibold">물류 이동 · {destination} · {rows.length}건</h5>
      <ul className="divide-y divide-border">
        {rows.map((row,i)=><LotDetail key={row.requestId || i} row={row} destination={destination} onAssign={onAssign}/>)}
      </ul>
    </div>
  </details>;
}

// A shipment can contain both inspected and uninspected LOTs. Restrict the
// preview, time, details and totals to the same matching subset.
function shipmentGroup(event, filter) {
  if (!filter) return event;
  const rows = event.logistics.rows.filter(filter==='missing' ? missing : unassigned);
  return rows.length ? {...event,at:rows[0].at,logistics:{...event.logistics,rows}} : null;
}

export function LogisticsLookup({ days, query, busy, error, onOpen, refresh }) {
  const [assigning,setAssigning] = useState(null);
  const [feedback,setFeedback] = useState('');
  const [confirmed,setConfirmed] = useState(()=>new Map());
  function complete({eventId,customerId,customerName},message,alreadyAssigned) {
    if (!alreadyAssigned) setAssigning(null);
    setFeedback(message);
    setConfirmed(prev=>new Map(prev).set(eventId,customerName || customerId));
    refresh();
  }
  const [target,setTarget] = useState('');
  const [shipment,setShipment] = useState('');
  const [limit,setLimit] = useState(detailsPerPage);
  const groups = useMemo(()=> (days || []).flatMap(day=>{
    let events = (day.logisticsEvents || []).filter(event=>event.logistics?.rows?.length);
    // MES can acknowledge an assignment before its daybook mirror updates.
    // Only fill unassigned rows in this lookup. A synced value always wins.
    if (confirmed.size) {
      let changed = false;
      const rows = events.flatMap(e=>e.logistics.rows).map(row=>{
        if (!confirmed.has(row.requestId) || !applied(row) || !unassigned(row)) return row;
        changed = true;
        return {...row,customerName:confirmed.get(row.requestId),customerUnassigned:false};
      });
      if (changed) events = groupLogistics(rows);
    }
    return events.map(event=>({day,event}));
  }),[days,confirmed]);
  // Preserve the destination while refining the worker and dates, even if the
  // new filter yields no records. Never silently switch to all destinations.
  const places = new Set(groups.map(g=>destinationLabel(g.event.logistics)));
  if (target) places.add(target);
  const destinations = [...places].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}));
  const results = useMemo(()=>groups.flatMap(({day,event})=>{
    if (target && destinationLabel(event.logistics)!==target) return [];
    const filtered = shipmentGroup(event,shipment);
    return filtered ? [{day,event:filtered}] : [];
  }).sort((a,b)=>b.day.date.localeCompare(a.day.date) || Date.parse(a.event.at)-Date.parse(b.event.at)),[groups,target,shipment]);
  const moves = results.flatMap(g=>g.event.logistics.rows);
  const pending = moves.filter(row=>!applied(row)).length;
  const missingCount = moves.filter(missing).length;
  const incomplete = days?.some(day=>!day.logistics || day.logistics.incomplete);
  return <section aria-label="물류 이동 조회" aria-busy={!!busy} className="rounded-xl border border-border bg-surface shadow-card">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
      <div>
        <h2 className="text-sm font-bold">{query?.start}{query && query.end!==query.start && ' – '+query.end} · {query?.name || '전체 작업자'}</h2>
        {!busy && !error && <p className="mt-1 text-xs text-muted">
          <strong className="text-accent">등록 {formatValue(moves.length,'건')}</strong> · {formatValue(results.length,'개 묶음')}
          {!!pending && ' · MES 미반영 '+formatValue(pending,'건')}
          {!!missingCount && <span className="ml-2 font-semibold text-warn">실적 누락 출하 {formatValue(missingCount,'건')}</span>}
          {incomplete && <span className="ml-2 text-warn">일부 기록 미확인</span>}
        </p>}
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <label className="flex min-w-0 items-center gap-2 text-xs font-semibold text-muted">
          <span className="shrink-0">출하 확인</span>
          <select className={field} value={shipment} disabled={busy}
            onChange={e=>{setShipment(e.target.value);setLimit(detailsPerPage);}}>
            <option value="">전체 이동</option>
            <option value="missing">실적 누락 출하</option>
            <option value="unassigned">고객사 미지정</option>
          </select>
        </label>
        <label className="flex min-w-0 items-center gap-2 text-xs font-semibold text-muted">
          <span className="shrink-0">목적지</span>
          <select className={field+' max-w-xs'} value={target} disabled={busy || !destinations.length}
            onChange={e=>{setTarget(e.target.value);setLimit(detailsPerPage);}}>
            <option value="">전체 목적지</option>
            {destinations.map(d=><option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <button type="button" aria-label="물류 이동 새로고침" className="p-2 text-muted hover:text-accent" onClick={refresh} disabled={busy}>
          <RefreshCw size={16}/>
        </button>
      </div>
    </div>
    {feedback && <p role="status" className="bg-goodSoft px-4 py-3 text-sm font-semibold text-good">{feedback}</p>}
    {assigning && <ShipmentCustomer row={assigning} onClose={()=>setAssigning(null)} onComplete={complete}/>}
    {busy || !results.length ? <p role="status" className="p-10 text-center text-sm text-muted">
      {busy?'물류 이동을 불러오고 있습니다…':error || incomplete?'물류 이동 기록을 확인할 수 없습니다.':'조회 조건에 맞는 물류 이동이 없습니다.'}
    </p> : <ol className="divide-y divide-border">
      {results.slice(0,limit).map(({day,event})=><li key={JSON.stringify([day.name,day.date,event.id])}
        className="grid grid-cols-1 items-start gap-2 p-3 lg:grid-cols-[10rem_minmax(0,1fr)]">
        <button type="button" className="flex flex-wrap items-center gap-x-2 px-1 text-left text-xs text-muted lg:block"
          onClick={()=>onOpen(day)} aria-label={dayLabel(day)+' '+day.date+' 시간순 기록 보기'}>
          <span>{day.date}</span>
          <span className="flex items-center gap-1 text-sm font-semibold text-accent hover:underline">{dayLabel(day)}<ChevronRight size={14} aria-hidden/></span>
        </button>
        <LogisticsEntry event={event} date={day.date} onAssign={row=>{setFeedback('');setAssigning(row);}}/>
      </li>)}
    </ol>}
    {results.length>limit && <div className="border-t border-border p-3 text-center">
      <button type="button" className={button} onClick={()=>setLimit(n=>n+detailsPerPage)}>더 보기 · {limit} / {results.length}</button>
    </div>}
  </section>;
}
