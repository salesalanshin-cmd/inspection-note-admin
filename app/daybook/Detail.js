'use client';

import { useEffect, useState } from 'react';
import { Camera, History, Pencil, Plus, RefreshCw } from 'lucide-react';
import { Reconcile } from './Review';
import { LogisticsEntry, LogisticsSummary } from './Logistics';
import ModalShell from '../../components/ModalShell';
import StopEditor, { ChangeHistory } from './StopEditor';
import { Notice, button, dayLabel, duration, formatValue, labels, primary, productionValue, shotLine, shiftName, time, useDaybook } from './ui';

function Report({ day }) {
  const summary = [
    ['출근', time(day.clockIn, day.date)], ['퇴근', time(day.clockOut, day.date)],
    ['근무시간', duration(day.minutes)], ['비가동/부수작업',day.downtimeIncomplete ? (day.downtimeMinutes ? duration(day.downtimeMinutes)+' · 일부 확인' : '수신 미확인') : duration(day.downtimeMinutes)],['가동률',formatValue(day.utilizationPct,'%')],['비가동/부수작업 비율',formatValue(day.downtimePct,'%')],
  ];
  return <>
    <section aria-label="근무 요약" className="rounded-xl border border-border bg-surface px-4 py-3">
      <p className="mb-3 text-sm font-semibold">
        {day.process} · {shiftName(day.shift)} {day.estimated && <span className="ml-2 text-xs text-muted">출퇴근 추정</span>}
        {!!day.equipment.length && <span className="ml-3 font-normal text-muted">설비 {day.equipment.join(', ')}</span>}
      </p>
      <dl className="grid grid-cols-2 gap-y-3 sm:grid-cols-3">
        {summary.map(([label, value], i) => <div key={label}>
          <dt className="text-xs text-muted">{label}</dt>
          <dd className={'mt-0.5 text-lg font-bold tabular-nums ' + (i === 3 && day.downtimeMinutes ? 'text-danger' : '')}>{value}</dd>
        </div>)}
      </dl>
    </section>
    <section aria-label="일일 지표" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {day.metrics.map(m => <article key={m.key} className="flex flex-col rounded-xl border border-border bg-surface p-3 sm:p-4">
        <h3 className="text-sm font-semibold text-muted">{labels[m.key]}</h3>
        <strong className={'my-1 tabular-nums ' + (m.key==='production' && m.value!=null ? 'text-3xl' : 'text-2xl')}>
          {m.key==='production' ? productionValue(m) : formatValue(m.value, m.unit)}
        </strong>
        {m.segments?.map((s,i)=><p key={i} className="text-sm font-medium tabular-nums">{shotLine(s)}</p>)}
        {m.key==='production' && m.unit==='%' && m.pieces!=null &&
          <p className="mt-0.5 text-xs text-muted">실적 {formatValue(m.pieces,'개')} · 참고</p>}
        {m.rank!=null && <p className="my-1 text-sm font-semibold text-accent">{m.sampleSize}명 중 {m.rank}등</p>}
        {m.processOutputs?.filter(x=>x.process!==day.process).map(x=><p key={x.process} className="text-sm">
          {x.process} {productionValue(x)}
        </p>)}
        <p className="mb-2 flex-1 text-xs text-muted">{m.detail}</p>
        <div className="space-y-0.5 border-t border-border pt-2 text-xs">
          <p>월초부터 평일 출근일 평균 {formatValue(m.average,m.averageUnit||m.unit)}</p>
          <p>평소 중앙값 {formatValue(m.median, m.averageUnit||m.unit)}</p>
          <p className="text-accent">{m.rank!=null?'상위 '+m.percent+'%':m.incomplete||(m.key==='production' && m.value==null)?'비교 제외':m.sampleSize<(m.key==='production'?2:3)?'비교 인원 부족':'순위 없음'}</p>
          {!!m.top3?.length&&<p className="leading-5 text-muted">{m.top3.map(t=>t.rank+'위 '+t.name).join(' · ')}</p>}
        </div>
      </article>)}
    </section>
    <LogisticsSummary stats={day.logistics}/>
    <details className="text-xs leading-relaxed text-muted">
      <summary className="cursor-pointer font-semibold">지표와 비교 기준</summary>
      <div className="mt-2 space-y-1 rounded-lg border border-border bg-surface p-3">
        <p>평소 수치는 지난 4주 같은 요일에 본인이 같은 공정에서 기록한 값의 중앙값입니다. 생산 순위는 당일 실적을 비교합니다. 기간 평균과 나머지 지표의 순위는 월초부터 조회일까지 주말·MES 휴일을 제외한 출근일 중 기록이 있는 날을 기준으로 합니다.</p>
        <p>생산과 불량은 같은 공정 안에서만 비교합니다. 주조는 MES 샷을 금형 톤수별 기준 샷으로 나눠 달성률을 구하고, 금형이나 호기가 바뀌면 구간별 달성률을 합합니다. 주조 외 공정은 같은 품번, 같은 톤수, 같은 공정 순으로 개수를 비교합니다. 나머지 지표는 전 작업자를 비교합니다. 검사노트의 확인된 수량만 합산합니다. 작업일보에 작업자가 비어 있으면 업로더를 기준으로 계산합니다.</p>
        <p>동점은 같은 순위이며 다음 순위는 동점 인원만큼 건너뜁니다. 불량 검출률은 불량 수량을 작업 수량으로 나눈 값입니다. 주조 불량은 설비와 원재료 등의 영향이 있어 참고용으로 표시합니다. 개인 점수에는 반영하지 않습니다.</p>
        <p>AI 일치율은 재판독이 있는 기록만 계산합니다. 자료가 부족한 값은 — 로 표시합니다. 확인된 10분 이상 PLC 구간은 담당자별로 반영합니다. 미지정 구간은 담당자를 확인한 뒤 반영합니다.</p>
      </div>
    </details>
  </>;
}

