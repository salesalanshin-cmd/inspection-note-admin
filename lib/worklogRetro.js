/**
 * 수량 이상치·행 중복 표시 소급.
 * 판정은 evaluateQty / buildRowDupKey 를 재사용한다.
 */

import { buildRowDupKey } from './worklogExtract.js';
import {
  evaluateQty,
  loadLimitRules,
  qtyExcludeReason,
  qtyOutlierReason,
} from './qtyLimit.js';
import {
  applyRowPatches,
  asRaw,
  httpError,
  isExcludedRow,
  isReviewedRow,
  loadCompanyRows,
  loadRowsInRange,
  parseRequiredRange,
  rowIdShort,
} from './worklogBatch.js';

function text(value) {
  return value == null ? '' : String(value).trim();
}

function parseFlags(input = {}) {
  const qtyOutlier = input.qtyOutlier === true || input.qty_outlier === true || input.qty === true;
  const rowDup = input.rowDup === true || input.row_dup === true || input.dup === true;
  if (!qtyOutlier && !rowDup) throw httpError('수량 이상치 또는 행 중복 표시를 고르세요.');
  return { qtyOutlier, rowDup };
}

function hasQtyOutlierReason(row) {
  const reasons = Array.isArray(row?.raw?.review_reasons) ? row.raw.review_reasons : [];
  return reasons.some((reason) => reason?.code === 'qty_outlier' || reason === 'qty_outlier');
}

function withQtyReason(row, outlier) {
  const raw = asRaw(row.raw);
  const reasons = Array.isArray(raw.review_reasons) ? raw.review_reasons.filter((reason) => {
    const code = typeof reason === 'string' ? reason : reason?.code;
    return code !== 'qty_outlier';
  }) : [];
  if (outlier) reasons.push(qtyOutlierReason());
  raw.review_reasons = reasons;
  return raw;
}

export function planQtyOutlierRetro(row, limitRules) {
  if (isExcludedRow(row)) return { skip: 'excluded' };
  if (isReviewedRow(row)) return { skip: 'reviewed' };
  const qtyEval = evaluateQty({ qty: row.qty, item_code: row.item_code }, limitRules);
  const nextRaw = withQtyReason(row, qtyEval.outlier);
  const patch = {};
  const changes = [];
  if (qtyEval.outlier && !hasQtyOutlierReason(row)) {
    patch.raw = nextRaw;
    changes.push({
      field: 'review_reasons',
      before: row.raw?.review_reasons ?? [],
      after: nextRaw.review_reasons,
    });
  } else if (!qtyEval.outlier && hasQtyOutlierReason(row)) {
    patch.raw = nextRaw;
    changes.push({
      field: 'review_reasons',
      before: row.raw?.review_reasons ?? [],
      after: nextRaw.review_reasons,
    });
  }
  if (qtyEval.outlier && row.needs_review !== true) {
    patch.needs_review = true;
    changes.push({ field: 'needs_review', before: row.needs_review === true, after: true });
  } else if (!qtyEval.outlier && patch.raw && nextRaw.review_reasons.length === 0 && row.needs_review === true) {
    patch.needs_review = false;
    changes.push({ field: 'needs_review', before: true, after: false });
  }
  if (qtyEval.outlier && qtyEval.action === 'exclude') {
    if (row.excluded !== true) {
      patch.excluded = true;
      patch.excluded_reason = qtyExcludeReason(qtyEval.max);
      changes.push({ field: 'excluded', before: row.excluded === true, after: true });
      changes.push({
        field: 'excluded_reason',
        before: row.excluded_reason ?? null,
        after: patch.excluded_reason,
      });
    }
  }
  if (!changes.length) {
    return { skip: null, outlier: qtyEval.outlier, exclude: qtyEval.outlier && qtyEval.action === 'exclude' };
  }
  return {
    skip: null,
    outlier: qtyEval.outlier,
    exclude: qtyEval.outlier && qtyEval.action === 'exclude',
    plan: { row, patch, changes },
  };
}

export function computeRowDupMarks(rows) {
  const eligible = (rows || []).filter((row) => row?.is_duplicate !== true && !isExcludedRow(row));
  const groups = new Map();
  for (const row of eligible) {
    const key = buildRowDupKey(row);
    if (!key) continue;
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }
  const marks = new Map();
  for (const list of groups.values()) {
    const ordered = list.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const origin = ordered[0];
    marks.set(origin.id, { dup_kind: 0, dup_of: null });
    for (const row of ordered.slice(1)) {
      marks.set(row.id, { dup_kind: 2, dup_of: origin.id });
    }
  }
  for (const row of eligible) {
    if (!marks.has(row.id)) marks.set(row.id, { dup_kind: Number(row.dup_kind) === 2 ? 0 : (Number(row.dup_kind) || 0), dup_of: null });
  }
  return marks;
}

