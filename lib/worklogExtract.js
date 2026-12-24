import { DEFECT_CODE_DEFINITIONS } from './defectCodeDefinitions.js';
import {
  matchSheetWorkers,
  matchUploader,
} from './worklogWorkerMatch.js';

/** OCR 작업일보 매칭 전용. 선택 목록·분류 프롬프트에는 넣지 않는다. */
export const OCR_EXTRA_DEFECT_CODES = [
  { code: 'A014', name: '콜드셧(융합불량)' },
  { code: 'A015', name: '싱크마크(표면수축)' },
  { code: 'A016', name: '기밀불량(누설)' },
  { code: 'A017', name: '열간균열(응고균열)' },
  { code: 'A018', name: '버(플래시)' },
];

/** 앱 src/lib/defectTypes.js 와 같은 코드 목록 + OCR 추가 코드. */
const MASTER_CODES = [
  ...DEFECT_CODE_DEFINITIONS.map((item) => item.code),
  ...OCR_EXTRA_DEFECT_CODES.map((item) => item.code),
];
const MASTER_SET = new Set(MASTER_CODES);

const CONFUSION = { O: '0', I: '1', L: '1' };

const SAVED_FORMS = new Set(['final_inspection', 'working_report']);
export const PRODUCTION_FORMS = Object.freeze({
  casting: '주조', casting_detail: '주조', machining: '가공', grinding: '사상',
});

export function productionProcess(formType) {
  return Object.hasOwn(PRODUCTION_FORMS, formType) ? PRODUCTION_FORMS[formType] : null;
}

export function savesWorklogRows(formType, production = true) {
  return SAVED_FORMS.has(formType) || (production && !!productionProcess(formType));
}

/**
 * 원문 코드를 마스터 코드로 맞춘다. 자릿수와 O/0, I/l/1 혼동만 보정한다.
 * 마스터에 없으면 null.
 */
export function matchDefectCode(rawCode, master = MASTER_SET) {
  if (rawCode == null || String(rawCode).trim() === '') return null;
  const folded = String(rawCode)
    .trim()
    .toUpperCase()
    .replace(/[OIL]/g, (ch) => CONFUSION[ch]);
  if (master.has(folded)) return folded;

  const parts = folded.match(/^([A-Z]+)(\d+)$/);
  if (!parts) return null;
  const prefix = parts[1];
  const widths = new Set();
  for (const code of master) {
    const masterParts = String(code).match(/^([A-Z]+)(\d+)$/);
    if (masterParts && masterParts[1] === prefix) widths.add(masterParts[2].length);
  }
  for (const width of widths) {
    const padded = prefix + parts[2].padStart(width, '0');
    if (master.has(padded)) return padded;
  }
  return null;
}

const GRADE_SUFFIX_RE = /^(.*?)\s*\(\s*([A-Za-z])\s*\)\s*$/;

function hasGradeKey(item) {
  return Boolean(item) && Object.prototype.hasOwnProperty.call(item, 'grade');
}

/**
 * 끝의 한 글자 괄호 접미를 나눈다. B/b만 grade "B"이고, 그때만 base에서 괄호를 뗀다.
 * 그 밖의 괄호는 원문을 base로 두고 grade는 null이다.
 */
export function splitGradeSuffix(rawCode) {
  const raw = rawCode == null ? '' : String(rawCode);
  const match = GRADE_SUFFIX_RE.exec(raw.trim());
  if (match && match[2].toUpperCase() === 'B') {
    return { base: match[1].trim(), grade: 'B' };
  }
  return { base: raw, grade: null };
}

/**
 * 끝의 한 글자 괄호 접미를 읽는다. B/b만 등급 B로 인정한다.
 * 그 밖의 괄호는 자동 매칭하지 않는다.
 */
export function parseDefectCodeGrade(rawCode) {
  const raw = rawCode == null ? '' : String(rawCode);
  const split = splitGradeSuffix(raw);
  if (split.grade === 'B') {
    return { matchText: split.base, grade: 'B', blocked: false };
  }
  return { matchText: raw, grade: null, blocked: /[()]/.test(raw) };
}

function resolvedGrade(item, parsed) {
  if (hasGradeKey(item)) {
    return item.grade === 'B' ? 'B' : null;
  }
  return parsed.grade;
}

/** grade 키가 있으면 그 값이 우선이고, 키가 없을 때만 원문 (B)로 추정한다. */
export function defectGradeBChecked(item) {
  if (hasGradeKey(item)) return item.grade === 'B';
  return splitGradeSuffix(item?.raw_code).grade === 'B';
}