function StopInfo({ stop, date, show }) {
  return <div className="space-y-2">
    <p className="text-xs font-semibold text-danger">{stop.equipment} · {stop.code} · {stop.synced ? 'MES 반영 완료' : 'MES 반영 대기'}</p>
    {!!stop.memo && <p className="whitespace-pre-wrap text-sm">{stop.memo}</p>}
    {stop.translation && <p className="text-sm text-accent">{stop.translationEdited ? '관리자 정정' : 'AI 해석'} · {stop.translation}</p>}
    {stop.suggestedEnd && <p className="text-xs text-muted">다음 기록 기준 종료 후보 {time(stop.suggestedEnd, date)}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={button} onClick={() => show({ stop })}><Pencil size={14} />{stop.end ? '수정' : '종료·수정'}</button>
      <button className={button} onClick={() => show({ history: stop })}><History size={15} />변경 이력</button>
    </div>
  </div>;
}

function TimelineRow({ event, date, show }) {
  if (event.kind==='logistics' && event.logistics?.rows?.length)
    return <li><LogisticsEntry event={event} date={date}/></li>;
  const { downtime, plc } = event;
  const tone = downtime ? 'border border-red-200 bg-dangerSoft' : plc ? 'border border-dashed border-slate-300 bg-slate-50 text-muted' : 'border border-border bg-surface';
  return <li className={'flex flex-wrap items-start gap-x-3 gap-y-1 rounded-xl p-3 sm:p-3 ' + tone}>
    <time className={'w-full shrink-0 text-sm font-bold tabular-nums sm:w-[8.5rem] ' + (downtime ? 'text-danger' : 'text-muted')}>
      {time(event.at, date)}
      {(event.endAt || downtime || plc) && ' – ' + (event.endAt ? time(event.endAt, date) : '진행 중')}
    </time>
    <div className="min-w-[9rem] flex-1">
      <h4 className={'mb-1 text-sm font-bold ' + (downtime ? 'text-danger' : '')}>{event.title}</h4>
      {event.endAt&&['downtime','plc'].includes(event.kind)&&<div className="my-2">
        <div className="mb-1 h-2 overflow-hidden rounded bg-slate-200"><div className="h-2 rounded bg-rose-500" style={{width:Math.min(100,Math.ceil((Date.parse(event.endAt)-Date.parse(event.at))/600000)/72*100)+'%'}}/></div>
        <small>{duration(Math.round((Date.parse(event.endAt)-Date.parse(event.at))/60000))}</small>
      </div>}
      {event.annotation && <p className="text-sm text-muted">{event.annotation}</p>}
      {downtime ? <StopInfo stop={downtime} date={date} show={show} /> : <>
        <p className="text-sm text-muted">{event.summary}</p>
        {event.ai && <p className={'mt-1 text-xs font-semibold ' + (event.ai.includes('불일치') ? 'text-warn' : 'text-good')}>{event.ai}</p>}
        {plc && <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs">{plc.equipment} · {plc.pending?'담당자 확인 필요':'자동 집계'}</span>
          {(!plc.code || plc.code==='UNASSIGNED') && !plc.pending && <button className={button} onClick={() => show({ plc })}><Plus size={15} />코드 지정</button>}
        </div>}
      </>}
    </div>
    {event.image && <button type="button" aria-label={event.title + ' 사진 확대'}
      className="relative shrink-0 overflow-hidden rounded-lg bg-surface2" onClick={() => show({ photo: event })}>
      <img src={event.image} loading="lazy" referrerPolicy="no-referrer" alt={event.title} className="h-16 w-16 object-cover" />
      <Camera size={16} className="absolute bottom-1 right-1 rounded bg-black/60 p-0.5 text-white" aria-hidden />
    </button>}
  </li>;
}

function EventTimeline({ day, show }) {
  const list = rows => <ol className="space-y-2">{rows.map(event=>
    <TimelineRow key={event.id} event={event} date={day.date} show={show}/>)}</ol>;
  if (!day.events.length) return <p className="rounded-xl border border-border bg-surface py-8 text-center text-sm text-muted">
    이날 저장된 기록이 없습니다.
  </p>;
  if (day.events.some(event=>event.kind==='logistics')) return <>
    <p className="text-xs text-muted">→ 이동 · ▣ 보관 · 물류 이동을 펼치면 LOT별 수량과 MES 반영 상태를 확인할 수 있습니다.</p>
    {list([...day.events].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)))}
  </>;
  return <div className="grid items-start gap-3 sm:grid-cols-[minmax(12rem,2fr)_3fr]">
    {['비가동/부수작업','시각별 활동'].map((label,i)=>{
      const rows=day.events.filter(e=>['downtime','plc'].includes(e.kind)===(i===0));
      return <section key={label} className="min-w-0">
        <h4 className="mb-2 text-sm font-semibold text-muted">{label} · {rows.length}건</h4>
        {list(rows)}
      </section>;
    })}
  </div>;
}

