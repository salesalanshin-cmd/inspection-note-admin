'use client';

import { useState } from 'react';
import ModalShell from '../../components/ModalShell';
import { addKstDays, formatKstISODate } from '../../lib/kst';
import { Notice, button, dayLabel, field, primary, time, useDaybook, wall } from './ui';

const asIso = (input, original) => {
  if (!input) return null;
  if (original && wall(original) === input) return original;
  return new Date(input + '+09:00').toISOString();
};

function options(list, code, title) {
  return code && !list.some(v => v.code === code) ? [{ code, title: title || code }, ...list] : list;
}

export function ChangeHistory({ day, stop, onClose }) {
  const { data, busy, error } = useDaybook({ view: 'history', name: day.name, start: day.date, id: stop.id });
  return <ModalShell title="비가동/부수작업 변경 이력" eyebrow={dayLabel(day) + ' · ' + stop.date}
    maxWidthClass="md:max-w-xl" zClass="z-[70]" onClose={onClose}>
    <div className="space-y-3 p-5 text-sm">
      <Notice error={error} />
      {busy ? <p>이력 조회 중…</p> : !error && !data.history?.length && <p>변경 이력이 없습니다.</p>}
      {data?.history?.map(({ version, actor, changedAt, record }) => <article key={version}
        className="space-y-1 rounded-lg border border-border p-3">
        <h3 className="font-bold">{version}차 · {actor} <span className="font-normal text-muted">{wall(changedAt).replace('T', ' ')}</span></h3>
        <p>{record.equipment} · {record.title} ({record.code}) · {time(record.start, day.date)} – {record.end ? time(record.end, day.date) : '진행 중'}</p>
        {record.memo && <p className="whitespace-pre-wrap">{record.memo}</p>}
        {record.translation && <p className="text-accent">{record.translationEdited ? '관리자 정정' : 'AI 해석'} · {record.translation}</p>}
      </article>)}
    </div>
  </ModalShell>;
}