export function normalizeDefects(defects) {
  const list = Array.isArray(defects) ? defects : [];
  let defectQty = 0;
  const breakdown = list.map((item) => {
    const qty = Number(item?.qty);
    const safeQty = Number.isFinite(qty) ? qty : null;
    if (safeQty != null) defectQty += safeQty;
    const raw = item?.raw_code == null ? null : String(item.raw_code);
    const split = splitGradeSuffix(raw);
    const parsed = parseDefectCodeGrade(raw);
    const entry = {
      raw_code: raw,
      code: parsed.blocked ? null : matchDefectCode(split.grade === 'B' ? split.base : raw),
      qty: safeQty,
    };
    const grade = resolvedGrade(item, parsed);
    if (grade) entry.grade = grade;
    else if (hasGradeKey(item)) entry.grade = null;
    return entry;
  });
  return { defectQty, breakdown };
}

const SITE_PROCESS_RULES = [
  { needle: '검사', code: 'IN' },
  { needle: '주조', code: '주조' },
  { needle: '사상', code: '사상' },
  { needle: '가공', code: '가공' },
  { needle: '후처리', code: '후처리' },
];

/**
 * @param {string} formType
 * @param {string|null|undefined} site
 * @param {{ matchedWorkers?: Array<{ name?: string|null, process?: string|null }>, uploaderMatch?: { name?: string|null, process?: string|null }|null }} [opts]
 */
export function resolveProcessCode(formType, site, opts = {}) {
  if (productionProcess(formType)) {
    return { processCode: productionProcess(formType), siteNeedsReview: false, processInferred: null };
  }
  if (formType === 'final_inspection') {
    return { processCode: 'IN', siteNeedsReview: false, processInferred: null };
  }
  if (formType !== 'working_report') {
    return { processCode: null, siteNeedsReview: false, processInferred: null };
  }

  const siteText = site == null ? '' : String(site);
  for (const rule of SITE_PROCESS_RULES) {
    if (siteText.includes(rule.needle)) {
      return { processCode: rule.code, siteNeedsReview: false, processInferred: null };
    }
  }

  const matchedWorkers = Array.isArray(opts.matchedWorkers) ? opts.matchedWorkers : [];
  if (matchedWorkers.some((item) => item?.name && item.process === '검사')) {
    return { processCode: 'IN', siteNeedsReview: false, processInferred: 'worker' };
  }

  const uploader = opts.uploaderMatch;
  if (uploader?.name && uploader.process === '검사') {
    return { processCode: 'IN', siteNeedsReview: false, processInferred: 'uploader' };
  }

  return {
    processCode: null,
    siteNeedsReview: siteText.trim() === '',
    processInferred: null,
  };
}

/**
 * MM-DD에 촬영 연도(KST)를 붙인다.
 * 만든 날짜가 촬영일보다 뒤면 afterCapture.
 */
