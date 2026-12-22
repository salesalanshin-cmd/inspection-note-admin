'use client';

import { useRef, useState } from 'react';
import { conditionAction, conditionUnits, correctionError } from '../lib/inspection/conditionCorrection';
import { saveConditionReading } from '../lib/inspection/clientApi';

const field = 'w-full min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-base text-text focus:border-accent';

export default function ConditionReadingForm({ photo, actorRef, saving, disabled, onBusy, onSaved, onRefresh }) {
  const { reading, header } = photo;
  const action = conditionAction(header, reading);
  const [value, setValue] = useState(reading?.value ?? '');
  const [unit, setUnit] = useState(reading?.unit ?? '');
  const [actor, setActor] = useState(actorRef.current);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(false);
  const lock = useRef(false);
  if (!action) return null;

  async function submit(event) {
    event.preventDefault();
    if (lock.current || disabled || reload) return;
    const draft = { value, unit, actor, expectedVersion: reading?.version ?? 0 };
    const problem = correctionError(draft);
    if (problem) { setError(problem); return; }
    lock.current = true;
    onBusy(true);
    setError('');
    try {
      const result = await saveConditionReading(photo.id, draft);
      actorRef.current = actor.trim();
      onSaved(result);
    } catch (err) {
      const uncertain = !err.status || err.status >= 500 || err.status === 200;
      setReload(uncertain || [404, 409].includes(err.status));
      setError(uncertain ? '저장 결과를 확인하지 못했습니다. 다시 조회하여 변경 이력을 확인하세요.' : err.message);
    } finally {
      lock.current = false;
      onBusy(false);
    }
  }

  return <form onSubmit={submit} onChange={() => setError('')} className="space-y-2 rounded-xl border border-border p-3">
    <h3 className="font-bold">생산조건 {action}</h3>
    <fieldset disabled={disabled || saving || reload} className="min-w-0 space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="grid min-w-0 gap-1 font-medium">수치
          <input className={field + ' tabular-nums'} required type="text" inputMode="decimal" maxLength={32}
            autoComplete="off" placeholder="예) 0.18" value={value} onChange={e => setValue(e.target.value)} />
        </label>
        <label className="grid min-w-0 gap-1 font-medium">단위
          <input className={field} required type="text" maxLength={24} autoComplete="off" autoCapitalize="none"
            placeholder="사진의 단위" value={unit} onChange={e => setUnit(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-1 empty:hidden">
        {conditionUnits(photo).map(option => <button key={option} type="button" aria-pressed={option === unit}
          onClick={() => { setError(''); setUnit(option); }} className={'rounded-lg border px-3 py-1.5 text-sm ' +
            (option === unit ? 'border-accent bg-accentSoft text-accent' : 'border-border hover:bg-surface2')}>{option}</button>)}
      </div>
      <label className="grid gap-1 font-medium">수정자 이름
        <input className={field} required autoComplete="off" maxLength={80} placeholder="이력에 남길 이름"
          value={actor} onChange={e => setActor(e.target.value)} />
      </label>
      <button type="submit" className="w-full rounded-lg bg-accent px-3 py-2.5 font-semibold text-white disabled:opacity-50">
        {saving ? '저장 중…' : '저장'}
      </button>
    </fieldset>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {reload && <button type="button" className="py-1 font-semibold text-accent underline" onClick={onRefresh}>최신 값과 이력 다시 조회</button>}
  </form>;
}
