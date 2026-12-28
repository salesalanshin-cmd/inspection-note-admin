'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowRight,RefreshCw,FileSpreadsheet,Search,Warehouse,ChevronRight,History,ClipboardCheck,Settings2,ScanSearch,AlertCircle} from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import {notifyAction} from '../../lib/actionFeedback.js';
import {group,sum,ktime,elapsed,discrepancy,moveNames} from '../../lib/warehouse.js';

const panel='rounded-xl border border-border bg-white p-4';
const btn='inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-semibold text-text hover:bg-surface2 disabled:opacity-50';
const blue='inline-flex min-h-10 items-center justify-center gap-1 rounded-lg bg-accent px-4 py-2 text-sm font-bold text-white hover:brightness-95 disabled:opacity-50';
const input='min-w-0 rounded-lg border border-border bg-white px-3 py-2 text-sm text-text';
const title='font-bold text-lg text-text';
const money=n=>Number(n).toLocaleString('ko-KR');
const tabs=[['map','창고 맵',Warehouse],['history','입출고 이력',History],['audit','재고 실사',ClipboardCheck],['issues','재고 대조·AI 추정',ScanSearch],['settings','위치 설정',Settings2]];
const colors=['bg-white','bg-[#FBCAC8] text-[#811D21]','bg-[#B8D7FF] text-[#0E4287]','bg-[#FFE274] text-[#5C4102]'];
const type={qty:'수량 다름',missing:'실물 없음',unexpected:'미등록 재고'};
async function api(query='',body,signal){
  const r=await fetch('/api/locations'+query,{cache:'no-store',signal,...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const x=await r.json();
  if(!r.ok)throw new Error(x.error||'창고 데이터를 확인할 수 없습니다.');
  return x;
}
function Grid({heads,children}){
  return <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full whitespace-nowrap text-left text-sm">
    <thead className="bg-surface2 text-muted"><tr>{heads.map(h=><th className="px-3 py-3 font-semibold" key={h}>{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-border [&_td]:px-3 [&_td]:py-3">{children}</tbody></table></div>;
}
function Map({data,select,go,history}){
  const [search,setSearch]=useState('');
  const q=search.trim().toUpperCase();
  const live=data.locations.filter(l=>l.active);
  const stocked=group(data.stock,'loc_code');
  const found=data.stock.filter(s=>[s.lot_no,s.item_code,s.customer].some(v=>v?.toUpperCase().includes(q)));
  const highlight=new Set(found.map(s=>s.loc_code));
  const all=group(data.locations,'line'),byAddress=group(data.locations,'loc_code');
  const alert=Object.keys(stocked).filter(code=>stocked[code].length>data.capacity);
  function cell(code){
    const l=byAddress[code]?.[0], rows=stocked[code]||[], has=rows.length>0;
    const name=has?rows[0].item_code:'';
    const mixed=new Set(rows.map(r=>r.item_code)).size>1;
    if(!l)return <div key={code} className="min-h-9"/>;
    return <button type="button" key={code} disabled={!l.active&&!has}
      title={code+' · '+(has?rows.map(r=>r.item_code+' / '+r.lot_no+' / '+money(r.qty)+'개').join('\n'):l.active?'빈 위치':'사용 중지')}
      onClick={()=>select(code)} className={'flex min-h-9 w-full items-center justify-between gap-1 rounded px-1.5 text-xs hover:brightness-95 '+(has?colors[l.level]:l.active?'bg-white text-slate-500':'bg-slate-200 text-muted')+
      (rows.length>data.capacity?' border-2 border-dashed border-slate-900':' border border-slate-300')+
      (q?(highlight.has(code)?' ring-2 ring-offset-1 ring-accent':' opacity-40'):'')}>
      <b>{code}</b>{has?<span className="truncate font-medium">{mixed?'혼적':name.slice(0,7)} · {elapsed(rows[0].in_time)}일</span>:!l.active?'중지':''}</button>;
  }
  function rack(line,n){
    return <div key={line+n} className="grid min-w-0 gap-0.5">{[3,2,1].map(i=>cell(line+i+n))}</div>;
  }
  return <>
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
      {[['사용 위치',Object.keys(stocked).length+' / '+live.length],['보관 품번',new Set(data.stock.map(s=>s.item_code)).size+'종'],
      ['보관 수량',money(sum(data.stock))+' 개'],['30일 이상 보관',new Set(data.stock.filter(s=>elapsed(s.in_time)>=30).map(s=>s.lot_id)).size+' LOT']].map(([k,v])=>
      <div key={k} className={panel+' flex items-center justify-between gap-1'}><span className="text-sm text-muted">{k}</span><strong className="text-xl tabular-nums">{v}</strong></div>)}
    </div>
    <div className={panel+' space-y-4'}>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1 rounded-lg border border-border pl-3"><Search size={17} className="text-muted"/>
          <input aria-label="재고 검색" className="w-52 rounded-lg px-2 py-2 text-sm" placeholder="품번 · LOT · 고객 검색" type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        {q&&<strong className="text-sm text-accent">{found.length}건 · {money(sum(found))}개</strong>}
        <div className="flex flex-wrap items-center gap-3 text-sm sm:ml-auto">
        {[3,2,1,0].map(i=><span key={i} className="inline-flex items-center gap-1"><i className={'h-4 w-5 rounded border border-slate-300 '+colors[i]}/>{i?i+'층':'빈 위치'}</span>)}
        <button className="rounded-md border border-dashed border-slate-600 px-2 py-1 font-bold" onClick={()=>go('issues')}>용량 초과 의심 {alert.length}건</button></div>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[900px] space-y-2 rounded-lg bg-[#f1f5fa] p-3">
          <div className="flex justify-between gap-4 px-2 text-xs font-bold text-muted"><span>안쪽 · 1칸</span><span>출입구 쪽으로 칸 번호 증가 →</span></div>
          {Object.keys(all).sort().reverse().map(line=>{
            const max=Math.max(7,...all[line].map(l=>l.bay));
            return <div key={line} className={'grid items-center gap-1.5 '+(['A','C'].includes(line)?'pt-4':'')} style={{gridTemplateColumns:'38px repeat('+max+',minmax(0,1fr))'}}>
              <strong className="text-center text-xl">{line}</strong>
              {Array.from({length:max},(_,idx)=>idx===6&&line==='C'&&!all[line].some(l=>l.bay===7)?<div key="door" className="flex items-center justify-center gap-1 text-sm font-bold text-muted">출입구 <ArrowRight size={17}/></div>:
               idx===6&&line==='E'?<div key="E7" className="ml-2 rounded-lg border-2 border-slate-400 p-0.5" title="출입구 옆 단독 랙">{rack('E',7)}</div>:rack(line,idx+1))}
            </div>;
          })}
        </div>
      </div>
      {q&&<Grid heads={['위치','품번','LOT','고객','수량','보관 시각','이력']}>{found.map(s=><tr key={s.lot_id+s.loc_code}>
        <td><button className="font-bold text-accent" onClick={()=>select(s.loc_code)}>{s.loc_code}</button></td><td>{s.item_code}</td><td>{s.lot_no}</td><td>{s.customer||'—'}</td>
        <td>{money(s.qty)}</td><td>{ktime(s.in_time)}</td><td><button className="text-accent" onClick={()=>history({lot:s.lot_no})}>LOT 추적</button></td></tr>)}</Grid>}
    </div>
  </>;
}
function Movement({initial}){
  const [filter,setFilter]=useState(initial),[search,setSearch]=useState(initial),[offset,setOffset]=useState(0);
  const [result,setResult]=useState(null),[error,setError]=useState(''),[exporting,setExporting]=useState(false);
  useEffect(()=>{
    const c=new AbortController();setResult(null);setError('');
    api('?'+new URLSearchParams({...search,view:'history',offset}),null,c.signal).then(setResult).catch(e=>{if(!c.signal.aborted)setError(e.message);});
    return ()=>c.abort();
  },[search,offset]);
  async function excel(){
    setExporting(true);
    try{
      const all=[];
      for(;;){
        const res=await api('?'+new URLSearchParams({...search,view:'history',download:1,offset:all.length}));
        all.push(...res.rows);
        if(!res.more)break;
      }
      const {exportToExcel}=await import('../../lib/exportExcel');
      exportToExcel(all.map(r=>({'시각':ktime(r.occurred_at),'구분':moveNames[r.kind],'위치':r.loc_code,'품번':r.item_code,'LOT':r.lot_no,
       '수량':r.qty,'이전 수량':r.before_qty,'잔량':r.after_qty,'목적지':r.destination,'작업자':r.worker_name,'선입선출 위반':r.fifo_violation?'Y':'N',
       '비고':r.note,'연동 기록':r.source_id||r.event_id})),'1공장2동_위치이력.xlsx');
    }catch(e){setError(e.message);}finally{setExporting(false);}
  }
  const fields={from:'시작일',to:'종료일',loc:'위치',item:'품번',lot:'LOT',worker:'작업자'};
  return <section className={panel+' space-y-4'}>
    <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();setSearch({...filter});setOffset(0);}}>
      {Object.entries(fields).map(([k,n])=><label className="grid gap-1 text-xs text-muted" key={k}>{n}
        <input className={input+' w-36'} type={['from','to'].includes(k)?'date':'text'} value={filter[k]||''} onChange={e=>setFilter({...filter,[k]:e.target.value})}/></label>)}
      <button className={blue}>조회</button>
      <button className={btn} type="button" onClick={excel} disabled={!result?.rows.length||exporting}><FileSpreadsheet size={16}/>엑셀 다운로드</button>
    </form>
    {error&&<p role="alert" className="text-danger">{error}</p>}
    {result?.rows.length?<Grid heads={['시각','구분','위치','품번 · LOT','수량','잔량','목적지','작업자','비고','MES 연동 기록']}>
      {result.rows.map(r=><tr key={r.move_id}><td>{ktime(r.occurred_at)}</td><td>{moveNames[r.kind]}</td>
        <td>{r.loc_code}</td><td>{r.item_code} · {r.lot_no}</td><td>{money(r.qty)}</td><td>{money(r.after_qty)}</td><td>{r.destination}</td>
        <td>{r.worker_name}</td><td>{r.fifo_violation?'선입선출 예외 · ':''}{r.note}</td><td>{r.source_id||r.event_id}</td></tr>)}
    </Grid>:<p className="py-6 text-center text-muted">{result?'해당 기간의 이력이 없습니다.':error?'':'불러오는 중…'}</p>}
    <div className="flex items-center justify-end gap-3"><button className={btn} disabled={!offset} onClick={()=>setOffset(offset-40)}>이전</button>{offset/40+1}
    <button className={btn} disabled={!result?.more} onClick={()=>setOffset(offset+40)}>다음</button></div>
  </section>;
}
function Inventory({data,act,select}){
  const a=data.audit, checks=a?.checks||[], diff=checks.filter(c=>!c.match&&!c.resolved_at);
  return <section className={panel+' space-y-4'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className={title}>{a?'실사 진행 중 · '+ktime(a.started_at):'진행 중인 실사가 없습니다'}</h2>
      <button className={blue} disabled={!!diff.length} onClick={()=>act(a?{action:'close',auditId:a.id}:{action:'start'})}>{a?'실사 종료':'실사 시작'}</button></div>
    <p className="text-muted">실사를 시작하면 작업자가 앱의 창고 맵에서 실물과 수량을 확인할 수 있습니다. 차이가 있는 위치는 재고를 확인하고 정정한 뒤 확인 완료를 누르세요.</p>
    {a&&<><p className="font-bold">점검 {checks.length} / {data.locations.filter(l=>l.active).length}개 위치 · 확인이 필요한 차이 {diff.length}건</p>
      <Grid heads={['위치','차이','작업자','점검 시각','조치']}>{diff.map(c=><tr key={c.loc_code}>
        <td>{c.loc_code}</td><td>{type[c.difference]}</td><td>{c.worker_name}</td><td>{ktime(c.checked_at)}</td>
        <td><button className={btn} onClick={()=>select(c.loc_code)}>재고 확인·정정</button>{' '}
          <button className={blue} onClick={()=>act({action:'resolve',auditId:a.id,locCode:c.loc_code})}>확인 완료</button></td></tr>)}</Grid></>}
  </section>;
}
function Issues({data,act,select,history}){
  const [include,setInclude]=useState(false);
  const byLoc=group(data.stock,'loc_code'), alerts=Object.entries(byLoc).filter(([,rows])=>rows.length>data.capacity);
  const diff=discrepancy(data),issues=data.issues.filter(x=>include||!x.deferred);
  return <div className="space-y-4">
    <section className={panel+' space-y-2'}><h2 className={title}>용량 초과 의심 · {alerts.length}건</h2>
      <p className="text-sm text-muted">한 위치에 {data.capacity} LOT 초과 시 관리자에게만 표시합니다.</p>
      <div className="flex flex-wrap gap-2">{alerts.map(([l,rows])=><button key={l} className={btn} onClick={()=>select(l)}>{l} · {rows.length} LOT <ChevronRight size={14}/></button>)}</div>
    </section>
    <section className={panel+' space-y-3'}><h2 className={title}>MES 창고 재고 대조 · 현재 차이 {diff.length}건</h2>
      <p className="text-sm text-muted">{data.sync?.stock_at?'최근 전체 대조 '+ktime(data.sync.stock_at)+' · 당시 차이 '+data.sync.discrepancies.length+'건':'MES 전체 재고 수신 대기 중'} · 자정에 전체 재고를 다시 대조합니다.</p>
      {!!diff.length&&<Grid heads={['품번','LOT','위치','MES 수량','위치 수량','차이','조치']}>{diff.map(d=><tr key={d.lot_id}><td>{d.item_code}</td><td>{d.lot_no}</td><td>{d.codes||'미지정'}</td>
        <td>{money(d.mes)}</td><td>{money(d.local)}</td><td>{money(d.local-d.mes)}</td><td><button onClick={()=>history({lot:d.lot_no})} className="font-semibold text-accent">이력 추적</button></td></tr>)}</Grid>}
      {data.sync?.discrepancies?.length>0&&<details><summary className="cursor-pointer font-semibold">최근 전체 대조 차이 목록</summary>
      {data.sync.discrepancies.map(x=><p key={x.lot_id}>{x.item_code} · {x.lot_no} · MES {x.mes}개 / 위치 {x.local}개</p>)}</details>}
    </section>
    <section className={panel+' space-y-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className={title}>AI 재고 정합 추정 · {issues.length}건</h2>
        <label className="text-sm"><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/> 무시 이력으로 보류한 추천 포함</label></div>
      <p className="text-sm text-muted">공정 이력과 보관 기록을 비교해 실사 대상을 추천합니다. 무시한 유형은 추천 빈도가 줄어듭니다. 수량은 관리자가 정정할 때만 변경됩니다.</p>
      {issues.map(i=><div key={i.key} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3">
        <div><div className="font-bold">{i.loc&&i.loc+' · '}{i.title} <span className="text-sm font-medium text-muted">{i.item} / {i.lot}</span></div>
          <p className="mt-1 text-sm">{i.reason}</p><p className="mt-1 text-sm font-medium text-accent">권장 조치 · {i.action}</p></div>
        <div className="flex flex-wrap gap-2"><button className={btn} onClick={()=>i.loc?select(i.loc):history({lot:i.lot})}>{i.loc?'실사 정정':'이력 추적'}</button>
          {['verify','ignore'].map(d=><button key={d} className={d==='verify'?blue:btn} onClick={()=>act({action:'review',rule:i.rule,key:i.key,decision:d})}>{d==='verify'?'확인 완료':'무시'}</button>)}</div></div>)}
    </section>
  </div>;
}
function Settings({data,act}){
  const [draft,setDraft]=useState({locCode:'',active:true,note:''}),[cap,setCap]=useState(data.capacity);
  return <div className="space-y-3">
    <form className={panel+' flex flex-wrap items-center gap-2'} onSubmit={e=>{e.preventDefault();act({action:'capacity',capacity:Number(cap)});}}>
      <label className="font-semibold">용량 초과 알림 기준 <input type="number" className={input+' w-24'} value={cap} onChange={e=>setCap(e.target.value)} min="1" max="999" required/> LOT 초과</label>
      <button className={btn}>기준 저장</button>
    </form>
    <section className={panel+' space-y-3'}><h2 className={title}>위치 관리 · {data.locations.length}개</h2>
    <form className="flex flex-wrap items-center gap-3" onSubmit={async e=>{e.preventDefault();if(await act({action:'location',...draft}))setDraft({locCode:'',active:true,note:''});}}>
      <input className={input+' w-36'} placeholder="주소 예) A11" aria-label="위치 코드" pattern="[A-Z][1-3][1-9]" maxLength={3} required value={draft.locCode}
       onChange={e=>setDraft({...draft,locCode:e.target.value.toUpperCase()})}/>
      <input className={input+' flex-1'} placeholder="비고" aria-label="비고" maxLength={200} value={draft.note} onChange={e=>setDraft({...draft,note:e.target.value})}/>
      <label><input type="checkbox" checked={draft.active} onChange={e=>setDraft({...draft,active:e.target.checked})}/> 사용</label>
      <button className={blue}>{data.locations.some(l=>l.loc_code===draft.locCode)?'위치 수정':'위치 추가'}</button>
    </form>
    <p className="text-sm text-muted">라인 A~Z, 층 1~3, 칸 1~9 순서로 입력합니다. 주소 버튼을 선택하면 설정을 수정할 수 있습니다.</p>
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-7 lg:grid-cols-12">{data.locations.map(l=>
      <button key={l.loc_code} title={l.note} className={btn+' flex-col !gap-0 '+(draft.locCode===l.loc_code?'ring-2 ring-accent':'')} onClick={()=>setDraft({locCode:l.loc_code,note:l.note,active:l.active})}>
        {l.loc_code}{!l.active&&<small className="text-danger">중지</small>}{l.note&&<small className="w-full truncate text-muted">{l.note}</small>}</button>)}</div></section>
  </div>;
}
function Detail({loc,data,act,close,history,error,busy}){
  const rows=data.stock.filter(s=>s.loc_code===loc);
  const [lot,setLot]=useState(rows[0]?.lot_id||''),[qty,setQty]=useState(''),[reason,setReason]=useState('');
  const current=rows.find(s=>s.lot_id===lot);
  const dialog=useRef(null);
  const [expected,setExpected]=useState(rows[0]?.qty||0);
  useEffect(()=>{const el=dialog.current;el.showModal();return ()=>el.close();},[]);
  function choose(id){setLot(id);setQty('');setExpected(rows.find(s=>s.lot_id===id)?.qty||0);}
  return <dialog ref={dialog} onCancel={close} className="w-[min(690px,96vw)] rounded-2xl bg-white p-5 text-text shadow-xl backdrop:bg-slate-950/40">
    <div className="mb-4 flex items-center justify-between"><h2 className="text-xl font-bold">보관 위치 {loc} · {rows.length} LOT</h2><button className={btn} onClick={close}>닫기</button></div>
    <p className="mb-2 text-sm text-muted">{data.locations.find(l=>l.loc_code===loc)?.note}</p>
    <div className="max-h-72 overflow-auto">{rows.length?<Grid heads={['품번 · LOT','수량','입고일','이력']}>{rows.map(r=><tr key={r.lot_id}>
      <td><button className="text-left font-bold text-accent" onClick={()=>choose(r.lot_id)}>{r.item_code}<br/>{r.lot_no}</button></td>
      <td>{money(r.qty)}</td><td>{ktime(r.in_time)}<br/>{r.in_user}</td><td><button onClick={()=>history({lot:r.lot_no})}>LOT 추적</button></td></tr>)}</Grid>:<p>빈 위치입니다.</p>}</div>
    <button className={btn+' mt-3'} onClick={()=>history({loc})}><History size={15}/>위치 전체 이력</button>
    <form className="mt-5 grid gap-3 border-t border-border pt-4" onSubmit={async e=>{
      e.preventDefault();if(await act({action:'adjust',locCode:loc,lotId:lot,expected,qty:Number(qty),reason:reason.trim()}))close();
    }}>
      <h3 className="font-bold">실사 수량 정정</h3>
      <select required aria-label="정정 LOT" className={input} value={lot} onChange={e=>choose(e.target.value)}>
        <option value="">MES 창고 LOT 선택</option>{[...rows,...data.balances.filter(b=>!rows.some(r=>r.lot_id===b.lot_id))].map(r=>
        <option key={r.lot_id} value={r.lot_id}>{r.item_code} · {r.lot_no}</option>)}</select>
      <div className="flex flex-wrap items-center gap-3"><span>현재 {money(current?.qty||0)}개</span><ArrowRight size={16}/><input required aria-label="실사 수량" type="number" min="0" step="1" className={input+' w-36'} value={qty} onChange={e=>setQty(e.target.value)} placeholder="실사 수량"/>개</div>
      <input className={input} required aria-label="정정 사유" value={reason} maxLength={240} onChange={e=>setReason(e.target.value)} placeholder="정정 사유 (필수)"/>
      <p className="text-sm text-muted">실사한 위치 수량만 바뀝니다. MES 창고 수량은 유지됩니다.</p>
      {error&&<p className="text-danger">{error}</p>}
      <button className={blue} disabled={busy||!lot||!reason.trim()||qty===''||Number(qty)===expected}>정정 확정</button>
    </form>
  </dialog>;
}
export default function WarehousePage(){
  const [data,setData]=useState(null),[tab,go]=useState('map'),[focus,select]=useState(null),[error,setError]=useState('');
  const [initial,setInitial]=useState({}),[revision,setRevision]=useState(0),[busy,setBusy]=useState(false);
  const running=useRef(false),active=useRef(null);
  const load=useCallback(async()=>{
    active.current?.abort();const c=new AbortController();active.current=c;
    try{
      const v=await api('',null,c.signal);if(!c.signal.aborted){setData(v);setError('');}
    }catch(e){if(!c.signal.aborted)setError(e.message);}
  },[]);
  useEffect(()=>{
    if(process.env.NEXT_PUBLIC_COMPANY_CODE!=='dkmetal')return;
    load();
    const timer=setInterval(()=>{if(!running.current&&document.visibilityState==='visible')load();},20000);
    return ()=>{clearInterval(timer);active.current?.abort();};
  },[load]);
  function history(filters){select(null);setInitial(filters);go('history');}
  async function act(body){
    if(running.current)return false;
    running.current=true;setBusy(true);setError('');
    try{
      await api('',{...body,requestId:crypto.randomUUID()});
      await load();notifyAction('저장했습니다.');return true;
    }catch(e){setError(e.message);return false;}
    finally{running.current=false;setBusy(false);}
  }
  if(process.env.NEXT_PUBLIC_COMPANY_CODE!=='dkmetal')return null;
  return <>
    <PageHeader eyebrow="1공장 2동" title="물류창고 위치 관리" actions={<>
      <span className="text-sm text-muted">{data?.sync?'MES 연동 · '+ktime(data.sync.updated_at):'MES 수신 대기'}</span>
      <button className={btn} onClick={()=>{load();setRevision(v=>v+1);}}><RefreshCw size={15}/>새로고침</button></>}/>
    <div className="space-y-4 p-4 lg:px-7">
      <nav className="flex flex-wrap gap-1.5" aria-label="창고 업무">
        {tabs.map(([k,name,Icon])=><button className={tab===k?blue:btn} key={k} aria-pressed={tab===k} onClick={()=>{if(k==='history')setInitial({});go(k);}}>
          <Icon size={17}/>{name}{k==='audit'&&data?.audit?' · 진행 중':''}</button>)}
      </nav>
      {error&&<p className="flex items-center gap-2 rounded-lg bg-dangerSoft p-3 text-danger" role="alert"><AlertCircle size={17}/>{error}</p>}
      {!data&&!error&&<p className="p-12 text-center text-muted">창고를 불러오는 중…</p>}
      {data&&<fieldset disabled={busy} className="min-w-0 space-y-3">
        {tab==='map'&&<Map data={data} go={go} select={select} history={history}/>}
        {tab==='history'&&<Movement key={revision+JSON.stringify(initial)} initial={initial}/>}
        {tab==='audit'&&<Inventory data={data} act={act} select={select}/>}
        {tab==='settings'&&<Settings data={data} act={act}/>}
        {tab==='issues'&&<Issues data={data} act={act} select={select} history={history}/>}
      </fieldset>}
      {focus&&<Detail key={focus} data={data} loc={focus} close={()=>select(null)} act={act} history={history} error={error} busy={busy}/>}
    </div>
  </>;
}
