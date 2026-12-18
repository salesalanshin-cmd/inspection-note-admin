import { useEffect, useState } from 'react';
import ImageZoom from '../../components/ImageZoom';
import { announcePhotoItem, watchPhotoItems } from '../../lib/photoItems';
import { DefectOptions, Photo, defectLabel } from './shared';
import {
  Change, Pager, RecordDialog, Result, catalog, control, label, photoUrl,
  resultLabel, sourceLabel, timestamp, useCatalog, useCatalogSave,
} from './catalog';

export function recordRef({ source_type, id, stamp }) {
  return { source_type, id, stamp };
}

export function ReviewerFields({ reason = '', placeholder = '한 줄로 변경 사유를 입력하세요.' }) {
  return (
    <>
      <label className={label}>
        <span>관리자 이름</span>
        <input name="manager" required className={control} maxLength={60} autoComplete="off" placeholder="본인 이름 입력" />
      </label>
      <label className={label}>
        <span>변경 사유</span>
        <input name="reason" required className={control} maxLength={500} defaultValue={reason} placeholder={placeholder} />
      </label>
    </>
  );
}

function CodeSelect({ initial = '' }) {
  return (
    <label className={label}>
      <span>불량 코드</span>
      <select name="defect_code" className={control} defaultValue={initial} required>
        <option value="">불량 코드를 선택하세요</option>
        <DefectOptions />
      </select>
    </label>
  );
}

export function SelectionDialog({ rows, target, onClose, onSaved }) {
  const { error, setError, saving, save } = useCatalogSave(onSaved);
  const remove = target === 'delete';
  const action = remove ? '견본 삭제' : resultLabel[target] + ' 전환';
  const changed = remove ? rows : rows.filter((row) => row.kind !== target);
  const count = changed.length + '장';
  function submit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const manager = form.get('manager').trim();
    const reason = form.get('reason').trim();
    if (!manager || !reason) return setError('관리자 이름과 변경 사유를 입력하세요.');
    if (!changed.length || changed.some((row) => !row.stamp)) return setError('목록을 새로고침하고 다시 선택하세요.');
    const body = { action: remove ? 'delete' : 'review', items: changed.map(recordRef), manager, reason };
    if (!remove) {
      body.kind = target;
      body.defect_code = target === 'ng' ? form.get('defect_code') : null;
    }
    save('POST', body, remove ? count + '을 견본 목록과 AI 비교에서 제외했습니다.'
      : count + '의 판정을 ' + resultLabel[target] + '으로 변경했습니다.');
  }
  return (
    <RecordDialog title={action} onClose={onClose} onSubmit={submit} saving={saving}
      action={count + ' ' + action} destructive={remove} disabled={!changed.length} error={error}>
      <div className="grid gap-3">
        <div className={'rounded-xl p-3 text-sm ' + (remove ? 'bg-dangerSoft text-danger' : 'bg-accentSoft text-accent')}>
          <p className="font-bold">{remove ? count + '을 한도견본 목록과 AI 비교에서 제외합니다.'
            : count + '의 판정을 ' + resultLabel[target] + '으로 변경합니다.'}</p>
          {rows.length > changed.length && <p>이미 {resultLabel[target]}인 {rows.length - changed.length}장은 그대로 둡니다.</p>}
          <p className="mt-1">원본 사진과 검사 기록을 유지하고 사진별로 변경 이력을 남깁니다.</p>
        </div>
        <ul className="grid max-h-[25dvh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4" aria-label="변경 대상">
          {changed.map((row) => <li className="min-w-0 text-xs" key={row.source_type + row.id}>
            <div className="relative aspect-square overflow-hidden rounded-lg bg-surface2">
              <Photo src={photoUrl(row, true)} alt={sourceLabel[row.source_type] + ' 사진'} />
            </div>
            <p className="truncate">{resultLabel[row.kind]} · {row.item_id || row.worker_name || sourceLabel[row.source_type]}</p>
          </li>)}
        </ul>
        {target === 'ng' && <CodeSelect />}
        <ReviewerFields placeholder={remove ? '예) 제품이 보이지 않음' : '예) 표면 오염이 허용 기준을 초과함'} />
      </div>
    </RecordDialog>
  );
}

