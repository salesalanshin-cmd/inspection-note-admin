'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import { button, field, Notice, primary, wall } from '../daybook/ui';

const endpoint = '/api/casting-goals';
const stamp = value => value ? wall(value).replace('T',' ') : '';
const asForm = settings => settings.goals.map(x => String(x.goal));

const addresses = {DC4:'210',DC5:'070'};
const labels = {active:'샷 수신',zero:'수신 · 증가 없음',gap:'수신 공백',missing:'집계 없음',stale:'수신 지연',unknown:'수신 시각 미확인'};
const shiftName = shift => shift==='day' ? '주간' : '야간';

function Connected({data}) {
  if (!data?.connected?.length) return null;
  const {date,shift,observedAt,updatedAt,connected,stale,mismatches,compared} = data;
  const pair = ['DC4','DC5'].every(code=>connected.some(m=>m.equipment===code));
  return <section aria-label="PLC 연결 상태" className="rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <h2 className="font-bold">PLC 연결 호기 · {date} {shiftName(shift)}</h2>
      <p className="text-xs text-muted">마지막 수신 {stamp(observedAt)||'미확인'} · 동기화 {stamp(updatedAt)||'미확인'}</p>
    </div>
    {stale && <p className="mt-2 text-sm text-danger">마지막 수신 또는 동기화 후 1시간이 지났습니다. 아래 값은 이전 집계입니다. 통신 상태를 확인해 주세요.</p>}
    <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {connected.map(m=><li key={m.equipment} className="rounded-lg bg-surface2 p-3">
        <p className="text-xs font-semibold">{m.equipment} {m.name!==m.equipment && m.name}</p>
        {addresses[m.equipment] && <p className="text-xs text-muted">PLC {addresses[m.equipment]}</p>}
        <p className="my-1 font-bold tabular-nums">{m.count===null?'—':m.count.toLocaleString('ko-KR')+' 샷'}</p>
        <p className={'text-xs '+(m.state==='active'?'text-good':m.state==='zero'?'text-muted':'text-warn')}>{labels[m.state]}</p>
      </li>)}
    </ul>
    <p className="mt-2 text-xs text-muted">0 샷은 수신한 카운터에 증가가 없는 경우입니다. 공백이나 누락으로 집계를 확인할 수 없으면 — 로 표시합니다.</p>
    {pair && (mismatches.length ? <div className="mt-4 rounded-lg border border-warn/30 bg-warnSoft p-4 text-sm">
      <h3 className="font-bold text-warn">4·5호기 신호 확인 필요 · {mismatches.length}회{mismatches.length>3?' (최근 3회 표시)':''}</h3>
      <p className="mt-1">최근 35일간 비교 가능한 {compared}개 시프트 중 MES 작업이 기록된 호기는 0 샷이고 다른 호기에만 샷이 잡힌 사례입니다.</p>
      <ul className="my-2 divide-y divide-warn/20 border-y border-warn/20 tabular-nums">
        {mismatches.slice(0,3).map(row=><li className="flex flex-wrap gap-x-4 py-1.5" key={row.date+row.shift}>
          <span className="font-medium">{row.date} {shiftName(row.shift)}</span>
          <span>MES 작업 {row.work} · 0 샷</span>
          <span className="font-semibold">PLC {row.signal} · {row.count.toLocaleString('ko-KR')} 샷</span>
        </li>)}
      </ul>
      <p className="leading-relaxed">교차 연결 여부는 미확인입니다. 한 호기만 가동할 때 현장 카운터와 PLC 210(4호기)·070(5호기)의 증가량을 대조해 주세요. 기존 연결과 실적은 유지됩니다.</p>
    </div> : <p className="mt-3 text-sm text-muted">{compared
      ? '최근 35일간 비교 가능한 '+compared+'개 시프트에서 4·5호기 작업과 반대편에만 잡힌 샷은 없습니다.'
      : '4·5호기의 작업 기록과 샷을 함께 비교할 수 있는 종료 시프트가 없습니다.'}</p>)}
  </section>;
}

function Counters({data}) {
  return <section className="rounded-xl border border-border bg-surface p-5 shadow-card">
    <h2 className="font-bold">PLC 미연결 호기</h2>
    {!data ? <p className="mt-2 text-sm text-warn">MES 설비 연결 정보를 확인할 수 없습니다.</p> : <>
      <p className="mt-1 text-xs text-muted">MES 등록 {data.total}대 중 {data.machines.length}대 · {stamp(data.updatedAt)||'동기화 시각 미확인'}</p>
      {data.machines.length ? <ul className="my-4 divide-y divide-border border-y border-border">
        {data.machines.map(m=><li key={m.equipment} className="flex items-center justify-between gap-3 py-3 text-sm">
          <span className="font-semibold">{m.name || m.equipment}</span>
          <span className="text-muted">{m.name && m.name !== m.equipment ? m.equipment : ''}</span>
        </li>)}
      </ul> : <p className="my-4 text-sm">미연결로 확인된 호기가 없습니다.</p>}
      {data.unknown>0 && <p className="mb-2 text-xs text-warn">연결 상태 미확인 {data.unknown}대</p>}
    </>}
    <p className="mt-3 text-sm leading-relaxed text-muted">샷 카운트가 없는 호기는 생산 순위에서 제외합니다. 작업일보와 공정이동표의 수량은 참고용으로 표시합니다.</p>
  </section>;
}

