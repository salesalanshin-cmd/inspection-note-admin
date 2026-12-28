'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { notifyAction } from '../lib/actionFeedback';
import { WORKER_LANGS, WORKER_ROLES, normalizeWorkerLang } from '../lib/constants';
import { buildNewWorkerRow, buildRestorePatch, classifyWorkerImport, workerAddWarnings, workerShiftChoices } from '../lib/workerBulk';
import WorkerEquipmentAccessFields from './WorkerEquipmentAccessFields';

const input = 'mt-1.5 block min-h-10 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20';
const label = 'block min-w-0 text-xs font-medium text-muted';

export default function WorkerRegistrationModal({ initialName, directory, options, onSave, onClose }) {
  const dialog = useRef(null);
  const nameInput = useRef(null);
  const [form, setForm] = useState({
    name: initialName || '', displayName: '', phone: '', nationality: '', shift: '',
    process: '', organization: '', lang: '', role: 'inspector', note: '', equipmentAccess: {},
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const name = form.name.trim();
  const [match] = useMemo(() => classifyWorkerImport([{ name }], directory), [name, directory]);
  const restoring = match.status === 'restore';
  const existing = match.existing;
  // Switching to a previously hidden account should show its own saved preference.
  const account = existing?.worker_name ?? null;
  const forceKorean = form.korean?.account === account ? form.korean.checked : existing?.force_korean === true;
  const disabled = !name || name.length > 100 || match.status === 'duplicate' || saving;
  const warnings = name ? workerAddWarnings({
    nationality: form.nationality.trim() || existing?.nationality,
    shift: form.shift || existing?.default_shift,
  }) : [];

  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    nameInput.current.focus();
    return () => modal.close();
  }, []);

  function change(key, value) {
    setForm(previous => ({ ...previous, [key]: value }));
    setError('');
  }

  function textField(key, title, choices) {
    const list = choices ? 'register-' + key : undefined;
    return (
      <div className="min-w-0">
        <label className={label}>
          {title}
          <input type={key === 'phone' ? 'tel' : 'text'} className={input}
            value={form[key]} onChange={event => change(key, event.target.value)}
            list={list} placeholder={choices ? '선택 또는 직접 입력' : undefined} />
        </label>
        {choices && <datalist id={list}>{choices.map(item => <option key={item} value={item} />)}</datalist>}
      </div>
    );
  }

  async function submit(event) {
    event.preventDefault();
    if (disabled || (restoring && !window.confirm(existing.worker_name + ' · ' + match.message))) return;
    setSaving(true);
    setError('');
    try {
      if (restoring) {
        const patch = buildRestorePatch(form);
        if (forceKorean !== (existing.force_korean === true)) patch.force_korean = forceKorean;
        await onSave(existing.worker_name, existing, patch);
      } else {
        const { worker_name, company_id, ...patch } = buildNewWorkerRow(form);
        await onSave(worker_name, null, { ...patch, phone_number: form.phone.trim(), force_korean: forceKorean });
      }
      onClose();
      notifyAction(restoring ? '작업자를 복원했습니다.' : '작업자를 등록했습니다.');
    } catch (err) {
      setError(err?.message || '작업자 정보를 저장하지 못했습니다.');
      setSaving(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="register-title"
      onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
      onClick={event => { if (!saving && event.target === event.currentTarget) onClose(); }}
      className="m-auto max-h-none w-full max-w-full overflow-hidden bg-surface p-0 text-text shadow-xl backdrop:bg-slate-900/50 md:max-w-2xl md:rounded-xl">
      <form onSubmit={submit} autoComplete="off" className="flex h-[100dvh] flex-col md:h-auto md:max-h-[92dvh]">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3">
          <h2 id="register-title" className="text-xl font-bold">작업자 신규 등록</h2>
          <button type="button" aria-label="닫기" onClick={onClose} disabled={saving}
            className="grid size-10 place-items-center rounded-lg text-muted hover:bg-surface2"><X size={20} /></button>
        </header>
        <fieldset disabled={saving} className="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>
              이름 <span className="text-accent">(필수)</span>
              <input ref={nameInput} id="worker-add-name" required maxLength={100} className={input}
                value={form.name} placeholder="홍길동" onChange={event => change('name', event.target.value)} />
            </label>
            {!restoring && textField('displayName', '표시 이름')}
            {restoring && (
              <p className="self-end rounded-lg bg-accentSoft px-3 py-2 text-xs text-accent">
                {existing.worker_name} 님을 복원합니다. 비워 둔 항목은 기존 값을 유지합니다.
              </p>
            )}
            {textField('nationality', '국적', options.nationalityChoices)}
            <label className={label}>
              사용 언어
              <select className={input} value={form.lang || normalizeWorkerLang(existing?.lang)}
                onChange={event => change('lang', event.target.value)}>
                {WORKER_LANGS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            <div className="col-span-full rounded-lg bg-surface2 px-3 py-2">
              <label className="flex min-h-8 items-center gap-2 text-sm font-semibold">
                <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent" aria-describedby="register-korean-help"
                  checked={forceKorean} disabled={match.status === 'duplicate'}
                  onChange={event => change('korean', { account, checked: event.target.checked })} />
                국적과 관계없이 한글 표시
              </label>
              <p id="register-korean-help" className="pl-7 text-xs leading-relaxed text-muted">
                이 계정으로 로그인하면 작업자를 바꿔도 앱이 한글로 표시됩니다. 해제하면 기존 언어 설정을 따릅니다.
              </p>
            </div>
            {textField('organization', '조직', options.organizationChoices)}
            {textField('process', '공정', options.processChoices)}
            <label className={label}>
              기본 교대
              <select className={input} value={form.shift} onChange={event => change('shift', event.target.value)}>
                <option value="">{restoring ? '기존 설정 유지' : '미지정'}</option>
                {workerShiftChoices().map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>
            {!restoring && <>
              <label className={label}>
                역할
                <select className={input} value={form.role} onChange={event => change('role', event.target.value)}>
                  {WORKER_ROLES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              {textField('phone', '연락처')}
              {textField('note', '메모')}
            </>}
            <WorkerEquipmentAccessFields value={{ ...existing, ...form.equipmentAccess }} equipment={options.equipmentList}
              disabled={saving || !!options.equipmentError} onChange={patch => change('equipmentAccess', { ...form.equipmentAccess, ...patch })} />
            {match.status !== 'duplicate' && warnings.map(message =>
              <p key={message} className="col-span-full rounded-lg bg-warnSoft px-3 py-2 text-xs text-warn">{message}</p>
            )}
          </div>
        </fieldset>
        <footer className="mt-auto shrink-0 space-y-2 border-t border-border px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {match.status === 'duplicate' && <p role="alert" className="text-sm text-danger">{match.message}</p>}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={saving} onClick={onClose}
              className="min-h-10 rounded-lg border border-border px-4 text-sm text-muted hover:bg-surface2 disabled:opacity-50">취소</button>
            <button type="submit" disabled={disabled}
              className="min-h-10 rounded-lg bg-accent px-5 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50">
              {saving ? '저장 중…' : restoring ? '복원' : '등록'}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
