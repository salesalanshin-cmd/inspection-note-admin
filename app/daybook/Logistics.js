'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, Truck } from 'lucide-react';
import { button, dayLabel, field, formatValue, time, wall } from './ui';

const stages = { P1:'1공장', P2:'2공장', P3:'3공장', P4:'4공장', P1B2:'2동 창고', OUT:'외주', CUST:'고객사' };
const detailsPerPage = 40;
const lot = row => row.lotNo || row.lotId || 'LOT 미확인';
const token = row => lot(row) + '(' + (row.itemId || '품번 미확인') + ')';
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

function LotPreview({ rows, limit }) {
  return <>
    <span className="truncate">{rows.slice(0,limit).map(token).join(', ')}</span>
    {rows.length > limit && <span className="shrink-0 font-semibold">… 외 {rows.length-limit}건</span>}
  </>;
}

function LotDetail({ row, destination }) {
  const ok = applied(row);
  const status = ok ? 'MES 반영' : row.state==='rejected' ? 'MES 미반영 · 반려' : 'MES 미반영';
  const from = stages[row.fromStage] || row.fromStage || '출발지 미확인';
  const to = destination || stages[row.toStage] || row.toStage || '도착지 미확인';
  return <li className="space-y-1 py-3">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <strong className="break-all font-semibold">{token(row)}</strong>
      <span className="text-xs tabular-nums text-muted">{wall(row.at).replace('T',' ') || '등록 시각 미확인'}</span>
    </div>
    <p>{row.itemName || '품명 미확인'} · <span className="font-semibold">{formatValue(row.quantity,' EA')}</span></p>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span>{from} → {to}{row.locCode && !to.includes(row.locCode) ? ' · 칸 '+row.locCode : ''}</span>
      <span className={ok ? 'font-semibold text-good' : 'rounded bg-slate-200 px-2 py-0.5 font-semibold text-slate-600'}>{status}</span>
    </div>
  </li>;
}

export function LogisticsEntry({ event, date }) {
  const { rows, type, destination, pending } = event.logistics;
  const unconfirmed = pending || rows.some(row=>!applied(row));
  const muted = unconfirmed ? 'border-slate-300 bg-slate-100 text-slate-600' : 'border-border bg-surface';
  return <details className={'group rounded-xl border text-sm '+muted}>
    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl p-3 hover:bg-black/[0.03] [&::-webkit-details-marker]:hidden">
      <span className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 sm:grid-cols-[8.5rem_auto_minmax(0,1fr)]">
        <time className="font-bold tabular-nums text-muted">{time(event.at,date)}</time>
        <span className={'flex min-w-0 items-baseline gap-1 font-bold sm:max-w-[13rem] '+(unconfirmed?'':'text-accent')}>
          <span className="truncate" title={destination}>{type==='storage'?'▣':'→'} {destination}</span>
          {unconfirmed && <span className="shrink-0 text-xs">MES 미반영</span>}
        </span>
        <span className="col-span-2 flex min-w-0 items-baseline gap-1 text-xs sm:hidden">
          <LotPreview rows={rows} limit={1}/>
        </span>
        <span className="hidden min-w-0 items-baseline gap-1 sm:flex">
          <LotPreview rows={rows} limit={2}/>
        </span>
      </span>
      <ChevronDown className="shrink-0 text-muted transition-transform group-open:rotate-180" size={16} aria-hidden/>
    </summary>
    <div className="border-t border-border px-3">
      <h5 className="mt-3 font-semibold">물류 이동 · {destination} · {rows.length}건</h5>
      <ul className="divide-y divide-border">
        {rows.map((row,i)=><LotDetail key={row.requestId || i} row={row} destination={destination}/>)}
      </ul>
    </div>
  </details>;
}

export function LogisticsLookup({ days, query, busy, error, onOpen, refresh }) {
  const [target,setTarget] = useState('');
  const [limit,setLimit] = useState(detailsPerPage);
  const groups = useMemo(()=> (days || []).flatMap(day=>
    (day.logisticsEvents || []).filter(event=>event.logistics?.rows?.length).map(event=>({day,event}))
  ).sort((a,b)=>b.day.date.localeCompare(a.day.date) || Date.parse(a.event.at)-Date.parse(b.event.at)),[days]);
  // Preserve the destination while refining the worker and dates, even if the
  // new filter yields no records. Never silently switch to all destinations.
  const places = new Set(groups.map(g=>g.event.logistics.destination));
  if (target) places.add(target);
  const destinations = [...places].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}));
  const results = target ? groups.filter(g=>g.event.logistics.destination===target) : groups;
  const moves = results.flatMap(g=>g.event.logistics.rows);
  const pending = moves.filter(row=>!applied(row)).length;
  const incomplete = days?.some(day=>!day.logistics || day.logistics.incomplete);
  return <section aria-label="물류 이동 조회" aria-busy={!!busy} className="rounded-xl border border-border bg-surface shadow-card">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
      <div>
        <h2 className="text-sm font-bold">{query?.start}{query && query.end!==query.start && ' – '+query.end} · {query?.name || '전체 작업자'}</h2>
        {!busy && !error && <p className="mt-1 text-xs text-muted">
          <strong className="text-accent">등록 {formatValue(moves.length,'건')}</strong> · {formatValue(results.length,'개 묶음')}
          {!!pending && ' · MES 미반영 '+formatValue(pending,'건')}
          {incomplete && <span className="ml-2 text-warn">일부 기록 미확인</span>}
        </p>}
      </div>
      <div className="flex min-w-0 max-w-full items-center gap-2">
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
    {busy || !results.length ? <p role="status" className="p-10 text-center text-sm text-muted">
      {busy?'물류 이동을 불러오고 있습니다…':error || incomplete?'물류 이동 기록을 확인할 수 없습니다.':'조회 조건에 맞는 물류 이동이 없습니다.'}
    </p> : <ol className="divide-y divide-border">
      {results.slice(0,limit).map(({day,event})=><li key={JSON.stringify([day.name,day.date,event.id])}
        className="grid items-start gap-2 p-3 lg:grid-cols-[10rem_minmax(0,1fr)]">
        <button type="button" className="flex flex-wrap items-center gap-x-2 px-1 text-left text-xs text-muted lg:block"
          onClick={()=>onOpen(day)} aria-label={dayLabel(day)+' '+day.date+' 시간순 기록 보기'}>
          <span>{day.date}</span>
          <span className="flex items-center gap-1 text-sm font-semibold text-accent hover:underline">{dayLabel(day)}<ChevronRight size={14} aria-hidden/></span>
        </button>
        <LogisticsEntry event={event} date={day.date}/>
      </li>)}
    </ol>}
    {results.length>limit && <div className="border-t border-border p-3 text-center">
      <button type="button" className={button} onClick={()=>setLimit(n=>n+detailsPerPage)}>더 보기 · {limit} / {results.length}</button>
    </div>}
  </section>;
}