export default function Detail({ selected, onSaved, onClose }) {
  const [revision, setRevision] = useState(0);
  const [overlay, show] = useState(null);
  const [message, setMessage] = useState('');
  const { busy, error, data } = useDaybook({ view: 'day', start: selected.date, name: selected.name }, revision);
  const day = data?.days?.[0];
  useEffect(() => {
    function escape(event) {
      if (event.key !== 'Escape') return;
      if (!overlay) onClose();
      else if (overlay.photo || overlay.history) show(null);
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [overlay, onClose]);

  function refresh(text) {
    setMessage(text);
    show(null);
    setRevision(n => n + 1);
    onSaved();
  }

  return <>
    <ModalShell title={dayLabel(selected) + ' · ' + selected.date} eyebrow="작업자별 일일 기록"
      maxWidthClass="md:max-w-4xl" onClose={onClose}
      footer={<div className="flex flex-wrap items-center justify-between gap-2">
        <button className={button} disabled={busy} onClick={() => { setMessage(''); setRevision(n => n + 1); }}>
          <RefreshCw size={16} />새로고침
        </button>
        <div className="flex gap-2">
          <button className={button} onClick={onClose}>닫기</button>
          {day && !data.readOnly && <button className={primary} onClick={() => show({})}><Plus size={16} />비가동/부수작업 추가</button>}
        </div>
      </div>}>
      <div className="space-y-4 bg-bg p-4 sm:p-5">
        {message && <p className="rounded-lg bg-goodSoft px-3 py-2 text-sm text-good" role="status">{message}</p>}
        <Notice error={error} warnings={data?.warnings} />
        {busy && <p className="p-8 text-center text-muted" role="status">하루 기록을 불러오고 있습니다…</p>}
        {!busy && !error && !day && <p className="p-8 text-center text-muted">조회할 수 있는 작업자 정보가 없습니다.</p>}
        {day && <>
          {day.logisticsOnly ? <LogisticsSummary stats={day.logistics}/> : <>
            <Report day={day} />
            <Reconcile day={day} refresh={refresh} />
          </>}
          <section className="space-y-3">
            <h3 className="font-bold">시간순 기록 <span className="ml-1 text-sm font-medium text-muted">{day.events.length}건</span></h3>
            <EventTimeline day={day} show={show}/>
          </section>
        </>}
      </div>
    </ModalShell>
    {day && overlay && (overlay.photo ?
      <ModalShell title={overlay.photo.title} eyebrow={time(overlay.photo.at, day.date)} zClass="z-[70]" onClose={() => show(null)}>
        <div className="bg-slate-950">
          <img className="mx-auto max-h-[78vh] w-full object-contain" src={overlay.photo.image} referrerPolicy="no-referrer" alt={overlay.photo.title} />
        </div>
        <p className="px-4 py-3 text-sm text-muted">{overlay.photo.summary}</p>
      </ModalShell> : overlay.history ?
        <ChangeHistory day={day} stop={overlay.history} onClose={() => show(null)} /> :
        <StopEditor day={day} data={data} stop={overlay.stop} plc={overlay.plc} onClose={() => show(null)} onReload={refresh} />
    )}
  </>;
}