function PreviousReviews({ row }) {
  const [page, setPage] = useState(1);
  const { value, error } = useCatalog({ view: 'history', source: row.source_type, source_id: row.id }, page);
  return (
    <section className="mt-5 space-y-3 border-t border-border pt-4" aria-label="사진별 변경 이력">
      <h3 className="font-bold">이 사진의 변경 이력 {value && <span className="text-muted">{value.total}건</span>}</h3>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p>
        : !value ? <p role="status" className="text-sm text-muted">이력을 불러오는 중…</p>
          : value.rows.length === 0 ? <p className="text-sm text-muted">저장된 판정 이력이 없습니다.</p> : (
            <>
              {value.rows.map((event) => (
                <div key={event.id} className="space-y-2 rounded-xl bg-surface2 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Change event={event} />
                    <p className="text-xs text-muted">{timestamp(event.created_at)} · {event.manager}</p>
                  </div>
                  {event.available === false && <p className="text-xs text-warn">현재 사진과 원본이 다른 이력입니다.</p>}
                  <p className="whitespace-pre-line">{event.reason}</p>
                </div>
              ))}
              <Pager value={value} page={page} onPage={setPage} />
            </>
          )}
    </section>
  );
}

export default function ReviewDialog({ row, data, onClose, onSaved }) {
  const [kind, setKind] = useState(row.kind);
  const [original, setOriginal] = useState(false);
  const [warning, setWarning] = useState(!!row.low_resolution);
  useEffect(() => {
    if (row.low_resolution != null) return;
    // A thumbnail may have finished computing the automatic frame after this list was requested.
    const controller = new AbortController();
    const params = new URLSearchParams({ id: row.id, source: row.source_type });
    fetch(catalog + '/crop?' + params, { cache: 'no-store', signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((result) => {
        if (!controller.signal.aborted && result?.stamp === row.stamp && result?.low_resolution) setWarning(true);
      })
      .catch(() => { /* A missing quality hint must not prevent a review. */ });
    return () => controller.abort();
  }, [row]);
  useEffect(() => {
    if (!warning) return;
    const timer = setTimeout(() => setWarning(false), 5000);
    return () => clearTimeout(timer);
  }, [warning]);
  const [item, setItem] = useState(row.item_id || '');
  const [stale, setStale] = useState(false);
  const { error, setError, saving, save } = useCatalogSave(message => {
    if (item.trim() !== (row.item_id || '')) announcePhotoItem(row.source_type, row.id);
    onSaved(message);
  });
  const fixed = row.source_type === 'manual' || !!row.fixed_item_id;
  useEffect(() => {
    if (fixed) return;
    let current;
    const stop = watchPhotoItems(({ source, id }) => {
      if (source === 'aliases' ? row.source_type !== 'defect' : source !== row.source_type || id !== row.id) return;
      current?.abort();
      current = new AbortController();
      const params = new URLSearchParams({ source: row.source_type, source_id: row.id });
      const { signal } = current;
      fetch(catalog + '?' + params, { signal, cache: 'no-store' })
        .then(response => response.ok ? response.json() : null)
        .then(result => {
          const latest = result?.rows?.[0];
          if (signal.aborted || latest?.stamp === row.stamp) return;
          if (latest) setItem(latest.item_id || '');
          // Never transfer a user's pending judgment onto another version.
          setStale(true);
        })
        .catch(() => { if (!signal.aborted) setStale(true); });
    });
    return () => { current?.abort(); stop(); };
  }, [fixed, row]);
  const items = new Set([
    ...(data?.samples || []).map((s) => s.item_id),
    ...(data?.mappings || []).map((m) => m.item_id),
  ].filter(Boolean));

  function submit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const manager = form.get('manager').trim();
    const reason = form.get('reason').trim();
    const item_id = item.trim();
    if (stale) return;
    if (!manager || !reason) return setError('판정한 관리자 이름과 판정 근거를 입력하세요.');
    if (!item_id && row.item_id) return setError('기존 품번을 확인하세요.');
    if (!row.stamp) return setError('견본 상태를 확인할 수 없습니다. 새로고침 후 다시 시도하세요.');
    save('POST', {
      action: 'review', items: [recordRef(row)], kind, item_id: item_id !== (row.item_id || '') ? item_id : null,
      defect_code: kind === 'ng' ? form.get('defect_code') || null : null, manager, reason,
    }, item_id ? '판정을 저장했습니다. 이후 같은 품번의 AI 판정에 우선 참고합니다.'
      : '판정을 저장했습니다. 품번을 지정하면 AI가 참고할 수 있습니다.');
  }

  return (
    <RecordDialog large title="견본 판정 확인·변경" action="판정 저장"
      onClose={onClose} onSubmit={submit} saving={saving} disabled={stale}
      error={stale ? '다른 화면에서 사진 정보를 변경했습니다. 목록에서 사진을 다시 열어 판정하세요.' : error}>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.25fr)_minmax(17rem,1fr)]">
        <div className="min-w-0 space-y-2 md:sticky md:top-0">
          <div className="relative h-[38dvh] overflow-hidden rounded-xl bg-surface2 md:h-[53dvh]">
            <ImageZoom url={new URL(photoUrl(row) + (original ? '&size=original' : ''), window.location.origin).href}
              alt={original ? '원본 사진' : '판정 대상 사진'} enableScaleControls />
            {warning && <p role="status" className="pointer-events-none absolute inset-x-3 top-3 z-10 rounded-lg bg-slate-900/90 p-3 text-center text-sm text-white">
              해상도가 낮습니다. 제품을 더 가까이 찍어 주세요.
            </p>}
          </div>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <button className="min-h-11 rounded-lg border border-border px-3 font-bold text-accent" type="button"
              onClick={() => setOriginal(!original)}>{original ? '견본 보기' : '원본 보기'}</button>
            현재 <Result kind={row.kind} />
            {row.defect_code && <span>{defectLabel(row.defect_code)}</span>}
            {row.original_kind && row.original_kind !== row.kind && (
              <span className="text-muted">최초 {resultLabel[row.original_kind]}</span>
            )}
          </p>
          <p className="text-sm text-muted">
            {[sourceLabel[row.source_type], row.product_name, row.process !== '없음' && row.process,
              row.lot_no && 'LOT ' + row.lot_no, row.worker_name, timestamp(row.created_at)].filter(Boolean).join(' · ')}
          </p>
          {row.note && <p className="whitespace-pre-line text-sm">{row.note}</p>}
        </div>
        <div className="grid min-w-0 gap-3">
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="mb-1 text-sm font-semibold">관리자 판정</legend>
            {Object.entries(resultLabel).map(([key, text]) => (
              <label key={key} className={'flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border font-bold ' +
                (kind !== key ? 'border-border text-muted' : key === 'ok'
                  ? 'border-accent bg-accentSoft text-accent' : 'border-danger bg-dangerSoft text-danger')}>
                <input type="radio" name="kind" value={key} checked={kind === key} onChange={() => setKind(key)}
                  className={key === 'ok' ? 'accent-accent' : 'accent-danger'} />
                {text}
              </label>
            ))}
          </fieldset>
          {kind === 'ng' && <CodeSelect initial={row.defect_code || ''} />}
          <label className={label}>
            <span>품번{fixed ? ' (원본 품번 고정)' : !row.item_id && ' (선택)'}</span>
            <input name="item_id" value={item} onChange={(e) => setItem(e.target.value)} list="catalog-items"
              className={control + (fixed ? ' bg-surface2 text-muted' : '')} maxLength={80}
              disabled={fixed || stale} required={!!row.item_id} placeholder="MES 품번을 입력하거나 선택하세요." />
            <datalist id="catalog-items">{[...items].map((id) => <option key={id} value={id} />)}</datalist>
          </label>
          <ReviewerFields placeholder="판정 위치와 이유를 한 줄로 적어 주세요." />
          <p className={'rounded-xl p-3 text-sm ' + (item.trim() ? 'bg-accentSoft text-accent' : 'bg-warnSoft text-warn')}>
            {item.trim() ? '이후 같은 품번을 AI로 판정할 때 관리자가 확인한 견본을 우선 참고합니다.'
              : '품번을 지정하기 전까지 AI 비교에서 제외됩니다.'}
            {!fixed && ' 입력한 품번은 같은 사진의 자주검사와 불량기록에도 반영됩니다.'}
            {' '}견본 판정을 변경해도 원래 검사 결과와 MES 실적은 바뀌지 않습니다.
          </p>
        </div>
      </div>
      <PreviousReviews row={row} />
    </RecordDialog>
  );
}
