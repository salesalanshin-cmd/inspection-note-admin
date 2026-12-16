import { DEFECT_CODE_LABELS } from '../lib/constants';

const PART_SOURCES = {
  record: '저장된 품번',
  reviewed: '관리자 확인 품번',
  mapping: '제품명 매핑',
  input: '입력한 품번',
};

export function DefectAiNotice({ id }) {
  return (
    <p id={id} className="text-xs leading-relaxed text-muted">
      판정 시 전체 사진과 마킹 확대 사진을 외부 AI에 전송합니다. 같은 품번의 한도견본, 자주검사·불량 사진과 관리자 판정 사유가 있으면 함께 전송해 비교합니다.{' '}
      <a href="/limit-samples" target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline">
        한도견본·품번 매핑
      </a>
    </p>
  );
}

export default function DefectAiReferences({ result }) {
  const { references, location, comparison } = result || {};
  if (!references && !location && !comparison) return null;

  const { itemId, partSource, markCount, focusCount, samples, history, warnings, promptVersion } = references || {};
  const counts = [
    Number.isInteger(markCount) && `마킹 ${markCount}개`,
    Number.isInteger(focusCount) && `확대 영역 ${focusCount}개`,
    Array.isArray(samples) && `한도견본 ${samples.length}장`,
    Array.isArray(history) && `과거 사진 ${history.length}장`,
  ].filter(Boolean);

  return (
    <section aria-label="AI 판정 근거" className="space-y-1.5 break-words rounded-xl bg-surface2 px-3 py-2 text-xs leading-relaxed text-muted">
      {location && <p><span className="font-medium text-text">불량 위치</span> {location}</p>}
      {comparison && <p><span className="font-medium text-text">비교 결과</span> {comparison}</p>}
      {itemId ? (
        <p className="font-medium text-text">{PART_SOURCES[partSource] || '판정 품번'} {itemId}</p>
      ) : partSource === 'none' ? (
        <p className="font-medium text-warn">판정 품번 미확인</p>
      ) : null}
      {counts.length > 0 && <p>{counts.join(' · ')}</p>}
      {Array.isArray(samples) && samples.map((sample) => (
        <p key={`${sample.source}-${sample.id}`}>
          <a
            href={`/api/limit-samples/catalog/image?source=${encodeURIComponent(sample.source || 'manual')}&id=${encodeURIComponent(sample.id)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-accent underline"
          >
            {sample.kind === 'ok' ? '양품(OK)' : '불량(NG)'} 견본
            {sample.revision != null && ` · 개정 ${sample.revision}`}
          </a>
          {' · '}{sample.version > 0 ? `관리자 확인 ${sample.version}회` :
            sample.source === 'good' || sample.source === 'defect' ? '자동 수집 · 미확정' : '수동 등록'}
          {sample.code && ` · ${sample.code} ${DEFECT_CODE_LABELS[sample.code] || ''}`}
          {Number.isFinite(sample.similarity) && ` · 사진 유사도 ${Math.round(sample.similarity * 100)}%`}
          {sample.note && ` — ${sample.note}`}
        </p>
      ))}
      {Array.isArray(history) && history.map((row) => (
        <p key={row.id} title={row.id}>
          과거 판정 {row.code} {DEFECT_CODE_LABELS[row.code]}
          {Number.isFinite(row.similarity) && ` · 사진 유사도 ${Math.round(row.similarity * 100)}%`}
        </p>
      ))}
      {Array.isArray(warnings) && warnings.map((warning, index) => (
        <p key={index} className="font-medium text-warn">{warning}</p>
      ))}
      {promptVersion && <p className="text-[11px]">프롬프트 버전 {promptVersion}</p>}
    </section>
  );
}
