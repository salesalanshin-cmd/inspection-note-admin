/** 작업자 추가·일괄 등록에 쓰는 순수 함수. 화면과 테스트가 같이 씁니다. */
import { WORKER_LANGS, normalizeWorkerLang } from './constants.js';

export const NATIONALITY_PRESETS = ['한국', '베트남', '태국', '우즈베키스탄', '네팔', '캄보디아', '스리랑카'];

export const MSG_ALREADY_REGISTERED = '이미 등록된 작업자입니다';
export const MSG_RESTORE_CONFIRM = '퇴사 처리된 작업자입니다. 복원할까요?';
export const MSG_NATIONALITY_UNSET = '국적 미설정: 야간 판정이 부정확할 수 있음';
export const MSG_KOREAN_NIGHT = '내국인은 기본 교대가 야간이어야 야간으로 판정됨';

/** 조직 필터에서 미설정을 가리키는 값. 실제 조직 이름과 겹치지 않는다. */
export const ORGANIZATION_UNSET = '__unset__';

// 근태 계산은 주간·야간만 고정값으로 사용한다. auto는 관리자가 자동 판정을
// 선택했다는 표시이며, 디케이메탈의 신규 미지정(NULL)과 구분한다.
const fixedShifts = [{ value: 'day', label: '주간' }, { value: 'night', label: '야간' }];
const allShifts = [...fixedShifts, { value: 'auto', label: '자동 판단' }];

export function hasExplicitAutoShift(companyCode = process.env.NEXT_PUBLIC_COMPANY_CODE) {
  return companyCode?.trim() === 'dkmetal';
}

export function workerShiftChoices(companyCode) {
  return hasExplicitAutoShift(companyCode) ? allShifts : fixedShifts;
}

const SHIFT_TOKENS = new Map([
  ['주간', 'day'],
  ['주', 'day'],
  ['day', 'day'],
  ['야간', 'night'],
  ['야', 'night'],
  ['night', 'night'],
  ['자동 판단', 'auto'],
  ['자동판단', 'auto'],
  ['auto', 'auto'],
]);

export function nullIfBlank(value) {
  if (value == null) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed : null;
}

/** 앞뒤·사이 공백과 대소문자만 다른 이름을 같은 사람으로 봅니다. */
export function normalizeWorkerNameKey(name) {
  return String(name ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function parseShiftToken(raw, companyCode) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { shift: null, error: null };
  const shift = SHIFT_TOKENS.get(trimmed.toLowerCase());
  if (!shift || (shift === 'auto' && !hasExplicitAutoShift(companyCode))) {
    return { shift: null, error: '교대 표기를 알 수 없습니다' };
  }
  return { shift, error: null };
}

export function shiftLabel(shift) {
  return allShifts.find(item => item.value === shift)?.label || '미지정';
}

/**
 * 한 줄에 이름, 국적, 교대, 공정, 조직. 탭이 있으면 탭, 없으면 쉼표.
 * 뒤 항목은 생략 가능해서 기존 4열 입력도 그대로 읽힌다. 빈 줄은 버립니다.
 */
export function parseWorkerPaste(text) {
  const rows = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = (line.includes('\t') ? line.split('\t') : line.split(',')).map((part) =>
      String(part ?? '').trim()
    );
    const [name = '', nationalityRaw = '', shiftRaw = '', processRaw = '', organizationRaw = ''] = parts;
    const parsedShift = parseShiftToken(shiftRaw);
    let error = null;
    if (!name) error = '이름이 비어 있습니다';
    else if (parsedShift.error) error = parsedShift.error;
    rows.push({
      name,
      nationality: nullIfBlank(nationalityRaw),
      shift: parsedShift.error ? null : parsedShift.shift,
      process: nullIfBlank(processRaw),
      organization: nullIfBlank(organizationRaw),
      error,
    });
  }
  return rows;
}

function indexDirectory(directoryRows) {
  const map = new Map();
  for (const row of directoryRows || []) {
    const key = normalizeWorkerNameKey(row?.worker_name);
    if (!key) continue;
    const prev = map.get(key);
    if (!prev || (prev.removed && row?.removed !== true)) map.set(key, row);
  }
  return map;
}

/**
 * @returns {Array<{ name, nationality, shift, process, error, status: 'new'|'duplicate'|'restore'|'error', message: string|null, existing: object|null }>}
 */
