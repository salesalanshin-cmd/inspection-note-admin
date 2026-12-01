import { DEFECT_CODE_DEFINITIONS } from './defectCodeDefinitions.js';

// 관리자용 앱 설정값. 필요에 따라 여기서 숫자만 바꾸면 전체 대시보드/미준수 판정에 반영됩니다.

// 정기 검사(불량/양품 기록) 미준수 판정 기준 - 최근 기록이 이 일수보다 오래되면 "미준수"
export const INSPECTION_CYCLE_DAYS = 7;

// 3정5S 기록 미준수 판정 기준
export const FIVES_CYCLE_DAYS = 7;

// 대시보드 추세 차트에 보여줄 최근 일수
export const TREND_RANGE_DAYS = 14;

/** worker_directory.process 값 (주조/사상/가공/검사/기타). null은 미지정 */
export const WORKER_PROCESSES = ['주조', '사상', '가공', '검사', '기타'];

/** worker_directory.role — 모바일 앱 화면 분기용 (권한 아님) */
export const WORKER_ROLES = [
  { value: 'inspector', label: '검사자' },
  { value: 'worker', label: '작업자' },
  { value: 'manager', label: '관리자' },
];

/** worker_directory.lang — 앱 UI·콘텐츠 번역 언어 (nationality와 별개) */
export const WORKER_LANGS = [
  { value: 'ko', label: '한국어' },
  { value: 'vi', label: '베트남어' },
  { value: 'km', label: '캄보디아어' },
  { value: 'th', label: '태국어' },
  { value: 'en', label: '영어' },
  { value: 'uz', label: '우즈베크어' },
  { value: 'ne', label: '네팔어' },
  { value: 'kk', label: '카자흐어' },
  { value: 'id', label: '인도네시아어' },
  { value: 'si', label: '싱할라어 (සිංහල)' },
];

/** 국적 → 권장 lang (제안 문구용, 자동 변경하지 않음) */
export const NATIONALITY_LANG_HINTS = {
  베트남: 'vi',
  캄보디아: 'km',
  태국: 'th',
  우즈베키스탄: 'uz',
  네팔: 'ne',
  카자흐스탄: 'kk',
  인도네시아: 'id',
  스리랑카: 'si',
};

const WORKER_ROLE_VALUES = new Set(WORKER_ROLES.map((r) => r.value));
const WORKER_LANG_VALUES = new Set(WORKER_LANGS.map((l) => l.value));

export function normalizeWorkerRole(role) {
  return WORKER_ROLE_VALUES.has(role) ? role : 'inspector';
}

export function normalizeWorkerLang(lang) {
  return WORKER_LANG_VALUES.has(lang) ? lang : 'ko';
}

export function workerRoleLabel(role) {
  return WORKER_ROLES.find((r) => r.value === role)?.label ?? '검사자';
}

export function workerLangLabel(lang) {
  return WORKER_LANGS.find((l) => l.value === lang)?.label ?? '한국어';
}

/** 현황 화면 공정 필터 기본값 — 처음 열면 주조 담당자만 표시 */
export const DEFAULT_PROCESS_FILTER = '주조';

/** 공정 필터 "전체" — 미지정(process null) 작업자 포함 */
export const PROCESS_FILTER_ALL = 'all';

/** 초·중·종품 검사 시간대 (근무일 workDate 기준 로컬 시각, 종료 시각은 미포함) */
export const SHIFT_WINDOWS = {
  day: {
    초품: ['08:00', '13:00'],
    중품: ['13:00', '18:00'],
    종품: ['18:00', '20:00'],
  },
  night: {
    초품: ['20:00', '01:00'],
    중품: ['01:00', '05:00'],
    종품: ['05:00', '08:00'],
  },
};

/** 근무일 기준 단계별 일자 오프셋 (getShiftStageWindow 내부용) */
export const SHIFT_STAGE_DAY_OFFSETS = {
  day: {
    초품: { start: 0, end: 0 },
    중품: { start: 0, end: 0 },
    종품: { start: 0, end: 0 },
  },
  night: {
    초품: { start: 0, end: 1 },
    중품: { start: 1, end: 1 },
    종품: { start: 1, end: 1 },
  },
};

export const SHIFT_STAGES = ['초품', '중품', '종품'];

