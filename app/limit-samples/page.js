'use client';

import { useEffect, useState } from 'react';
import { History, ImagePlus, Images, Link2, RefreshCw, RotateCcw, ScanLine, Search, ZoomIn } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import { notifyAction } from '../../lib/actionFeedback';
import { announcePhotoItem, watchPhotoItems } from '../../lib/photoItems';
import SampleDialog from './SampleDialog';
import CatalogPanel from './CatalogPanel';
import ReviewDialog from './ReviewDialog';
import {
  API, AiNotice, DefectOptions, KINDS, KindBadge, PROCESSES, Photo,
  createdDate, defectLabel, imageUrl, input, primary, secondary,
} from './shared';

const defaultFilters = { kind: '', process: '', defect_code: '', status: 'active' };
const panel = 'rounded-xl border border-border bg-surface shadow-card';
const tabs = [
  ['auto', '견본 검수', ScanLine],
  ['history', '변경 이력·교육·MES', History],
  ['samples', '수동 등록·개정', Images],
  ['mappings', '임시 품명 연결', Link2],
];

function SampleCard({ sample, onOpen }) {
  return (
    <button type="button" onClick={onOpen}
      aria-label={[sample.item_id, sample.product_name, KINDS[sample.kind], '개정 ' + sample.revision, '상세 보기'].join(' ')}
      className={panel + ' group flex min-w-0 flex-col overflow-hidden text-left transition-colors hover:border-accent'}>
      <span className="relative aspect-[4/3] w-full bg-surface2">
        <Photo src={imageUrl(sample.id)} alt={sample.item_id + ' ' + KINDS[sample.kind]} />
        <span className="absolute bottom-2 right-2 rounded-full bg-slate-900/70 p-2 text-white group-hover:bg-accent">
          <ZoomIn size={18} aria-hidden="true" />
        </span>
      </span>
      <span className="flex w-full flex-1 flex-col gap-2 p-4">
        <span className="flex flex-wrap items-center gap-2">
          <KindBadge kind={sample.kind} />
          <span className="text-sm text-muted">{sample.process === '없음' ? '공정 미지정' : sample.process}</span>
          <span className={'ml-auto text-xs font-semibold ' + (sample.active ? 'text-good' : 'text-muted')}>
            {sample.active ? '사용 중' : '보관됨'}
          </span>
        </span>
        <span>
          <strong className="block text-lg">{sample.item_id}</strong>
          <span className="line-clamp-2 text-sm text-muted">{sample.product_name || '품명 미입력'}</span>
        </span>
        {sample.defect_code && <span className="text-sm font-semibold">{defectLabel(sample.defect_code)}</span>}
        {sample.note && <span className="line-clamp-2 text-sm text-muted">{sample.note}</span>}
        <span className="mt-auto flex flex-wrap justify-between gap-x-3 border-t border-border pt-2 text-xs text-muted">
          <span>개정 {sample.revision}</span>
          <span>등록 {createdDate(sample.created_at)}</span>
        </span>
      </span>
    </button>
  );
}

function productRows({ products, mappings }) {
  // Keep previous connections editable even when no matching old record is in the current result.
  const rows = new Map(products.map((p) => [p.product_name, { ...p, item_id: '' }]));
  for (const mapping of mappings) {
    rows.set(mapping.product_name, { ...rows.get(mapping.product_name), ...mapping });
  }
  return [...rows.values()];
}

