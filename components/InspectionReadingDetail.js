'use client';

import { useEffect, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import ModalShell from './ModalShell';
import SignedImage from './SignedImage';
import { fetchReadingDetail } from '../lib/inspection/clientApi';
import { formatMeasurement, numericReading, readingStatus } from '../lib/inspection/readingReport';
import { inspectionTime, roundLabels } from '../lib/inspection/rounds';

const button = 'inline-flex items-center justify-center gap-1 rounded-xl border border-border bg-surface px-3 py-2 text-sm font-medium hover:bg-surface2 disabled:opacity-50';

// If only the server has a company code, keep the DK Metal disclosure visible.
const companyCode = process.env.NEXT_PUBLIC_COMPANY_CODE?.trim().toLowerCase();
export function mayReferencePhoto({ header, item }) {
  return (!companyCode || companyCode === 'dkmetal') && ['production_condition', 'equipment_check'].includes(header.kind)
    && header.round_status !== 'cancelled' && header.process === item.process;
}

export function ReadingValue({ reading }) {
  if (numericReading(reading) === null) return <span className="text-sm text-muted">{readingStatus(reading)}</span>;
  return <span className="block">
    <span className="block font-bold tabular-nums text-text">{formatMeasurement(reading.value, reading.unit)}</span>
    {reading.status === 'manual' && <span className="block text-xs font-medium text-accent">작업자 확인 · {reading.corrected_by || '이름 미기록'}</span>}
  </span>;
}

function ReadingHistoryEntry({ entry }) {
  const unchanged = entry.old_value != null && entry.old_value === entry.new_value && entry.old_unit === entry.new_unit;
  const label = unchanged ? '값 확인' : entry.old_value == null ? '직접 입력' : '값 수정';
  return <li className="py-2">
    <div className="font-semibold tabular-nums">
      <span className="mr-2 text-accent">{label}</span>
      {!unchanged && entry.old_value != null && <>{formatMeasurement(entry.old_value, entry.old_unit)} → </>}
      {formatMeasurement(entry.new_value, entry.new_unit)}
    </div>
    <p className="text-muted">{entry.corrected_by} · {inspectionTime(entry.corrected_at)}</p>
  </li>;
}

export default function InspectionReadingDetail({ photoId, onClose }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [revision, setRevision] = useState(0);
  const photo = detail?.photo;
  const { item, header, reading } = photo || {};

  useEffect(() => {
    const close = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);

  useEffect(() => {
    const abort = new AbortController();
    setError('');
    setDetail(null);
    fetchReadingDetail(photoId, null, abort.signal)
      .then(data => { if (!abort.signal.aborted) setDetail(data); })
      .catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [photoId, revision]);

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

  return <ModalShell title={item ? item.title : '점검 사진'} eyebrow="점검 사진 · 확인 및 수정 이력" onClose={onClose} maxWidthClass="md:max-w-6xl">
    <div className="p-4">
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
            <p className="font-semibold text-accent">현재 수치 · {reading?.status === 'manual' ? '작업자 확인' : readingStatus(reading)}</p>
            {numericReading(reading) !== null && <p className="text-2xl font-bold tabular-nums">{formatMeasurement(reading.value, reading.unit)}</p>}
            <p>최초 판독값 {formatMeasurement(reading?.ocr_value, reading?.ocr_unit)}</p>
            {reading?.corrected_at && <p>최종 확인 · {reading.corrected_by} · {inspectionTime(reading.corrected_at)}</p>}
          </div>
          {reading?.status === 'manual' && reading.unit && mayReferencePhoto(photo) && <p className="text-muted">
            디케이메탈에서 같은 설비·항목의 비슷한 사진을 판독할 때 이 사진과 확인한 수치·단위를 참고할 수 있습니다.
          </p>}
          <h3 className="font-bold">확인 및 수정 이력</h3>
          {detail.history.length === 0 && <p className="text-muted">확인 및 수정 내역이 없습니다.</p>}
          <ol className="divide-y divide-border">
            {detail.history.map(entry => <ReadingHistoryEntry key={entry.id} entry={entry} />)}
          </ol>
          {detail.before && <button type="button" className={button} disabled={more} onClick={loadMore}>{more ? '조회 중…' : '이전 이력 더 보기'}</button>}
          <button type="button" className={button} disabled={more} onClick={() => setRevision(v => v + 1)}>사진·이력 새로고침</button>
        </div>
      </div>}
    </div>
  </ModalShell>;
}
