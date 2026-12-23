import { formatKstHm } from '../attendance/card.js';

export const reportMetrics = [
  ['production', '개'], ['defects', '개'], ['self', '/3'], ['activity', '건'], ['checks', '/1'], ['ai', '%'],
];

const join = (...values) => values.filter(Boolean).join(' · ');
const percent = (count, total) => total > 0 ? Math.round(count * 10000 / total) / 100 : null;

export function inspectionMetrics({
  current, photos, defects, conditions, check, activity, reviews, self, condition, hasWork, unavailable,
}) {
  const fives = activity.filter(r => r.kind === 'fives');
  const types = new Map();
  let registered = 0;
  for (const row of activity) {
    if (row.timelineOnly || (row.kind === 'inspection' && !row.incoming)) continue;
    registered++;
  }
  for (const row of activity.filter(r => r.kind === 'inspection')) {
    const label = row.title.replace(/^검사\s*·\s*/, '') || '기타 검사';
    if (!/^(완제품|최종)검사$/.test(label)) types.set(label, (types.get(label) || 0) + 1);
  }
  const extra = Array.from(types, ([title, count]) => ({ title, count }));
  const count = status => reviews.filter(s => s === status).length;
  const rate = current.bad == null ? null : percent(current.bad, current.total);
  const times = Array.from(new Set(fives.map(r => formatKstHm(r.at))));
  const mismatch = current.breakdown.length > 0 && current.bad != null &&
    current.breakdown.reduce((sum, line) => sum + line.qty, 0) !== current.bad;
  const info = {
    production: {
      value: current.total, detail: current.detail, groups: current.groups,
      pendingReview: current.pendingReview, uploaderFallback: current.uploaderFallback, pendingCount: current.pendingCount,
    },
    defects: {
      value: current.bad, count: defects.length, rate, breakdown: current.breakdown,
      mismatch, casting: current.process === '주조',
      detail: join('검출 ' + defects.length + '건', current.bad == null ? '수량 미확인' : current.bad + '개',
        rate == null ? null : '검출률 ' + rate + '%',
        current.breakdown.map(c => c.code + ' ' + c.qty + '개' + (c.bGradeQty ? ' (B급 ' + c.bGradeQty + '개)' : '')).join(', '),
        (() => {
          const bQty = current.breakdown.reduce((sum, c) => sum + (c.bGradeQty || 0), 0);
          return bQty ? 'B급 ' + bQty + '개 포함' : null;
        })(),
        mismatch && '불량코드 합계 확인 필요', current.process === '주조' && '주조 참고용'),
    },
    self: {
      value: self, condition, equipmentCheck: !!check, other: extra,
      equipmentTime: check ? formatKstHm(check.at) : null, equipmentName: check?.equipment || null,
      photoCount: photos.length, conditionCount: conditions.length,
      detail: join('자주검사 ' + self + '/3 (' + photos.length + '장)',
        '생산조건 ' + condition + '/3 (' + conditions.length + '장)',
        '설비점검 ' + (check ? join(check.equipment, formatKstHm(check.at)) : '미실시'),
        ...extra.map(r => r.title + ' ' + r.count + '건')),
    },
    activity: { value: registered, detail: '출퇴근 제외' },
    checks: {
      value: Number(fives.length > 0), times, count: fives.length,
      detail: fives.length ? join('3정5S 실시', times.join(', '),
        '사진 ' + fives.length + '장') : '3정5S 미실시',
    },
    ai: {
      value: percent(count('match'), reviews.length), matchCount: count('match'), reviewCount: reviews.length,
      over: count('over'), miss: count('miss'), code: count('code'),
      detail: reviews.length ? join('일치 ' + count('match') + '/' + reviews.length,
        '과검출 ' + count('over'), '미검출 ' + count('miss'), count('code') && '코드 차이 ' + count('code')) : 'AI 재판독 없음',
    },
  };
  return reportMetrics.map(([key, unit]) => {
    if (unavailable.has(key)) return { key, unit, value: null, incomplete: true, detail: '조회 불완전' };
    if (!hasWork) return { key, unit, value: null, detail: '기록 없음' };
    return { key, unit, ...info[key] };
  });
}
