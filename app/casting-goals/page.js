'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, Save } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import { button, field, Notice, primary, wall } from '../daybook/ui';

const endpoint = '/api/casting-goals';
const stamp = value => value ? wall(value).replace('T',' ') : '';
const asForm = settings => settings.goals.map(x => String(x.goal));

function Counters({data}) {
  return <section className="rounded-xl border border-border bg-surface p-5 shadow-card">
    <h2 className="font-bold">PLC 미연결 호기</h2>
    {!data ? <p className="mt-2 text-sm text-warn">MES 설비 연결 정보를 확인할 수 없습니다.</p> : <>
      <p className="mt-1 text-xs text-muted">MES 등록 {data.total}대 중 {data.machines.length}대 · {stamp(data.updatedAt)} 기준</p>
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
