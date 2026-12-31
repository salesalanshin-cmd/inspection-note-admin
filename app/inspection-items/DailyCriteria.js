'use client';
import { useState,useEffect } from 'react';

export const liveDaily=process.env.NEXT_PUBLIC_COMPANY_CODE?.trim()==='dkmetal';
const btn='rounded-xl border border-border bg-surface px-3 py-2 text-sm font-semibold hover:bg-surface2';
export default function DailyCriteria({onConditions}) {
  const [rows,setRows]=useState(null);
  const [error,setError]=useState(false);
  const [version,setVersion]=useState(0);
  const [filter,setFilter]=useState('');
  const [code,setCode]=useState('');
  useEffect(()=>{
    const ctrl=new AbortController();
    setError(false);
    setRows(null);
    fetch('/api/inspection/daily-items',{cache:'no-store',signal:ctrl.signal})
      .then(async res=>{if (!res.ok) throw Error();return res.json();})
      .then(({equipment})=>{if (!ctrl.signal.aborted) setRows(equipment);})
      .catch(()=>{if (!ctrl.signal.aborted) setError(true);});
    return ()=>ctrl.abort();
  },[version]);
  const missing=rows?.filter(m=>!m.items.length) || [];
  const matches=rows?.filter(m=>(m.code+' '+m.name).toLowerCase().includes(filter.trim().toLowerCase())) || [];
  const selected=matches.find(m=>m.code===code) || matches[0];
  return <section className="min-h-0 flex-1 overflow-y-auto p-5 md:p-8">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-xl font-bold">설비일상점검 기준</h1>
        <p className="mt-1 text-sm text-muted">MES 설비코드관리에서 항목을 변경한 뒤 다시 조회하세요.</p></div>
      <div className="flex gap-2"><button className={btn} onClick={onConditions}>생산조건 관리</button>
        <button className={btn} onClick={()=>setVersion(v=>v+1)}>다시 조회</button></div>
    </div>
    {!rows ? <p role="status">{error?'MES 점검 기준을 불러오지 못했습니다. 다시 조회해 주세요.':'MES 점검 기준 조회 중…'}</p> : <>
      <div className="mb-5 rounded-xl border border-border bg-surface p-4">
        <h2 className="font-bold">점검 항목 미등록 {missing.length}대 <span className="ml-2 text-sm font-normal text-muted">전체 {rows.length}대 · 등록 {rows.length-missing.length}대</span></h2>
        {missing.length>0 && <><p className="mt-1 text-sm text-muted">항목을 등록하기 전까지 설비별로 사진 한 장을 받습니다.</p>
          <div className="mt-3 flex flex-wrap gap-2">{missing.map(m=><button key={m.code} className={btn} onClick={()=>{setCode(m.code);setFilter('');}}>{m.code} · {m.name}</button>)}</div></>}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input aria-label="설비 검색" className={btn} placeholder="설비코드 또는 설비명" value={filter} onChange={e=>setFilter(e.target.value)}/>
        <select aria-label="설비 선택" className={btn} value={selected?.code || ''} onChange={e=>setCode(e.target.value)}>
          {matches.map(m=><option key={m.code} value={m.code}>{m.code} · {m.name} ({m.items.length}개)</option>)}
        </select>
      </div>
      {!selected ? <p>해당 설비가 없습니다.</p> : !selected.items.length ? <p>점검 항목 미등록 · 사진 1장</p> :
      <div className="overflow-auto rounded-xl border border-border bg-surface"><table className="w-full text-left text-sm">
        <thead className="bg-surface2"><tr>{['순번','코드','점검 항목','점검 기준','방법','주기','입력'].map(s=><th key={s} className="p-3">{s}</th>)}</tr></thead>
        <tbody>{selected.items.map((m,i)=><tr key={m.code+i} className="border-t border-border">
          {[i+1,m.code,m.title,m.detail,m.method,m.cycle,m.type==='ox'?'O/X':m.type==='numeric'?m.unit || '수치':'선택'].map((s,j)=><td key={j} className="p-3">{s||'–'}</td>)}
        </tr>)}</tbody>
      </table></div>}
    </>}
  </section>;
}
