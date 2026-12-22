'use client';

import { useEffect, useRef, useState } from 'react';
import ConfirmDialog from '../../components/ConfirmDialog';
import SignedImage from '../../components/SignedImage';
import { mayReferencePhoto, ReadingValue } from '../../components/InspectionReadingDetail';
import { requestPhotoReading } from '../../lib/inspection/clientApi';
import { OCR_BATCH_SIZE, hasReadingResult, unprocessedPhotos } from '../../lib/inspection/readingReport';
import { inspectionTime, roundLabels } from '../../lib/inspection/rounds';
import { conditionAction } from '../../lib/inspection/conditionCorrection';

const PAGE_SIZE = 20;
const button = 'rounded-xl border border-border bg-surface px-3 py-2 text-sm font-medium hover:bg-surface2 disabled:opacity-50';
const heading = 'sticky top-0 z-10 whitespace-nowrap bg-surface2 px-3 py-3 text-left font-semibold text-muted';

export default function ReadingTable({ report, onOpen, onRefresh, busy, onBusy }) {
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState([]);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState(0);
  const mounted = useRef(false);
  const scroller = useRef(null);
  const { rows, columns } = report;
  const visible = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const pending = unprocessedPhotos(visible, columns);
  const batch = pending.filter(photo => selection.includes(photo.id));
  const showReferences = batch.some(mayReferencePhoto);
  const pages = Math.ceil(rows.length / PAGE_SIZE);

  useEffect(() => {
    setSelection(current => current.filter(id => pending.some(photo => photo.id === id)));
  }, [report, page]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function move(next) {
    setSelection([]);
    setPage(next);
    scroller.current?.scrollTo({ top: 0 });
  }

  async function readSelected() {
    if (busy || !batch.length || batch.length > OCR_BATCH_SIZE) return;
    setConfirm(false);
    setDone(0);
    onBusy(true);
    let completed = 0, measured = 0, error = '';
    try {
      for (const photo of batch) {
        if (!mounted.current) return;
        const { reading } = await requestPhotoReading(photo.id);
        if (hasReadingResult(reading)) measured++;
        setDone(++completed);
      }
    } catch (e) {
      // Never resubmit after an ambiguous failure. Refresh to show what was saved.
      error = ' · 처리 중단 · ' + e.message;
    } finally {
      if (mounted.current) {
        onBusy(false);
        onRefresh('선택 ' + batch.length + '장 중 ' + completed + '장 응답 · 판독 결과 ' + measured + '장' + error);
      }
    }
  }

  return <section className="min-w-0 space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="font-bold">근무일·LOT별 수치 및 판정</h2>
        <p className="text-sm text-muted">행이나 사진을 누르면 확대 사진과 확인·수정 이력이 열립니다.</p>
      </div>
      {pending.length > 0 && <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={busy}
          onClick={() => setSelection(selection.length ? [] : pending.slice(0, OCR_BATCH_SIZE).map(photo => photo.id))}>
          {selection.length ? '선택 해제' : '이 페이지 미판독 ' + Math.min(pending.length, OCR_BATCH_SIZE) + '장 선택'}
        </button>
        <button type="button" className="rounded-xl bg-accent px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          disabled={busy || !selection.length} onClick={() => setConfirm(true)} aria-live="polite">
          {busy ? '판독 중 ' + done + '/' + selection.length : '미판독 사진 읽기 (' + selection.length + '장)'}
        </button>
      </div>}
    </div>
    <div ref={scroller} className="max-h-[65vh] overflow-auto rounded-2xl border border-border bg-surface" tabIndex={0}>
      <table className="w-full border-separate border-spacing-0 whitespace-nowrap text-left text-sm" aria-label="근무일·품번·LOT별 항목 수치·판정과 사진">
        <thead><tr>
          <th scope="col" className={heading + ' md:left-0 md:!z-20'}>품번 / LOT</th>
          <th scope="col" className={heading}>근무일 / 설비</th>
          <th scope="col" className={heading}>회차 / 상태</th>
          {columns.map(item => <th scope="col" key={item.id} className={heading}>
            <span className="block text-xs font-normal">{item.process}</span>{item.item_no}. {item.title}
          </th>)}
        </tr></thead>
        <tbody>{visible.map(({ header, photos }) => {
          const first = columns.find(item => photos.has(item.id));
          const openFirst = () => onOpen(photos.get(first.id).id);
          return <tr key={header.id} className="group cursor-zoom-in hover:bg-accentSoft" onClick={openFirst}>
            <th scope="row" className="md:sticky md:left-0 z-[1] border-t border-border bg-surface px-3 py-2 group-hover:bg-accentSoft">
              <button type="button" className="block text-left" onClick={e => { e.stopPropagation(); openFirst(); }}>
                <span className="block">{header.part_no || '품번 미입력'}</span>
                <span className="block text-accent">{header.lot_no || 'LOT 미입력'}</span>
              </button>
            </th>
            <td className="border-t border-border px-3 py-2">{header.work_date}<span className="block text-muted">{header.equipment_code}</span></td>
            <td className="border-t border-border px-3 py-2">{header.round_no}회차<span className="block text-muted">{roundLabels[header.round_status]}</span></td>
            {columns.map(item => {
              const photo = photos.get(item.id);
              const action = photo && conditionAction(header, photo.reading);
              return <td key={item.id} className="border-t border-border px-3 py-2">
                {!photo ? <span className="text-muted" aria-label="사진 없음">—</span>
                  : <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                    {!photo.reading && <input type="checkbox" className="h-4 w-4 accent-accent"
                      aria-label={[header.work_date, header.equipment_code, header.round_no + '회차', item.title, '판독 선택'].join(' ')}
                      checked={selection.includes(photo.id)}
                      disabled={busy || (selection.length >= OCR_BATCH_SIZE && !selection.includes(photo.id))}
                      onChange={e => setSelection(e.target.checked ? [...selection, photo.id] : selection.filter(id => id !== photo.id))}/>}
                    <button type="button" className="flex cursor-zoom-in items-center gap-2 text-left" onClick={() => onOpen(photo.id)}>
                      <span className="relative block h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-surface2">
                        <SignedImage url={photo.photo_url} alt={item.title + ' 사진'} bucket="defect-images" size="thumbnail" sizes="44px"/>
                      </span>
                      <span>{photo.item.type_missing && <span className="block text-xs text-danger">판정유형 미지정</span>}<ReadingValue reading={photo.reading}/><span className="block text-xs text-muted">{inspectionTime(photo.captured_at).slice(5)}</span></span>
                    </button>
                    {action && <button type="button" disabled={busy} className={button + ' text-accent'}
                      onClick={() => onOpen(photo.id)}>{action}</button>}
                  </div>}
              </td>;
            })}
          </tr>;
        })}</tbody>
      </table>
    </div>
    {pages > 1 && <div className="flex items-center justify-end gap-3 text-sm">
      <button type="button" className={button} disabled={busy || !page} onClick={() => move(page - 1)}>이전</button>
      <span>{page + 1} / {pages}</span>
      <button type="button" className={button} disabled={busy || page + 1 === pages} onClick={() => move(page + 1)}>다음</button>
    </div>}
    <ConfirmDialog open={confirm} title="미판독 사진 읽기" confirmLabel={selection.length + '장 판독 요청'}
      message={<>
        <span className="block">선택한 사진 {batch.length}장을 외부 OCR 서비스로 전송합니다.</span>
        {showReferences && <span className="mt-2 block">
          디케이메탈은 점검 사진 1장당 같은 설비·항목의 사진을 최대 2장까지 추가로 보낼 수 있습니다.
          화면 구성이 비슷한 사진을 우선 선택하며 작업자나 관리자가 확인한 수치와 단위도 함께 보냅니다.
        </span>}
        <span className="mt-2 block font-medium text-text">전송한 사진 수에 따라 판독 비용이 발생할 수 있습니다. 진행하시겠습니까?</span>
      </>}
      loading={busy} onCancel={() => setConfirm(false)} onConfirm={readSelected}/>
  </section>;
}
