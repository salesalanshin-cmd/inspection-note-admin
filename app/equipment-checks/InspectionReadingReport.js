'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import InspectionReadingDetail from '../../components/InspectionReadingDetail';
import { INSPECTION_KINDS, kindLabel } from '../../lib/inspection/adminAccess';
import { fetchInspectionItems, fetchReadingReport } from '../../lib/inspection/clientApi';
import { buildReadingReport, reportItemKey, updateReportReading } from '../../lib/inspection/readingReport';
import { addKstDays, formatKstISODate } from '../../lib/kst';
import ReadingTable from './ReadingTable';
import ReadingTrend from './ReadingTrend';

const field = 'min-w-0 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text';
const label = 'grid min-w-0 gap-1 text-sm font-medium text-muted';
const codes = [
  ['part', '품번', 'part_no'], ['lot', 'LOT', 'lot_no'], ['equipment', '설비코드', 'equipment_code'],
];

export default function InspectionReadingReport({ defaultDate }) {
  const [filters, setFilters] = useState(() => ({
    kind: 'production_condition', start: formatKstISODate(addKstDays(defaultDate, -6)), end: defaultDate,
    item: '', part: '', lot: '', equipment: '',
  }));
  const [query, setQuery] = useState(filters);
  const [items, setItems] = useState([]);
  const [itemError, setItemError] = useState('');
  const [result, setResult] = useState(null);
  const [photoId, setPhotoId] = useState(null);
  const actorRef = useRef('');
  const changeReading = useCallback(reading => {
    setResult(current => updateReportReading(current, reading));
  }, []);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const dirty = Object.keys(filters).some(key => filters[key] !== query[key]);

  useEffect(() => {
    let active = true;
    fetchInspectionItems({ includeInactive: 1 }).then(data => {
      if (active) setItems(data.rows);
    }).catch(e => { if (active) setItemError(e.message); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const abort = new AbortController();
    setResult(null);
    const [sourceId, definition] = query.item.split(':');
    fetchReadingReport({ ...query, item: sourceId }, abort.signal).then(photos => {
      const rows = definition ? photos.filter(p => reportItemKey(p.item) === query.item) : photos;
      if (!abort.signal.aborted) setResult(buildReadingReport(rows));
    }).catch(e => { if (!abort.signal.aborted) setResult({ error: e.message }); });
    return () => abort.abort();
  }, [query]);

  const options = useMemo(() => {
    const list = new Map(items.filter(item => item.kind === filters.kind).map(item => [item.id, item]));
    // Retain a historical round's item even after a master change.
    if (filters.kind === query.kind) {
      for (const item of result?.columns || []) {
        if (item.mes_item_code && filters.item !== item.sourceId) list.delete(item.sourceId);
        if (!list.has(item.id)) list.set(item.id, item);
      }
    }
    return [...list.values()];
  }, [filters.kind, items, query.kind, result]);

  function setFilter(key, value) {
    setFilters(current => ({ ...current, [key]: value, ...(key === 'kind' ? { item: '' } : {}) }));
  }

  function refresh(message = '') {
    setNotice(message);
    setQuery({ ...filters });
  }

  return <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 md:px-8">
    <form onSubmit={e => { e.preventDefault(); refresh(); }} className="rounded-2xl border border-border bg-surface p-4">
      <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 items-end gap-3 lg:grid-cols-4">
        <label className={label}>점검 구분
          <select className={field} value={filters.kind} onChange={e => setFilter('kind', e.target.value)}>
            {INSPECTION_KINDS.map(kind => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
          </select>
        </label>
        {['start', 'end'].map((key, i) => <label key={key} className={label}>{i ? '종료 근무일' : '시작 근무일'}
          <input className={field} type="date" required value={filters[key]} onChange={e => setFilter(key, e.target.value)}/>
        </label>)}
        <label className={label}>점검 항목
          <select className={field} value={filters.item} onChange={e => setFilter('item', e.target.value)}>
            <option value="">전체 항목</option>
            {options.map(item => <option key={item.id} value={item.id}>
              {item.process} · {item.item_no}. {item.title}{item.is_active === false ? ' (사용 중지)' : ''}
            </option>)}
          </select>
        </label>
        {codes.map(([key, title, column]) => <label key={key} className={label}>{title}
          <input className={field} maxLength={100} placeholder="전체" autoCapitalize="characters" list={'inspection-' + key}
            value={filters[key]} onChange={e => setFilter(key, e.target.value.toUpperCase())}/>
          <datalist id={'inspection-' + key}>
            {[...new Set(result?.rows?.map(row => row.header[column]).filter(Boolean))].sort().map(v => <option key={v} value={v} />)}
          </datalist>
        </label>)}
        <button type="submit" disabled={!dirty && !result}
          className="flex items-center justify-center gap-2 rounded-xl bg-accent px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {dirty ? <Search size={16}/> : <RefreshCw size={16}/>} {dirty ? '조회' : '새로고침'}
        </button>
      </fieldset>
      {itemError && <p role="alert" className="mt-2 text-sm text-danger">항목 목록 조회 실패 · {itemError}</p>}
    </form>

    {notice && <p role="status" className="rounded-xl border border-border bg-surface p-3 text-sm">{notice}</p>}
    {dirty ? <p className="text-sm text-muted">조회 버튼을 눌러 변경한 조건을 적용하세요.</p>
      : !result ? <p role="status" className="text-muted">점검 수치를 불러오는 중…</p>
      : result.error ? <p role="alert" className="text-danger">{result.error}</p>
      : !result.rows.length ? <p className="rounded-xl border border-border bg-surface p-4 text-muted">조건에 맞는 점검 사진이 없습니다. 품번과 LOT가 없는 회차는 해당 칸을 비우고 설비코드나 근무일로 조회하세요.</p>
      : <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">{kindLabel(query.kind)} · {result.rows.length}회차 · LOT {result.lotCount}개</h2>
          <p className="text-sm text-muted">수치 {result.measured}건 · 판정 {result.judgments}건 · 직접 입력·확인 {result.corrected}건 · 취소된 회차와 교체 전 사진 제외</p>
        </div>
        {result.missing.length > 0 && <details className="rounded-xl border border-border bg-surface p-3">
          <summary className="cursor-pointer font-semibold text-danger">판정유형 미지정 · {result.missing.length}개 항목</summary>
          <p className="mt-2 text-sm text-muted">MES 검사기준등록에서 판정유형을 확인하세요. 지정 전에는 수치로 입력합니다.</p>
          <ul className="mt-1 max-h-48 overflow-auto">{result.missing.map(({ item, equipment, photoId }) =>
            <li key={photoId}><button type="button" className="py-1 text-sm text-accent underline" onClick={() => setPhotoId(photoId)}>
              {equipment} · {item.item_no}. {item.title}
            </button></li>)}</ul>
        </details>}
        {(query.kind === 'production_condition' || result.choices.length > 0) && <ReadingTrend report={result} onOpen={setPhotoId} />}
        <ReadingTable report={result} onOpen={setPhotoId} onRefresh={refresh} busy={busy} onBusy={setBusy} />
      </>}
    {photoId && <InspectionReadingDetail photoId={photoId} onClose={() => setPhotoId(null)}
      actorRef={actorRef} onReadingChange={busy ? undefined : changeReading} />}
  </div>;
}
