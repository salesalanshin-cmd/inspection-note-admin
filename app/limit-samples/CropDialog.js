import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { secondary } from './shared';
import { RecordDialog, catalog, photoUrl, sourceLabel, useCatalogSave } from './catalog';
import { ReviewerFields, recordRef } from './ReviewDialog';

const minSize = 0.01;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const percent = (n) => n * 100 + '%';
const round = (n) => Math.round(n * 100000) / 100000;

function point(e) {
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
    y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
  };
}

function adjust(start, mode, dx, dy) {
  const { x, y, w, h } = start;
  if (mode === 'move') return { ...start, x: clamp(x + dx, 0, 1 - w), y: clamp(y + dy, 0, 1 - h) };
  const left = mode.includes('w') ? clamp(x + dx, 0, x + w - minSize) : x;
  const top = mode.includes('n') ? clamp(y + dy, 0, y + h - minSize) : y;
  const right = mode.includes('e') ? clamp(x + w + dx, x + minSize, 1) : x + w;
  const bottom = mode.includes('s') ? clamp(y + h + dy, y + minSize, 1) : y + h;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function CropFrame({ row, box, onChange, aspect, onLoad, onError }) {
  const drag = useRef(null);
  function begin(e) {
    if (!box || !aspect || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { ...point(e), id: e.pointerId, box, mode: e.target.closest('[data-handle]')?.dataset.handle };
  }
  function move(e) {
    const start = drag.current;
    if (!start || start.id !== e.pointerId) return;
    const p = point(e);
    const dx = p.x - start.x;
    const dy = p.y - start.y;
    if (start.mode) onChange(adjust(start.box, start.mode, dx, dy));
    else if (Math.abs(dx) >= minSize && Math.abs(dy) >= minSize) {
      onChange({ x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(dx), h: Math.abs(dy) });
    }
  }
  function keyboard(e) {
    const step = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step || !box || !aspect) return;
    e.preventDefault();
    onChange(adjust(box, e.shiftKey ? 'se' : 'move', step[0] / 100, step[1] / 100));
  }
  return (
    <div className="grid min-h-40 place-items-center rounded-xl bg-slate-900 p-2">
      <div className="relative w-full touch-none select-none overflow-hidden outline-offset-2 focus-visible:outline focus-visible:outline-accent"
        style={{ aspectRatio: aspect || 1, maxWidth: (aspect || 1) * 52 + 'dvh', cursor: 'crosshair' }}
        role="group" aria-label="견본 영역 조정" aria-describedby="crop-help" tabIndex={0}
        onKeyDown={keyboard} onPointerDown={begin} onPointerMove={move}
        onLostPointerCapture={() => { drag.current = null; }}>
        <Image src={photoUrl(row) + '&size=original'} alt="영역 조정용 원본 사진" loading="eager" draggable={false}
          fill unoptimized className="pointer-events-none object-contain"
          onLoad={(e) => onLoad(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} onError={onError} />
        {box && aspect > 0 && (
          <div data-handle="move" className="absolute cursor-move outline outline-2 -outline-offset-2 outline-white"
            style={{ left: percent(box.x), top: percent(box.y), width: percent(box.w), height: percent(box.h),
              boxShadow: '0 0 0 100vmax rgb(2 6 23 / 65%)' }}>
            {['nw', 'ne', 'sw', 'se'].map((corner) => <span key={corner} data-handle={corner}
              className="absolute grid size-7 place-items-center"
              style={{ [corner[0] === 'n' ? 'top' : 'bottom']: -9, [corner[1] === 'w' ? 'left' : 'right']: -9,
                cursor: corner + '-resize' }}>
              <span className="size-4 rounded-full border-2 border-white bg-accent shadow" />
            </span>)}
          </div>
        )}
      </div>
    </div>
  );
}

export default function CropDialog({ row, onClose, onSaved }) {
  const [info, setInfo] = useState(null);
  const [edit, setEdit] = useState(null);
  const [reset, setReset] = useState(false);
  const [aspect, setAspect] = useState(0);
  const [loadError, setLoadError] = useState('');
  const { saving, save, error, setError } = useCatalogSave(onSaved);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ source: row.source_type, id: row.id });
    async function load() {
      try {
        const response = await fetch(catalog + '/crop?' + query, { signal: controller.signal, cache: 'no-store' });
        const result = await response.json();
        if (!response.ok || !result?.crop || !result.stamp) throw new Error(result?.error || '사진 영역을 조회할 수 없습니다.');
        if (result.stamp !== row.stamp) throw new Error('사진 정보가 변경되었습니다. 목록을 새로고침하세요.');
        if (!controller.signal.aborted) setInfo(result);
      } catch (err) {
        if (!controller.signal.aborted) setLoadError(err instanceof TypeError ? '사진에 연결할 수 없습니다.' : err.message);
      }
    }
    load();
    return () => controller.abort();
  }, [row]);

  const box = edit || (reset ? info?.auto_crop : info?.crop);
  const disabled = !!loadError || !info || !aspect || (!edit && !reset);
  function submit(e) {
    e.preventDefault();
    if (disabled) return;
    const form = new FormData(e.currentTarget);
    const manager = form.get('manager').trim();
    const reason = form.get('reason').trim();
    if (!manager || !reason) return setError('관리자 이름과 변경 사유를 입력하세요.');
    const crop = reset ? null : {
      x: round(box.x), y: round(box.y),
      w: round(round(box.x + box.w) - round(box.x)), h: round(round(box.y + box.h) - round(box.y)),
    };
    save('POST', { action: 'crop', ...recordRef(row), crop, manager, reason },
      reset ? '자동 영역으로 복원했습니다.' : '비교할 사진 영역을 저장했습니다.');
  }
  return (
    <RecordDialog title="사진 영역 조정" action={reset ? '자동 영역으로 복원' : '영역 저장'} large
      saving={saving} error={loadError || error} disabled={disabled} onClose={onClose} onSubmit={submit}>
      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.6fr)_minmax(16rem,1fr)]">
        <div className="min-w-0 space-y-3">
          <CropFrame row={row} box={box} aspect={aspect} onLoad={setAspect}
            onError={() => setLoadError('원본 사진을 가져올 수 없습니다.')}
            onChange={(next) => {
              const w = Math.max(minSize, next.w), h = Math.max(minSize, next.h);
              setEdit({ x: clamp(next.x, 0, 1 - w), y: clamp(next.y, 0, 1 - h), w, h });
              setReset(false);
            }} />
          <p id="crop-help" className="text-sm text-muted">테두리 안을 끌면 이동하고, 모서리를 끌면 크기가 바뀝니다. 바깥을 끌어 새 영역을 만들 수 있습니다.
            방향키로 이동하고 Shift와 방향키로 크기를 조정할 수도 있습니다.</p>
        </div>
        <div className="grid min-w-0 gap-4">
          <p className="text-sm text-muted">{[sourceLabel[row.source_type], row.item_id || '품번 미지정', row.worker_name].filter(Boolean).join(' · ')}</p>
          {!info && !loadError && <p role="status">사진 영역을 확인하는 중…</p>}
          {info && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>{edit || (!reset && info.crop_source === 'manual') ? '수동 영역' : '자동 영역'}</strong>
                {box && <span className="text-sm text-muted">너비 {Math.round(box.w * 100)}% · 높이 {Math.round(box.h * 100)}%</span>}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!edit && !reset} className={secondary}
                  onClick={() => { setEdit(null); setReset(false); }}><RotateCcw size={15} />되돌리기</button>
                <button type="button" className={secondary} disabled={reset || (!edit && info.crop_source === 'auto')}
                  onClick={() => { setEdit(null); setReset(info.crop_source === 'manual'); }}>자동 영역 적용</button>
              </div>
              {info.low_resolution && <p role="status" className="rounded-lg bg-warnSoft p-3 text-sm text-warn">해상도가 낮습니다. 제품을 더 가까이 찍어 주세요.</p>}
            </>
          )}
          <ReviewerFields placeholder="예) 부품 가장자리까지 포함" />
          <p className="text-sm text-muted">선택 영역은 목록과 AI 비교에 반영됩니다. 원본 사진과 양품·불량 판정은 그대로 유지됩니다.</p>
        </div>
      </div>
    </RecordDialog>
  );
}
