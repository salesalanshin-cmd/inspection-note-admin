'use client';

import { useEffect, useState } from 'react';
import { formatKstISODate, toKstDate } from '../../lib/kst';

export const labels = {
  production: '생산 실적', defects: '불량 검출률', self: '자주검사', activity: '기록 건수',
  ai: 'AI 일치율', checks: '설비점검·3정5S',
};
export const field = 'min-h-10 min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text disabled:bg-surface2 disabled:text-muted';
export const button = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-semibold text-text transition-colors hover:bg-surface2 disabled:cursor-not-allowed disabled:opacity-50';
export const primary = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';

export const shiftName = key => key === 'day' ? '주간' : key === 'night' ? '야간' : '미정';
export const dayLabel = worker => worker.displayName && worker.displayName !== worker.name
  ? worker.displayName + ' (' + worker.name + ')' : worker.name;
export const formatValue = (value, unit) => value == null ? '—' : value.toLocaleString('ko-KR') + unit;
export const duration = minutes => minutes == null ? '—' : minutes < 60 ? minutes + '분'
  : Math.floor(minutes / 60) + '시간' + (minutes % 60 ? ' ' + minutes % 60 + '분' : '');

export function wall(value) {
  return value ? toKstDate(value).toISOString().slice(0, 16) : '';
}

export function time(value, date) {
  if (!value) return '—';
  const local = wall(value);
  const prefix = date && formatKstISODate(value) !== date ? local.slice(5, 10) + ' ' : '';
  return prefix + local.slice(11);
}

export function useDaybook(params, revision = 0) {
  const search = params ? new URLSearchParams(params).toString() : '';
  const key = search + '/' + revision;
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!search) return undefined;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch('/api/daybook?' + search, { signal: controller.signal, cache: 'no-store' });
        const data = await response.json();
        if (!response.ok || data.error) throw new Error(data.error || '기록을 불러오지 못했습니다.');
        if (!controller.signal.aborted) setState({ key, data });
      } catch (error) {
        if (!controller.signal.aborted) setState({ key, error: error instanceof SyntaxError
          ? '세션과 관리자 로그인 상태를 확인해 주세요.' : error.message });
      }
    }
    load();
    return () => controller.abort();
  }, [key, search]);
  return state?.key === key ? state : { busy: true };
}

export function Notice({ error, warnings }) {
  if (!error && !warnings?.length) return null;
  return <div role="alert" className="rounded-lg border border-amber-200 bg-warnSoft px-4 py-3 text-sm text-warn">
    {error || warnings.join(' ')}
  </div>;
}
