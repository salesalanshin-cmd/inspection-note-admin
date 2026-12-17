import { WORKER_LANGS, WORKER_PROCESSES, WORKER_ROLES } from './constants.js';
import { normalizeWorkerNameKey, parseShiftToken } from './workerBulk.js';

export const WORKER_EXCEL_LIMIT = 1000;
export const WORKER_EXCEL_MAX_BYTES = 5 * 1024 * 1024;

// Keep the file contract separate from the directory. Only these fields may leave or enter the grid.
export const WORKER_EXCEL_LABELS = {
  worker_name: '작업자명',
  display_name: '표시 이름',
  nationality: '국적',
  default_shift: '근무조',
  organization: '조직',
  process: '담당 공정',
  lang: '사용 언어',
  phone_number: '연락처',
  note: '메모',
  role: '역할',
  default_equipment_id: '담당 설비',
  handles_frequent_check: '자주검사',
  handles_fives: '3정5S',
  handles_documents: '문서스캔',
  handles_defects: '불량관리',
};

const fields = Object.keys(WORKER_EXCEL_LABELS);
const headers = new Map(fields.map(key => [WORKER_EXCEL_LABELS[key].replaceAll(' ', ''), key]));
const choices = {
  role: WORKER_ROLES,
  lang: WORKER_LANGS,
  default_shift: [{ value: 'day', label: '주간' }, { value: 'night', label: '야간' }],
};
const sheetName = '작업자';
const examples = [
  ['[예시] 홍길동', '길동', '한국', '주간', '1공장', '주조', '한국어', '010-0000-0000', '', '작업자', '', 'O', 'O', 'X', 'O'],
  ['[예시] 응우옌', '응우옌', '베트남', '야간', '2공장', '검사', '베트남어', '010-0000-0001', '', '검사자', '', 'O', 'X', 'O', 'O'],
];
const sampleNames = new Set(examples.map(row => normalizeWorkerNameKey(row[0])));
const maxSheetRows = WORKER_EXCEL_LIMIT + examples.length + 1;

function equipmentOptions(equipmentList = []) {
  // Name alone is usable only if it identifies exactly one machine at this company.
  const labels = new Map();
  const ids = new Map();
  for (const item of equipmentList) {
    const label = [item.name, item.line && `(${item.line})`, item.external_code && `[${item.external_code}]`]
      .filter(Boolean).join(' ').trim();
    labels.set(item.id, label);
    for (const alias of [label, item.name, item.external_code]) {
      if (!alias) continue;
      const key = String(alias).trim();
      ids.set(key, ids.has(key) && ids.get(key) !== item.id ? null : item.id);
    }
  }
  return { labels, ids };
}

function exportValue(key, row, equipment) {
  const value = row[key];
  if (value == null) return '';
  if (key === 'default_equipment_id') return equipment.labels.get(value) || '';
  if (key.startsWith('handles_')) return value ? 'O' : 'X';
  if (choices[key]) return choices[key].find(option => option.value === value)?.label || String(value);
  return String(value);
}

function instructions(options, equipment) {
  return [
    ['작업자 엑셀 입력 안내', '「작업자」 시트의 첫 줄은 그대로 두고 다음 줄부터 입력하세요.'],
    ['예시 행', '예시를 지우고 입력하거나 그 아래에 작성하세요. 예시 이름 2개는 자동으로 건너뜁니다.'],
    ['작업자명 (필수)', '원래 이름으로 작업자를 찾습니다. 별칭은 표시 이름에 적고 같은 사람은 한 번만 입력하세요.'],
    ['신규 및 수정', '새 이름은 등록하고 기존 이름은 입력한 칸만 수정합니다. 빈칸은 기존 값을 유지합니다.'],
    ['업로드 범위', '숨긴 행도 읽습니다. 반영할 행만 남긴 후 수식 없이 값으로 저장하세요.'],
    ['파일 크기', '한 파일에 최대 1,000명, 5MB까지 업로드할 수 있습니다.'],
    ['연락처', '앞자리 0이 사라지지 않도록 텍스트 형식으로 입력하세요. 예) 010-0000-0000'],
    ['상태 변경', '숨김·제외·퇴사 작업자와 메모에 ‘퇴사’가 들어가는 경우는 작업자 목록에서 직접 처리하세요.'],
    ['근무조', '주간 / 야간'],
    ['사용 언어', WORKER_LANGS.map(x => x.label).join(' / ')],
    ['역할', WORKER_ROLES.map(x => x.label).join(' / ')],
    ['담당 업무 4개', '자주검사, 3정5S, 문서스캔, 불량관리는 각각 O(담당) 또는 X(미담당)를 입력하세요.'],
    ['담당 설비', '아래 설비 목록에서 복사하세요. 설비 이름이 중복되면 라인과 코드까지 입력하세요.'],
    [],
    ['담당 설비', '담당 공정', '조직 예시', '국적 예시'],
    ...choiceRows([...equipment.labels.values()], options.processChoices || WORKER_PROCESSES,
      options.organizationChoices || [], options.nationalityChoices || []),
  ];
}

