'use client';

import { useState } from 'react';
import { button, dayLabel, field, primary, wall } from './ui';

function Controls({ save, children }) {
  const [actor,setActor]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function submit(payload) {
    if(!actor.trim()||busy) return;
    setBusy(true); setError('');
    try {
      const r=await fetch('/api/daybook',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...payload,actor:actor.trim()})});
      const data=await r.json();
      if(!r.ok || !data.ok)throw new Error(data.error||'저장 결과를 확인할 수 없습니다.');
      save('변경 사항을 반영했습니다.');
    } catch(e){
      setError((e instanceof SyntaxError ? '처리 결과를 확인할 수 없습니다.' : e.message)+' 저장 전에 다시 조회해 주세요.');
    } finally {setBusy(false);}
  }
  return <fieldset disabled={busy} className="space-y-3">
    <label className="flex flex-wrap items-center gap-3 text-sm">변경자
      <input className={field} maxLength={80} value={actor} placeholder="이름 입력" onChange={e=>setActor(e.target.value)} />
    </label>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {children(submit,!!actor.trim() && !error)}
  </fieldset>;
}

export function Reconcile({ day, refresh }) {
  if(!day.reviews?.length)return null;
  return <section className="space-y-2 rounded-xl border border-amber-200 bg-surface p-4 text-sm">
    <h3 className="font-bold">생산실적 중복 검토 · 미확정 {day.pendingCount}건</h3>
    <p className="text-xs text-muted">결정 전에는 스캔 수량을 우선 반영합니다. 별도 작업을 합산할 때는 작업시간과 LOT를 확인하세요. 원본과 변경 이력은 보존됩니다.</p>
    <Controls save={refresh}>{(submit,ready)=>day.reviews.map(r=>
      <div className="space-y-1 border-t border-border pt-3" key={r.lineId+'-'+r.scanId}>
        <b>{r.process} · {r.item} · LOT {r.lot||'미기재'}</b>
        <p>스캔 {r.scanQty}개 (불량 {r.scanDefect??'미확인'}) {wall(r.scanAt).replace('T',' ')} · 작업일보 {r.ocrQty}개 (불량 {r.ocrDefect??'미확인'}) {[r.startTime,r.endTime].filter(Boolean).join('~')}</p>
        <div className="flex flex-wrap gap-1">{[['scan','스캔 적용'],['ocr','작업일보 적용'],['both','별도 작업으로 합산']].map(([k,title])=>
          <button key={k} type="button" aria-pressed={r.decision===k} className={r.decision===k?primary:button}
            disabled={!ready||r.decision===k} onClick={()=>submit({action:'reconcile',worker:day.name,date:day.date,
            scanId:r.scanId,lineId:r.lineId,decision:k,version:r.version||0})}>{title}</button>)}</div>
      </div>)}</Controls>
  </section>;
}

function InspectionTimeline({ row }) {
  const [limit,setLimit]=useState(30);
  if (!row.events?.length) return null;
  const events=[...row.events].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  return <section className="mb-4 rounded-lg border border-border p-3" aria-label="MES 검사 등록 이력">
    <p className="mb-2 font-semibold">MES 검사 등록 이력 · {events.length}건</p>
    <ol className="max-h-64 overflow-y-auto">
      {events.slice(0,limit).map((e,i)=><li className="flex flex-wrap gap-x-3 border-t border-border py-1.5" key={i}>
        <time dateTime={e.at} className="tabular-nums text-muted">{wall(e.at).replace('T',' ')}</time>
        <span>{e.title}</span><span>{row.sourceId}</span>
      </li>)}
    </ol>
    {events.length>limit&&<button type="button" className={button} onClick={()=>setLimit(n=>n+30)}>이력 더 보기 · {limit}/{events.length}</button>}
  </section>;
}

