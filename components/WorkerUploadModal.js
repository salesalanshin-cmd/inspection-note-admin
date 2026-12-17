'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, X } from 'lucide-react';
import { workerLangLabel, workerRoleLabel } from '../lib/constants';
import { buildRestorePatch, classifyWorkerImport, parseWorkerPaste, shiftLabel } from '../lib/workerBulk';
import { planWorkerUpload } from '../lib/workerChanges';
import { makeWorkerTemplate, parseWorkerWorkbook, WORKER_EXCEL_LABELS, WORKER_EXCEL_MAX_BYTES } from '../lib/workerExcel';
import { notifyAction } from '../lib/actionFeedback';

export function downloadWorkerFile(bytes, filename) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const states = {
  new: ['신규', 'text-good bg-goodSoft'], update: ['수정', 'text-accent bg-accentSoft'],
  restore: ['복원', 'text-warn bg-warnSoft'], unchanged: ['유지', 'text-muted bg-surface2'],
  error: ['오류', 'text-danger bg-dangerSoft'],
};
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-surface2 disabled:opacity-50';

function describe(key, value, options) {
  if (value == null || value === '') return '미지정';
  if (key === 'role') return workerRoleLabel(value);
  if (key === 'lang') return workerLangLabel(value);
  if (key === 'default_shift') return shiftLabel(value);
  if (key === 'default_equipment_id') return options.equipmentList.find(eq => eq.id === value)?.name || '목록 외 설비';
  if (typeof value === 'boolean') return value ? 'O' : 'X';
  return value;
}

function details(row, options) {
  if (row.message) return row.message;
  return Object.entries(row.patch).filter(([key]) => key !== 'removed').map(([key, value]) => {
    const before = row.existing ? describe(key, row.existing[key], options) + ' → ' : '';
    return WORKER_EXCEL_LABELS[key] + ' ' + before + describe(key, value, options);
  }).join(' · ') || (row.status === 'restore' ? '기존 설정으로 복원' : '기본 설정으로 등록');
}

// Keep the previous clipboard workflow for new entries and explicit restores.
function planPaste(text, directory) {
  return classifyWorkerImport(parseWorkerPaste(text), directory).map((row, index) => {
    const { removed, ...patch } = buildRestorePatch(row);
    const item = { name: row.name, rowNumber: index + 1, existing: row.existing, patch };
    if (row.name.length > 100) return { ...item, status: 'error', message: '이름은 100자 이내로 입력하세요.' };
    if (row.status === 'restore') return { ...item, name: row.existing.worker_name, status: 'restore', patch: { ...patch, removed } };
    if (row.status === 'duplicate') return { ...item, status: 'unchanged', message: row.message };
    return { ...item, status: row.status, message: row.message };
  });
}

