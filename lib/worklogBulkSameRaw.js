/**
 * 같은 원문(normKey)을 가진 검토 전 행에 정정값을 일괄 적용한다.
 */

import { loadAliases, normKey, registerManualFix } from './ocrAlias.js';
import { isMasterDefectCode } from './worklogExtract.js';
import { loadLimitRules } from './qtyLimit.js';
import { recomputeReviewReasons } from './worklogReview.js';
import { WORKLOG_REVIEWER_NAME } from './worklogReviewData.js';
import {
  applyRowPatches,
  asBreakdown,
  asRaw,
  httpError,
  isUnreviewedOpenRow,
  loadRowsInRange,
  parseOptionalRange,
  rowIdShort,
} from './worklogBatch.js';

function text(value) {
  return value == null ? '' : String(value).trim();
}

function blank(value) {
  return text(value) === '';
}

export function validateBulkSameRawInput(input = {}) {
  const kind = String(input.kind || '').trim();
  if (kind !== 'item' && kind !== 'code') throw httpError('kind 는 item 또는 code 여야 합니다.');
  if (blank(input.raw) || blank(input.canonical)) throw httpError('원문과 정정값을 입력하세요.');
  const rawKey = normKey(kind, input.raw);
  if (!rawKey) throw httpError('원문과 정정값을 입력하세요.');
  if (kind === 'code') {
    const canonical = normKey('code', input.canonical);
    if (!isMasterDefectCode(canonical)) throw httpError('정정값은 마스터 불량코드여야 합니다.');
    return { kind, raw: text(input.raw), rawKey, canonical };
  }
  return { kind, raw: text(input.raw), rawKey, canonical: text(input.canonical) };
}

function itemRawOf(row) {
  return text(row?.item_code_raw) || text(row?.item_code);
}

export function planBulkSameRawRow(row, spec, { aliases, limitRules }) {
  if (!isUnreviewedOpenRow(row)) return null;
  const changes = [];
  const patch = {};
  let nextItem = row.item_code;
  let nextBreakdown = asBreakdown(row.defect_breakdown);

  if (spec.kind === 'item') {
    if (normKey('item', itemRawOf(row)) !== spec.rawKey) return null;
    const current = text(row.item_code);
    if (current === spec.canonical) return null;
    nextItem = spec.canonical;
    patch.item_code = spec.canonical;
    patch.item_code_source = 'alias';
    changes.push({ field: 'item_code', before: row.item_code ?? null, after: spec.canonical });
  } else {
    let touched = false;
    nextBreakdown = nextBreakdown.map((item) => {
      if (normKey('code', item?.raw_code) !== spec.rawKey) return item;
      if (isMasterDefectCode(item?.code) && text(item.code).toUpperCase() === spec.canonical) return item;
      if (isMasterDefectCode(item?.code)) return item;
      touched = true;
      return { ...item, raw_code: item.raw_code, code: spec.canonical };
    });
    if (!touched) return null;
    patch.defect_breakdown = nextBreakdown;
    changes.push({
      field: 'defect_breakdown',
      before: asBreakdown(row.defect_breakdown),
      after: nextBreakdown,
    });
  }

  const raw = asRaw(row.raw);
  const nextReasons = recomputeReviewReasons({
    itemCode: nextItem,
    itemCodeRaw: itemRawOf(row) || nextItem,
    defectBreakdown: nextBreakdown,
    aliases,
    qty: row.qty,
    limitRules,
  });
  raw.review_reasons = nextReasons;
  const nextNeedsReview = nextReasons.length > 0;
  patch.raw = raw;
  patch.needs_review = nextNeedsReview;
  if ((row.needs_review === true) !== nextNeedsReview) {
    changes.push({ field: 'needs_review', before: row.needs_review === true, after: nextNeedsReview });
  }
  return {
    row,
    patch,
    changes,
    sample: {
      rowId: row.id,
      rowIdShort: rowIdShort(row.id),
      field: spec.kind === 'item' ? '품번' : '불량코드',
      before: spec.kind === 'item' ? text(row.item_code) : spec.raw,
      after: spec.canonical,
    },
  };
}

async function loadContext(supabase, companyId, input) {
  const spec = validateBulkSameRawInput(input);
  const range = parseOptionalRange(input.from, input.to, 90);
  const aliases = await loadAliases(supabase, companyId, ['item', 'code']);
  let limitRules = new Map();
  try {
    limitRules = await loadLimitRules(supabase, companyId);
  } catch {
    limitRules = new Map();
  }
  const rows = await loadRowsInRange(supabase, companyId, range);
  const plans = [];
  for (const row of rows) {
    const plan = planBulkSameRawRow(row, spec, { aliases, limitRules });
    if (plan) plans.push(plan);
  }
  return { spec, range, plans };
}

export async function previewBulkSameRaw(supabase, companyId, input = {}) {
  const { spec, range, plans } = await loadContext(supabase, companyId, input);
  return {
    kind: spec.kind,
    raw: spec.raw,
    canonical: spec.canonical,
    from: range.from,
    to: range.to,
    changeRows: plans.length,
    samples: plans.slice(0, 20).map((plan) => plan.sample),
  };
}

export async function applyBulkSameRaw(supabase, companyId, input = {}, by = WORKLOG_REVIEWER_NAME) {
  const { spec, plans } = await loadContext(supabase, companyId, input);
  const result = await applyRowPatches(supabase, companyId, plans, { sourceKind: 'bulk', by });
  try {
    await registerManualFix(supabase, companyId, {
      kind: spec.kind,
      rawBefore: spec.raw,
      canonical: spec.canonical,
      user: by,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[worklog-bulk] registerManualFix failed', { message: err?.message || String(err) });
  }
  return {
    ...result,
    changeRows: plans.length,
    kind: spec.kind,
    raw: spec.raw,
    canonical: spec.canonical,
  };
}