function Mappings({ data, filters, onFilter, onEdit, onSearch }) {
  const { search, status } = filters;
  const term = search.trim().toLowerCase();
  const rows = productRows(data).filter((row) =>
    (!status || (status === 'linked') === Boolean(row.item_id)) &&
    [row.product_name, row.item_id].some((value) => value.toLowerCase().includes(term))
  );

  return (
    <section className={panel + ' overflow-hidden'} aria-label="과거 품명 연결">
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted">
          품번이 없는 과거 불량 기록에만 적용됩니다. 품명이 같아도 자동으로 연결되지 않습니다.
          같은 품명에 여러 품번이 있다면 연결 전에 해당 기록을 확인하세요.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className={input + ' grow'} placeholder="과거 품명 또는 연결된 품번"
            aria-label="과거 품명 또는 연결된 품번" value={search} onChange={(e) => onFilter({ ...filters, search: e.target.value })} />
          <select className={input} aria-label="연결 상태" value={status} onChange={(e) => onFilter({ ...filters, status: e.target.value })}>
            <option value="">전체 상태</option>
            <option value="unlinked">미연결</option>
            <option value="linked">연결됨</option>
          </select>
          <span className="text-sm text-muted" role="status">품명 {rows.length.toLocaleString()}개</span>
        </div>
      </div>
      <div className="hidden grid-cols-[2fr_1fr_2fr_7rem] gap-4 bg-surface2 px-4 py-2 text-sm font-semibold text-muted md:grid">
        <span>과거 품명</span><span>기록 수</span><span>연결된 품번</span><span className="text-center">관리</span>
      </div>
      {rows.length === 0 && (
        <p className="p-8 text-center text-muted">{term || status ? '조건에 맞는 품명이 없습니다.' : '연결할 과거 품명이 없습니다.'}</p>
      )}
      <ul>
        {rows.map((row) => (
          <li key={row.product_name}
            className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 border-t border-border px-4 py-3 md:grid-cols-[2fr_1fr_2fr_7rem]">
            <strong>{row.product_name}</strong>
            <span className="text-sm text-muted">{row.count == null ? '—' : row.count.toLocaleString() + '건'}</span>
            {row.item_id ? (
              <button type="button" onClick={() => onSearch(row.item_id)}
                className="min-h-11 text-left font-medium text-accent underline underline-offset-4"
                aria-label={row.item_id + ' 견본 검색'}>
                {row.item_id}
              </button>
            ) : <span className="text-sm text-muted">미연결</span>}
            <button type="button" className={secondary} onClick={() => onEdit(row)}
              aria-label={row.product_name + (row.item_id ? ' 연결 관리' : ' 품번 연결')}>
              {row.item_id ? '연결 관리' : '품번 연결'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function LimitSamplesPage() {
  const [tab, setTab] = useState('auto');
  const [reviewItem, setReviewItem] = useState('');
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState(defaultFilters);
  const [mappingFilters, setMappingFilters] = useState({ search: '', status: '' });
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null);
  const [review, setReview] = useState(null);

  useEffect(() => watchPhotoItems(() => setRefresh(n => n + 1)), []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError('');
      try {
        const res = await fetch(API + '?q=' + encodeURIComponent(query), { signal: controller.signal, cache: 'no-store' });
        const result = await res.json().catch(() => null);
        if (!res.ok || !Array.isArray(result?.samples) || !Array.isArray(result?.mappings) || !Array.isArray(result?.products)) {
          throw new Error(result?.error || '견본 목록을 불러올 수 없습니다.');
        }
        if (!controller.signal.aborted) setData(result);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof TypeError ? '서버에 연결할 수 없습니다. 네트워크 상태를 확인하세요.' : err.message);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [query, refresh]);

  function search(value, resetFilters = false) {
    const q = value.trim();
    setTab('samples');
    setTerm(q);
    setQuery(q);
    if (resetFilters) setFilters(defaultFilters);
    setRefresh((n) => n + 1);
  }

  function saved(message, itemId) {
    if (dialog?.mode === 'mapping' || dialog?.mode === 'unlink') announcePhotoItem('aliases');
    setDialog(null);
    setReview(null);
    notifyAction(message);
    if (itemId) search(itemId, true);
    else setRefresh((n) => n + 1);
  }

  function filterProps(name) {
    return {
      value: filters[name],
      onChange: (e) => setFilters({ ...filters, [name]: e.target.value }),
    };
  }

  const visible = (data?.samples || []).filter((s) => !s.deleted &&
    (!filters.status || (filters.status === 'active') === s.active) &&
    (!filters.kind || filters.kind === s.kind) &&
    (!filters.process || filters.process === s.process) &&
    (!filters.defect_code || filters.defect_code === s.defect_code)
  );
  const samplesTab = tab === 'samples';
  const tabStyle = (key) => {
    const auxiliary = key === 'samples' || key === 'mappings';
    return 'inline-flex min-h-11 items-center justify-center gap-1.5 border-b-2 px-1 py-1 sm:px-3 ' +
      (auxiliary ? 'text-xs font-medium ' : 'text-sm font-bold ') +
      (key === 'samples' ? 'sm:ml-auto ' : '') +
      (tab === key ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-text');
  };

  return (
    <>
      <PageHeader eyebrow="품질 관리" title="품번별 한도견본 관리"
        description="자주검사(초·중·종)는 양품, 불량기록은 불량으로 자동 등록됩니다. 사진을 선택해 판정을 검수하세요."
        actions={
          <>
            <button type="button" className={secondary} aria-label="새로고침" title="새로고침"
              disabled={loading} onClick={() => setRefresh((n) => n + 1)}>
              <RefreshCw size={18} aria-hidden="true" className={loading ? 'animate-spin' : ''} />
            </button>
          </>
        } />
      <div className="space-y-4 p-4 sm:px-6 lg:px-8">
        <AiNotice />
        <div className="grid grid-cols-2 gap-x-1 border-b border-border sm:flex sm:flex-wrap" role="group" aria-label="관리 항목">
          {tabs.map(([key, title, Icon]) => (
            <button key={key} type="button" className={tabStyle(key)} aria-pressed={tab === key}
              onClick={() => { setReviewItem(''); setTab(key); }}>
              <Icon size={17} aria-hidden="true" className="hidden shrink-0 sm:inline" />{title}
            </button>
          ))}
        </div>
        {samplesTab && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted">현장에서 등록할 수 없는 예외 사진만 추가하세요. 수동 사진도 견본 검수에서 함께 관리합니다.</p>
            <button type="button" className={secondary} onClick={() => setDialog({ mode: 'edit' })} disabled={loading || !!error}>
              <ImagePlus size={18} aria-hidden="true" />예외 견본 등록
            </button>
          </div>
        )}
        {samplesTab && (
          <div className={panel + ' flex flex-wrap gap-2 p-3'}>
            <form className="flex min-w-0 flex-[1_1_20rem] gap-2" onSubmit={(e) => { e.preventDefault(); search(term); }}>
              <input type="search" className={input + ' flex-1'} placeholder="품번 또는 품명" aria-label="품번 또는 품명"
                value={term} onChange={(e) => setTerm(e.target.value)} maxLength={120} />
              <button type="submit" className={primary}><Search size={17} aria-hidden="true" />검색</button>
            </form>
            <select className={input + ' grow md:grow-0'} aria-label="사용 상태" {...filterProps('status')}>
              <option value="active">사용 중</option>
              <option value="archived">보관됨</option>
              <option value="">전체 상태</option>
            </select>
            <select className={input + ' grow md:grow-0'} aria-label="한도 구분" {...filterProps('kind')}>
              <option value="">전체 구분</option>
              {Object.entries(KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <select className={input + ' grow md:grow-0'} aria-label="공정 필터" {...filterProps('process')}>
              <option value="">전체 공정</option>
              {PROCESSES.map((p) => <option key={p} value={p}>{p === '없음' ? '공정 미지정' : p}</option>)}
            </select>
            <select className={input + ' grow md:grow-0'} aria-label="불량 코드 필터" {...filterProps('defect_code')}>
              <option value="">전체 불량 코드</option>
              <DefectOptions />
            </select>
            <button type="button" className={secondary} onClick={() => search('', true)}>
              <RotateCcw size={16} aria-hidden="true" />초기화
            </button>
          </div>
        )}
        {tab === 'auto' || tab === 'history' ? (
          <CatalogPanel key={tab + reviewItem} view={tab} initialItem={reviewItem} refresh={refresh} onEdit={setReview} onSaved={saved} />
        ) : loading ? (
          <p role="status" className="p-8 text-center text-muted">불러오는 중…</p>
        ) : error ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-dangerSoft p-4 text-danger">
            {error}
            <button type="button" className={secondary} onClick={() => setRefresh((n) => n + 1)}>다시 조회</button>
          </div>
        ) : !samplesTab ? (
          <Mappings data={data} filters={mappingFilters} onFilter={setMappingFilters}
            onEdit={(row) => setDialog({ mode: 'mapping', row })} onSearch={(id) => { setReviewItem(id); setTab('auto'); }} />
        ) : (
          <>
            {data.truncated && (
              <p className="rounded-xl bg-warnSoft p-3 text-sm text-warn">
                검색 결과 중 최신 {data.samples.length}건에만 필터가 적용됩니다. 품번이나 품명을 더 구체적으로 입력하세요.
              </p>
            )}
            <p className="text-sm text-muted" role="status">
              {query && '“' + query + '” 검색 결과 · '}견본 {visible.length}건
            </p>
            {visible.length ? (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {visible.map((sample) => (
                  <SampleCard key={sample.id} sample={sample} onOpen={() => setDialog({ mode: 'detail', sample })} />
                ))}
              </div>
            ) : (
              <div className={panel + ' space-y-2 p-10 text-center'}>
                <Images size={32} aria-hidden="true" className="mx-auto mb-3 text-muted" />
                <p className="font-semibold">{!query && !data.samples.length ? '등록된 견본이 없습니다.' : '조건에 맞는 견본이 없습니다.'}</p>
                <p className="text-sm text-muted">{!query && !data.samples.length
                  ? '자주검사·불량기록의 사진은 견본 검수에서 확인하세요.' : '검색어나 필터를 확인하세요. 이전 개정본은 보관됨에서 볼 수 있습니다.'}</p>
              </div>
            )}
          </>
        )}
      </div>
      {dialog && (
        <SampleDialog {...dialog} samples={data.samples} onClose={() => setDialog(null)} onSaved={saved}
          onReview={(sample) => { setDialog(null); setReview(sample); }} />
      )}
      {review && (
        <ReviewDialog row={review} data={data} onClose={() => setReview(null)} onSaved={saved} />
      )}
    </>
  );
}
