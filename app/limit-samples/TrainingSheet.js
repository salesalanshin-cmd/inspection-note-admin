import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { Printer } from 'lucide-react';
import { Change, photoUrl, resultLabel, sourceLabel, timestamp } from './catalog';
import { primary, secondary } from './shared';

export default function TrainingSheet({ event, onClose }) {
  const ref = useRef(null);
  const [photo, setPhoto] = useState(event.available ? 'loading' : 'missing');
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  // Only the lesson is printed. Worker and manager names stay in the history list.
  return createPortal(
    <dialog id="sample-training" ref={ref} aria-label="작업자 교육 자료"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      className="max-h-none w-full max-w-full bg-surface p-0 text-text shadow-xl backdrop:bg-slate-900/50 sm:max-w-2xl sm:rounded-xl">
      <style>{`
        @media print {
          body:has(#sample-training) > :not(#sample-training) { display: none !important; }
          #sample-training, #sample-training > div, #sample-training article {
            display: block !important; position: static !important; width: 100% !important;
            height: auto !important; max-height: none !important; max-width: none !important;
            margin: 0 !important; padding: 0 !important; overflow: visible !important; box-shadow: none !important;
          }
          #sample-training::backdrop, #sample-training footer { display: none !important; }
          #sample-training .training-image { height: 92mm; }
          #sample-training p { font-size: 11pt; }
        }
      `}</style>
      <div className="flex max-h-[96dvh] flex-col">
        <article className="min-h-0 space-y-4 overflow-auto overscroll-contain p-5 sm:p-7">
          <header className="space-y-1 border-b border-border pb-3">
            <p className="text-sm font-bold text-accent">작업자 교육 자료 · {sourceLabel[event.source_type]}</p>
            <h2 className="text-2xl font-bold">{event.item_id || '품번 미지정'} · {resultLabel[event.kind]} 판정 사례</h2>
            <p className="text-sm text-muted">
              {[event.product_name !== event.item_id && event.product_name,
                event.process !== '없음' && event.process, event.lot_no && 'LOT ' + event.lot_no,
                timestamp(event.created_at) + ' 기준', '판정 ' + event.version + '회'].filter(Boolean).join(' · ')}
            </p>
          </header>
          {photo === 'missing' ? <p>원본 사진을 불러올 수 없습니다.</p> : (
            <div className="training-image relative h-[38dvh] bg-surface2">
              <Image src={photoUrl(event)} alt="교육용 판정 사례" fill unoptimized loading="eager" className="object-contain"
                onLoad={() => setPhoto('loaded')} onError={() => setPhoto('missing')} />
            </div>
          )}
          <Change event={event} />
          <section className="space-y-1">
            <h3 className="font-bold">판정 근거</h3>
            <p className="whitespace-pre-line">{event.reason}</p>
          </section>
          <p className="border-t border-border pt-3 text-sm text-muted">현장 적용 전 동일 품번의 최신 판정 기준을 확인하세요.</p>
        </article>
        <footer className="shrink-0 space-y-3 border-t border-border p-4">
          <p className="text-xs text-muted">사진과 판정 근거에 개인정보가 없는지 확인하세요. 인쇄 후 실제 교육을 진행하고 완료 기록을 남기세요.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={secondary} onClick={onClose}>닫기</button>
            <button type="button" className={primary} onClick={() => window.print()} disabled={photo === 'loading'}>
              <Printer size={16} aria-hidden="true" />{photo === 'missing' ? '사진 없이 인쇄' : '인쇄 · PDF 저장'}
            </button>
          </div>
        </footer>
      </div>
    </dialog>, document.body
  );
}
