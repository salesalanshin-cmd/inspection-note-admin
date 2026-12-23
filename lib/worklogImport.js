/**
 * 정정 시트 재업로드: 파싱·분류·미리보기·적용.
 * apply 도 서버가 파일을 다시 분류한다. 클라이언트 분류는 쓰지 않는다.
 */

import { isMasterDefectCode } from './worklogExtract.js';
import { buildCorrectedExportRow } from './worklogExport.js';
import { saveWorklogReviewRow, WORKLOG_REVIEWER_NAME } from './worklogReviewData.js';

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 20000;
export const IMPORT_APPLY_MAX_ROWS = 2000;

export const STATUS_SKIP = 'skip';
export const STATUS_APPLY = 'apply';
export const STATUS_CONFLICT = 'conflict';
export const STATUS_ERROR = 'error';

const DEFECT_SLOTS = 5;
const ALLOWED_HEADERS = new Set([
  '행ID',
  '품번',
  '수량',
  '작업수량',
  '양품수량',
  '불량수량',
  '내보내기시점',
]);
for (let slot = 1; slot <= DEFECT_SLOTS; slot += 1) {
  ALLOWED_HEADERS.add(`불량코드${slot}`);
  ALLOWED_HEADERS.add(`불량수량${slot}`);
  ALLOWED_HEADERS.add(`등급${slot}`);
}

const EDITABLE_COMPARE = [
  '품번',
  '수량',
  '불량수량',
  ...Array.from({ length: DEFECT_SLOTS }, (_, index) => `불량코드${index + 1}`),
  ...Array.from({ length: DEFECT_SLOTS }, (_, index) => `불량수량${index + 1}`),
  ...Array.from({ length: DEFECT_SLOTS }, (_, index) => `등급${index + 1}`),
];

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function text(value) {
  if (value == null) return '';
  return String(value).trim();
}