/** 각 검사 시간대 앞뒤로 허용하는 여유 시간(분). 경계에서 살짝 벗어난 사진도 해당 단계로 인정. */
export const STAGE_GRACE_MINUTES = 15;

/**
 * 퇴근 정시 보정 폭(분).
 * 퇴근 신호가 정책 종료보다 0분 초과~이 값 이하로 이를 때만 종료 시각으로 맞춘다.
 */
export const CLOCK_OUT_ON_TIME_ADJUST_MINUTES = 30;

/**
 * defect_stage → 초·중·종품 정규화
 * Supabase 실측: '주조'|'사상'|'가공' (공정명으로 저장된 경우 포함)
 */
export const DEFECT_STAGE_MAP = {
  초품: '초품',
  중품: '중품',
  종품: '종품',
  initial: '초품',
  middle: '중품',
  final: '종품',
  first: '초품',
  mid: '중품',
  last: '종품',
  주조: '초품',
  사상: '중품',
  가공: '종품',
};

export function normalizeDefectStage(stage) {
  if (!stage) return null;
  return DEFECT_STAGE_MAP[stage] ?? DEFECT_STAGE_MAP[stage.trim()] ?? null;
}

// 알려진 불량 코드 -> 한글 라벨 (DEFECT_CODE_DEFINITIONS 기반, 없는 코드는 defect_type 사용)
export const DEFECT_CODE_LABELS = Object.fromEntries(
  DEFECT_CODE_DEFINITIONS.map((d) => [d.code, d.label])
);

/** 문서스캔 DOC 오류 코드 */
export const DOC_ERROR_CODES = {
  'DOC-001': '항목 누락',
  'DOC-002': '식별 불가',
  'DOC-003': '사진 불량',
  'DOC-004': '촬영 불량',
  'DOC-005': '해상도 부족',
  'DOC-006': '입력 오류',
  'DOC-007': '수정 흔적',
  'DOC-999': '기타',
};

export const DOC_ERROR_DESCRIPTIONS = {
  'DOC-001': '필수 항목이 비어 있음',
  'DOC-002': '글씨 또는 숫자를 판독할 수 없음',
  'DOC-003': '흔들림, 초점불량, 역광 등으로 확인 불가',
  'DOC-004': '문서 일부가 잘렸거나 전체가 촬영되지 않음',
  'DOC-005': '확대해도 내용을 확인할 수 없음',
  'DOC-006': '실제 정보와 다르거나 잘못 기입됨',
  'DOC-007': '임의 수정, 덧쓰기, 지움 등 신뢰성 저하',
  'DOC-999': '',
};

/** 3정5S SOS 오류 코드 (OS 체계) */
export const SOS_ERROR_CODES = {
  OS01: '품목 혼재',
  OS02: '불량품 혼입',
  OS03: '라벨·실물 불일치',
  OS04: '잘못된 자재·부품 사용',
  OS11: '과다 적재',
  OS12: '부족 적재',
  OS13: '표시수량·실수량 불일치',
  OS14: '기준 재고량 미준수',
  OS21: '지정 위치 이탈',
  OS22: '구획선 침범',
  OS23: '사용 후 미복귀',
  OS24: '임시 적치 장기화',
  OS31: '불필요품 방치',
  OS32: '용도 불명품 방치',
  OS33: '장기 미사용품 보관',
  OS34: '폐기 대상품 미처리',
  OS41: '배열 상태 불량',
  OS42: '품목별 구분 미흡',
  OS43: '선입선출 불가',
  OS44: '보관 방법·방향 불량',
  OS51: '바닥 오염',
  OS52: '설비 오염',
  OS53: '작업대·주변 잔재물 방치',
  OS54: '누유·누수 방치',
  OS61: '청결 기준 미설정',
  OS62: '청결 상태 유지 불량',
  OS63: '반복 오염 발생',
  OS64: '청소·점검 기록 미흡',
  OS71: '작업표준·규칙 미준수',
  OS72: '사용 후 원상복귀 미실시',
  OS73: '형식적 정리정돈 활동',
  OS74: '동일 불량 반복 발생',
};