function choiceRows(...lists) {
  return Array.from({ length: Math.max(...lists.map(list => list.length)) },
    (_, index) => lists.map(list => list[index] || ''));
}

async function makeWorkbook(rows, options) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.utils.book_new();
  const equipment = equipmentOptions(options.equipmentList);
  const values = rows ? rows.map(row => fields.map(key => exportValue(key, row, equipment))) : examples;
  const sheet = XLSX.utils.aoa_to_sheet([Object.values(WORKER_EXCEL_LABELS), ...values]);
  sheet['!cols'] = [23, 18, 16, 12, 18, 15, 24, 21, 32, 12, 36, 12, 10, 12, 12].map(wch => ({ wch }));
  if (rows?.length) sheet['!autofilter'] = { ref: sheet['!ref'] };
  // Explicit text cells keep leading zeros on pasted badge names and phone numbers.
  for (const key of ['worker_name', 'phone_number']) {
    const col = XLSX.utils.encode_col(fields.indexOf(key));
    const end = rows ? values.length + 1 : maxSheetRows;
    for (let r = 2; r <= end; r++) {
      const address = col + r;
      sheet[address] = { t: 's', v: sheet[address]?.v || '', z: '@' };
    }
  }
  if (!rows) sheet['!ref'] = `A1:${XLSX.utils.encode_col(fields.length - 1)}${maxSheetRows}`;
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
  const guide = XLSX.utils.aoa_to_sheet(instructions(options, equipment));
  guide['!cols'] = [38, 36, 36, 36].map(wch => ({ wch }));
  guide['!merges'] = Array.from({ length: 13 }, (_, r) => ({ s: { r, c: 1 }, e: { r, c: 3 } }));
  XLSX.utils.book_append_sheet(workbook, guide, '입력 안내');
  return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx', compression: true }));
}

export async function makeWorkerTemplate(options = {}) {
  return makeWorkbook(null, options);
}

export async function makeWorkerExport(rows, options = {}) {
  return makeWorkbook(rows, options);
}

function parseValue(key, value, equipment, processes) {
  if (key === 'default_equipment_id') {
    if (!equipment.ids.has(value)) throw new Error('담당 설비를 입력 안내의 목록에서 선택하세요.');
    if (!equipment.ids.get(value)) throw new Error('같은 이름의 설비가 여러 대입니다. 라인과 코드를 확인하세요.');
    return equipment.ids.get(value);
  }
  if (key.startsWith('handles_')) {
    if (/^(o|y|true|1)$/i.test(value)) return true;
    if (/^(x|n|false|0)$/i.test(value)) return false;
    throw new Error(`${WORKER_EXCEL_LABELS[key]}에 O 또는 X를 입력하세요.`);
  }
  if (key === 'default_shift') {
    const { shift, error } = parseShiftToken(value);
    if (error) throw new Error('근무조에 주간 또는 야간을 입력하세요.');
    return shift;
  }
  if (choices[key]) {
    const option = choices[key].find(item => item.label === value || item.value === value.toLowerCase());
    if (!option) throw new Error(`${WORKER_EXCEL_LABELS[key]} 항목을 입력 안내에서 확인하세요.`);
    return option.value;
  }
  if (key === 'process' && !processes.has(value)) throw new Error('담당 공정을 입력 안내에서 확인하세요.');
  return value;
}

