'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, FileSpreadsheet, ImageOff, LoaderCircle, RotateCcw, Search } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import { addKstDays, formatKstISODate } from '../../lib/kst';
import {
  kinds, kindName, slots, slotName, photoUrl, pageSize, initialSearch, listQuery,
  receiptStatus, judgment, captureTime, collectReceipts, receiptSheets,
} from '../../lib/incomingInspections';
import PhotoViewer from './PhotoViewer';

const field='h-11 w-full min-w-0 rounded-lg border border-border bg-surface px-3 font-normal text-text focus:border-accent';
const button='inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-3 font-semibold hover:bg-surface2 disabled:cursor-not-allowed disabled:opacity-50';
const empty={start:'',end:'',kind:'',lot:'',item:'',supplier:'',worker:''};
const searchFields=[['item','품번·품명','품번 또는 품명'],['lot','LOT','당사 또는 공급사 LOT'],['supplier','공급사','공급사명 또는 코드'],['worker','작업자','작업자 또는 촬영자']];

async function search(query,signal) {
  const res=await fetch('/api/incoming-inspections',{method:'POST',cache:'no-store',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(query)});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!Array.isArray(data?.rows))throw Error(data?.error||'수입검사대장을 조회하지 못했습니다. 다시 시도해 주세요.');
  return data;
}

function Filters({apply,busy,query}) {
  const [form,setForm]=useState(empty);
  const [expanded,setExpanded]=useState(false);
  const [warning,setWarning]=useState('');
  useEffect(()=>{setForm(initialSearch());},[]);
  function submit(next) {
    try {listQuery(next);}catch(e){setWarning(e.message);return;}
    setWarning('');setForm(next);setExpanded(false);apply(next);
  }
  const change=key=>e=>setForm({...form,[key]:e.target.value});
  return <form className="space-y-4 rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5"
    onSubmit={e=>{e.preventDefault();submit(form);}}>
    <button type="button" aria-expanded={expanded} aria-controls="receipt-search"
      className="flex min-h-10 w-full items-center justify-between gap-2 text-left text-sm sm:hidden"
      onClick={()=>{if(expanded&&query){setForm(query);setWarning('');} setExpanded(v=>!v);}}>
      <span className="min-w-0">
        <span className="block font-semibold">{query?.start} ~ {query?.end}</span>
        <span className="block truncate text-xs text-muted">{searchFields.map(([key])=>query?.[key]).filter(Boolean).join(' · ')}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 font-semibold text-accent"><Search size={16}/>{expanded?'접기':'검색 조건'}</span>
    </button>
    <div id="receipt-search" className={'space-y-4 sm:block '+(expanded?'block':'hidden')}>
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <div className="min-w-0 grow sm:grow-0">
        <div className="mb-1.5 text-sm font-bold">조회 기간</div>
        <div className="flex max-w-full items-center gap-1.5">
          <input type="date" className={field} aria-label="시작일" required value={form.start} onChange={change('start')} />
          <span className="text-muted">~</span>
          <input type="date" className={field} aria-label="종료일" required value={form.end} onChange={change('end')} />
        </div>
      </div>
      <div className="flex gap-1.5">{[1,7,30,90].map(n=><button type="button" key={n} className={button+' text-sm'}
        onClick={()=>{const now=new Date();submit({...form,start:formatKstISODate(addKstDays(now,1-n)),end:formatKstISODate(now)});}}>
        {n===1?'오늘':n+'일'}</button>)}</div>
      <div className="pb-1 text-xs text-muted">입고일 기준 · 입고 전에는 최초 촬영일 기준</div>
    </div>
    <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-4 2xl:grid-cols-[1fr_1fr_1fr_1fr_auto]">
      {searchFields.map(([key,title,hint])=><label key={key} className="grid min-w-0 gap-1.5 text-sm font-bold">{title}
        <input type="search" value={form[key]} className={field} placeholder={hint} maxLength={100} onChange={change(key)}/>
      </label>)}
      <div className="col-span-full flex justify-end gap-2 2xl:col-span-1">
        <button type="button" className={button} onClick={()=>submit(initialSearch())}><RotateCcw size={16}/>초기화</button>
        <button type="submit" className="inline-flex min-h-11 grow items-center justify-center gap-2 rounded-lg bg-accent px-6 font-bold text-white hover:opacity-90 sm:grow-0">
          {busy?<LoaderCircle className="animate-spin" size={18}/>:<Search size={18}/>}조회</button>
      </div>
    </div>
    </div>
    <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-3" role="group" aria-label="입고 구분">
      {[['','전체'],...Object.entries(kinds)].map(([k,label])=>
        <button key={k} type="button" aria-pressed={form.kind===k} onClick={()=>submit({...form,kind:k})}
          className={'min-h-10 rounded-lg px-2.5 text-sm font-bold sm:px-4 '+(form.kind===k?'bg-accentSoft text-accent ring-1 ring-inset ring-accent/30':'text-muted hover:bg-surface2')}>{label}</button>)}
    </div>
    {warning&&<p role="alert" className="text-sm text-danger">{warning}</p>}
  </form>;
}

