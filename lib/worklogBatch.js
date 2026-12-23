/**
 * 작업일보 일괄 작업 공통: 날짜 범위, 행 조회, corrections 기록.
 * 검토 완료는 reviewed_at 이 있는 행이다.
 */

import { parseWorklogExportRange } from './worklogExport.js';
import { appendCorrections, stampCorrections } from './worklogReview.js';
import { WORKLOG_REVIEWER_NAME } from './worklogReviewData.js';
import { addKstDays, formatKstISODate } from './kst.js';

export const BATCH_APPLY_MAX_ROWS = 2000;

export const BATCH_ROW_COLUMNS = [
  'id',
  'company_id',
  'ocr_result_id',
  'form_type',
  'work_date',
  'item_code',
  'item_code_raw',
  'item_code_source',
  'lot_no',
  'qty',
  'defect_qty',
  'defect_breakdown',
  'is_duplicate',
  'dup_kind',
  'dup_of',
  'excluded',
  'excluded_reason',
  'needs_review',
  'reviewed_at',
  'reviewed_by',
  'raw',
].join(', ');

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function parseRequiredRange(from, to) {
  return parseWorklogExportRange(from, to);
}

export function defaultRecentRange(days = 90, now = new Date()) {
  const to = formatKstISODate(now);
  const from = formatKstISODate(addKstDays(now, 1 - days));
  return { from, to };
}

export function parseOptionalRange(from, to, fallbackDays = 90) {
  const start = String(from || '').trim();
  const end = String(to || '').trim();
  if (!start && !end) return defaultRecentRange(fallbackDays);
  return parseRequiredRange(start, end);
}

export function isReviewedRow(row) {
  return row?.reviewed_at != null && String(row.reviewed_at).trim() !== '';
}

export function isExcludedRow(row) {
  return row?.excluded === true;
}

export function isUnreviewedOpenRow(row) {
  return !isReviewedRow(row) && !isExcludedRow(row);
}

export async function fetchAll(queryPage) {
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

export async function loadRowsInRange(supabase, companyId, range) {
  return fetchAll((from, to) => supabase
    .from('worklog_rows')
    .select(BATCH_ROW_COLUMNS)
    .eq('company_id', companyId)
    .gte('work_date', range.from)
    .lte('work_date', range.to)
    .order('id', { ascending: true })
    .range(from, to));
}

export async function loadCompanyRows(supabase, companyId) {
  return fetchAll((from, to) => supabase
    .from('worklog_rows')
    .select(BATCH_ROW_COLUMNS)
    .eq('company_id', companyId)
    .order('id', { ascending: true })
    .range(from, to));
}

export function asBreakdown(value) {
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

export function asRaw(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {};
}

export function rowIdShort(id) {
  return id == null ? '' : String(id).slice(0, 8);
}

export async function writeRowCorrections(supabase, companyId, row, changes, { at, by, source }) {
  if (!changes.length) return;
  const { data: photo, error } = await supabase
    .from('ocr_results')
    .select('id, company_id, is_deleted, corrections')
    .eq('id', row.ocr_result_id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!photo || photo.is_deleted === true || photo.company_id !== companyId) {
    throw httpError('사진을 찾지 못했습니다.', 404);
  }
  const entries = stampCorrections(changes, {
    at,
    by: by || WORKLOG_REVIEWER_NAME,
    rowId: row.id,
    source,
  });
  const { error: updateError } = await supabase
    .from('ocr_results')
    .update({ corrections: appendCorrections(photo.corrections, entries) })
    .eq('id', photo.id);
  if (updateError) throw new Error(updateError.message);
}

export async function applyRowPatches(supabase, companyId, plans, { sourceKind, by } = {}) {
  if (plans.length > BATCH_APPLY_MAX_ROWS) {
    throw httpError(`한 번에 적용할 수 있는 행은 ${BATCH_APPLY_MAX_ROWS}행까지입니다.`);
  }
  const batchId = crypto.randomUUID();
  const source = `${sourceKind}:${batchId}`;
  const at = new Date().toISOString();
  const failed = [];
  let success = 0;
  for (const plan of plans) {
    try {
      const { error } = await supabase
        .from('worklog_rows')
        .update(plan.patch)
        .eq('id', plan.row.id)
        .eq('company_id', companyId);
      if (error) throw new Error(error.message);
      await writeRowCorrections(supabase, companyId, plan.row, plan.changes, {
        at,
        by: by || WORKLOG_REVIEWER_NAME,
        source,
      });
      if (typeof plan.afterWrite === 'function') await plan.afterWrite();
      success += 1;
    } catch (err) {
      failed.push({
        rowId: plan.row.id,
        rowIdShort: rowIdShort(plan.row.id),
        reason: err?.message || '저장에 실패했습니다.',
      });
    }
  }
  return {
    batchId,
    source,
    success,
    failed: failed.length,
    failures: failed,
  };
}

export { httpError };
