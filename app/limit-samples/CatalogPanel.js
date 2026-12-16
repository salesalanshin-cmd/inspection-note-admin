import { useEffect, useRef, useState } from 'react';
import { Crop, Download, RotateCcw, Search, Trash2, ZoomIn } from 'lucide-react';
import { Photo, defectLabel, input, primary, secondary } from './shared';
import {
  Pager, Result, catalog, panel, photoUrl, queryString, resultLabel, sourceLabel, timestamp, useCatalog,
} from './catalog';
import HistoryList from './HistoryList';
import { SelectionDialog } from './ReviewDialog';
import CropDialog from './CropDialog';

const initial = { q: '', source: '', kind: '', unassigned: '', pending: '', item_id: '', from: '', to: '' };

function AutoCard({ row, checked, onToggle, onOpen, onCrop, onDelete }) {
  const reviewed = (row.review_version ?? row.version) > 0;
  const description = [sourceLabel[row.source_type], row.item_id || row.worker_name, timestamp(row.created_at)].join(' ');
  return (
    <article className={panel + ' relative flex min-w-0 flex-col overflow-hidden hover:border-accent ' +
      (checked ? 'border-accent ring-2 ring-accent' : '')}>
      <label className="absolute left-1 top-1 z-10 grid size-11 cursor-pointer place-items-center">
        <input type="checkbox" className="size-5 cursor-pointer rounded bg-white accent-accent ring-2 ring-white"
          aria-label={description + ' 선택'} checked={checked} onChange={onToggle} />
      </label>
      <button type="button" className="group flex min-w-0 flex-1 flex-col text-left focus-visible:outline-offset-[-3px]"
      onClick={() => onOpen(row)}>
      <span className="relative aspect-square w-full bg-surface2">
        <Photo key={row.stamp} src={photoUrl(row, true)} alt={sourceLabel[row.source_type] + ' 사진'} />
        <span className="absolute right-2 top-2 rounded-md bg-slate-900/80 px-2 py-1 text-xs text-white">
          {sourceLabel[row.source_type]}
        </span>
        <span className="absolute bottom-2 right-2 rounded-full bg-slate-900/70 p-2 text-white group-hover:bg-accent">
          <ZoomIn size={18} aria-hidden="true" />
        </span>
      </span>
      <span className="flex w-full flex-1 flex-col gap-2 p-3">
        <span className="flex flex-wrap items-center gap-2 text-xs">
          <Result kind={row.kind} />
          {reviewed ? <span className="font-bold text-good">관리자 확인</span>
            : <span className="text-muted">{row.source_type === 'manual' ? '수동 등록' : '자동 분류'}</span>}
          {row.low_resolution && <span className="font-semibold text-warn">저해상도</span>}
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
        {row.changed_by && <span className="text-xs text-muted">변경 {row.changed_by} · {timestamp(row.changed_at)}</span>}
        <span className="text-sm font-semibold text-accent">판정 확인·변경</span>
      </span>
      </button>
      <div className="flex items-center justify-between border-t border-border px-1.5 text-sm">
        <button type="button" className="flex min-h-11 items-center gap-1 px-1 font-medium hover:text-accent" onClick={onCrop}
          aria-label={description + ' 사진 영역 조정'}>
          <Crop size={16} aria-hidden="true" />영역 조정
          {row.crop_source === 'manual' && <span className="hidden text-xs text-muted sm:inline">수동</span>}
        </button>
        <button type="button" className="grid size-11 shrink-0 place-items-center text-muted hover:text-danger" title="견본 삭제"
          aria-label={description + ' 견본 삭제'} onClick={onDelete}><Trash2 size={17} aria-hidden="true" /></button>
      </div>
    </article>
  );
}

const keyOf = (row) => row.source_type + row.id;