function countDup(rows) {
  return (rows || []).filter((row) => row?.is_duplicate !== true && Number(row?.dup_kind) === 2).length;
}

function topItems(rows, limit = 10) {
  const counts = new Map();
  for (const row of rows || []) {
    const key = text(row.item_code) || '(없음)';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([itemCode, count]) => ({ itemCode, count }))
    .sort((a, b) => b.count - a.count || a.itemCode.localeCompare(b.itemCode))
    .slice(0, limit);
}

async function loadContext(supabase, companyId, input) {
  const range = parseRequiredRange(input.from, input.to);
  const flags = parseFlags(input);
  const rangeRows = await loadRowsInRange(supabase, companyId, range);
  let limitRules = new Map();
  if (flags.qtyOutlier) limitRules = await loadLimitRules(supabase, companyId);

  const qtyPlans = [];
  let reviewedSkipped = 0;
  let outlierCount = 0;
  let excludeCount = 0;
  const outlierRows = [];
  if (flags.qtyOutlier) {
    for (const row of rangeRows) {
      const planned = planQtyOutlierRetro(row, limitRules);
      if (planned.skip === 'reviewed') {
        reviewedSkipped += 1;
        continue;
      }
      if (planned.skip === 'excluded') continue;
      if (planned.outlier) {
        outlierCount += 1;
        outlierRows.push(row);
      }
      if (planned.exclude) excludeCount += 1;
      if (planned.plan) qtyPlans.push(planned.plan);
    }
  }

  let dupBefore = countDup(rangeRows);
  let dupAfter = dupBefore;
  const dupPlans = [];
  let companyRows = rangeRows;
  if (flags.rowDup) {
    companyRows = await loadCompanyRows(supabase, companyId);
    const marks = computeRowDupMarks(companyRows);
    const afterRows = rangeRows.map((row) => {
      if (row.is_duplicate === true || isExcludedRow(row)) return row;
      const mark = marks.get(row.id);
      if (!mark) return row;
      return { ...row, dup_kind: mark.dup_kind, dup_of: mark.dup_of };
    });
    dupAfter = countDup(afterRows);
    for (const row of rangeRows) {
      if (row.is_duplicate === true || isExcludedRow(row)) continue;
      const mark = marks.get(row.id);
      if (!mark) continue;
      const beforeKind = Number(row.dup_kind) || 0;
      const beforeOf = row.dup_of ?? null;
      if (beforeKind === mark.dup_kind && String(beforeOf || '') === String(mark.dup_of || '')) continue;
      dupPlans.push({
        row,
        patch: { dup_kind: mark.dup_kind, dup_of: mark.dup_of },
        changes: [
          { field: 'dup_kind', before: beforeKind, after: mark.dup_kind },
          { field: 'dup_of', before: beforeOf, after: mark.dup_of },
        ],
      });
    }
  }

  const merged = new Map();
  for (const plan of [...qtyPlans, ...dupPlans]) {
    const current = merged.get(plan.row.id);
    if (!current) {
      merged.set(plan.row.id, { row: plan.row, patch: { ...plan.patch }, changes: [...plan.changes] });
    } else {
      current.patch = { ...current.patch, ...plan.patch };
      current.changes.push(...plan.changes);
    }
  }

  return {
    range,
    flags,
    rangeRows,
    plans: [...merged.values()],
    preview: {
      from: range.from,
      to: range.to,
      qtyOutlier: flags.qtyOutlier,
      rowDup: flags.rowDup,
      reviewedSkipped,
      outlierCount,
      excludeCount,
      outlierTop: topItems(outlierRows, 10),
      dupBefore,
      dupAfter,
      dupCompare73: dupAfter,
      changeRows: merged.size,
      samples: [...merged.values()].slice(0, 20).map((plan) => ({
        rowId: plan.row.id,
        rowIdShort: rowIdShort(plan.row.id),
        fields: plan.changes.map((change) => change.field),
      })),
    },
  };
}

export async function previewWorklogRetro(supabase, companyId, input = {}) {
  const { preview } = await loadContext(supabase, companyId, input);
  return preview;
}

export async function applyWorklogRetro(supabase, companyId, input = {}) {
  const { plans, preview } = await loadContext(supabase, companyId, input);
  const result = await applyRowPatches(supabase, companyId, plans, { sourceKind: 'retro' });
  return { ...result, ...preview };
}