function Tile({row,n,open}) {
  const p=row.photos.find(x=>x.slot===n);
  const [failed,setFailed]=useState(false);
  const label=slotName(row,n);
  const info=p?[label,captureTime(p.at),p.worker].filter(Boolean).join(' · '):label+' 미등록';
  return <button type="button" title={info} aria-label={n+'번 '+info} disabled={!p}
    onClick={()=>open(row,n)} className="group grid min-w-0 content-start gap-1.5 text-left disabled:cursor-default">
    <span className={'relative grid aspect-square w-full place-items-center overflow-hidden rounded-lg border bg-surface2 '+(p?'border-border group-hover:border-accent':'border-dashed border-border')}>
      {!p?<span className="text-xs text-muted">미등록</span>:failed||!p.ref?
        <span className="grid justify-items-center gap-1 text-xs text-warn"><ImageOff size={18}/>조회 실패</span>:
        <img alt={label} src={photoUrl(row,p,'thumb')} loading="lazy" decoding="async"
          onError={()=>setFailed(true)} className="absolute inset-0 h-full w-full object-cover transition-transform group-hover:scale-105"/>}
      <span className={'absolute left-1 top-1 grid h-5 w-5 place-items-center rounded text-xs font-bold '+(p?'bg-slate-950/70 text-white':'text-muted')}>{n}</span>
    </span>
    <span className={'w-full text-xs leading-snug '+(p?'font-semibold group-hover:text-accent':'text-muted')}>{label}</span>
  </button>;
}

function Entry({row:r,open}) {
  const qty=r.quantity==null?'—':[Number(r.quantity).toLocaleString('ko-KR',{maximumFractionDigits:6}),r.unit].filter(Boolean).join(' ');
  const status=r.status==='RECEIPT'?'bg-goodSoft text-good':r.status==='RETURN'?'bg-dangerSoft text-danger':'bg-warnSoft text-warn';
  const workers=Array.from(new Set(r.photos.map(p=>p.worker).filter(Boolean))).join(', ');
  return <article className="rounded-xl border border-border bg-surface shadow-card">
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 sm:px-5">
      <time className="text-sm font-semibold tabular-nums" dateTime={r.date}>{r.date}</time>
      <span className="text-sm font-bold text-accent">{kindName(r.kind)}</span>
      <span className={'rounded-md px-2 py-0.5 text-xs font-bold '+status}>{receiptStatus(r.status)}</span>
      <span className={'text-sm font-semibold '+(r.judgment==='fail'?'text-danger':'text-muted')}>판정 {judgment(r)}</span>
      <button type="button" className="ml-auto inline-flex min-h-8 items-center gap-1.5 text-sm font-bold text-accent hover:underline"
        onClick={()=>open(r,r.photos[0]?.slot)} disabled={!r.photos.length}><Camera size={17}/>사진 {r.photos.length}/7</button>
    </header>
    <div className="grid items-start gap-4 p-4 sm:p-5 xl:grid-cols-[16rem_minmax(0,1fr)] 2xl:grid-cols-[19rem_minmax(0,1fr)]">
      <div className="min-w-0">
        <h2 className="mb-1 text-lg font-bold">{r.itemCode||'품번 미지정'} <span className="text-sm font-normal text-muted">{r.itemName}</span></h2>
        <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2 xl:grid-cols-1">
          {[['당사 LOT',r.lot],['공급사 LOT',r.supplierLot],['공급사',r.supplier],['입고 수량',qty],[r.worker?'작업자':'촬영자',r.worker||workers],...(r.receiptId?[['입고번호',r.receiptId]]:[])].map(([name,value])=>
            <div key={name} className="grid grid-cols-[5.4rem_minmax(0,1fr)] gap-1">
              <dt className="text-muted">{name}</dt><dd className={name==='당사 LOT'?'font-bold':''}>{value||'—'}</dd>
            </div>)}
        </dl>
      </div>
      <div className="grid min-w-0 grid-cols-4 gap-x-2 gap-y-4 sm:grid-cols-7 2xl:gap-x-3">
        {slots.map(n=><Tile key={r.photos.find(p=>p.slot===n)?.ref||n} row={r} n={n} open={open}/>)}
      </div>
    </div>
  </article>;
}