/** SOS 코드 카테고리 (3정5S) */
export const SOS_ERROR_CATEGORIES = {
  정품: ['OS01', 'OS02', 'OS03', 'OS04'],
  정량: ['OS11', 'OS12', 'OS13', 'OS14'],
  정위치: ['OS21', 'OS22', 'OS23', 'OS24'],
  정리: ['OS31', 'OS32', 'OS33', 'OS34'],
  정돈: ['OS41', 'OS42', 'OS43', 'OS44'],
  청소: ['OS51', 'OS52', 'OS53', 'OS54'],
  청결: ['OS61', 'OS62', 'OS63', 'OS64'],
  습관화: ['OS71', 'OS72', 'OS73', 'OS74'],
};

/** 3정5S 구역 코드 */
export const ZONE_CODES = {
  Z01: '1호기',
  Z02: '2호기',
  Z03: '3호기',
  Z04: '4호기',
  Z05: '5호기',
  Z06: '사상 작업장',
  Z07: '가공 작업장',
  Z08: '최종 검사장',
  Z09: '마당',
  Z10: '완제품 창고',
  Z11: '원재료 창고',
  Z12: '기숙사',
  Z13: '사무실',
  Z14: '납품 차량',
  Z15: '야적장',
  Z16: '상차장',
  Z17: '폐기물 보관장',
  Z18: '공용 통로',
};

export function getSosCategoryForCode(code) {
  if (!code) return Object.keys(SOS_ERROR_CATEGORIES)[0];
  for (const [cat, codes] of Object.entries(SOS_ERROR_CATEGORIES)) {
    if (codes.includes(code)) return cat;
  }
  return Object.keys(SOS_ERROR_CATEGORIES)[0];
}

export function getZoneLabel(zoneCode) {
  if (!zoneCode) return '';
  return ZONE_CODES[zoneCode] || zoneCode;
}

/** Claude Vision 분류 모델 (정확도 이슈 시 sonnet으로 교체) */
export const CLASSIFY_MODEL = 'claude-haiku-4-5-20251001';

/** 반복 오진 알림 집계 기간(일). 이 기간 밖의 정정은 세지 않는다. */
export const MISDIAGNOSIS_ALERT_WINDOW_DAYS = 30;

/** 반복 오진 알림 간격(건). 3이면 3회, 이후 6회, 9회…에 발송한다. */
export const MISDIAGNOSIS_ALERT_THRESHOLD = 3;

/** 인사이트 랩 AI 채팅 모델 */
export const INSIGHT_LAB_MODEL = 'claude-haiku-4-5-20251001';

/** @deprecated INSIGHT_LAB_MODEL 사용 */
export const AI_CONSOLE_MODEL = INSIGHT_LAB_MODEL;

export const CONFIDENCE_LABELS = {
  high: '높음',
  medium: '보통',
  low: '낮음',
};

export function getCodeSetCodes(codeSet) {
  if (codeSet === 'sos') return Object.keys(SOS_ERROR_CODES);
  if (codeSet === 'doc') return Object.keys(DOC_ERROR_CODES);
  return Object.keys(DEFECT_CODE_LABELS);
}

export function getCodeLabel(codeSet, code) {
  if (!code) return '';
  if (codeSet === 'sos') return SOS_ERROR_CODES[code] || code;
  if (codeSet === 'doc') return DOC_ERROR_CODES[code] || code;
  return DEFECT_CODE_LABELS[code] || code;
}

export function docLabel(report) {
  if (report.doc_error_code && DOC_ERROR_CODES[report.doc_error_code]) {
    return DOC_ERROR_CODES[report.doc_error_code];
  }
  return report.doc_title || report.doc_type || '문서';
}

export function fivesErrorCode(report) {
  return report.sos_error_code || '';
}

export function fivesLabel(report) {
  const zone = report.zone_code && ZONE_CODES[report.zone_code];
  if (zone) return zone;
  const code = fivesErrorCode(report);
  if (code && SOS_ERROR_CODES[code]) return SOS_ERROR_CODES[code];
  return report.area_type || '3정5S';
}

export function defectLabel(report) {
  if (report.defect_code && DEFECT_CODE_LABELS[report.defect_code]) {
    return DEFECT_CODE_LABELS[report.defect_code];
  }
  return report.defect_type || report.defect_code || '미분류';
}
