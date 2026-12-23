import { DEFECT_CODE_DEFINITIONS } from './defectCodeDefinitions.js';
import { resolveWithAlias } from './ocrAlias.js';
import { evaluateQty, qtyExcludeReason, qtyOutlierReason } from './qtyLimit.js';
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

export function masterDefectCodeSet() {
  return MASTER_SET;
}

const CONFUSION = { O: '0', I: '1', L: '1' };

const SAVED_FORMS = new Set(['final_inspection', 'working_report']);

export function savesWorklogRows(formType) {
  return SAVED_FORMS.has(formType);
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

export function isMasterDefectCode(value, master = MASTER_SET) {
  if (value == null || String(value).trim() === '') return false;
  return master.has(String(value).trim().toUpperCase());
}

function isExactMasterCode(value, master = MASTER_SET) {
  return isMasterDefectCode(value, master);
}

function canonicalMasterCode(canonical, master = MASTER_SET) {
  if (canonical == null || String(canonical).trim() === '') return null;
  const folded = String(canonical).trim().toUpperCase();
  return master.has(folded) ? folded : null;
}

/**
 * @param {Array} defects
 * @param {{ aliases?: Map, appliedAliasIds?: Set<string>, master?: Set<string> }} [opts]
 */
export function normalizeDefects(defects, opts = {}) {
  const list = Array.isArray(defects) ? defects : [];
  const aliases = opts.aliases || null;
  const appliedAliasIds = opts.appliedAliasIds || null;
  const master = opts.master || MASTER_SET;
  let defectQty = 0;
  const breakdown = list.map((item) => {
    const qty = Number(item?.qty);
    const safeQty = Number.isFinite(qty) ? qty : null;
    if (safeQty != null) defectQty += safeQty;
    const raw = item?.raw_code == null ? null : String(item.raw_code);
    const split = splitGradeSuffix(raw);
    const parsed = parseDefectCodeGrade(raw);
    const base = split.grade === 'B' ? split.base : (parsed.blocked ? raw : raw);
    let code = null;
    if (!parsed.blocked) {
      if (isExactMasterCode(base, master)) {
        code = String(base).trim().toUpperCase();
      } else {
        const alias = aliases ? resolveWithAlias('code', base, aliases) : null;
        if (alias?.auto_apply) {
          const accepted = canonicalMasterCode(alias.canonical, master);
          if (accepted) {
            code = accepted;
            if (appliedAliasIds && alias.id) appliedAliasIds.add(alias.id);
          }
        }
        if (code == null) {
          code = matchDefectCode(base, master);
        }
      }
    }
    const entry = {
      raw_code: raw,
      code,
      qty: safeQty,
    };
    const grade = resolvedGrade(item, parsed);
    if (grade) entry.grade = grade;
    else if (hasGradeKey(item)) entry.grade = null;
    return entry;
  });
  return { defectQty, breakdown };
}

function itemText(value) {
  if (value == null) return '';
  return String(value).trim();
}

/**
 * 추출·검토 저장 후 확인 필요 사유.
 * 형식: { code, detail }[] — 문자열만으로는 후보/원문을 표시할 수 없다.
 */
export function collectReviewReasons({
  itemCode,
  itemRaw,
  defects,
  aliases = null,
} = {}) {
  const reasons = [];
  const currentItem = itemText(itemCode);
  const rawItem = itemText(itemRaw ?? itemCode);
  if (!currentItem) {
    reasons.push({ code: 'item_unresolved', detail: null });
  } else if (aliases) {
    const alias = resolveWithAlias('item', rawItem || currentItem, aliases);
    if (
      alias &&
      alias.auto_apply !== true &&
      currentItem !== itemText(alias.canonical)
    ) {
      reasons.push({ code: 'item_suggestion', detail: alias.canonical ?? null });
    }
  }

  const list = Array.isArray(defects) ? defects : [];
  for (const item of list) {
    const raw = item?.raw_code == null ? '' : String(item.raw_code);
    if (!raw.trim()) continue;
    const parsed = parseDefectCodeGrade(raw);
    if (parsed.blocked) {
      reasons.push({ code: 'grade_suffix_unknown', detail: raw });
    }
    const split = splitGradeSuffix(raw);
    const base = split.grade === 'B' ? split.base : raw;
    if (aliases && !parsed.blocked && !isExactMasterCode(base)) {
      const alias = resolveWithAlias('code', base, aliases);
      if (alias && alias.auto_apply !== true) {
        reasons.push({
          code: 'code_suggestion',
          detail: `${raw} → ${alias.canonical ?? ''}`,
        });
      }
    }
    if (item?.code == null) {
      reasons.push({ code: 'code_unmatched', detail: raw });
    }
  }
  return reasons;
}

export function resolveItemCode(ocrItem, aliases, appliedAliasIds) {
  const raw = ocrItem == null || String(ocrItem).trim() === '' ? null : String(ocrItem);
  if (raw == null) {
    return {
      item_code: null,
      item_code_raw: null,
      item_code_source: null,
    };
  }
  const alias = aliases ? resolveWithAlias('item', raw, aliases) : null;
  if (alias?.auto_apply && alias.canonical != null && String(alias.canonical).trim() !== '') {
    if (appliedAliasIds && alias.id) appliedAliasIds.add(alias.id);
    return {
      item_code: String(alias.canonical).trim(),
      item_code_raw: raw,
      item_code_source: 'alias',
    };
  }
  return {
    item_code: raw,
    item_code_raw: raw,
    item_code_source: 'ocr',
  };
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

const WORKLOG_FORMS = new Set([
  'final_inspection',
  'working_report',
  'machining',
  'grinding',
  'casting',
  'casting_detail',
]);

/** 추출 양식 → ocr_results.doc_type. 모르는 양식은 null. */
export function docTypeForForm(formType) {
  if (WORKLOG_FORMS.has(formType)) return 'worklog';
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
    const group = byForm.get(formType) || [];
    group.push(sheet);
    byForm.set(formType, group);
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

function blankKeyPart(value) {
  return value == null || String(value).trim() === '';
}

function defectDupPart(item) {
  const code = item?.code != null && String(item.code).trim() !== ''
    ? String(item.code).trim()
    : (item?.raw_code == null ? '' : String(item.raw_code).trim());
  const qty = item?.qty == null || item.qty === '' ? '' : String(item.qty);
  return `${code}:${qty}`;
}

/** 행 단위 중복 키. 작업자는 넣지 않는다. lot/품번/작업일이 비면 null. */
export function buildRowDupKey(row) {
  if (blankKeyPart(row?.work_date) || blankKeyPart(row?.item_code) || blankKeyPart(row?.lot_no)) {
    return null;
  }
  const defects = (Array.isArray(row?.defect_breakdown) ? row.defect_breakdown : [])
    .map(defectDupPart)
    .sort()
    .join(',');
  const qty = row?.qty == null || row.qty === '' ? '' : String(row.qty);
  const defectQty = row?.defect_qty == null || row.defect_qty === '' ? '' : String(row.defect_qty);
  return [
    String(row.work_date).slice(0, 10),
    String(row.item_code).trim(),
    String(row.lot_no).trim(),
    qty,
    defectQty,
    defects,
  ].join('|');
}

/**
 * 다른 사진의 기존 행과 키가 같으면 새 행에 dup_kind=2, dup_of 를 넣는다.
 * is_duplicate 와 needs_review 는 바꾸지 않는다.
 */
export function markRowDupCandidates(inserts, existingRows) {
  const byKey = new Map();
  for (const row of existingRows || []) {
    const key = buildRowDupKey(row);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, row.id);
  }
  for (const insert of inserts || []) {
    insert.dup_kind = insert.dup_kind ?? 0;
    insert.dup_of = insert.dup_of ?? null;
    const key = buildRowDupKey(insert);
    if (!key) continue;
    const matchId = byKey.get(key);
    if (!matchId) continue;
    insert.dup_kind = 2;
    insert.dup_of = matchId;
  }
  return inserts;
}

export function buildWorklogInserts({
  parsed,
  capturedYmd,
  companyId,
  uploaderName,
  ocrResultId,
  workerIndex = null,
  aliases = null,
  appliedAliasIds = null,
  limitRules = null,
}) {
  if (!savesWorklogRows(parsed?.form_type) || !Array.isArray(parsed.rows)) return [];

  return parsed.rows.filter((row) => row && typeof row === 'object').map((row) => {
    const sheetWorker = row.sheet_worker ?? parsed.sheet_worker ?? null;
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
    const qty = toQty(row.qty);
    const defects = normalizeDefects(row.defects, { aliases, appliedAliasIds });
    const item = resolveItemCode(row.item_code, aliases, appliedAliasIds);
    const reviewReasons = collectReviewReasons({
      itemCode: item.item_code,
      itemRaw: item.item_code_raw ?? row.item_code,
      defects: defects.breakdown,
      aliases,
    });
    const qtyEval = evaluateQty({ qty, item_code: item.item_code }, limitRules);
    if (qtyEval.outlier) reviewReasons.push(qtyOutlierReason());
    const excluded = qtyEval.outlier && qtyEval.action === 'exclude';
    const dedupKey = buildDedupKey({
      companyId,
      formType: parsed.form_type,
      workDate: date.workDate,
      itemCode: item.item_code,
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
      qtyConflict: false,
    }) || reviewReasons.length > 0;
    const raw = { ...row, form_evidence: parsed.form_evidence ?? null };
    raw.review_reasons = reviewReasons;
    if (matchedWorkers.length) raw.matched_workers = matchedWorkers;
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
      item_code: item.item_code,
      item_code_raw: item.item_code_raw,
      item_code_source: item.item_code_source,
      lot_no: row.lot_no ?? null,
      task_note: row.task_note ?? null,
      start_time: row.start ?? null,
      end_time: row.end ?? null,
      qty,
      qty_kind: parsed.form_type === 'final_inspection' ? 'good' : 'work',
      qty_source: 'input',
      defect_qty: defects.defectQty,
      defect_breakdown: defects.breakdown,
      dedup_key: dedupKey,
      is_duplicate: false,
      dup_kind: 0,
      dup_of: null,
      excluded,
      excluded_reason: excluded ? qtyExcludeReason(qtyEval.max) : null,
      confidence: row.confidence ?? null,
      needs_review: needsReview,
      raw,
    };
  });
}
