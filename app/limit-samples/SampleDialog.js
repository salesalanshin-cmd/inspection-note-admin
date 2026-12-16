import { useEffect, useRef, useState } from 'react';
import { Archive, ArchiveRestore, ArrowRightLeft, Pencil, X } from 'lucide-react';
import ImageZoom from '../../components/ImageZoom';
import {
  API, AiNotice, DefectOptions, KINDS, KindBadge, PROCESSES, Photo,
  createdDate, danger, defectLabel, imageUrl, input, primary, secondary,
} from './shared';

const field = 'block min-w-0 space-y-1 text-sm font-semibold';
const control = input + ' block w-full';
const fileTypes = ['image/jpeg', 'image/png', 'image/webp'];

function Detail({ sample, replacement }) {
  const facts = [
    ['품번', sample.item_id],
    ['품명', sample.product_name],
    ['공정', sample.process],
    ['불량 코드', defectLabel(sample.defect_code)],
    ['개정 번호', sample.revision],
    ['등록일', createdDate(sample.created_at)],
    ['판정 기준 및 메모', sample.note],
  ];
  // ImageZoom treats relative paths as storage keys. This is an authenticated same-origin URL.
  const url = new URL(imageUrl(sample.id), window.location.origin).href;
  return (
    <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="h-[42dvh] overflow-hidden rounded-xl bg-surface2 md:h-[60vh]">
        <ImageZoom url={url} alt={sample.item_id + ' ' + KINDS[sample.kind]} enableScaleControls />
      </div>
      <div className="min-w-0">
        <p className="mb-3 flex items-center gap-3">
          <KindBadge kind={sample.kind} />
          <span className="text-sm text-muted">{sample.active ? '사용 중' : '보관됨'}</span>
        </p>
        {replacement && (
          <p className="rounded-xl bg-surface2 p-3 text-sm text-muted">
            개정 {replacement.revision} 견본으로 교체되어 다시 사용할 수 없습니다.
          </p>
        )}
        <dl className="divide-y divide-border text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="py-2">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="whitespace-pre-wrap font-semibold">{value || '—'}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function SampleFields({ sample, file, invalidFile, onFile }) {
  const [preview, setPreview] = useState('');
  const fileInput = useRef(null);
  useEffect(() => {
    const url = file ? URL.createObjectURL(file) : '';
    setPreview(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [file]);
  const src = preview || (sample && imageUrl(sample.id));

  return (
    <div className="space-y-4">
      {sample && (
        <p className="rounded-xl bg-warnSoft p-3 text-sm text-warn">
          저장하면 개정 {sample.revision} 견본은 보관되고 새 개정본이 즉시 사용됩니다. 새 사진을 선택하지 않으면 기존 사진을 유지합니다.
        </p>
      )}
      <div className="grid min-w-0 items-start gap-5 md:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <div className="relative grid h-48 place-items-center overflow-hidden rounded-xl border border-dashed border-border bg-surface2 md:h-72">
            {src ? <Photo key={src} src={src} alt="견본 사진 미리보기" /> : <p className="text-sm text-muted">사진 미리보기</p>}
          </div>
          <label className={field}>
            <span>{sample ? '사진 교체 (선택)' : '견본 사진'}</span>
            <input ref={fileInput} type="file" accept={fileTypes.join(',')} aria-describedby="photo-hint"
              className="block min-h-11 w-full text-sm font-normal text-muted file:mr-2 file:min-h-11 file:rounded-xl file:border-0 file:bg-accentSoft file:px-3 file:font-semibold file:text-accent"
              onChange={(e) => { if (!onFile(e.target.files?.[0])) e.target.value = ''; }} />
          </label>
          <p id="photo-hint" className="text-xs text-muted">JPEG, PNG, WebP 한 장 · 최대 4MB</p>
          {sample && (file || invalidFile) && (
            <button type="button" className={secondary} onClick={() => {
              fileInput.current.value = '';
              onFile(null);
            }}>기존 사진 유지</button>
          )}
        </div>
        <div className="grid min-w-0 gap-3">
          <label className={field}>
            <span>품번</span>
            <input name="item_id" className={control + (sample ? ' bg-surface2' : '')} required maxLength={80}
              defaultValue={sample?.item_id} readOnly={!!sample} placeholder="MES 품번 입력" />
          </label>
          <label className={field}>
            <span>품명 (선택)</span>
            <input name="product_name" className={control} defaultValue={sample?.product_name} maxLength={120} />
          </label>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="mb-1 text-sm font-semibold">한도 구분</legend>
            {Object.entries(KINDS).map(([kind, label]) => (
              <label key={kind} className={'flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-bold ' +
                (kind === 'ok' ? 'bg-accentSoft text-accent accent-accent' : 'bg-dangerSoft text-danger accent-danger')}>
                <input type="radio" name="kind" value={kind} required defaultChecked={sample?.kind === kind}
                  disabled={!!sample && sample.kind !== kind} />
                {label}
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <label className={field}>
              <span>공정</span>
              <select name="process" className={control} defaultValue={sample?.process || '없음'}>
                {PROCESSES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label className={field}>
              <span>{sample ? '새 개정 번호' : '개정 번호'}</span>
              <input name="revision" className={control} required maxLength={40} placeholder="예) 01" />
            </label>
          </div>
          <label className={field}>
            <span>불량 코드 (선택)</span>
            <select name="defect_code" className={control} defaultValue={sample?.defect_code || ''}>
              <option value="">미지정</option>
              <DefectOptions />
            </select>
          </label>
          <label className={field}>
            <span>판정 기준 및 메모 (선택)</span>
            <textarea name="note" className={control} rows={3} maxLength={500} defaultValue={sample?.note}
              placeholder="검사 위치와 판정 조건을 입력하세요." />
          </label>
        </div>
      </div>
      <AiNotice />
    </div>
  );
}

function MappingFields({ row, samples, unlink }) {
  const items = new Map();
  for (const s of samples) {
    if (s.active && !items.has(s.item_id)) items.set(s.item_id, s.product_name);
  }
  return (
    <div className="space-y-4">
      <div className="space-y-1 rounded-xl bg-surface2 p-4">
        <p className="text-xs text-muted">과거 품명 {row.count != null && '· ' + row.count.toLocaleString() + '건'}</p>
        <p className="font-bold">{row.product_name}</p>
        {row.item_id && <p className="text-sm">현재 품번 {row.item_id}</p>}
      </div>
      {unlink ? (
        <p>이 품명의 연결을 해제할까요? 품번이 없는 기록은 이 연결을 통한 견본 조회 대상에서 제외됩니다.</p>
      ) : (
        <>
          <label className={field}>
            <span>연결할 품번</span>
            <input name="item_id" className={control} list="sample-items" maxLength={80} required
              defaultValue={row.item_id} placeholder="MES 품번을 입력하거나 선택하세요." />
            <datalist id="sample-items">
              {[...items].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </datalist>
          </label>
          <p className="text-sm text-muted">
            품번이 없고 위 품명과 일치하는 모든 기록에 적용됩니다. 같은 품명에 여러 품번이 쓰인 경우에는 연결을 보류하세요.
          </p>
          <AiNotice />
        </>
      )}
    </div>
  );
}

export default function SampleDialog({ mode: initialMode, sample, row, samples, onClose, onSaved, onReview }) {
  const [mode, setMode] = useState(initialMode);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState(null);
  const [invalidFile, setInvalidFile] = useState(false);
  const ref = useRef(null);
  const submitting = useRef(false);
  const archive = sample?.active;
  const replacement = sample && samples.find((s) => s.replaces_id === sample.id);
  const [title, action] = {
    detail: ['한도견본 상세'],
    edit: sample ? ['새 개정본 등록', '개정본 등록'] : ['한도견본 등록', '등록'],
    toggle: archive ? ['견본 보관', '보관'] : ['견본 다시 사용', '다시 사용'],
    mapping: ['과거 품명 연결', '연결 저장'],
    unlink: ['품번 연결 해제', '연결 해제'],
  }[mode];

  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  function change(next) {
    if (submitting.current) return;
    setError('');
    setFile(null);
    setInvalidFile(false);
    setMode(next);
  }

  function back() {
    if (submitting.current) return;
    if (mode === initialMode) onClose();
    else change(initialMode);
  }

  function chooseFile(next) {
    setError('');
    setFile(null);
    setInvalidFile(false);
    if (!next) return false;
    if (!fileTypes.includes(next.type) || !next.size || next.size > 4 * 1024 * 1024) {
      setInvalidFile(true);
      setError('4MB 이하의 JPEG, PNG 또는 WebP 사진을 선택하세요.');
      return false;
    }
    setFile(next);
    return true;
  }

  async function submit(event) {
    event.preventDefault();
    if (!action || submitting.current || invalidFile) return;
    const form = new FormData(event.currentTarget);
    const itemId = form.get('item_id')?.trim();
    let request;
    let message;
    if (mode === 'edit') {
      if (!itemId || !form.get('revision').trim()) return setError('품번과 개정 번호를 입력하세요.');
      if (!sample && !file) return setError('견본 사진을 선택하세요.');
      for (const [key, value] of form) form.set(key, value.trim());
      if (file) form.set('file', file);
      if (sample) form.set('replaces_id', sample.id);
      request = { method: 'POST', body: form };
      message = sample ? '새 개정본을 등록하고 이전 견본을 보관했습니다.' : '견본을 등록했습니다.';
    } else {
      const toggle = mode === 'toggle';
      const unlink = mode === 'unlink';
      if (mode === 'mapping' && !itemId) return setError('연결할 품번을 입력하세요.');
      request = {
        method: toggle ? 'PATCH' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toggle
          ? { id: sample.id, active: !sample.active }
          : { product_name: row.product_name, item_id: unlink ? '' : itemId }),
      };
      message = toggle ? (archive ? '견본을 보관했습니다.' : '견본을 다시 사용합니다.')
        : (unlink ? '품번 연결을 해제했습니다.' : '품번 연결을 저장했습니다.');
    }

    submitting.current = true;
    setSaving(true);
    setError('');
    try {
      const res = await fetch(API, request);
      const result = await res.json().catch(() => null);
      if (!res.ok || result?.ok !== true) {
        setError(result?.error || '저장 여부를 확인할 수 없습니다. 목록을 새로고침해 확인하세요.');
        return;
      }
      onSaved(message, mode === 'edit' ? itemId : null);
    } catch {
      setError('서버 응답을 받지 못했습니다. 다시 저장하기 전에 목록을 새로고침해 확인하세요.');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <dialog ref={ref} aria-labelledby="sample-title" onCancel={(event) => { event.preventDefault(); back(); }}
      className={'w-full max-w-full max-h-none bg-surface p-0 text-text shadow-xl backdrop:bg-slate-900/50 md:rounded-xl ' +
        (mode === 'detail' ? 'md:max-w-5xl' : mode === 'edit' ? 'md:max-w-3xl' : 'md:max-w-lg')}>
      <form onSubmit={submit} className="flex h-[100dvh] flex-col md:h-auto md:max-h-[92dvh]">
        <header className="flex items-center justify-between gap-2 border-b border-border px-5 py-2">
          <h2 className="text-xl font-bold" id="sample-title">{title}</h2>
          <button type="button" disabled={saving} onClick={onClose} aria-label="닫기"
            className="flex h-11 w-11 items-center justify-center rounded-xl text-muted hover:bg-surface2">
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <fieldset key={mode} disabled={saving} className="min-h-0 min-w-0 overflow-y-auto overscroll-contain p-5">
          {mode === 'detail' && <Detail sample={sample} replacement={replacement} />}
          {mode === 'edit' && <SampleFields sample={sample} file={file} invalidFile={invalidFile} onFile={chooseFile} />}
          {mode === 'toggle' && (
            <div className="space-y-3">
              <p className="font-semibold">{sample.item_id} · {KINDS[sample.kind]} · 개정 {sample.revision}</p>
              {archive ? <p>이 견본을 보관하고 불량 진단에서 제외할까요?</p> : (
                <>
                  <p>이 견본을 다시 사용할까요? 같은 품번의 다른 사용 중인 견본은 그대로 유지됩니다.</p>
                  <AiNotice />
                </>
              )}
            </div>
          )}
          {row && <MappingFields row={row} samples={samples} unlink={mode === 'unlink'} />}
        </fieldset>
        <footer key={'actions-' + mode} className="mt-auto shrink-0 space-y-3 border-t border-border px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {mode === 'detail' ? (
              <>
                {replacement ? <button type="button" className={secondary} onClick={onClose}>닫기</button> : (
                  <button type="button" className={secondary} onClick={() => change('toggle')}>
                    {archive ? <Archive size={17} /> : <ArchiveRestore size={17} />}
                    {archive ? '보관' : '다시 사용'}
                  </button>
                )}
                {archive && <button type="button" className={secondary} onClick={() => onReview(sample)}>
                  <ArrowRightLeft size={17} />판정 확인·변경
                </button>}
                {archive && <button type="button" className={primary} onClick={() => change('edit')}>
                  <Pencil size={17} />개정본 등록
                </button>}
              </>
            ) : (
              <>
                {mode === 'mapping' && row.item_id && (
                  <button type="button" className="mr-auto min-h-11 text-sm font-semibold text-danger" disabled={saving}
                    onClick={() => change('unlink')}>연결 해제</button>
                )}
                <button type="button" className={secondary} disabled={saving} onClick={back}>취소</button>
                <button type="submit" disabled={saving || invalidFile}
                  className={mode === 'unlink' || (mode === 'toggle' && archive) ? danger : primary}>
                  {saving ? '저장 중…' : action}
                </button>
              </>
            )}
          </div>
        </footer>
      </form>
    </dialog>
  );
}