export function resolveWorkDate(mmdd, capturedYmd) {
  const match = String(mmdd || '').match(/^(\d{2})-(\d{2})$/);
  if (!match || !/^\d{4}-\d{2}-\d{2}$/.test(String(capturedYmd || ''))) {
    return { workDate: null, afterCapture: false, invalid: true };
  }
  const year = Number(capturedYmd.slice(0, 4));
  const month = Number(match[1]);
  const day = Number(match[2]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return { workDate: null, afterCapture: false, invalid: true };
  }
  const workDate = `${capturedYmd.slice(0, 4)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { workDate, afterCapture: workDate > capturedYmd, invalid: false };
}

function toQty(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function blankNote(taskNote) {
  return taskNote == null || String(taskNote).trim() === '';
}

export function needsReviewForRow({
  confidence,
  qty,
  taskNote,
  afterCapture,
  invalidDate,
  siteNeedsReview,
  qtyConflict,
}) {
  const qtyMissing = qty == null && blankNote(taskNote);
  return (
    confidence === 'low' ||
    qtyMissing ||
    afterCapture ||
    invalidDate ||
    siteNeedsReview ||
    qtyConflict
  );
}

function keyPart(value) {
  if (value == null) return '';
  return String(value).trim();
}

/** sheet_worker는 넣지 않는다. */
export const SUPERSEDE_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;

/** 추출 양식 → ocr_results.doc_type. 모르는 양식은 null. */
export function docTypeForForm(formType) {
  if (savesWorklogRows(formType)) return 'worklog';
  if (formType === 'self_check') return 'inspection';
  if (formType === 'other') return 'other';
  return null;
}

function qtyToken(qty) {
  const n = Number(qty);
  return Number.isFinite(n) ? String(n) : String(qty);
}

/** qty가 있는 행의 (work_date, qty) 멀티셋. */
export function signatureMultiset(rows) {
  const counts = new Map();
  for (const row of rows || []) {
    if (row?.qty == null || row.qty === '') continue;
    const key = `${row.work_date ?? ''}\0${qtyToken(row.qty)}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

export function signatureSize(counts) {
  let size = 0;
  for (const count of counts.values()) size += count;
  return size;
}

/** Q 멀티셋 중 P와 개수까지 겹치는 비율. Q가 비어 있으면 0. */
export function matchRatio(qCounts, pCounts) {
  const qSize = signatureSize(qCounts);
  if (qSize === 0) return 0;
  let matched = 0;
  for (const [key, count] of qCounts) {
    matched += Math.min(count, pCounts.get(key) || 0);
  }
  return matched / qSize;
}

export function datesInRows(rows) {
  const dates = new Set();
  for (const row of rows || []) {
    if (row?.work_date) dates.add(row.work_date);
  }
  return dates;
}

/** Q 촬영 시각이 P보다 앞서고 차이가 21일 이내인지. */
export function withinSupersedeWindow(earlierIso, laterIso, windowMs = SUPERSEDE_WINDOW_MS) {
  const earlier = new Date(earlierIso).getTime();
  const later = new Date(laterIso).getTime();
  if (!Number.isFinite(earlier) || !Number.isFinite(later)) return false;
  if (earlier >= later) return false;
  return later - earlier <= windowMs;
}

// 생산 일보는 설비·작업자가 달라도 같은 날 같은 수량이 흔하다. 기존 검사 양식의
// 날짜·수량 50% 규칙 대신 귀속과 작업이 명확한 동일 실적 전체만 대체한다.
function productionSignature(sheet) {
  const keys = [];
  for (const line of sheet.rows || []) {
    if (line.needs_review && !line.reviewed_at) return null;
    if (!line.work_date || !keyPart(line.sheet_worker) || line.qty == null ||
        (!keyPart(line.lot_no) && !(keyPart(line.item_code) && line.start_time && line.end_time))) return null;
    keys.push(JSON.stringify([line.work_date, line.sheet_worker, line.item_code, line.lot_no,
      line.start_time, line.end_time, line.qty, line.defect_qty].map(keyPart)));
  }
  return keys.length ? JSON.stringify(keys.sort()) : null;
}

/**
 * 촬영 시각과 무관하게, 같은 양식 안에서 각 사진의 최신 대체본을 정한다.
 * sheets: { id, capturedAt, formType, rows }[]
 * P의 수량 멀티셋이 나중에 찍힌 R과 50% 이상 겹치면, 그런 R 중 가장 나중 것이 대체본이다.
 * 표시하는 행은 R에 같은 work_date가 있는 P의 행뿐이다.
 */
export function planWorklogDedup(sheets) {
  const list = Array.isArray(sheets) ? sheets : [];
  const byForm = new Map();
  for (const sheet of list) {
    const formType = sheet?.formType ?? null;
    const signature = productionProcess(formType) ? productionSignature(sheet) : null;
    if (productionProcess(formType) && !signature) continue;
    // 주조 원장과 세부 일보가 동일한 작업을 나타내는 경우에도 한 번만 반영한다.
    const groupKey = signature ? productionProcess(formType) + ':' + signature : formType;
    const group = byForm.get(groupKey) || [];
    group.push(sheet);
    byForm.set(groupKey, group);
  }

  const marks = [];
  let supersededPhotos = 0;
  for (const group of byForm.values()) {
    const ordered = group
      .filter((sheet) => sheet?.capturedAt && Number.isFinite(Date.parse(sheet.capturedAt)))
      .slice()
      .sort((a, b) => {
        const delta = Date.parse(a.capturedAt) - Date.parse(b.capturedAt);
        if (delta !== 0) return delta;
        return String(a.id).localeCompare(String(b.id));
      });
    for (let index = 0; index < ordered.length; index += 1) {
      const photo = ordered[index];
      const pCounts = signatureMultiset(photo.rows);
      if (signatureSize(pCounts) === 0) continue;
      const pTime = Date.parse(photo.capturedAt);
      let replacement = null;
      for (let later = index + 1; later < ordered.length; later += 1) {
        const candidate = ordered[later];
        const gap = Date.parse(candidate.capturedAt) - pTime;
        if (gap > SUPERSEDE_WINDOW_MS) break;
        if (!withinSupersedeWindow(photo.capturedAt, candidate.capturedAt)) continue;
        if (matchRatio(pCounts, signatureMultiset(candidate.rows)) < 0.5) continue;
        replacement = candidate;
      }
      if (!replacement) continue;
      supersededPhotos += 1;
      const dates = datesInRows(replacement.rows);
      for (const row of photo.rows || []) {
        if (row?.id && row.work_date && dates.has(row.work_date)) {
          marks.push({ id: row.id, supersededBy: replacement.id });
        }
      }
    }
  }

  return {
    photos: list.length,
    supersededPhotos,
    duplicateRows: marks.length,
    marks,
  };
}

export function buildDedupKey({
  companyId,
  formType,
  workDate,
  itemCode,
  lotNo,
  start,
  end,
}) {
  return [companyId, formType, workDate, itemCode, lotNo, start, end].map(keyPart).join('|');
}

function productionCount(value) {
  if (!['number', 'string'].includes(typeof value) || !/^\d+$/.test(String(value).trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n <= 2147483647 ? n : null;
}

// 검토 화면에서는 모호한 값의 원문을 남기되 SHOT, 목표, 누계 등은 제품 EA에 넣지 않는다.
export function productCount(row) {
  const header = keyPart(row.qty_header).replace(/\s/g, '');
  const unit = keyPart(row.qty_unit);
  if ((unit && !/^(ea|개|pcs)$/i.test(unit)) ||
      /shot|타수|계획|목표|누[적계]|시간|캐비티|cavity|카운터|양품|불량/i.test(header)) return null;
  return productionCount(row.qty);
}

function productionReview(formType, row, matchedWorkers, qty, defects) {
  return formType === 'casting_detail' || row.confidence !== 'high' ||
    !matchedWorkers.length || matchedWorkers.some(w => !w.name || w.raw !== w.name) ||
    (!keyPart(row.item_code) && !keyPart(row.lot_no)) ||
    qty == null || !/^(ea|개|pcs)$/i.test(keyPart(row.qty_unit)) ||
    !/^(실제|실|총)?(작업|생산|주조|가공|사상|실적)(수량|량|개수)(\((ea|개|pcs)\))?$/i.test(keyPart(row.qty_header).replace(/\s/g, '')) ||
    (row.defects != null && !Array.isArray(row.defects)) ||
    defects.defectQty == null || defects.defectQty > qty || (Array.isArray(row.defects) &&
      row.defects.some(d => productionCount(d?.qty) == null));
}

export function buildWorklogInserts({
  parsed,
  capturedYmd,
  companyId,
  uploaderName,
  ocrResultId,
  workerIndex = null,
}) {
  if (!savesWorklogRows(parsed?.form_type) || !Array.isArray(parsed.rows)) return [];

  const production = productionProcess(parsed.form_type);
  return parsed.rows.filter((row) => row && typeof row === 'object' && !Array.isArray(row)).map((row) => {
    const worker = row.sheet_worker ?? parsed.sheet_worker ?? null;
    const sheetWorker = production ? keyPart(worker) || null : worker;
    const matchedWorkers = workerIndex
      ? matchSheetWorkers(sheetWorker, workerIndex)
      : [];
    const uploaderMatch = workerIndex
      ? matchUploader(uploaderName, workerIndex)
      : null;
    const { processCode, siteNeedsReview, processInferred } = resolveProcessCode(
      parsed.form_type,
      row.site,
      { matchedWorkers, uploaderMatch }
    );
    const date = resolveWorkDate(row.date, capturedYmd);
    const qty = production ? productCount(row) : toQty(row.qty);
    const defects = normalizeDefects(production && Array.isArray(row.defects)
      ? row.defects.map(d => ({ ...d, qty: productionCount(d?.qty) ?? undefined }))
      : row.defects);
    if (production && defects.defectQty > 2147483647) defects.defectQty = null;
    const dedupKey = buildDedupKey({
      companyId,
      formType: parsed.form_type,
      workDate: date.workDate,
      itemCode: row.item_code,
      lotNo: row.lot_no,
      start: row.start,
      end: row.end,
    });
    const needsReview = needsReviewForRow({
      confidence: row.confidence,
      qty,
      taskNote: row.task_note,
      afterCapture: date.afterCapture,
      invalidDate: date.invalid,
      siteNeedsReview,
      qtyConflict: production ? productionReview(parsed.form_type, row, matchedWorkers, qty, defects) : false,
    });
    const raw = { ...row, form_evidence: parsed.form_evidence ?? null };
    if (matchedWorkers.length) raw.matched_workers = matchedWorkers;
    else delete raw.matched_workers;
    delete raw.superseded_by;
    if (processInferred) raw.process_inferred = processInferred;
    else delete raw.process_inferred;
    return {
      company_id: companyId ?? null,
      ocr_result_id: ocrResultId,
      form_type: parsed.form_type,
      process_code: processCode,
      sheet_worker: sheetWorker,
      uploader_name: uploaderName ?? null,
      work_date: date.workDate,
      item_code: row.item_code ?? null,
      lot_no: row.lot_no ?? null,
      task_note: row.task_note ?? null,
      start_time: row.start ?? null,
      end_time: row.end ?? null,
      qty,
      qty_kind: parsed.form_type === 'final_inspection' ? 'good' : 'work',
      defect_qty: defects.defectQty,
      defect_breakdown: defects.breakdown,
      dedup_key: dedupKey,
      is_duplicate: false,
      confidence: row.confidence ?? null,
      needs_review: needsReview,
      raw,
    };
  });
}