export default function WorkerUploadModal({ directory, options, onSave, onClose }) {
  const ref = useRef(null);
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState('');
  const [filename, setFilename] = useState('');
  const [parsed, setParsed] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState(0);
  const rows = useMemo(() => paste ? planPaste(text, directory) : planWorkerUpload(parsed, directory, options.reportNames),
    [paste, text, parsed, directory, options.reportNames]);
  const actionable = rows.filter(row => ['new', 'update', 'restore'].includes(row.status));
  const invalid = rows.some(row => row.status === 'error');
  const summary = Object.entries(states).map(([status, [label]]) => {
    const count = rows.filter(row => row.status === status).length;
    return count ? label + ' ' + count + '명' : '';
  }).filter(Boolean).join(' · ');
  const canApply = !busy && actionable.length > 0 && (!invalid || paste);

  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  async function template() {
    setBusy('template');
    setError('');
    try {
      downloadWorkerFile(await makeWorkerTemplate(options), '작업자_업로드_양식.xlsx');
    } catch {
      setError('양식을 만들지 못했습니다. 잠시 후 다시 시도하세요.');
    } finally { setBusy(''); }
  }

  async function read(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    setFilename(file.name);
    setBusy('read');
    setParsed([]);
    setError('');
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > WORKER_EXCEL_MAX_BYTES) throw new Error('5MB 이하의 .xlsx 파일을 선택하세요.');
      const data = await parseWorkerWorkbook(await file.arrayBuffer(), options);
      if (!data.length) throw new Error('등록할 작업자가 없습니다. 예시 행은 제외됩니다.');
      setParsed(data);
    } catch (err) { setError(err.message); }
    finally { setBusy(''); }
  }

  async function apply() {
    if (!canApply) return;
    if (paste && !window.confirm(summary + '\n신규·복원할 작업자만 등록합니다. 계속할까요?')) return;
    setError('');
    setBusy('save');
    try {
      const { saved, failed, error: failure } = await onSave(actionable, setProgress);
      setResult({ saved, failed, failure, total: actionable.length });
      if (!failed) notifyAction('작업자 ' + saved.length + '명의 정보를 저장했습니다.');
    } catch (err) { setError(err.message); }
    finally { setBusy(''); }
  }

  function close() { if (!busy) onClose(); }
  return (
    <dialog ref={ref} aria-labelledby="upload-title" onCancel={e => { e.preventDefault(); close(); }}
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      className="m-auto max-h-none w-full max-w-full overflow-hidden bg-surface p-0 text-text shadow-xl backdrop:bg-slate-900/50 md:max-w-3xl md:rounded-xl">
      <div className="flex max-h-[94dvh] flex-col">
        <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
          <h2 id="upload-title" className="text-xl font-bold">{paste ? '작업자 일괄 등록' : '엑셀 업로드'}</h2>
          <button type="button" aria-label="닫기" disabled={!!busy} onClick={close} className="rounded-lg p-2 hover:bg-surface2"><X size={20} /></button>
        </header>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-5 text-sm">
          {result ? <div role="status" className="space-y-2">
            <p className="font-semibold">{result.total}명 중 {result.saved.length}명 저장 완료</p>
            {result.failed && <div role="alert" className="space-y-2 rounded-lg bg-dangerSoft p-3 text-danger">
              <p>{result.failed.rowNumber}행 {result.failed.name}에서 중단했습니다. {result.failure}</p>
              <p>이후 행은 처리하지 않았습니다. 목록을 새로고침해 저장 여부를 확인한 후 미반영 행만 다시 올려 주세요.</p>
            </div>}
          </div> : <>
            <div className="flex gap-4 border-b border-border">
              {['엑셀 파일', '붙여넣기'].map((tab, index) => <button key={tab} disabled={!!busy}
                aria-pressed={paste === !!index} onClick={() => { setPaste(!!index); setError(''); }}
                className={'border-b-2 px-1 pb-2 font-medium ' + (paste === !!index ? 'border-accent text-accent' : 'border-transparent text-muted')}>
                {tab}
              </button>)}
            </div>
            {paste ? <>
              <p>한 줄에 이름, 국적, 근무조, 공정, 조직 순으로 입력하세요. 탭이나 쉼표로 구분하며 이름만 입력해도 됩니다.</p>
              <textarea aria-label="작업자 붙여넣기" rows={4} value={text} onChange={e => setText(e.target.value)} disabled={!!busy}
                placeholder="홍길동,한국,주간,주조,1공장" className="w-full rounded-lg border border-border p-3" />
            </> : <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-accentSoft p-4">
                <div><p className="font-semibold">1. 양식에 작업자 정보 입력</p>
                  <p className="mt-1 text-xs text-muted">노란색 예시 아래 4행부터 입력하세요. 하늘색 칸은 목록에서 선택하고 흰색 칸은 직접 입력합니다. 국적·조직은 새 값도 입력할 수 있습니다.</p></div>
                <button type="button" onClick={template} disabled={!!busy} className={button + ' bg-surface text-accent'}>
                  <Download size={16} />양식 다운로드
                </button>
              </div>
              <div className="space-y-2">
                <p className="font-semibold">2. 작성한 파일 선택</p>
                <p className="text-xs text-muted">원본 이름이 같으면 채운 칸만 수정하고, 새 이름은 등록합니다. 빈칸은 기존 값을 유지합니다.</p>
                <div className="flex flex-wrap items-center gap-3">
                  <label className={button + ' relative cursor-pointer overflow-hidden focus-within:ring-2 focus-within:ring-accent'}>
                    <FileSpreadsheet size={17} />파일 선택
                    <input type="file" className="absolute inset-0 cursor-pointer opacity-0" accept=".xlsx"
                      aria-label="작업자 엑셀 파일" disabled={!!busy} onChange={read} />
                  </label>
                  <span className="break-all text-xs text-muted">{filename || '.xlsx · 최대 5MB · 1,000명'}</span>
                </div>
              </div>
            </>}
            {busy === 'read' && <p role="status">파일을 확인하고 있습니다…</p>}
            {!!rows.length && <div className="space-y-2">
              <h3 className="font-semibold">{paste ? '등록 미리보기' : '3. 반영 내용 확인'}</h3>
              <p role="status">{summary}</p>
              <div className="max-h-[34vh] overflow-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-surface2 text-muted">
                    <tr>{['행', '작업자명', '처리', '변경 내용 및 확인 사항'].map(h => <th key={h} className="whitespace-nowrap p-2">{h}</th>)}</tr>
                  </thead>
                  <tbody>{rows.map(row => <tr key={row.rowNumber} className="border-t border-border align-top">
                    <td className="p-2 text-muted">{row.rowNumber}</td><td className="p-2 font-medium">{row.name || '—'}</td>
                    <td className="p-2"><span className={'whitespace-nowrap rounded px-1.5 py-1 ' + states[row.status][1]}>{states[row.status][0]}</span></td>
                    <td className="p-2">{details(row, options)}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              {invalid && <p role="alert" className="text-danger">{paste ? '오류와 중복은 건너뜁니다.' : '오류가 있는 행을 수정한 후 파일을 다시 선택하세요.'}</p>}
            </div>}
          </>}
          {error && <p role="alert" className="rounded-lg bg-dangerSoft p-3 text-danger">{error}</p>}
        </div>
        <footer className="flex shrink-0 justify-end gap-2 border-t border-border px-5 py-4">
          <button type="button" className={button} onClick={close} disabled={!!busy}>{result ? '확인' : '취소'}</button>
          {!result && <button type="button" className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            disabled={!canApply} onClick={apply}>{busy === 'save' ? progress + ' / ' + actionable.length + '명 저장 중…' : actionable.length + '명 반영'}</button>}
        </footer>
      </div>
    </dialog>
  );
}