export default function CastingGoals() {
  const [settings,setSettings] = useState(null);
  const [values,setValues] = useState([]);
  const [busy,setBusy] = useState(true);
  const [revision,reload] = useState(0);
  const [error,setError] = useState('');
  const [saved,setSaved] = useState(false);
  const [needsReload,setNeedsReload] = useState(false);
  useEffect(()=>{
    let active = true;
    const controller = new AbortController();
    setBusy(true);setError('');setSaved(false);
    (async()=>{
      try {
        const res = await fetch(endpoint,{cache:'no-store',signal:controller.signal});
        const data = await res.json();
        if (!active) return;
        if (!res.ok) { setError(data.error || '주조 기준 샷 불러오기 실패'); return; }
        setValues(asForm(data));setSettings(data);setNeedsReload(false);
      } catch { if(active) setError('주조 기준 샷 불러오기 실패'); }
      finally { if(active) setBusy(false); }
    })();
    return ()=>{active=false;controller.abort();};
  },[revision]);

  const changed = settings?.goals.some((g,i)=>g.goal!==Number(values[i]));
  const valid = values.every(v=>/^[1-9]\d*$/.test(v) && Number(v)<=2147483647);
  async function save(event) {
    event.preventDefault();
    if (!changed || !valid || busy || needsReload) return;
    setBusy(true);setError('');setSaved(false);
    try {
      const res = await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({version:settings.version,goals:settings.goals.map((g,i)=>({...g,goal:Number(values[i])}))})});
      const data = await res.json();
      if (!res.ok) {setNeedsReload(res.status!==400);setError(data.error || '새로고침 후 저장 결과를 확인해 주세요.');return;}
      setValues(asForm(data));setSettings({...settings,...data});setSaved(true);
    } catch {setNeedsReload(true);setError('저장 결과를 확인할 수 없습니다. 새로고침 후 확인해 주세요.');}
    finally {setBusy(false);}
  }

  return <>
    <PageHeader eyebrow="일일 실적" title="주조 기준 샷"
      description="한 시프트 동안 달성률 100%에 해당하는 샷 수를 금형 톤수별로 설정합니다."
      actions={<button className={button} disabled={busy} onClick={()=>reload(n=>n+1)}><RefreshCw size={15}/>새로고침</button>}/>
    <main className="max-w-5xl space-y-4 p-4 sm:p-6 lg:p-8">
      <Notice error={error}/>
      {busy && !settings && <p role="status" className="text-sm text-muted">주조 기준 샷을 불러오고 있습니다…</p>}
      <Connected data={settings?.counters}/>
      {settings && <div className="grid items-start gap-4 md:grid-cols-[3fr_2fr]">
        <form onSubmit={save} className="rounded-xl border border-border bg-surface p-5 shadow-card">
          <h2 className="font-bold">금형 톤수별 기준</h2>
          <p className="mt-1 text-xs text-muted">MES 금형 이력카드 기준 · 마지막 변경 {stamp(settings.updatedAt)}</p>
          <table className="my-4 w-full text-sm tabular-nums">
            <thead><tr className="border-y border-border bg-surface2 text-xs text-muted">
              <th className="px-3 py-2 text-left" scope="col">금형 톤수</th>
              <th className="px-3 py-2 text-right" scope="col">기준 샷 / 1시프트</th>
            </tr></thead>
            <tbody>{settings.goals.map(({tonnage,goal},i)=><tr key={tonnage} className="border-b border-border">
              <th scope="row" className="px-3 text-left">{tonnage}톤</th>
              <td className="px-3 py-2 text-right">
                {Number(values[i])!==goal && <span className="mr-2 text-xs text-muted">{goal.toLocaleString('ko-KR')} →</span>}
                <input type="text" inputMode="numeric" required pattern="[1-9][0-9]*" maxLength={10}
                  aria-label={tonnage+'톤 기준 샷'} disabled={busy || needsReload} value={values[i]}
                  className={field+' w-24 text-right font-semibold'}
                  onChange={e=>{setSaved(false);setValues(values.map((v,j)=>i===j?e.target.value:v));}}/> 샷
              </td>
            </tr>)}</tbody>
          </table>
          <p className="text-sm text-muted">저장하면 다음 조회부터 과거 기록을 포함한 달성률과 순위를 다시 계산합니다.</p>
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            {!valid && <span className="text-xs text-danger">기준 샷은 1 이상의 정수로 입력해 주세요.</span>}
            {saved && <span role="status" className="text-sm text-good">기준 샷을 저장했습니다.</span>}
            <button type="submit" className={primary} disabled={!changed || !valid || busy || needsReload}><Save size={15}/>변경 저장</button>
          </div>
        </form>
        <Counters data={settings.counters}/>
      </div>}
    </main>
  </>;
}
