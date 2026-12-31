'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, ImageOff, LoaderCircle, Minus, Plus, X } from 'lucide-react';
import { isOutsourceReturn, kindName, photoSlots, photoUrl, slotName } from '../../lib/incomingInspections';
import { toKstDate } from '../../lib/kst';

const fit = { scale: 1, x: 0, y: 0 };
const maxZoom = 10;
const control = 'inline-flex h-11 min-w-11 items-center justify-center rounded-lg hover:bg-surface2 disabled:opacity-30';
const arrow = 'absolute top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-slate-950/60 text-white hover:bg-slate-950/90 focus-visible:outline-white';

function stamp(value) {
  return value && Number.isFinite(Date.parse(value))
    ? toKstDate(value).toISOString().slice(0, 16).replace('T', ' ') : '';
}

function gesture(points, rect) {
  const [a, b = a] = points.values();
  return {
    x: (a.x + b.x - rect.width) / 2 - rect.left,
    y: (a.y + b.y - rect.height) / 2 - rect.top,
    distance: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1),
  };
}

function Picture({ row, photo, move }) {
  const stage = useRef(null);
  const image = useRef(null);
  const pointers = useRef(new Map());
  const current = useRef(fit);
  const [view, setView] = useState(fit);
  const [preview, setPreview] = useState('loading');
  const [original, setOriginal] = useState('idle');
  const loaded = preview === 'ready' || original === 'ready';
  const title = photo.slot + '. ' + slotName(row, photo.slot);
  const caption = [stamp(photo.at), photo.worker && '촬영자 ' + photo.worker].filter(Boolean).join(' · ');

  useEffect(() => {
    const resize = new ResizeObserver(() => {
      current.current = fit;
      setView(fit);
    });
    resize.observe(stage.current);
    return () => resize.disconnect();
  }, []);

  // Keep the part under the pinch midpoint in place, then constrain the image to the viewport.
  function zoom(value, from = fit, to = from) {
    const img = image.current;
    if (!img?.naturalWidth) return;
    const scale = Math.max(1, Math.min(maxZoom, value));
    const { clientWidth: w, clientHeight: h } = stage.current;
    const fitRatio = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    const last = current.current;
    function offset(axis, size, area) {
      const bound = Math.max(0, (size * fitRatio * scale - area) / 2);
      const next = to[axis] + (last[axis] - from[axis]) * scale / last.scale;
      return Math.max(-bound, Math.min(bound, next));
    }
    current.current = scale === 1 ? fit : { scale, x: offset('x', img.naturalWidth, w), y: offset('y', img.naturalHeight, h) };
    setView(current.current);
    if (scale > 1 && original === 'idle') setOriginal('loading');
  }

  function start(e) {
    if (!loaded || e.button !== 0 || pointers.current.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  function drag(e) {
    const points = pointers.current;
    if (!points.has(e.pointerId)) return;
    const bounds = e.currentTarget.getBoundingClientRect();
    const from = gesture(points, bounds);
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const to = gesture(points, bounds);
    zoom(current.current.scale * to.distance / from.distance, from, to);
  }

  function retry() {
    setOriginal('loading');
  }

  const layer = 'pointer-events-none absolute inset-0 h-full w-full select-none object-contain';
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div className="relative min-h-0 flex-1 overflow-hidden bg-slate-950 text-white" ref={stage}>
      <div className={'absolute inset-0 touch-none overflow-hidden ' + (view.scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in')}
        onPointerDown={start} onPointerMove={drag} onLostPointerCapture={e => pointers.current.delete(e.pointerId)}
        onDoubleClick={e => {
          const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
          zoom(view.scale === 1 ? 2 : 1, { x: e.clientX - left - width / 2, y: e.clientY - top - height / 2 });
        }}>
        <div className="absolute inset-0" style={{ transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')' }}>
          {preview !== 'error' && original !== 'ready' &&
            <img className={layer} src={photoUrl(row, photo, 'preview')} alt={title} draggable={false}
              ref={image} onLoad={() => setPreview('ready')} onError={() => { setPreview('error'); retry(); }} />}
          {(original === 'loading' || original === 'ready') &&
            <img className={layer + (original === 'ready' ? '' : ' opacity-0')} src={photoUrl(row, photo, 'original')}
              alt={title} draggable={false} ref={original === 'ready' ? image : null}
              onLoad={() => setOriginal('ready')} onError={() => setOriginal('error')} />}
        </div>
      </div>
      {!loaded && original !== 'error' &&
        <div role="status" className="pointer-events-none absolute inset-0 grid place-items-center">
          <LoaderCircle className="animate-spin" aria-label="사진 불러오는 중" />
        </div>}
      {loaded && original === 'loading' && <span role="status" className="absolute left-3 top-3 rounded-md bg-black/70 px-3 py-1 text-xs">원본 불러오는 중</span>}
      {original === 'error' &&
        <div role="alert" className="absolute inset-x-0 bottom-3 flex flex-wrap items-center justify-center gap-x-3 bg-black/75 p-2 text-xs">
          {loaded ? '원본을 불러오지 못해 미리보기를 표시합니다.' : '사진을 불러올 수 없습니다.'}
          <button type="button" onClick={retry} className="min-h-10 px-2 font-bold underline">다시 시도</button>
        </div>}
      {move && <>
        <button type="button" aria-label="이전 사진" className={arrow + ' left-2'} onClick={() => move(-1)}><ChevronLeft /></button>
        <button type="button" aria-label="다음 사진" className={arrow + ' right-2'} onClick={() => move(1)}><ChevronRight /></button>
      </>}
    </div>
    <div className="flex shrink-0 items-center justify-between gap-1 border-b border-border px-3 py-2 sm:px-5 sm:border-0">
      <div aria-live="polite" className="min-w-0">
        <h3 className="font-bold leading-tight">{title}</h3>
        <p className="text-xs text-muted">{caption}</p>
      </div>
      <div className="flex shrink-0 items-center text-sm">
        <button type="button" className={control} onClick={() => zoom(view.scale / 1.5)} disabled={!loaded || view.scale <= 1} aria-label="축소"><Minus size={18} /></button>
        <button type="button" className={control + ' font-semibold tabular-nums text-accent'} onClick={() => zoom(1)} disabled={!loaded} title="화면에 맞춤" aria-label="화면에 맞춤">
          {view.scale === 1 ? '맞춤' : Number(view.scale.toFixed(1)) + '×'}
        </button>
        <button type="button" className={control} onClick={() => zoom(view.scale * 1.5)} disabled={!loaded || view.scale >= maxZoom} aria-label="확대"><Plus size={18} /></button>
      </div>
    </div>
  </div>;
}

function Thumbnail({ row, slot, photo, active, select }) {
  const [failed, setFailed] = useState(false);
  const button = useRef(null);
  useEffect(() => {
    if (active) button.current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  const title = slot + '. ' + slotName(row, slot);
  return <button type="button" ref={button} onClick={select} aria-pressed={active} disabled={!photo}
    className={'flex w-24 shrink-0 flex-col items-center gap-1.5 rounded-xl border p-1.5 text-left sm:w-full sm:flex-row sm:gap-3 sm:p-2 ' +
      (active ? 'border-accent bg-accentSoft text-accent ring-1 ring-inset ring-accent' :
        photo ? 'border-transparent hover:bg-surface2' : 'border-transparent text-muted')}>
    <span className="grid h-12 w-full shrink-0 place-items-center overflow-hidden rounded-md bg-surface2 text-muted sm:h-14 sm:w-16">
      {photo && !failed
        ? <img src={photoUrl(row, photo, 'thumb')} alt="" className="h-full w-full object-cover" onError={() => setFailed(true)} />
        : photo ? <ImageOff size={18} /> : <span className="text-xs">{isOutsourceReturn(row) && slot===7 ? '선택' : '미등록'}</span>}
    </span>
    <span className="min-w-0 max-w-full truncate text-xs font-semibold sm:whitespace-normal sm:text-sm" title={title}>{title}</span>
  </button>;
}

export default function PhotoViewer({ row, initialSlot, onClose }) {
  const dialog = useRef(null);
  const close = useRef(null);
  const slots = photoSlots(row);
  const choices = slots.map(slot => row.photos.find(p => Number(p.slot) === slot)).filter(Boolean);
  const [slot, setSlot] = useState(Number(initialSlot));
  const photo = choices.find(p => Number(p.slot) === slot) || choices[0];
  const index = choices.indexOf(photo);
  function move(step) {
    setSlot(Number(choices[(index + step + choices.length) % choices.length].slot));
  }

  useEffect(() => {
    const element = dialog.current;
    const before = document.documentElement.style.overflow;
    element.showModal();
    close.current.focus({ preventScroll: true });
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = before;
      element.close();
    };
  }, []);

  // A zoom button can disappear or become disabled on a slot change.
  // Keep keyboard navigation on the open dialog for the entire viewing session.
  useEffect(() => {
    function onKey(e) {
      if (!dialog.current?.open || choices.length < 2 || e.metaKey || e.altKey || e.ctrlKey ||
          !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      move(e.key === 'ArrowLeft' ? -1 : 1);
      if (!dialog.current.contains(document.activeElement)) close.current.focus({preventScroll:true});
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  return <dialog ref={dialog} aria-label="수입검사 사진"
    className="fixed inset-0 m-auto h-[100dvh] max-h-full w-full max-w-full overflow-hidden bg-surface p-0 text-text shadow-2xl backdrop:bg-slate-950/70 md:h-[92dvh] md:w-[94vw] md:max-w-6xl md:rounded-xl"
    onCancel={e => { e.preventDefault(); onClose(); }}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
    <div className="flex h-full min-h-0 flex-col pb-[env(safe-area-inset-bottom)]">
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2 sm:gap-4 sm:px-5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold text-accent">{kindName(row.kind)} · {row.date} · 사진 {choices.length}/{slots.length}</p>
          <h2 className="truncate font-bold sm:text-lg">{[row.itemCode, row.itemName, row.lot && 'LOT ' + row.lot].filter(Boolean).join(' · ') || '수입검사 사진'}</h2>
        </div>
        {photo && <a download href={photoUrl(row, photo, 'download')}
          className="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-semibold text-white hover:opacity-90" aria-label="원본 다운로드">
          <Download size={17} /><span className="hidden sm:inline">원본 다운로드</span>
        </a>}
        <button type="button" ref={close} aria-label="닫기" className={control} onClick={onClose}><X size={22} /></button>
      </header>
      {photo ? <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <Picture key={photo.id} row={row} photo={photo} move={choices.length > 1 ? move : null} />
        <nav aria-label="검사 사진 목록" className="flex shrink-0 gap-1 overflow-auto p-2 sm:w-44 md:w-56 sm:flex-col sm:border-l sm:border-border lg:w-64">
          {slots.map(n => <Thumbnail key={n} row={row} slot={n} photo={choices.find(p => Number(p.slot) === n)}
            active={Number(photo.slot) === n} select={() => setSlot(n)} />)}
        </nav>
      </div> : <p className="m-auto text-muted">등록된 검사 사진이 없습니다.</p>}
    </div>
  </dialog>;
}
