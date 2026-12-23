import { formatExportDateTime } from './exportExcel.js';
import { defectGradeBChecked } from './worklogExtract.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DEFECT_SLOTS = 5;

const EXPORT_COLUMNS = 'id, ocr_result_id, created_at, uploader_name, work_date, process_code, form_type, sheet_worker, item_code, lot_no, qty, qty_kind, defect_qty, defect_breakdown, confidence, is_duplicate, dup_kind, excluded, excluded_reason, needs_review, raw';

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function text(value) {
  if (value == null) return '';
  return String(value);
}

function flag(value) {
  return value === true ? 1 : 0;
}

function dupColumn(row) {
  if (Number(row?.dup_kind) === 2) return 2;
  return flag(row?.is_duplicate);
}

function asBreakdown(value) {
  if (value == null) return [];
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(value) ? value : [];
}

function defectCode(item, mode) {
  if (mode === 'corrected') {
    if (item?.code == null) return '';
    return String(item.code).trim();
  }
  if (item?.raw_code == null) return '';
  return String(item.raw_code);
}

function defectQty(item) {
  if (item?.qty == null || item.qty === '') return '';
  return item.qty;
}

function defectGrade(item, mode) {
  if (item?.grade === 'B') return 'B';
  if (mode === 'corrected') return '';
  return defectGradeBChecked(item) ? 'B' : '';
}

function extraDefectText(item, mode) {
  const grade = defectGrade(item, mode);
  const base = `${defectCode(item, mode)}:${defectQty(item)}`;
  return grade ? `${base}:${grade}` : base;
}

function unmatchedCount(list) {
  return list.filter((item) => item?.code == null || String(item.code).trim() === '').length;
}

function originalItem(row) {
  const raw = row?.raw && typeof row.raw === 'object' && !Array.isArray(row.raw) ? row.raw : null;
  const original = raw && Object.prototype.hasOwnProperty.call(raw, 'item_code')
    ? text(raw.item_code).trim()
    : '';
  if (original) return { itemCode: original, missingOriginal: 0 };
  return { itemCode: text(row?.item_code), missingOriginal: 1 };
}

function fillDefectColumns(target, list, mode) {
  for (let index = 0; index < DEFECT_SLOTS; index += 1) {
    const item = list[index];
    const slot = index + 1;
    target[`불량코드${slot}`] = item ? defectCode(item, mode) : '';
    target[`불량수량${slot}`] = item ? defectQty(item) : '';
    target[`등급${slot}`] = item ? defectGrade(item, mode) : '';
  }
  const extra = list.slice(DEFECT_SLOTS).map((item) => extraDefectText(item, mode));
  target['불량코드_기타'] = extra.join(';');
}

function baseRow(row) {
  const qtyNumber = Number(row?.qty);
  return {
    행ID: text(row?.id),
    OCR결과ID: text(row?.ocr_result_id),
    업로드일시: formatExportDateTime(row?.created_at),
    업로더: text(row?.uploader_name),
    작업일: row?.work_date ? String(row.work_date).slice(0, 10) : '',
    공정코드: text(row?.process_code),
    양식: text(row?.form_type),
    작업자: text(row?.sheet_worker),
    품번: '',
    LOT: text(row?.lot_no),
    수량: row?.qty == null || row.qty === '' ? '' : row.qty,
    수량구분: text(row?.qty_kind),
    불량수량: row?.defect_qty == null || row.defect_qty === '' ? '' : row.defect_qty,
    불량코드1: '',
    불량수량1: '',
    등급1: '',
    불량코드2: '',
    불량수량2: '',
    등급2: '',
    불량코드3: '',
    불량수량3: '',
    등급3: '',
    불량코드4: '',
    불량수량4: '',
    등급4: '',
    불량코드5: '',
    불량수량5: '',
    등급5: '',
    불량코드_기타: '',
    신뢰도: text(row?.confidence),
    중복: dupColumn(row),
    제외: flag(row?.excluded),
    제외사유: text(row?.excluded_reason),
    검토필요: flag(row?.needs_review),
    '수량≥3000': Number.isFinite(qtyNumber) && qtyNumber >= 3000 ? 1 : 0,
    미확정코드수: 0,
    원문없음: 0,
  };
}

export function emptyWorklogExportRow() {
  return baseRow({});
}

export function buildOriginalExportRow(row) {
  const list = asBreakdown(row?.defect_breakdown);
  const item = originalItem(row);
  const next = baseRow(row);
  next.품번 = item.itemCode;
  next.원문없음 = item.missingOriginal;
  next.미확정코드수 = unmatchedCount(list);
  fillDefectColumns(next, list, 'original');
  return next;
}

export function buildCorrectedExportRow(row) {
  const list = asBreakdown(row?.defect_breakdown);
  const next = baseRow(row);
  next.품번 = text(row?.item_code);
  next.원문없음 = 0;
  next.미확정코드수 = unmatchedCount(list);
  fillDefectColumns(next, list, 'corrected');
  return next;
}

export function buildWorklogExportSheets(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const original = list.map(buildOriginalExportRow);
  const corrected = list.map(buildCorrectedExportRow);
  return {
    original: original.length ? original : [emptyWorklogExportRow()],
    corrected: corrected.length ? corrected : [emptyWorklogExportRow()],
  };
}

export function parseWorklogExportRange(from, to) {
  const start = String(from || '').trim();
  const end = String(to || '').trim();
  if (!YMD.test(start) || !YMD.test(end)) {
    throw httpError('작업일 시작과 끝을 YYYY-MM-DD로 넣으세요.');
  }
  if (start > end) throw httpError('작업일 시작이 끝보다 늦습니다.');
  return { from: start, to: end };
}

async function fetchAll(queryPage) {
  const rows = [];
  const pageSize = 1000;
  for (let from = 0; from < 50000; from += pageSize) {
    const { data, error } = await queryPage(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

export async function loadWorklogExport(supabase, companyId, input = {}) {
  const range = parseWorklogExportRange(input.from, input.to);
  const rows = await fetchAll((from, to) => supabase
    .from('worklog_rows')
    .select(EXPORT_COLUMNS)
    .eq('company_id', companyId)
    .gte('work_date', range.from)
    .lte('work_date', range.to)
    .order('id', { ascending: true })
    .range(from, to));
  return {
    from: range.from,
    to: range.to,
    rowCount: rows.length,
    sheets: buildWorklogExportSheets(rows),
  };
}
