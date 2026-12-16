import { useState } from 'react';
import Image from 'next/image';
import { ImageOff, Info } from 'lucide-react';
import { DEFECT_CODE_LABELS } from '../../lib/constants';

export const API = '/api/limit-samples';
export const KINDS = { ok: '허용한도', ng: '불량한도' };
export { PROCESS_HINTS as PROCESSES } from '../../lib/processHint';
export const input = 'min-h-11 min-w-0 rounded-xl border border-border bg-surface px-3 py-2 text-sm font-normal text-text focus:border-accent focus:ring-2 focus:ring-accent/20';
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50';
export const primary = button + ' bg-accent text-white hover:bg-blue-800';
export const secondary = button + ' border border-border bg-surface text-text hover:bg-surface2';
export const danger = button + ' bg-danger text-white hover:bg-red-800';

export function imageUrl(id) {
  return API + '/image?id=' + encodeURIComponent(id);
}

export function createdDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' });
}

export function defectLabel(code) {
  return DEFECT_CODE_LABELS[code] ? code + ' · ' + DEFECT_CODE_LABELS[code] : code;
}

export function DefectOptions() {
  return Object.keys(DEFECT_CODE_LABELS).map((code) => (
    <option key={code} value={code}>{defectLabel(code)}</option>
  ));
}

export function KindBadge({ kind }) {
  return (
    <span className={'rounded-md px-2.5 py-1 text-sm font-bold ' +
      (kind === 'ok' ? 'bg-accentSoft text-accent' : 'bg-dangerSoft text-danger')}>
      {KINDS[kind]}
    </span>
  );
}

export function AiNotice() {
  return (
    <p className="flex items-start gap-2 rounded-xl bg-accentSoft px-4 py-3 text-sm text-accent">
      <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
      불량 진단 시 해당 품번의 사용 중인 견본 사진이 외부 AI에 전송될 수 있습니다.
    </p>
  );
}

// Keep the session cookie on image requests. The Next image optimizer has no admin session.
export function Photo({ src, alt }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <span className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted">
      <ImageOff size={22} aria-hidden="true" />
      사진을 불러올 수 없습니다.
    </span>
  ) : (
    <Image src={src} alt={alt} fill unoptimized className="object-contain" onError={() => setFailed(true)} />
  );
}
