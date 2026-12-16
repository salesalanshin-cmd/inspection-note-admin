import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { API, danger, defectLabel, input, primary, secondary } from './shared';

export const catalog = API + '/catalog';
export const sourceLabel = { good: '자주검사', defect: '불량기록', manual: '수동 등록' };
export const resultLabel = { ok: '양품', ng: '불량' };
export const panel = 'rounded-xl border border-border bg-surface shadow-card';
export const label = 'block min-w-0 space-y-1 text-sm font-semibold';
export const control = input + ' block w-full';

export function photoUrl(row, thumbnail = false) {
  const params = new URLSearchParams({ source: row.source_type, id: row.source_id || row.id });
  if (row.source_id) params.set('event', row.id);
  if (thumbnail) params.set('size', 'thumb');
  return catalog + '/image?' + params;
}

const kst = new Intl.DateTimeFormat('sv-SE', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Seoul',
});

export function timestamp(value) {
  const date = new Date(value);
  return !value || Number.isNaN(date.getTime()) ? '—' : kst.format(date);
}

export function queryString(values) {
  return new URLSearchParams(Object.entries(values).filter(([, v]) => v)).toString();
}

export function useCatalog(filters, page, refresh) {
  const [state, setState] = useState(null);
  const query = queryString({ ...filters, page });
  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      try {
        const response = await fetch(catalog + '?' + query, { cache: 'no-store', signal: abort.signal });
        const value = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(value?.rows)) {
          throw new Error(value?.error || '자료를 불러올 수 없습니다. 다시 조회하세요.');
        }
        if (!abort.signal.aborted) setState({ value, query, refresh });
      } catch (err) {
        if (!abort.signal.aborted) {
          setState({ error: err instanceof TypeError ? '서버에 연결할 수 없습니다. 네트워크를 확인하세요.' : err.message, query, refresh });
        }
      }
    }
    load();
    return () => abort.abort();
  }, [query, refresh]);
  return state?.query === query && state.refresh === refresh ? state : {};
}

export function useCatalogSave(onSaved) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  async function save(method, body, message) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const response = await fetch(catalog, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok !== true) {
        setError(result?.error || '저장 여부를 확인할 수 없습니다. 화면을 닫고 새로고침한 후 확인하세요.');
        return;
      }
      onSaved(message);
    } catch {
      setError('응답을 받지 못했습니다. 다시 저장하기 전에 목록을 새로고침해 확인하세요.');
    } finally {
      setSaving(false);
      busy.current = false;
    }
  }
  return { error, setError, saving, save };
}

export function Result({ kind }) {
  return (
    <span className={'inline-flex shrink-0 items-center rounded-md px-2.5 py-1 text-sm font-bold ' +
      (kind === 'ok' ? 'bg-accentSoft text-accent' : 'bg-dangerSoft text-danger')}>
      {resultLabel[kind]}
    </span>
  );
}

export function Change({ event }) {
  if (event.deleted || event.action === 'delete') {
    return <div className="flex items-center gap-2 text-sm font-bold"><Result kind={event.previous_kind} />
      <ArrowRight size={15} aria-label="변경 후" /><span className="text-danger">견본 삭제</span></div>;
  }
  if (event.action === 'crop') {
    return <div className="flex items-center gap-2 text-sm font-bold"><Result kind={event.kind} />사진 영역 변경</div>;
  }
  const changedItem = event.previous_item_id !== event.item_id;
  const changedCode = event.previous_code !== event.defect_code;
  const changedKind = event.previous_kind !== event.kind;
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-1.5 font-semibold">
        {changedKind && <><Result kind={event.previous_kind} /><ArrowRight size={15} aria-label="변경 후" /></>}
        <Result kind={event.kind} />
        {!changedKind && !changedCode && !changedItem && <span>판정 확인</span>}
      </div>
      {changedItem && <p>품번 {event.previous_item_id || '미지정'} → {event.item_id || '미지정'}</p>}
      {changedCode ? <p>불량 코드 {defectLabel(event.previous_code) || '없음'} → {defectLabel(event.defect_code) || '없음'}</p>
        : event.defect_code && <p>{defectLabel(event.defect_code)}</p>}
    </div>
  );
}

export function Pager({ value, page, onPage }) {
  const last = Math.max(1, Math.ceil(value.total / value.pageSize));
  if (last === 1 && page === 1) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 text-sm">
      <button type="button" className={secondary} onClick={() => onPage(page - 1)} disabled={page <= 1}>
        <ChevronLeft size={16} aria-hidden="true" />이전
      </button>
      <span>{page} / {last}</span>
      <button type="button" className={secondary} onClick={() => onPage(page + 1)} disabled={page >= last}>
        다음<ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function RecordDialog({ title, children, action, onSubmit, onClose, saving, error, large = false, disabled = false, destructive = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); if (!saving) onClose(); }}
      className={'w-full max-w-full max-h-none bg-surface p-0 text-text shadow-xl backdrop:bg-slate-900/50 md:rounded-xl ' +
        (large ? 'md:max-w-6xl' : 'md:max-w-lg')}>
      <form onSubmit={onSubmit} className="flex h-[100dvh] flex-col md:h-auto md:max-h-[92dvh]">
        <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
          <h2 className="text-xl font-bold">{title}</h2>
          <button type="button" className="grid size-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-surface2"
            aria-label="닫기" onClick={onClose} disabled={saving}><X size={20} /></button>
        </header>
        <fieldset disabled={saving} className="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {children}
        </fieldset>
        <footer className="mt-auto shrink-0 space-y-2 border-t border-border px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={saving} className={secondary} onClick={onClose}>취소</button>
            <button type="submit" disabled={saving || disabled} className={destructive ? danger : primary}>{saving ? '저장 중…' : action}</button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