function cell(row, key) {
  if (!row || typeof row !== 'object') return '';
  if (Object.prototype.hasOwnProperty.call(row, key)) return row[key];
  return '';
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

function sameText(left, right) {
  return text(left) === text(right);
}

function sameNumber(left, right) {
  if ((left == null || left === '') && (right == null || right === '')) return true;
  const a = Number(left);
  const b = Number(right);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return text(left) === text(right);
  return a === b;
}

function parseQty(value, label) {
  if (value == null || value === '') return { empty: true, value: null };
  const raw = String(value).trim();
  if (!raw) return { empty: true, value: null };
  if (!/^-?\d+$/.test(raw) && !/^-?\d+\.0+$/.test(raw)) {
    const asNum = Number(raw);
    if (!Number.isFinite(asNum)) return { error: `${label}이 숫자가 아닙니다.` };
    if (!Number.isInteger(asNum)) return { error: `${label}은 정수여야 합니다.` };
    if (asNum < 0) return { error: `${label}은 음수일 수 없습니다.` };
    return { empty: false, value: asNum };
  }
  const qty = Number(raw);
  if (!Number.isInteger(qty)) return { error: `${label}은 정수여야 합니다.` };
  if (qty < 0) return { error: `${label}은 음수일 수 없습니다.` };
  return { empty: false, value: qty };
}

function parseGrade(value, label) {
  const raw = text(value);
  if (!raw) return { value: '' };
  if (raw.toUpperCase() === 'B') return { value: 'B' };
  return { error: `${label}은 B 또는 빈칸이어야 합니다.` };
}

function fileQty(fileRow, dbRow) {
  const qty = cell(fileRow, '수량');
  const work = cell(fileRow, '작업수량');
  const good = cell(fileRow, '양품수량');
  if (text(qty) !== '') return qty;
  if (dbRow?.qty_kind === 'good' && text(good) !== '') return good;
  if (dbRow?.qty_kind === 'work' && text(work) !== '') return work;
  if (text(work) !== '' && text(good) === '') return work;
  if (text(good) !== '' && text(work) === '') return good;
  if (text(work) !== '' && text(good) !== '' && text(work) !== text(good)) {
    return { conflictAlias: true };
  }
  return qty;
}

export function snapshotFromDbRow(row) {
  const list = asBreakdown(row?.defect_breakdown);
  const defects = [];
  for (let index = 0; index < DEFECT_SLOTS; index += 1) {
    const item = list[index];
    defects.push({
      code: item?.code == null ? '' : String(item.code).trim(),
      qty: item?.qty == null || item.qty === '' ? '' : item.qty,
      grade: item?.grade === 'B' ? 'B' : '',
    });
  }
  return {
    item_code: text(row?.item_code),
    qty: row?.qty == null || row.qty === '' ? '' : row.qty,
    defect_qty: row?.defect_qty == null || row.defect_qty === '' ? '' : row.defect_qty,
    defects,
  };
}

function parseSnapshot(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function snapshotEqualsDb(snapshot, dbRow) {
  const current = snapshotFromDbRow(dbRow);
  if (!sameText(snapshot.item_code, current.item_code)) return false;
  if (!sameNumber(snapshot.qty, current.qty)) return false;
  if (!sameNumber(snapshot.defect_qty, current.defect_qty)) return false;
  const left = Array.isArray(snapshot.defects) ? snapshot.defects : [];
  for (let index = 0; index < DEFECT_SLOTS; index += 1) {
    const a = left[index] || {};
    const b = current.defects[index] || {};
    if (!sameText(a.code, b.code)) return false;
    if (!sameNumber(a.qty, b.qty)) return false;
    if (!sameText(a.grade, b.grade)) return false;
  }
  return true;
}

function ignoredColumnChanges(fileRow, dbExportRow) {
  const ignored = [];
  for (const key of Object.keys(fileRow || {})) {
    if (ALLOWED_HEADERS.has(key)) continue;
    if (!dbExportRow) {
      if (text(fileRow[key]) !== '') ignored.push(key);
      continue;
    }
    const fileValue = fileRow[key];
    const dbValue = dbExportRow[key];
    if (text(fileValue) === text(dbValue)) continue;
    if (sameNumber(fileValue, dbValue) && text(fileValue) !== '' && text(dbValue) !== '') continue;
    ignored.push(key);
  }
  return ignored;
}

function extraDefectQty(dbRow) {
  return asBreakdown(dbRow?.defect_breakdown)
    .slice(DEFECT_SLOTS)
    .reduce((sum, item) => sum + (Number(item?.qty) || 0), 0);
}

function currentDisplay(dbRow) {
  const snap = snapshotFromDbRow(dbRow);
  return {
    품번: snap.item_code,
    수량: snap.qty,
    불량수량: snap.defect_qty,
    defects: snap.defects,
  };
}

function pushChange(changes, field, current, next) {
  if (sameText(current, next) || sameNumber(current, next)) return;
  changes.push({ field, current: current ?? '', next: next ?? '' });
}

/**
 * 한 행을 분류한다. DB 행이 없으면 dbRow 는 null.
 */
export function classifyWorklogImportRow(fileRow, dbRow, opts = {}) {
  const rowId = text(cell(fileRow, '행ID') || cell(fileRow, '행 ID'));
  const dbExportRow = opts.dbExportRow || (dbRow ? buildCorrectedExportRow(dbRow) : null);
  const ignored = ignoredColumnChanges(fileRow, dbExportRow);
  const base = {
    rowId,
    rowIdShort: rowId ? rowId.slice(0, 8) : '',
    ignoredColumns: ignored,
  };

  if (!rowId) {
    return { ...base, status: STATUS_ERROR, reason: '행 ID 없음', changes: [] };
  }
  if (opts.duplicate) {
    return { ...base, status: STATUS_ERROR, reason: '행 ID가 파일에 중복됩니다.', changes: [] };
  }
  if (!dbRow) {
    return { ...base, status: STATUS_ERROR, reason: '행을 찾을 수 없음', changes: [] };
  }
  if (dbRow.excluded === true) {
    return { ...base, status: STATUS_ERROR, reason: '집계 제외 행', changes: [] };
  }

  const qtyRaw = fileQty(fileRow, dbRow);
  if (qtyRaw && typeof qtyRaw === 'object' && qtyRaw.conflictAlias) {
    return { ...base, status: STATUS_ERROR, reason: '작업수량과 양품수량이 다릅니다.', changes: [] };
  }
  const qtyParsed = parseQty(qtyRaw, '수량');
  if (qtyParsed.error) return { ...base, status: STATUS_ERROR, reason: qtyParsed.error, changes: [] };

  const defectQtyParsed = parseQty(cell(fileRow, '불량수량'), '불량수량');
  if (defectQtyParsed.error) {
    return { ...base, status: STATUS_ERROR, reason: defectQtyParsed.error, changes: [] };
  }

  const nextDefects = [];
  let slotSum = 0;
  for (let slot = 1; slot <= DEFECT_SLOTS; slot += 1) {
    const code = text(cell(fileRow, `불량코드${slot}`));
    const qtyCell = cell(fileRow, `불량수량${slot}`);
    const gradeParsed = parseGrade(cell(fileRow, `등급${slot}`), `등급${slot}`);
    if (gradeParsed.error) {
      return { ...base, status: STATUS_ERROR, reason: gradeParsed.error, changes: [] };
    }
    const qtySlot = parseQty(qtyCell, `불량수량${slot}`);
    if (qtySlot.error) return { ...base, status: STATUS_ERROR, reason: qtySlot.error, changes: [] };
    if (!code && qtySlot.empty && !gradeParsed.value) continue;
    if (code && !isMasterDefectCode(code)) {
      return { ...base, status: STATUS_ERROR, reason: `불량코드가 마스터에 없음 (${code})`, changes: [] };
    }
    if (!code && !qtySlot.empty) {
      return { ...base, status: STATUS_ERROR, reason: `불량코드${slot}가 없습니다.`, changes: [] };
    }
    const qty = qtySlot.empty ? 0 : qtySlot.value;
    slotSum += qty;
    nextDefects.push({
      raw_code: code,
      code,
      qty,
      grade: gradeParsed.value === 'B' ? 'B' : null,
    });
  }

  const expectedDefectQty = slotSum + extraDefectQty(dbRow);
  if (!defectQtyParsed.empty && defectQtyParsed.value !== expectedDefectQty) {
    return { ...base, status: STATUS_ERROR, reason: '불량수량 합계와 불량 요소 합계 불일치', changes: [] };
  }

  const snapshot = parseSnapshot(cell(fileRow, '내보내기시점'));
  if (snapshot && !snapshotEqualsDb(snapshot, dbRow)) {
    return { ...base, status: STATUS_CONFLICT, reason: '내보낸 뒤 변경됨', changes: [] };
  }

  const current = currentDisplay(dbRow);
  const nextItem = text(cell(fileRow, '품번'));
  const nextQty = qtyParsed.empty ? null : qtyParsed.value;
  const changes = [];
  pushChange(changes, '품번', current.품번, nextItem);
  pushChange(changes, '수량', current.수량, nextQty == null ? '' : nextQty);
  const nextDefectQty = defectQtyParsed.empty ? expectedDefectQty : defectQtyParsed.value;
  pushChange(changes, '불량수량', current.불량수량, nextDefectQty);

  const currentSlots = current.defects;
  for (let index = 0; index < DEFECT_SLOTS; index += 1) {
    const slot = index + 1;
    const prev = currentSlots[index] || { code: '', qty: '', grade: '' };
    const next = nextDefects[index] || { code: '', qty: '', grade: '' };
    pushChange(changes, `불량코드${slot}`, prev.code, next.code || '');
    pushChange(changes, `불량수량${slot}`, prev.qty, next.qty === '' || next.qty == null ? '' : next.qty);
    pushChange(changes, `등급${slot}`, prev.grade, next.grade === 'B' ? 'B' : '');
  }

  const extras = asBreakdown(dbRow.defect_breakdown).slice(DEFECT_SLOTS).map((item) => ({
    raw_code: item.raw_code ?? item.code ?? null,
    qty: item.qty ?? null,
    grade: item.grade === 'B' ? 'B' : null,
  }));

  const payload = {
    workDate: dbRow.work_date ? String(dbRow.work_date).slice(0, 10) : '',
    itemCode: nextItem,
    lotNo: dbRow.lot_no ?? '',
    startTime: dbRow.start_time ?? '',
    endTime: dbRow.end_time ?? '',
    qty: nextQty,
    taskNote: dbRow.task_note ?? '',
    processCode: dbRow.process_code ?? '',
    defectBreakdown: [
      ...nextDefects.map((item) => ({
        raw_code: item.raw_code,
        qty: item.qty,
        grade: item.grade,
      })),
      ...extras,
    ],
  };

  if (!changes.length) {
    return { ...base, status: STATUS_SKIP, reason: '변경 없음', changes: [], payload };
  }
  return { ...base, status: STATUS_APPLY, reason: '', changes, payload };
}

export function summarizeWorklogImport(classified) {
  const summary = { skip: 0, apply: 0, conflict: 0, error: 0 };
  for (const row of classified || []) {
    if (summary[row.status] != null) summary[row.status] += 1;
  }
  return summary;
}

export function previewRowsFromClassified(classified) {
  const rows = [];
  for (const item of classified || []) {
    if (item.status === STATUS_APPLY && item.changes?.length) {
      for (const change of item.changes) {
        rows.push({
          rowId: item.rowId,
          rowIdShort: item.rowIdShort,
          status: item.status,
          field: change.field,
          current: change.current,
          next: change.next,
          reason: item.reason || '',
          ignoredColumns: item.ignoredColumns || [],
        });
      }
      continue;
    }
    rows.push({
      rowId: item.rowId,
      rowIdShort: item.rowIdShort,
      status: item.status,
      field: '',
      current: '',
      next: '',
      reason: item.reason || '',
      ignoredColumns: item.ignoredColumns || [],
    });
  }
  return rows;
}

export async function parseWorklogImportWorkbook(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || []);
  if (bytes.byteLength > IMPORT_MAX_BYTES) throw httpError('파일 크기는 5MB 이하여야 합니다.');
  if (bytes.length < 2 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw httpError('엑셀 업로드 양식(.xlsx)을 사용하세요.');
  }
  const XLSX = await import('xlsx');
  let workbook;
  try {
    workbook = XLSX.read(bytes, { type: 'array', cellDates: false, cellHTML: false });
  } catch {
    throw httpError('파일을 읽을 수 없습니다. 암호가 없는 .xlsx 파일을 선택하세요.');
  }
  const sheet = workbook.Sheets['정정'];
  if (!sheet) throw httpError('정정 시트를 찾지 못했습니다.');
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  if (rows.length > IMPORT_MAX_ROWS) throw httpError(`행 수는 ${IMPORT_MAX_ROWS}행 이하여야 합니다.`);
  return rows.filter((row) => Object.values(row).some((value) => text(value) !== ''));
}

async function loadRowsByIds(supabase, companyId, ids) {
  const map = new Map();
  const unique = [...new Set(ids.filter(Boolean))];
  for (let index = 0; index < unique.length; index += 100) {
    const chunk = unique.slice(index, index + 100);
    const { data, error } = await supabase
      .from('worklog_rows')
      .select('id, company_id, ocr_result_id, created_at, uploader_name, form_type, process_code, work_date, sheet_worker, item_code, item_code_source, lot_no, task_note, start_time, end_time, qty, qty_kind, qty_source, defect_qty, defect_breakdown, confidence, is_duplicate, dup_kind, excluded, excluded_reason, needs_review, reviewed_by, raw')
      .eq('company_id', companyId)
      .in('id', chunk);
    if (error) throw new Error(error.message);
    for (const row of data || []) map.set(String(row.id), row);
  }
  return map;
}

function countIds(fileRows) {
  const counts = new Map();
  for (const row of fileRows) {
    const id = text(cell(row, '행ID') || cell(row, '행 ID'));
    if (!id) continue;
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}

export async function classifyWorklogImportFile(supabase, companyId, buffer) {
  const fileRows = await parseWorklogImportWorkbook(buffer);
  const ids = fileRows.map((row) => text(cell(row, '행ID') || cell(row, '행 ID')));
  const dbMap = await loadRowsByIds(supabase, companyId, ids);
  const counts = countIds(fileRows);
  const classified = fileRows.map((fileRow) => {
    const rowId = text(cell(fileRow, '행ID') || cell(fileRow, '행 ID'));
    return classifyWorklogImportRow(fileRow, dbMap.get(rowId) || null, {
      duplicate: rowId ? (counts.get(rowId) || 0) > 1 : false,
    });
  });
  return {
    classified,
    summary: summarizeWorklogImport(classified),
    rows: previewRowsFromClassified(classified),
    ignoredColumns: [...new Set(classified.flatMap((row) => row.ignoredColumns || []))],
  };
}

export async function previewWorklogImport(supabase, companyId, buffer) {
  const result = await classifyWorklogImportFile(supabase, companyId, buffer);
  return {
    summary: result.summary,
    rows: result.rows,
    ignoredColumns: result.ignoredColumns,
    applyMax: IMPORT_APPLY_MAX_ROWS,
  };
}

export async function applyWorklogImport(supabase, companyId, buffer, by = WORKLOG_REVIEWER_NAME) {
  const result = await classifyWorklogImportFile(supabase, companyId, buffer);
  const targets = result.classified.filter((row) => row.status === STATUS_APPLY);
  if (targets.length > IMPORT_APPLY_MAX_ROWS) {
    throw httpError(`한 번에 적용할 수 있는 행은 ${IMPORT_APPLY_MAX_ROWS}행까지입니다.`);
  }
  const batchId = crypto.randomUUID();
  const source = `excel:${batchId}`;
  const failed = [];
  let success = 0;
  const changedIds = [];
  for (const row of targets) {
    try {
      await saveWorklogReviewRow(supabase, companyId, row.rowId, row.payload, by, { source });
      success += 1;
      changedIds.push(row.rowId);
    } catch (err) {
      failed.push({
        rowId: row.rowId,
        rowIdShort: row.rowIdShort,
        reason: err?.message || '저장에 실패했습니다.',
      });
    }
  }
  return {
    batchId,
    source,
    summary: result.summary,
    success,
    failed: failed.length,
    failures: failed,
    changedRows: changedIds.length,
    changedIds,
    ignoredColumns: result.ignoredColumns,
  };
}

export { EDITABLE_COMPARE };