export default function IncomingPage() {
  const [query,setQuery]=useState(null);
  const [data,setData]=useState(null);
  const [error,setError]=useState('');
  const [viewer,setViewer]=useState(null);
  const [exporting,setExporting]=useState(false);
  const [exportError,setExportError]=useState('');
  const [pageSizeChoice,setSize]=useState(pageSize);
  const list=useRef(null);
  const ready=process.env.NEXT_PUBLIC_COMPANY_CODE==='dkmetal';
  const busy=!data&&!error;
  useEffect(()=>{if(ready)setQuery({...initialSearch(),offset:0,limit:pageSize});},[ready]);
  useEffect(()=>{
    if(!query)return;
    const abort=new AbortController();
    search(query,abort.signal).then(result=>{
      if(!abort.signal.aborted)setData(result);
    }).catch(e=>{if(!abort.signal.aborted)setError(e.message);});
    return ()=>abort.abort();
  },[query]);

  if(!ready)return <p className="p-6">디케이메탈 전용 화면입니다.</p>;
  function apply(next,offset=0,limit=pageSizeChoice) {
    setData(null);setError('');setViewer(null);setExportError('');
    setQuery({...next,offset,limit});
  }
  function page(offset){
    apply(query,offset);
    list.current?.scrollIntoView({block:'start'});
  }
  async function download(){
    if(exporting||!data?.total)return;
    setExporting(true);setExportError('');
    try {
      const records=await collectReceipts(query,search);
      if(records.length!==data.total)throw Error('입고 건수가 바뀌었습니다. 다시 조회한 뒤 다운로드해 주세요.');
      const {exportWorkbook}=await import('../../lib/exportExcel');
      exportWorkbook(receiptSheets(records),'수입검사대장_'+(kinds[query.kind]||'전체')+'_'+query.start+'_'+query.end+'.xlsx');
    } catch(e){setExportError(e.message||'엑셀 다운로드에 실패했습니다.');}
    finally {setExporting(false);}
  }
  const paging=data?.total>query?.limit && <div className="flex items-center gap-3 text-sm">
    <button className={button} disabled={!query.offset} aria-label="이전 페이지" onClick={()=>page(query.offset-query.limit)}><ChevronLeft size={17}/></button>
    <span>{Math.floor(query.offset/query.limit)+1} / {Math.ceil(data.total/query.limit)}</span>
    <button className={button} disabled={query.offset+query.limit>=data.total} aria-label="다음 페이지" onClick={()=>page(query.offset+query.limit)}><ChevronRight size={17}/></button>
  </div>;
  return <>
    <PageHeader eyebrow="품질 관리" title="수입검사대장"
      description={<span className="hidden sm:inline">검사노트에 등록한 사진을 선택하면 확대하거나 원본을 내려받을 수 있습니다.</span>}
      actions={<button className={button} disabled={!data?.total||exporting} onClick={download}>
        {exporting?<LoaderCircle className="animate-spin" size={18}/>:<FileSpreadsheet size={18} className="text-good"/>}
        {exporting?'엑셀 준비 중':'엑셀 다운로드'}</button>}/>
    <div className="mx-auto w-full max-w-[1920px] space-y-4 px-3 py-4 sm:px-6 lg:px-8">
      <Filters apply={apply} busy={busy} query={query}/>
      {exportError&&<p role="alert" className="rounded-lg bg-warnSoft p-3 text-warn">{exportError}</p>}
      <div ref={list} className="flex scroll-mt-3 flex-wrap items-center gap-3">
        <h2 aria-live="polite" className="mr-auto font-bold">{busy?'조회 중…':error?'조회 실패':
          (kinds[query.kind]||'전체')+' '+data.total.toLocaleString('ko-KR')+'건'}</h2>
        <select aria-label="페이지당 건수" className="h-11 rounded-lg border border-border bg-surface px-2 text-sm" value={pageSizeChoice} disabled={busy}
          onChange={e=>{const size=Number(e.target.value);setSize(size);apply(query,0,size);}}>
          {[12,24,48].map(n=><option key={n} value={n}>{n}건씩</option>)}
        </select>
        {paging}
      </div>
      {query?.kind==='UN'&&<p className="text-sm text-muted">원재료와 구매품 중 구분이 확정되지 않은 작성 중 기록입니다.</p>}
      {error?<div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-warnSoft p-5 text-warn">{error}
        <button onClick={()=>apply(query,query.offset)} className={button}>다시 조회</button></div>:
       busy?<div className="grid h-48 place-items-center text-accent"><LoaderCircle className="animate-spin" size={28}/></div>:
       !data.rows.length?<div className="rounded-xl border border-border bg-surface px-5 py-12 text-center">
         <div className="font-bold">해당 조건에 등록된 검사 사진이 없습니다.</div>
         <p className="mt-2 text-sm text-muted">기간을 넓혀 보세요. 입고 전 품목을 지정하지 않은 사진은 ‘구분 미정’에서 확인할 수 있습니다.</p>
       </div>:data.rows.map(row=><Entry key={row.id} row={row} open={(row,slot)=>setViewer({row,slot})}/>)}
      {paging&&<div className="flex justify-center pb-4">{paging}</div>}
    </div>
    {viewer&&<PhotoViewer key={viewer.row.id+viewer.slot} row={viewer.row} initialSlot={viewer.slot} onClose={()=>setViewer(null)}/>}
  </>;
}