function textOf(cell, key) {
  if (!cell) return '';
  if (cell.f != null || cell.F != null || cell.t === 'e') throw new Error('수식이나 오류 대신 값만 입력하세요.');
  if (cell.t === 'z') return '';
  if (cell.t === 'd') throw new Error('날짜 대신 텍스트로 입력하세요.');
  if (key === 'phone_number' && cell.t === 'n' && !cell.w?.startsWith('0')) {
    throw new Error('연락처 첫 자리를 확인하고 텍스트로 입력하세요.');
  }
  return String(cell.t === 'n' ? cell.w ?? cell.v : cell.v ?? '').trim();
}

function parseRow(cells, rowNumber, keys, equipment, processes) {
  const row = { rowNumber, name: '', patch: {} };
  const errors = [];
  keys.forEach((key, index) => {
    try {
      const value = textOf(cells[index], key);
      if (!value) return;
      if (key === 'worker_name') row.name = value;
      else row.patch[key] = parseValue(key, value, equipment, processes);
    } catch (error) {
      errors.push(error.message);
    }
  });
  if (!row.name && !errors.length && !Object.keys(row.patch).length) return null;
  if (sampleNames.has(normalizeWorkerNameKey(row.name))) return null;
  if (row.name.startsWith('[예시]')) errors.push('작업자명 앞의 [예시]를 지우고 실제 이름만 입력하세요.');
  if (!row.name || row.name.length > 100) errors.push('작업자명을 1~100자로 입력하세요.');
  if (errors.length) row.error = [...new Set(errors)].join(' ');
  return row;
}

export async function parseWorkerWorkbook(arrayBuffer, options = {}) {
  if (arrayBuffer?.byteLength > WORKER_EXCEL_MAX_BYTES) throw new Error('5MB 이하의 파일을 선택하세요.');
  const data = new Uint8Array(arrayBuffer);
  if (data[0] !== 0x50 || data[1] !== 0x4b) throw new Error('엑셀 업로드 양식(.xlsx)을 사용하세요.');
  const XLSX = await import('xlsx');
  let workbook;
  try {
    workbook = XLSX.read(data, {
      type: 'array', sheets: [sheetName], sheetRows: maxSheetRows + 1, cellDates: true, cellHTML: false,
      sheetStubs: true, // Preserve formulas even when Excel has not cached a result.
    });
  } catch {
    throw new Error('파일을 읽을 수 없습니다. 암호가 없는 .xlsx 파일을 선택하세요.');
  }
  const sheet = workbook.Sheets[sheetName];
  if (!sheet?.['!ref']) throw new Error('업로드 양식의 작업자 시트를 확인하세요.');
  const range = XLSX.utils.decode_range(sheet['!fullref'] || sheet['!ref']);
  const limitError = '한 번에 1,000명까지 업로드할 수 있습니다. 파일을 나누어 주세요.';
  if (range.e.r >= maxSheetRows) throw new Error(limitError);
  if (range.e.c >= fields.length || sheet['!merges']?.length) {
    throw new Error('추가 열이나 병합된 셀 없이 작업자 양식을 사용하세요.');
  }
  const cols = Array.from({ length: range.e.c + 1 }, (_, i) => XLSX.utils.encode_col(i));
  const keys = cols.map(col => headers.get(textOf(sheet[col + 1]).replace(/\s/g, '')));
  if (!keys.includes('worker_name') || keys.includes(undefined) || new Set(keys).size !== keys.length) {
    throw new Error('첫 줄의 작업자명과 열 제목을 확인하세요. 중복된 열이나 알 수 없는 열은 사용할 수 없습니다.');
  }
  const equipment = equipmentOptions(options.equipmentList);
  const processes = new Set([...WORKER_PROCESSES, ...(options.processChoices || [])]);
  const seen = new Map();
  const result = [];
  for (let r = 2; r <= range.e.r + 1; r++) {
    const row = parseRow(cols.map(col => sheet[col + r]), r, keys, equipment, processes);
    if (!row) continue;
    const key = normalizeWorkerNameKey(row.name);
    if (key && seen.has(key)) {
      const first = seen.get(key);
      const message = `${first.rowNumber}행과 ${r}행의 작업자명이 중복됩니다.`;
      first.error ||= message;
      row.error ||= message;
    } else if (key) {
      seen.set(key, row);
    }
    result.push(row);
  }
  if (result.length > WORKER_EXCEL_LIMIT) throw new Error(limitError);
  return result;
}
