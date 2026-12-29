'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock3, RefreshCw, WifiOff, X } from 'lucide-react';
import { toKstDate } from '../lib/kst';

const api = '/api/workers/devices/mes-errors';
const control = 'min-h-10 rounded-lg border border-border bg-surface px-2 text-sm text-text disabled:opacity-50';
const action = control+' inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:bg-surface2';
const grid = 'grid grid-cols-2 gap-3 lg:grid-cols-[10rem_1.15fr_1.1fr_1fr_1fr_1fr]';
const stages = {
  connect:'MES 자동 연결', workstation:'작업장 QR', workstation_status:'설비 상태 조회',
  production:'생산 실적', lot:'LOT 처리', bootstrap:'기준정보 조회', warehouse:'창고', material:'자재',
};
const os = {android:'Android',ios:'iOS'};
const stamp = value => Number.isFinite(Date.parse(value))
  ? toKstDate(value).toISOString().slice(0,19).replace('T',' ') : '미확인';
const duration = ms => Number.isFinite(ms) ? (ms/1000).toLocaleString('ko-KR',{maximumFractionDigits:3})+'초' : '미확인';
const deviceLabel = d => [d.worker_name || '작업자 미선택',d.info?.model,d.id.slice(0,8)].filter(Boolean).join(' · ');

