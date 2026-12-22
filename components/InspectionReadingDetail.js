'use client';

import { useEffect, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import ModalShell from './ModalShell';
import SignedImage from './SignedImage';
import ConditionReadingForm from './ConditionReadingForm';
import { fetchReadingDetail } from '../lib/inspection/clientApi';
import { formatResult, hasReadingResult, readingStatus } from '../lib/inspection/readingReport';
import { inspectionTime, roundLabels } from '../lib/inspection/rounds';

const button = 'inline-flex items-center justify-center gap-1 rounded-xl border border-border bg-surface px-3 py-2 text-sm font-medium hover:bg-surface2 disabled:opacity-50';

// If only the server has a company code, keep the DK Metal disclosure visible.
const companyCode = process.env.NEXT_PUBLIC_COMPANY_CODE?.trim().toLowerCase();
export function mayReferencePhoto({ header, item }) {
  return (!companyCode || companyCode === 'dkmetal') && ['production_condition', 'equipment_check'].includes(header.kind)
    && header.round_status !== 'cancelled' && header.process === item.process;
}

export function ReadingValue({ reading }) {
  if (!hasReadingResult(reading)) return <span className="text-sm text-muted">{readingStatus(reading)}</span>;
  const judgment = reading.reading_type === 'ox';
  const suggestion = reading.status === 'read' && (judgment || reading.reading_type === 'choice');
  return <span className="block">
    {judgment ? <span className={'inline-block rounded-lg px-2 py-1 font-bold text-white ' +
      (reading.judge === 'O' ? 'bg-blue-700' : 'bg-red-700')}>{formatResult({ judge: reading.judge })}</span>
      : <span className="block font-bold tabular-nums text-text">{formatResult(reading, reading.choices)}</span>}
    {suggestion && <span className="block text-xs text-muted">AI 제안 · 미확인</span>}
    {reading.remark && <span className="block max-w-60 whitespace-pre-wrap break-words text-sm">{reading.remark}</span>}
    {reading.status === 'manual' && <span className="block break-words text-xs font-medium text-accent">
      {reading.corrected_by?.startsWith('관리자웹 · ') ? reading.corrected_by : '작업자 확인 · ' + (reading.corrected_by || '이름 미기록')}
    </span>}
  </span>;
}

function ReadingHistoryEntry({ entry, choices }) {
  const describe = side => formatResult({
    value: entry[side + '_value'], unit: entry[side + '_unit'], judge: entry[side + '_judge'],
    remark: entry[side + '_remark'], choice_code: entry[side + '_choice_code'],
  }, choices);
  const previous = describe('old'), next = describe('new');
  const unchanged = previous === next;
  const label = unchanged ? '값 확인' : previous === '—' ? '직접 입력' : '값 수정';
  return <li className="py-2">
    <div className="break-words font-semibold tabular-nums">
      <span className="mr-2 text-accent">{label}</span>
      {!unchanged && previous !== '—' && <>{previous} → </>}
      {next}
    </div>
    <p className="text-muted">{entry.corrected_by} · {inspectionTime(entry.corrected_at)}</p>
  </li>;
}

export default function InspectionReadingDetail({ photoId, onClose, onReadingChange, actorRef }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const photo = detail?.photo;
  const { item, header, reading } = photo || {};

  useEffect(() => {
    const close = event => { if (event.key === 'Escape' && !saving) onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose, saving]);

  useEffect(() => {
    const abort = new AbortController();
    setError('');
    setDetail(null);
    fetchReadingDetail(photoId, null, abort.signal)
      .then(data => {
        if (abort.signal.aborted) return;
        setDetail(data);
        if (data.photo.reading) onReadingChange?.({ ...data.photo.reading, photo_id: data.photo.id });
      })
      .catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [photoId, revision, onReadingChange]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 1000);
    return () => clearTimeout(timer);
  }, [notice]);

  function handleSaved(result) {
    onReadingChange(result);
    setNotice(reading?.version === result.version ? '이미 같은 값이 저장되어 있습니다.' : '저장했습니다.');
    setRevision(v => v + 1);
  }

  async function loadMore() {
    setMore(true);
    setError('');
    try {
      const page = await fetchReadingDetail(photoId, detail.before);
      if (page.photo.reading?.version !== reading.version) {
        setRevision(v => v + 1);
        return;
      }
      setDetail({ ...page, history: [...detail.history, ...page.history] });
    } catch (e) { setError(e.message); }
    finally { setMore(false); }
  }

  return <ModalShell title={item ? item.title : '점검 사진'} eyebrow="점검 사진 · 확인 및 수정 이력" onClose={saving ? undefined : onClose} maxWidthClass="md:max-w-6xl">
    <div className="p-4">
      {notice && <p role="status" className="mb-3 font-medium text-accent">{notice}</p>}
      {error && <p role="alert" className="mb-3 text-danger">{error}</p>}
      {!photo ? <div className="text-sm text-muted">{error
        ? <button type="button" className={button} onClick={() => setRevision(v => v + 1)}>다시 조회</button>
        : '사진을 확인하는 중…'}</div>
      : <div className="grid min-w-0 gap-5 md:grid-cols-[minmax(0,1fr)_minmax(18rem,32%)]">
        <div className="min-w-0">
          <div className="h-[46vh] overflow-auto rounded-xl bg-surface2 md:h-[65vh]" tabIndex={0} aria-label="점검 사진">
            <div className={'relative ' + (zoom ? 'h-[200%] w-[200%]' : 'h-full w-full')}>
              <SignedImage url={photo.photo_url} alt={item.title} bucket="defect-images" size="full" sizes={zoom ? '150vw' : '80vw'} fit="contain" eager />
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted">촬영 {inspectionTime(photo.captured_at)} · {photo.worker_name || '촬영자 미기록'}</span>
            <button type="button" className={button} onClick={() => setZoom(v => !v)}>
              {zoom ? <ZoomOut size={16}/> : <ZoomIn size={16}/>} {zoom ? '화면 맞춤' : '2배 확대'}
            </button>
          </div>
        </div>
        <div className="min-w-0 space-y-4 text-sm md:max-h-[72vh] md:overflow-auto md:pr-2">
          <div>
            <h3 className="text-base font-bold">{header.part_no || '품번 미입력'} · LOT {header.lot_no || '미입력'}</h3>
            <p className="text-muted">{header.work_date} 근무일 · {header.equipment_code} · {header.round_no}회차 · {roundLabels[header.round_status]}</p>
          </div>
          <div className="space-y-1 rounded-xl bg-accentSoft p-3">
            <p className="font-semibold text-accent">현재 결과</p>
            {item.type_missing && <p className="text-danger">판정유형 미지정</p>}
            <ReadingValue reading={reading} />
            <p>최초 판독값 {formatResult({ value: reading?.ocr_value, unit: reading?.ocr_unit,
              judge: reading?.ocr_judge, choice_code: reading?.ocr_choice_code }, reading?.choices)}</p>
            {reading?.corrected_at && <p>최종 확인 · {reading.corrected_by} · {inspectionTime(reading.corrected_at)}</p>}
          </div>
          {onReadingChange && <ConditionReadingForm key={photo.id} photo={photo} actorRef={actorRef}
            saving={saving} disabled={more} onBusy={setSaving} onSaved={handleSaved}
            onRefresh={() => { setNotice(''); setRevision(v => v + 1); }} />}
          {reading?.status === 'manual' && reading.unit && mayReferencePhoto(photo) && <p className="text-muted">
            디케이메탈에서 같은 설비·항목의 비슷한 사진을 판독할 때 이 사진과 확인한 수치·단위를 참고할 수 있습니다.
          </p>}
          <h3 className="font-bold">확인 및 수정 이력</h3>
          {detail.history.length === 0 && <p className="text-muted">확인 및 수정 내역이 없습니다.</p>}
          <ol className="divide-y divide-border">
            {detail.history.map(entry => <ReadingHistoryEntry key={entry.id} entry={entry} choices={reading?.choices} />)}
          </ol>
          {detail.before && <button type="button" className={button} disabled={more || saving} onClick={loadMore}>{more ? '조회 중…' : '이전 이력 더 보기'}</button>}
          <button type="button" className={button} disabled={more || saving} onClick={() => { setNotice(''); setRevision(v => v + 1); }}>사진·이력 새로고침</button>
        </div>
      </div>}
    </div>
  </ModalShell>;
}