export function classifyWorkerImport(parsedRows, directoryRows) {
  const index = indexDirectory(directoryRows);
  const seen = new Set();
  return (parsedRows || []).map((row) => {
    if (row?.error || !nullIfBlank(row?.name)) {
      return {
        ...row,
        name: row?.name || '',
        status: 'error',
        message: row?.error || '이름이 비어 있습니다',
        existing: null,
      };
    }
    const key = normalizeWorkerNameKey(row.name);
    if (seen.has(key)) {
      return {
        ...row,
        status: 'duplicate',
        message: index.has(key) ? MSG_ALREADY_REGISTERED : '같은 붙여넣기에 이미 있습니다',
        existing: index.get(key) || null,
      };
    }
    seen.add(key);
    const existing = index.get(key);
    if (!existing) {
      return { ...row, status: 'new', message: null, existing: null };
    }
    if (existing.removed === true) {
      return { ...row, status: 'restore', message: MSG_RESTORE_CONFIRM, existing };
    }
    return { ...row, status: 'duplicate', message: MSG_ALREADY_REGISTERED, existing };
  });
}

/** 복원 시 입력된 국적·교대·공정·조직과 선택한 사용 언어만 덮어씁니다. */
export function buildRestorePatch(row) {
  const patch = { removed: false, ...row?.equipmentAccess };
  const nationality = nullIfBlank(row?.nationality);
  const process = nullIfBlank(row?.process);
  const organization = nullIfBlank(row?.organization);
  if (nationality) patch.nationality = nationality;
  if (allShifts.some(item => item.value === row?.shift)) patch.default_shift = row.shift;
  if (process) patch.process = process;
  if (organization) patch.organization = organization;
  if (WORKER_LANGS.some(({ value }) => value === row?.lang)) patch.lang = row.lang;
  return patch;
}

export function workerAddWarnings({ nationality, shift } = {}) {
  const warnings = [];
  if (!nullIfBlank(nationality)) warnings.push(MSG_NATIONALITY_UNSET);
  const nat = nullIfBlank(nationality);
  if ((nat === '한국' || nat === '대한민국') && shift === 'night') {
    warnings.push(MSG_KOREAN_NIGHT);
  }
  return warnings;
}

/** 활성(removed·excluded 아님)이고 국적 또는 교대가 비어 있으면 true. 디렉터리 행이 없어도 미설정. */
export function isWorkerSetupIncomplete(row) {
  if (row?.removed || row?.excluded) return false;
  return !nullIfBlank(row?.nationality) || !nullIfBlank(row?.default_shift);
}

/** 신규 insert. 메모는 NOT NULL이라 비우면 빈 문자열, 나머지 미지정은 null. */
export function buildNewWorkerRow(fields, companyId) {
  const shift = allShifts.some(item => item.value === fields?.shift) ? fields.shift : null;
  return {
    ...fields?.equipmentAccess,
    worker_name: String(fields?.name ?? '').trim(),
    company_id: companyId,
    excluded: false,
    note: nullIfBlank(fields?.note) ?? '',
    default_shift: shift,
    handles_frequent_check: true,
    handles_fives: true,
    handles_documents: true,
    handles_defects: true,
    phone_number: '',
    display_name: nullIfBlank(fields?.displayName),
    nationality: nullIfBlank(fields?.nationality),
    role: fields?.role || 'inspector',
    lang: normalizeWorkerLang(fields?.lang),
    process: nullIfBlank(fields?.process),
    organization: nullIfBlank(fields?.organization),
    default_equipment_id: null,
  };
}

export function organizationOptions(directoryRows) {
  const values = [];
  const seen = new Set();
  for (const row of directoryRows || []) {
    const value = nullIfBlank(row?.organization);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    values.push(value);
  }
  values.sort((a, b) => a.localeCompare(b, 'ko'));
  return values;
}

/**
 * 조직은 attendance_daily에 두지 않고 worker_directory의 현재 값을 붙인다.
 * 소속이 바뀌면 과거 근무일에도 바뀐 뒤의 조직이 보인다.
 */
export function organizationByWorkerName(directoryRows) {
  const map = new Map();
  for (const row of directoryRows || []) {
    const name = nullIfBlank(row?.worker_name);
    if (!name) continue;
    map.set(name, nullIfBlank(row?.organization) || '');
  }
  return map;
}

/** filter가 비어 있으면 전체, ORGANIZATION_UNSET이면 미설정, 그 외는 조직 이름과 같아야 한다. */
export function matchesOrganizationFilter(organization, filter = '') {
  const want = String(filter || '').trim();
  if (!want) return true;
  const value = nullIfBlank(organization);
  if (want === ORGANIZATION_UNSET) return !value;
  return value === want;
}

export function nationalityOptions(directoryRows) {
  const extras = [];
  const seen = new Set(NATIONALITY_PRESETS);
  for (const row of directoryRows || []) {
    const value = nullIfBlank(row?.nationality);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    extras.push(value);
  }
  extras.sort((a, b) => a.localeCompare(b, 'ko'));
  return [...NATIONALITY_PRESETS, ...extras];
}