function Entry({ row, workers, alias, ready, submit }) {
  const [selected,setSelected]=useState(alias?(row.name?[row.name]:[]):row.names);
  const [filter,setFilter]=useState('');
  const filtered=workers.filter(w=>selected.includes(w.name)||dayLabel(w).toLowerCase().includes(filter.toLowerCase()));
  const action=alias?'alias':'owner';
  return <details className="border-t border-border py-2">
    <summary className="cursor-pointer py-1">
      <span className={row.pending?'text-warn':'text-accent'}>{row.pending?'확인 필요':'연결됨'}</span>
      <b className="mx-2">{alias?row.sourceId:row.equipment}</b>
      {alias ? row.title+' · '+row.count+'건 · '+wall(row.at).replace('T',' ') :
        wall(row.start).replace('T',' ')+' ~ '+(row.end ? wall(row.end).replace('T',' '):'진행 중')}
      <span className="ml-2 text-muted">{alias?row.name:row.names.join(', ')}</span>
    </summary>
    {alias&&<InspectionTimeline row={row}/>}
    <input type="search" placeholder="작업자 찾기" aria-label="작업자 찾기" className={field} value={filter} onChange={e=>setFilter(e.target.value)}/>
    <div className="my-2 grid max-h-48 gap-2 overflow-y-auto rounded-lg bg-bg p-2 sm:grid-cols-3 lg:grid-cols-5">
      {filtered.map(w=><label className="flex items-center gap-2" key={w.name}>
        <input type={alias?'radio':'checkbox'} name={action+row.sourceId} checked={selected.includes(w.name)}
          onChange={e=>setSelected(alias?[w.name]:e.target.checked?[...selected,w.name]:selected.filter(n=>n!==w.name))}/>
        {dayLabel(w)}</label>)}
    </div>
    <button className={primary} type="button" disabled={!ready||!selected.length}
      onClick={()=>submit({action,date:row.date,version:row.version,sourceId:row.sourceId,
        ...(alias?{worker:selected[0]}:{names:selected})})}>{alias?'MES 이름 연결':'담당자 '+selected.length+'명 반영'}</button>
  </details>;
}

export default function Review({ queue,workers,refresh }) {
  const [tab,setTab]=useState('stops');
  const [pending,setPending]=useState(true);
  const [search,setSearch]=useState('');
  const [limit,setLimit]=useState(30);
  if(!queue)return null;
  const rows=queue[tab].filter(r=>(!pending||r.pending)&&[r.equipment,r.sourceId,r.title,r.date,r.name,...(r.names||[]),...(r.events||[]).map(e=>wall(e.at)+' '+e.title)].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const count=key=>queue[key].filter(r=>r.pending).length;
  return <details className="rounded-xl border border-border bg-surface p-4 text-sm">
    <summary className="cursor-pointer font-bold">기간 내 설비·검사 담당자 확인
      <span className="ml-3 font-medium text-muted">미연결 구간 {count('stops')}건 · MES 이름 {count('aliases')}명</span>
    </summary>
    <div className="my-4 flex flex-wrap items-center gap-2">
      {[['stops','비가동/부수작업'],['aliases','MES 검사 등록자']].map(([key,title])=>
        <button key={key} type="button" className={tab===key?primary:button} onClick={()=>{setTab(key);setSearch('');setLimit(30);}}>{title}</button>)}
      <label className="mx-1 flex items-center gap-2"><input type="checkbox" checked={pending} onChange={e=>setPending(e.target.checked)}/>미연결만</label>
      <input className={field} type="search" aria-label="담당자 검색" placeholder="설비, 날짜, 등록자 검색" value={search} onChange={e=>setSearch(e.target.value)}/>
    </div>
    <p className="mb-3 text-muted">{tab==='aliases'?'MES 이름은 연결 후 해당 등록자의 과거 검사에도 적용합니다.':'미확인 구간은 개인 합계에서 제외됩니다. 공동 담당자는 각각 선택해 주세요. 설비의 원본 구간은 유지됩니다.'}</p>
    {rows.length?<Controls save={refresh}>{(submit,ready)=><div>
      {rows.slice(0,limit).map(r=><Entry key={tab+r.sourceId+r.version} row={r} alias={tab==='aliases'} {...{workers,ready,submit}}/>)}
      {rows.length>limit&&<button className={button} onClick={()=>setLimit(limit+30)}>더 보기 · {limit}/{rows.length}</button>}
    </div>}</Controls>:<span className="text-muted">해당 기록이 없습니다.</span>}
  </details>;
}