function EventRow({row,device}) {
  const timeout = row.kind==='timeout';
  return <li className={grid+' border-b border-border px-3 py-3 text-sm last:border-0'}>
    <div className="col-span-2 flex flex-wrap items-center gap-x-2 lg:col-span-1 lg:block">
      <time dateTime={row.occurred_at} className="font-semibold tabular-nums">{stamp(row.occurred_at)}</time>
      <div className="text-xs text-muted">수신 {stamp(row.received_at)}</div>
    </div>
    <div className="min-w-0 break-words">
      <b className="font-semibold">{row.worker_name || '작업자 미확인'}</b>
      <div className="text-xs text-muted">{device?.info?.model || os[row.platform] || '기기'} · {row.device_id.slice(0,8)}</div>
    </div>
    <div>
      <span className={'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold '+
        (timeout?'bg-warnSoft text-warn':'bg-dangerSoft text-danger')}>
        {timeout ? <Clock3 size={14} aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
        {timeout?'응답 시간 초과':'네트워크 연결 실패'}
      </span>
    </div>
    <div className="min-w-0 break-words">
      {stages[row.stage] || 'MES 요청'}
      <div className="text-xs text-muted">{row.method}{row.equipment_code && ' · '+row.equipment_code}</div>
    </div>
    <div className="tabular-nums">
      <span className="lg:hidden">경과 </span>{duration(row.elapsed_ms)}
      <div className="text-xs text-muted">제한 {duration(row.timeout_ms)}</div>
    </div>
    <div className="col-span-2 min-w-0 break-words text-xs lg:col-span-1">
      {os[row.platform]} {row.app_version || '버전 미확인'}{row.build && ' ('+row.build+')'}
      {row.update_id && <details>
        <summary className="cursor-pointer text-accent">업데이트 ID</summary>
        <span className="break-all text-muted">{row.update_id}</span>
      </details>}
    </div>
  </li>;
}

export default function WorkerMesErrors({devices,initialDevice,onClose}) {
  const dialog = useRef(null);
  const scroll = useRef(null);
  const [query,setQuery] = useState({device:initialDevice,kind:'',date:'',page:0});
  const [result,setResult] = useState(null);
  const deviceMap = useMemo(() => new Map(devices.map(d => [d.id,d])),[devices]);
  const choices = useMemo(() => [...devices].sort((a,b)=>deviceLabel(a).localeCompare(deviceLabel(b),'ko')),[devices]);
  const loading = result?.query!==query;

  useEffect(() => {
    const el=dialog.current;
    el.showModal();
    return () => el.close();
  },[]);
  useEffect(() => {
    const c = new AbortController();
    scroll.current.scrollTop = 0;
    const timer = setTimeout(() => {
      c.abort();
      setResult({query,error:true});
    },15000);
    const params = new URLSearchParams();
    for (const [key,value] of Object.entries(query)) if (value) params.set(key,value);
    (async () => {
      try {
        const response = await fetch(api+'?'+params,{cache:'no-store',signal:c.signal});
        const data = await response.json();
        if (!response.ok || !Array.isArray(data?.rows)) throw new Error();
        if (!c.signal.aborted) setResult({query,data});
      } catch {
        if (!c.signal.aborted) setResult({query,error:true});
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => { clearTimeout(timer); c.abort(); };
  },[query]);

  function choose(change) {
    setQuery(q => ({...q,...change,page:0,asOf:null}));
  }
  function page(delta) {
    setQuery({...query,page:query.page+delta,asOf:result.data.asOf});
  }
  return <dialog ref={dialog} aria-labelledby="mes-error-title" onCancel={e=>{e.preventDefault();onClose();}}
    className="m-auto max-h-[94dvh] w-[calc(100%-1rem)] max-w-6xl overflow-hidden rounded-xl border border-border bg-surface p-0 text-text shadow-xl backdrop:bg-slate-900/50">
    <div className="flex max-h-[91dvh] flex-col text-sm">
      <header className="flex items-center justify-between gap-2 px-4 pt-3">
        <h2 id="mes-error-title" className="text-lg font-bold">MES 통신 오류 이력</h2>
        <button type="button" aria-label="닫기" className="rounded-lg p-2 hover:bg-surface2" onClick={onClose}><X size={20}/></button>
      </header>
      <div ref={scroll} className="space-y-3 overflow-y-auto overscroll-contain px-3 pb-3 pt-1 sm:px-4">
        <p className="text-xs leading-relaxed text-muted">발생 시각과 수신 시각은 한국 시간(KST)입니다. 기기가 오프라인일 때 발생한 오류는 연결이 복구되고 앱이 전송한 뒤에 표시됩니다.</p>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-xl bg-surface2 p-3 md:flex md:flex-wrap">
          <label className="col-span-2 flex min-w-0 flex-col gap-1 text-xs font-medium md:min-w-[11rem] md:flex-1">기기 · 마지막 접속 작업자
            <select className={control+' min-w-0'} value={query.device} onChange={e=>choose({device:e.target.value})}>
              <option value="">전체 기기</option>
              {query.device && !deviceMap.has(query.device) && <option value={query.device}>{query.device.slice(0,8)}</option>}
              {choices.map(d=><option key={d.id} value={d.id}>{deviceLabel(d)}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium">오류 유형
            <select className={control} value={query.kind} onChange={e=>choose({kind:e.target.value})}>
              <option value="">전체 유형</option>
              <option value="network">네트워크 연결 실패</option>
              <option value="timeout">응답 시간 초과</option>
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium">발생일
            <input type="date" className={control} value={query.date} onChange={e=>choose({date:e.target.value})}/>
          </label>
          <button type="button" className={action+' col-start-2 row-start-2'} onClick={()=>choose({device:'',kind:'',date:''})}>초기화</button>
          <button type="button" className={action} disabled={loading} onClick={()=>choose({})}>
            <RefreshCw size={15} aria-hidden="true"/>새로고침
          </button>
        </div>
        <div className="rounded-xl border border-border" aria-busy={loading}>
          {loading ? <p className="p-8 text-center text-muted" role="status">오류 이력 조회 중…</p>
            : result.error ? <div role="alert" className="flex flex-wrap items-center justify-center gap-2 p-4 text-danger">
              MES 통신 오류 이력을 불러오지 못했습니다.
              <button type="button" className={action} onClick={()=>choose({})}>다시 조회</button>
            </div>
            : !result.data.rows.length ? <p role="status" className="p-8 text-center text-muted">조회 조건에 맞는 통신 오류 기록이 없습니다.</p>
            : <>
              <div className={grid+' sticky top-0 hidden rounded-t-xl bg-surface2 px-3 py-2 text-xs font-semibold lg:grid'}>
                {['발생 시각 (KST)','발생 당시 작업자 · 기기','오류 유형','작업 · 설비','경과 시간','앱 버전 (빌드)'].map(label=><span key={label}>{label}</span>)}
              </div>
              <ul>{result.data.rows.map(row=><EventRow key={row.device_id+row.event_id} row={row} device={deviceMap.get(row.device_id)}/>)}</ul>
            </>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-xs text-muted">발생 시각 최신순 · {query.page+1}페이지</span>
          <button type="button" className={action} disabled={loading || !query.page || result.error} onClick={()=>page(-1)}><ChevronLeft size={16}/>이전</button>
          <button type="button" className={action} disabled={loading || !result.data?.more} onClick={()=>page(1)}>다음<ChevronRight size={16}/></button>
        </div>
      </div>
    </div>
  </dialog>;
}
