'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { button, field, primary, wall } from './ui';

const endpoint = '/api/daybook/shipment-customer';
const customerLabel = ({id,name}) => [name,id].filter(Boolean).join(' · ');

async function request(payload, signal) {
  const response = await fetch(endpoint, {
    method:'POST', headers:{'Content-Type':'application/json'}, cache:'no-store',
    body:JSON.stringify(payload), signal,
  });
  const result = await response.json();
  if (!response.ok || result?.error) throw new Error(result?.error || 'MES 응답을 확인할 수 없습니다.');
  if (!result || (result.eventId && result.eventId!==payload.eventId)) throw new Error('출하 정보를 확인할 수 없습니다.');
  return result;
}

export default function ShipmentCustomer({ row, onClose, onComplete }) {
  const dialog = useRef(null);
  const submitting = useRef(false);
  const [revision,checkLatest] = useState(0);
  const [state,setState] = useState('loading');
  const [assigned,setAssigned] = useState(null);
  const notify = useRef(onComplete);
  useEffect(()=>{ notify.current=onComplete; },[onComplete]);
  const [customers,setCustomers] = useState([]);
  const [search,setSearch] = useState('');
  const [selection,setSelection] = useState('');
  const [reason,setReason] = useState('');
  const [error,setError] = useState('');
  const {lotNo:lot,requestId:eventId} = row;
  const saving = state==='saving';

  useEffect(()=>{
    const modal = dialog.current;
    modal.showModal();
    return ()=>modal.close();
  },[]);

  // Every opening and every post-error check reads MES before enabling a write.
  useEffect(()=>{
    const controller = new AbortController();
    async function load() {
      setState('loading');
      setSelection('');
      setSearch('');
      setError('');
      try {
        const data = await request({action:'shipmentCustomers',eventId},controller.signal);
        if (controller.signal.aborted) return;
        if (data.customerId || data.customerName) {
          const current = customerLabel({name:data.customerName,id:data.customerId});
          setAssigned(current);
          setState('assigned');
          notify.current({eventId,customerId:data.customerId,customerName:data.customerName},
            'LOT '+lot+'의 현재 고객사 · '+current,true);
          return;
        }
        if (!Array.isArray(data.customers) || !data.customers.length) throw new Error('지정할 수 있는 고객사가 없습니다.');
        setCustomers(data.customers);
        setState('ready');
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof TypeError || err instanceof SyntaxError ? 'MES 고객사 목록을 불러오지 못했습니다.' : err.message);
        setState('check');
      }
    }
    load();
    return ()=>controller.abort();
  },[eventId,lot,revision]);

  const visible = customers.filter(c=>customerLabel(c).toLowerCase().includes(search.trim().toLowerCase()));
  const chosen = visible.find(c=>String(c.id)===selection);
  const ready = state==='ready' && !!chosen && !!reason.trim();
  async function confirm(event) {
    event.preventDefault();
    if (!ready || submitting.current) return;
    submitting.current = true;
    setState('saving');
    setError('');
    try {
      const result = await request({action:'assignShipmentCustomer',eventId,customerId:chosen.id,
        requestId:crypto.randomUUID(),reason:reason.trim()});
      if (result.eventId!==eventId || String(result.customerId)!==selection)
        throw new Error('MES에서 지정 결과를 확인하지 못했습니다.');
      onComplete(result,'고객사를 지정했습니다. LOT '+lot+' · '+result.customerName,false);
    } catch (err) {
      // A disconnected response may follow a committed write. Never replay it.
      setError(err instanceof TypeError || err instanceof SyntaxError
        ? '저장 결과를 확인하지 못했습니다. 현재 고객사를 확인해 주세요.' : err.message);
      setState('check');
    } finally {
      submitting.current = false;
    }
  }

  return <dialog ref={dialog} aria-labelledby="shipment-customer-title" onCancel={event=>{
    event.preventDefault();
    if (!submitting.current) onClose();
  }} className="m-auto max-h-[94dvh] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-xl border border-border bg-surface p-0 text-text shadow-xl backdrop:bg-slate-900/50">
    <form className="space-y-4 p-4 text-sm sm:p-5" onSubmit={confirm}>
      <header className="flex items-center justify-between gap-2">
        <h2 id="shipment-customer-title" className="text-lg font-bold">고객사 지정</h2>
        <button className="rounded p-2 text-muted hover:bg-surface2" aria-label="닫기" type="button" disabled={saving} onClick={onClose}>
          <X size={18}/>
        </button>
      </header>
      <div className="rounded-lg bg-surface2 p-3">
        <p className="font-semibold">LOT {lot} · {row.itemId}</p>
        <p className="mt-1 text-xs text-muted">{wall(row.at).replace('T',' ')} 출하 · {row.itemName}</p>
      </div>
      {state==='loading' && <p role="status">MES 고객사 정보를 확인하고 있습니다…</p>}
      {assigned && <div role="status" className="space-y-1 rounded-lg bg-accentSoft p-3">
        <p className="font-semibold text-accent">현재 고객사 · {assigned}</p>
        <p>이미 고객사가 지정된 출하 건입니다. 추가로 저장하지 않았습니다.</p>
      </div>}
      {error && <p role="alert" className="rounded-lg bg-warnSoft p-3 text-warn">{error}</p>}
      {(state==='ready' || saving) && <fieldset disabled={saving} className="min-w-0 space-y-3">
        <label className="grid gap-1">
          고객사 검색
          <input type="search" className={field} placeholder="고객사명 또는 코드" value={search}
            onChange={event=>{setSearch(event.target.value);setSelection('');}}/>
        </label>
        <label className="grid gap-1">
          납품 고객사
          <select className={field} value={selection} onChange={event=>setSelection(event.target.value)}>
            <option value="">{visible.length?'고객사를 선택하세요':'일치하는 고객사가 없습니다'}</option>
            {visible.map(c=><option key={c.id} value={c.id}>{customerLabel(c)}</option>)}
          </select>
        </label>
        <label className="grid gap-1">
          지정 사유
          <input className={field} required maxLength={250} value={reason}
            onChange={event=>setReason(event.target.value)} placeholder="확인 근거를 입력하세요 (최대 250자)"/>
        </label>
        {chosen && <p className="rounded-lg bg-accentSoft p-3 text-accent">지정할 고객사 · {customerLabel(chosen)}</p>}
      </fieldset>}
      <footer className="flex flex-wrap justify-end gap-2">
        {assigned ? <button className={primary} type="button" onClick={onClose}>확인</button> : <>
          <button className={button} type="button" disabled={saving} onClick={onClose}>취소</button>
          {state==='check' ? <button className={primary} type="button" onClick={()=>checkLatest(n=>n+1)}>현재 고객사 확인</button> :
            <button className={primary} type="submit" disabled={!ready}>{saving?'저장 중…':'고객사 지정 확정'}</button>}
        </>}
      </footer>
    </form>
  </dialog>;
}