export default function StopEditor({ day, data, stop, plc, onClose, onReload }) {
  const original = stop || plc;
  const machines = options(data.equipment || [], original?.equipment);
  const codes = options(data.codes || [], stop?.code, stop?.title);
  const defaultCode = [data.defaultEquipment, ...day.equipment].find(v => machines.some(m => m.code === v));
  const today = formatKstISODate(new Date());
  const start = original?.start || (today === day.date ? new Date() : day.clockIn);
  const [form, setForm] = useState({
    equipment: original?.equipment || defaultCode || '', code: stop?.code || (plc?.code!=='UNASSIGNED' && plc?.code) || '',
    start: wall(start), end: wall(original?.end), memo: stop?.memo || '',
    translation: stop?.translation || '', actor: '',
  });
  const date = stop?.date || day.date;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recheck, setRecheck] = useState(false);
  const canTranslate = !!stop?.memo && form.memo === stop.memo;
  const bind = key => ({
    value: form[key], onChange: event => setForm({ ...form, [key]: event.target.value }),
  });
  const title = stop ? stop.end ? '비가동/부수작업 수정' : '비가동/부수작업 종료·수정' : plc ? 'PLC 구간 코드 지정' : '비가동/부수작업 추가';
  const available = !!(machines.length && codes.length);
  async function submit(e) {
    e.preventDefault();
    if (busy || recheck || !available || !form.actor.trim()) return;
    const begin = asIso(form.start, original?.start);
    const end = asIso(form.end, original?.end || stop?.suggestedEnd);
    if (!begin || (end && Date.parse(end) <= Date.parse(begin))) {
      setError('종료 시각은 시작 시각보다 늦어야 합니다. 야간 근무는 종료 날짜도 확인해 주세요.');
      return;
    }
    const payload = {
      r1: true, name: day.name, date, start: begin, end, equipment: form.equipment,
      code: form.code, memo: form.memo, actor: form.actor.trim(),
      ...(stop ? { id: stop.id, version: stop.version } : { requestId: crypto.randomUUID(), plcId: plc?.id }),
    };
    if (canTranslate && form.translation !== (stop.translation || '')) payload.translation = form.translation;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/daybook', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok || result.error) {
        setRecheck(response.status >= 500 || response.status === 409);
        setError(result.error || '저장 결과를 다시 조회해 주세요.');
        return;
      }
      if (!result.record) throw new Error();
      onReload('비가동/부수작업 기록을 저장했습니다.');
    } catch {
      setError('저장 결과를 확인할 수 없습니다. 다시 입력하기 전에 최신 기록을 조회해 주세요.');
      setRecheck(true);
    } finally {
      setBusy(false);
    }
  }
  return <ModalShell title={title} eyebrow={dayLabel(day) + ' · ' + date + ' · 한국시간'} maxWidthClass="md:max-w-xl"
    zClass="z-[70]" onClose={() => { if (!busy) onClose(); }}
    footer={<div className="space-y-3">
      <Notice error={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className={button} disabled={busy} onClick={onClose}>취소</button>
        {recheck ? <button type="button" className={primary} onClick={() => onReload('')}>기록 다시 조회</button> :
          <button form="daybook-stop-editor" type="submit" disabled={busy || !available || !form.actor.trim()} className={primary}>
            {busy ? '저장 중…' : stop ? '변경 저장' : form.end ? '비가동/부수작업 등록' : '비가동/부수작업 시작'}
          </button>}
      </div>
    </div>}>
    <form id="daybook-stop-editor" onSubmit={submit}>
      <fieldset disabled={busy || recheck} className="grid min-w-0 gap-4 p-5 text-sm">
        {!available && <Notice error="MES 설비 또는 비가동/부수작업 코드 목록을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요." />}
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1">설비
            <select className={field} required {...bind('equipment')} disabled={!!original}>
              <option value="">설비 선택</option>
              {machines.map(m => <option key={m.code} value={m.code}>{m.code} · {m.title}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1">비가동/부수작업 사유
            <select className={field} required {...bind('code')}>
              <option value="">사유 선택</option>
              {codes.map(c => <option key={c.code} value={c.code}>{c.title} ({c.code})</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1">시작 시각
            <input type="datetime-local" readOnly={!!plc?.automatic || !!stop?.plcId} required className={field} min={date + 'T00:00'}
              max={formatKstISODate(addKstDays(date, 1)) + 'T11:59'} {...bind('start')} />
          </label>
          <label className="grid min-w-0 gap-1">종료 시각
            <input type="datetime-local" readOnly={!!plc?.automatic || !!stop?.plcId} className={field} required={!!stop?.end} {...bind('end')} />
          </label>
        </div>
        {!stop?.end && !plc?.automatic && !stop?.plcId && <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>종료 시각을 비우면 진행 중으로 저장합니다.</span>
          {stop?.suggestedEnd && <button type="button" className={button}
            onClick={() => setForm({ ...form, end: wall(stop.suggestedEnd) })}>다음 기록 {time(stop.suggestedEnd, date)} 적용</button>}
          <button type="button" className={button} onClick={() => setForm({ ...form, end: wall(new Date()) })}>현재 시각으로 종료</button>
        </div>}
        <label className="grid gap-1">메모 원문
          <textarea className={field} maxLength={500} rows={2} {...bind('memo')} />
        </label>
        {canTranslate ? <label className="grid gap-1">한국어 해석 정정
          <textarea className={field} rows={2} maxLength={500} {...bind('translation')} />
        </label> : form.memo && <p className="text-xs text-muted">메모를 저장하면 한국어 해석을 요청합니다. 해석이 없을 때도 원문은 보존됩니다.</p>}
        <label className="grid gap-1">처리자 이름
          <input required className={field} maxLength={80} placeholder="변경 이력에 남길 관리자 이름" {...bind('actor')} />
        </label>
      </fieldset>
    </form>
  </ModalShell>;
}