function ReviewGrid({ rows, onEdit, onSaved }) {
  const [keys, setKeys] = useState(new Set());
  const [action, setAction] = useState(null);
  const chosen = rows.filter((row) => keys.has(keyOf(row)));
  const all = chosen.length === rows.length;
  const some = chosen.length > 0;
  const close = () => setAction(null);
  function toggle(row) {
    const next = new Set(keys);
    if (next.has(keyOf(row))) next.delete(keyOf(row));
    else next.add(keyOf(row));
    setKeys(next);
  }
  return (
    <>
      <div className={'flex flex-wrap items-center gap-2 rounded-xl border bg-surface px-3 py-2 ' +
        (some ? 'sticky top-0 z-20 border-accent shadow-md' : 'border-border')}>
        <label className="mr-auto flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
          <input type="checkbox" className="size-5 accent-accent" checked={all}
            ref={(input) => { if (input) input.indeterminate = !all && some; }}
            onChange={() => setKeys(new Set(all ? [] : rows.map(keyOf)))} />
          이 페이지 전체
          <span aria-live="polite" className="text-accent">{chosen.length} / {rows.length}장 선택</span>
        </label>
        {some && <button type="button" className="min-h-11 px-2 text-sm text-muted underline" onClick={() => setKeys(new Set())}>선택 해제</button>}
        <div className="flex flex-wrap gap-2">
          {Object.entries(resultLabel).map(([target, text]) => (
            <button key={target} type="button" disabled={!chosen.some((r) => r.kind !== target)}
              className={'min-h-11 rounded-xl px-2.5 text-sm font-bold disabled:opacity-50 ' +
                (target === 'ok' ? 'bg-accentSoft text-accent' : 'bg-dangerSoft text-danger')}
              onClick={() => setAction({ target, rows: chosen })}>{text} 전환</button>
          ))}
          <button type="button" disabled={!some} className={secondary + ' px-2.5'}
            onClick={() => setAction({ target: 'delete', rows: chosen })}>견본 삭제</button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 min-[1900px]:grid-cols-6 min-[2500px]:grid-cols-8">
        {rows.map((row) => <AutoCard key={keyOf(row)} row={row} checked={keys.has(keyOf(row))}
          onToggle={() => toggle(row)} onOpen={onEdit} onCrop={() => setAction({ crop: row })}
          onDelete={() => setAction({ target: 'delete', rows: [row] })} />)}
      </div>
      {action && (action.crop ? <CropDialog row={action.crop} onClose={close} onSaved={onSaved} />
        : <SelectionDialog {...action} onClose={close} onSaved={onSaved} />)}
    </>
  );
}

export default function CatalogPanel({ view, initialItem = '', refresh, onEdit, onSaved }) {
  const [filters, setFilters] = useState({ ...initial, item_id: initialItem });
  const [item, setItem] = useState(initialItem);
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
      onChange: (e) => {
        const next = { ...filters, [key]: e.target.value };
        if (key === 'unassigned' && next.unassigned) { setItem(''); next.item_id = ''; }
        setFilters(next);
        setPage(1);
      },
    };
  }

  return (
    <section ref={toolbar} className="space-y-4" aria-label={history ? '판정 변경 이력' : '견본 검수 목록'}>
      <div className={panel + ' space-y-3 p-3'}>
        <p className="text-sm text-muted">
          {history
            ? '교육 자료를 인쇄하거나 조회 결과를 CSV로 내려받아 MES 담당자에게 전달하세요. 실제 교육과 전달을 마친 후 각각 완료 기록을 남기세요.'
            : '사진을 누르면 판정과 원본을 확인할 수 있습니다. 체크한 사진만 일괄 처리하며, 견본을 삭제해도 원본은 보존됩니다.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <form className="flex min-w-0 flex-[1_1_32rem] flex-wrap gap-2" onSubmit={(e) => {
            e.preventDefault(); setFilters({ ...filters, q: term.trim(), item_id: item.trim() }); setPage(1); setRetry((v) => v + 1);
          }}>
            <input type="search" value={item} onChange={(e) => setItem(e.target.value)} disabled={!!filters.unassigned}
              className={input + ' flex-[1_1_8rem] disabled:bg-surface2'} aria-label="품번 일치" placeholder="정확한 품번" maxLength={80} />
            <input type="search" value={term} onChange={(e) => setTerm(e.target.value)} className={input + ' flex-[2_1_10rem]'}
              aria-label="품번, 품명, LOT 또는 작업자" placeholder="품번 · 품명 · LOT · 작업자" maxLength={120} />
            <button type="submit" className={primary}><Search size={17} aria-hidden="true" />검색</button>
          </form>
          <select className={input + ' grow sm:grow-0'} aria-label="사진 출처" {...filter('source')}>
            <option value="">전체 출처</option>
            {Object.entries(sourceLabel).map(([key, title]) =>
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
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted max-sm:grid max-sm:w-full max-sm:grid-cols-[1fr_auto_1fr]">
            <span className="col-span-3">{history ? '변경일' : '촬영일'}</span>
            <input type="date" aria-label="시작일" className={input + ' flex-1'} max={filters.to || undefined} {...filter('from')} />
            <span>~</span>
            <input type="date" aria-label="종료일" className={input + ' flex-1'} min={filters.from || undefined} {...filter('to')} />
          </div>
          <button type="button" className={secondary} onClick={() => { setTerm(''); setItem(''); setFilters(initial); setPage(1); }}>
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
              {filters.item_id && filters.item_id + ' · '}{filters.q && '“' + filters.q + '” · '}{history ? '변경 이력' : '한도견본'} {value.total.toLocaleString()}건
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
            <ReviewGrid rows={value.rows} onEdit={onEdit} onSaved={onSaved} />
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
