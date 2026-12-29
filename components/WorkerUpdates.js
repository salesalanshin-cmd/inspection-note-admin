'use client';

import { History, RefreshCw } from 'lucide-react';
import { toKstDate } from '../lib/kst';

const statuses = {
  current: ['최신 적용', 'bg-goodSoft text-good'],
  previous: ['이전 버전', 'bg-warnSoft text-warn'],
  offline: ['배포 후 미접속', 'bg-surface2 text-muted'],
  minimum: ['필수 버전 미달', 'bg-dangerSoft text-danger'],
  unknown: ['확인 불가', 'bg-surface2 text-muted'],
  none: ['기기 미보고', 'bg-surface2 text-muted'],
};
const platformNames = { ios: 'iPhone', android: 'Android' };
const time = value => Number.isFinite(Date.parse(value))
  ? toKstDate(value).toISOString().slice(5,16).replace('-', '/').replace('T', ' ') : '미확인';

export function UpdateBadge({ update, detail = false }) {
  if (!update) return <span className="text-xs text-muted">—</span>;
  const { status, device, release, minimum } = update;
  const [label, style] = statuses[status];
  const info = device?.info || {};
  return <div className="space-y-1 text-xs leading-4">
    <span className={'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 font-semibold ' + style}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />{label}
    </span>
    {device && !detail && <>
      <div className="whitespace-nowrap text-text">{platformNames[info.platform] || '기기'} {info.appVersion || '—'} ({info.build || '—'})</div>
      <div className="whitespace-nowrap text-muted">접속 {time(device.last_seen)}</div>
    </>}
    {detail && <div className="whitespace-nowrap text-muted">
      {release?.createdAt ? '배포 ' + time(release.createdAt) : '배포 기준 미확인'}
    </div>}
    {status === 'minimum' && !detail && <div className="text-danger">최소 {minimum}</div>}
  </div>;
}

export default function WorkerUpdates({ health, platform, setPlatform, filter, setFilter, counts }) {
  const { state, error, loading, refresh } = health;
  const unavailable = state && (!state.updates?.length || state.updates.some(r => !r.updateId));
  function choice(value, title, count, color) {
    const active = filter === value;
    return <button type="button" key={value} aria-pressed={active}
      onClick={() => setFilter(active ? '' : value)}
      className={'inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-sm font-medium transition-colors ' +
        (active ? 'border-accent bg-accent text-white' : 'border-border bg-surface text-text hover:bg-surface2')}>
      {color && <span aria-hidden="true" className={'h-2 w-2 rounded-full bg-current ' + (active ? '' : color)} />}
      {title}<b className={'tabular-nums ' + (active ? 'text-white' : 'text-accent')}>{count || 0}</b>
    </button>;
  }
  return <section aria-label="작업자별 앱 업데이트" className="space-y-2.5 rounded-xl border border-border bg-surface p-3 md:px-4">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-1 text-sm font-semibold">앱 업데이트</h2>
      <select className="min-h-9 rounded-lg border border-border bg-surface px-2 text-sm text-text" aria-label="휴대폰 운영체제"
        value={platform} onChange={event => { setPlatform(event.target.value); if (filter === 'none') setFilter(''); }}>
        <option value="">전체 기기</option><option value="android">안드로이드</option><option value="ios">아이폰</option>
      </select>
      <button type="button" aria-haspopup="dialog" onClick={() => health.setErrorDevice('')}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-2.5 text-sm font-medium text-accent hover:bg-accentSoft">
        <History size={15} aria-hidden="true" />MES 통신 오류 이력
      </button>
      <div className="ml-auto flex items-center gap-2">
        <span className="text-xs text-muted" role="status">{loading ? '조회 중…' : state ? time(state.checkedAt) + ' KST 기준' : ''}</span>
        <button type="button" disabled={loading} onClick={refresh} aria-label="앱 업데이트 상태 새로고침"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-2.5 text-sm hover:bg-surface2 disabled:opacity-50">
          <RefreshCw className={loading ? 'animate-spin' : ''} size={14} />새로고침
        </button>
      </div>
    </div>
    {error && <p className="text-sm text-danger" role="alert">{error}{state && ' 마지막으로 조회한 결과입니다.'}</p>}
    {unavailable && <p className="text-sm text-warn" role="status">일부 배포 정보를 받지 못했습니다. 해당 기기는 확인 불가로 표시합니다.</p>}
    {counts && <>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="업데이트 상태 필터">
        {choice('', '전체', counts.all)}
        {choice('pending', '미반영만', counts.pending)}
        {Object.entries(statuses).map(([key, [label, style]]) =>
          (key === 'none' && platform) || (key === 'unknown' && !counts[key] && filter !== key)
            ? null : choice(key, label, counts[key], style.split(' ')[1]))}
      </div>
      <p className="text-xs leading-relaxed text-muted">
        선택한 기기 종류에서 작업자별 마지막 접속 1건을 기준으로 집계합니다. 미반영은 이전 버전과 필수 버전 미달을 합한 인원입니다.
      </p>
    </>}
  </section>;
}
