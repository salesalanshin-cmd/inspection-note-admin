'use client';

import { useEffect, useState } from 'react';
import { formatKstISODate, toKstDate } from '../../lib/kst';

export const labels = {
  production: '생산 실적', defects: '불량 검출', self: '검사', activity: '기록 활용도',
  checks: '3정5S', ai: 'AI 일치율',
};
export const field = 'min-h-10 min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text disabled:bg-surface2 disabled:text-muted';
export const button = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-semibold text-text transition-colors hover:bg-surface2 disabled:cursor-not-allowed disabled:opacity-50';
export const primary = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50';

export const shiftName = key => key === 'day' ? '주간' : key === 'night' ? '야간' : '미정';
export const dayLabel = worker => worker.displayName && worker.displayName !== worker.name
  ? worker.displayName + ' (' + worker.name + ')' : worker.name;
export const formatValue = (value, unit) => value == null ? '—' : value.toLocaleString('ko-KR') + unit;
export const productionValue = m => m.value == null
  ? ({machine:'호기 미확인',counter:'카운트 없음',tonnage:'금형 톤수 미확인',goal:'기준 샷 미등록',
      assignment:'담당 구간 미확인',unavailable:'조회 미완료'}[m.missingReason] || '기록 없음')
  : formatValue(m.unit==='%' ? Math.round(m.value) : m.value,m.unit);
export const shotLine = s => formatValue(s.count,' 샷') + ' / 기준 ' + formatValue(s.goal,'') +
  ' (' + (s.tonnage ? s.tonnage+'톤 ' : '') + (s.equipmentName || s.equipment) + ')';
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

async function fetchPart(params,signal) {
  const response=await fetch('/api/daybook?'+new URLSearchParams({...params,r1:'1',r14:'1',r14r1:'1',r18:'1'}), {signal,cache:'no-store'});
  const data=await response.json();
  if(!response.ok || data.error) throw new Error(data.error || '기록을 불러오지 못했습니다.');
  return data;
}

async function fetchReport(search,signal) {
  const p=Object.fromEntries(new URLSearchParams(search));
  if(p.view!=='range' || p.name || !p.start || !p.end) return fetchPart(p,signal);
  const plus=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10);
  const days=[],stops=[],warnings=new Set(),aliases=new Map();
  let workers=[];
  for(let start=p.start;start<=p.end;start=plus(start,7)){
    const end=plus(start,6)<p.end ? plus(start,6):p.end;
    const part=await fetchPart({...p,start,end},signal);
    workers=part.workers;
    days.push(...part.days);
    stops.push(...(part.reviewQueue?.stops||[]));
    for(const row of part.reviewQueue?.aliases||[]){
      const old=aliases.get(row.sourceId);
      aliases.set(row.sourceId,{...row,count:row.count+(old?.count||0),
        events:[...(old?.events||[]),...(row.events||[])]});
    }
    for(const w of part.warnings||[])warnings.add(w);
  }
  return {workers,days,warnings:[...warnings],reviewQueue:{stops,aliases:[...aliases.values()]}};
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
        const data=await fetchReport(search,controller.signal);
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
