import { useEffect, useRef, useState } from 'react';
import { Download, RotateCcw, Search, ZoomIn } from 'lucide-react';
import { Photo, defectLabel, input, primary, secondary } from './shared';
import {
  Pager, Result, catalog, panel, photoUrl, queryString, resultLabel, sourceLabel, timestamp, useCatalog,
} from './catalog';
import HistoryList from './HistoryList';

const initial = { q: '', source: '', kind: '', unassigned: '', pending: '' };

function AutoCard({ row, onOpen }) {
  return (
    <button type="button" className={panel + ' group flex min-w-0 flex-col overflow-hidden text-left hover:border-accent'}
      onClick={() => onOpen(row)}>
      <span className="relative aspect-[4/3] w-full bg-surface2">
        <Photo src={photoUrl(row, true)} alt={sourceLabel[row.source_type] + ' 사진'} />
        <span className="absolute left-2 top-2 rounded-md bg-slate-900/80 px-2 py-1 text-xs text-white">
          {sourceLabel[row.source_type]}
        </span>
        <span className="absolute bottom-2 right-2 rounded-full bg-slate-900/70 p-2 text-white group-hover:bg-accent">
          <ZoomIn size={18} aria-hidden="true" />
        </span>
      </span>
      <span className="flex w-full flex-1 flex-col gap-2 p-3">
        <span className="flex flex-wrap items-center gap-2 text-xs">
          <Result kind={row.kind} />
          {row.reviewed_at ? <span className="font-bold text-good">관리자 확인</span> : <span className="text-muted">자동 분류</span>}
        </span>
        <span>
          {row.item_id ? <strong className="block text-lg">{row.item_id}</strong>
            : <strong className="block text-warn">품번 미지정</strong>}
          {row.product_name && row.product_name !== row.item_id && <span className="text-sm">{row.product_name}</span>}
        </span>
        {row.defect_code && <span className="text-sm font-semibold">{defectLabel(row.defect_code)}</span>}
        <span className="mt-auto text-xs text-muted">
          {[row.process !== '없음' && row.process, row.lot_no && 'LOT ' + row.lot_no, row.worker_name,
            timestamp(row.created_at)].filter(Boolean).join(' · ')}
        </span>
        <span className="border-t border-border pt-2 text-sm font-semibold text-accent">
          {row.item_id ? '판정 확인·변경' : '품번 지정·판정'}
        </span>
      </span>
    </button>
  );
}

export default function CatalogPanel({ view, refresh, onEdit, onSaved }) {
  const [filters, setFilters] = useState(initial);
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const history = view === 'history';
  const { value, error } = useCatalog({ view, ...filters }, page, refresh + '-' + retry);
  const toolbar = useRef(null);

  useEffect(() => {
    if (value && page > 1 && !value.rows.length) {
      setPage(Math.max(1, Math.ceil(value.total / value.pageSize)));
    }
  }, [value, page]);

  function filter(key) {
    return {
      value: filters[key],
      onChange: (e) => { setFilters({ ...filters, [key]: e.target.value }); setPage(1); },
    };
  }

  return (
    <section ref={toolbar} className="space-y-4" aria-label={history ? '판정 변경 이력' : '자동 견본 목록'}>
      <div className={panel + ' space-y-3 p-3'}>
        <p className="text-sm text-muted">
          {history
            ? '교육 자료를 인쇄하거나 조회 결과를 CSV로 내려받아 MES 담당자에게 전달하세요. 실제 교육과 전달을 마친 후 각각 완료 기록을 남기세요.'
            : '자주검사의 양품 사진과 불량기록 사진이 자동으로 표시됩니다. AI는 품번이 지정된 견본 중 관리자가 확인한 사진을 우선 참고합니다.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <form className="flex min-w-0 flex-[1_1_18rem] gap-2" onSubmit={(e) => {
            e.preventDefault(); setFilters({ ...filters, q: term.trim() }); setPage(1); setRetry((v) => v + 1);
          }}>
            <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} className={input + ' flex-1'}
              aria-label="품번, 품명, LOT 또는 작업자" placeholder="품번 · 품명 · LOT · 작업자" maxLength={120} />
            <button type="submit" className={primary}><Search size={17} aria-hidden="true" />검색</button>
          </form>
          <select className={input + ' grow sm:grow-0'} aria-label="사진 출처" {...filter('source')}>
            <option value="">전체 출처</option>
            {Object.entries(sourceLabel).map(([key, title]) => (history || key !== 'manual') &&
              <option key={key} value={key}>{title}</option>)}
          </select>
          <select className={input + ' grow sm:grow-0'} aria-label="판정" {...filter('kind')}>
            <option value="">전체 판정</option>
            {Object.entries(resultLabel).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
          </select>
          {history ? (
            <select className={input + ' grow sm:grow-0'} aria-label="후속 조치" {...filter('pending')}>
              <option value="">전체 조치</option>
              <option value="training">교육 대기</option>
              <option value="mes">MES 전달 대기</option>
            </select>
          ) : (
            <select className={input + ' grow sm:grow-0'} aria-label="품번 지정" {...filter('unassigned')}>
              <option value="">전체 품번</option>
              <option value="1">품번 미지정</option>
            </select>
          )}
          <button type="button" className={secondary} onClick={() => { setTerm(''); setFilters(initial); setPage(1); }}>
            <RotateCcw size={16} aria-hidden="true" />초기화
          </button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-dangerSoft p-3 text-sm text-danger">
          {error}<button className={secondary} type="button" onClick={() => setRetry((v) => v + 1)}>다시 조회</button>
        </p>
      ) : !value ? <p className="p-8 text-center text-muted" role="status">불러오는 중…</p> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted" role="status">
              {filters.q && '“' + filters.q + '” · '}{history ? '변경 이력' : '자동 견본'} {value.total.toLocaleString()}건
            </p>
            {history && value.rows.length > 0 && (
              <a href={catalog + '/export?' + queryString({ view, ...filters })} className={secondary} download>
                <Download size={17} aria-hidden="true" />MES 피드백 CSV
              </a>
            )}
          </div>
          {value.rows.length === 0 ? (
            <p className={panel + ' p-8 text-center text-muted'}>
              {Object.values(filters).some(Boolean) ? '조건에 맞는 기록이 없습니다.'
                : history ? '견본의 판정을 저장하면 이력이 표시됩니다.' : '아직 자주검사와 불량기록에 등록된 사진이 없습니다.'}
            </p>
          ) : history ? <HistoryList rows={value.rows} onSaved={onSaved} /> : (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
              {value.rows.map((row) => <AutoCard key={row.source_type + row.id} row={row} onOpen={onEdit} />)}
            </div>
          )}
          <Pager value={value} page={page} onPage={(next) => {
            setPage(next);
            toolbar.current?.scrollIntoView({ block: 'start' });
          }} />
        </>
      )}
    </section>
  );
}
