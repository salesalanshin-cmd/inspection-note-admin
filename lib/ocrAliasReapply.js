/**
 * active & auto_apply 사전을 검토 전 행에 다시 적용한다.
 * resolveWithAlias 만 쓰고, 제안(auto_apply=false)은 적용하지 않는다.
 */

import {
  bumpHits,
  loadAliases,
  normKey,
  resolveWithAlias,
} from './ocrAlias.js';
import { loadLimitRules } from './qtyLimit.js';
import { isMasterDefectCode } from './worklogExtract.js';
import { recomputeReviewReasons } from './worklogReview.js';
import {
  applyRowPatches,
  asBreakdown,
  asRaw,
  httpError,
  isUnreviewedOpenRow,
  loadRowsInRange,
  parseRequiredRange,
  rowIdShort,
} from './worklogBatch.js';

function text(value) {
  return value == null ? '' : String(value).trim();
}

function parseKinds(kind) {
  const value = String(kind || '').trim();
  if (!value || value === 'both' || value === 'all') return ['item', 'code'];
  if (value === 'item' || value === 'code') return [value];
  throw httpError('kind 는 item, code 또는 둘 다여야 합니다.');
}

function itemRawOf(row) {
  return text(row?.item_code_raw) || text(row?.item_code);
}

function planItemChange(row, aliases) {
  const raw = itemRawOf(row);
  if (!raw) return null;
  const current = text(row.item_code);
  const alias = resolveWithAlias('item', raw, aliases);
  if (!alias?.auto_apply) return null;
  const canonical = text(alias.canonical);
  if (!canonical || current === canonical) return null;
  if (current && normKey('item', current) !== normKey('item', raw)) return null;
  return { canonical, aliasId: alias.id, raw, before: current };
}

function planCodeChanges(row, aliases) {
  const list = asBreakdown(row.defect_breakdown);
  const next = list.map((item) => ({ ...item }));
  const changes = [];
  const aliasIds = [];
  for (let index = 0; index < next.length; index += 1) {
    const item = next[index];
    if (isMasterDefectCode(item?.code)) continue;
    const raw = text(item?.raw_code);
    if (!raw) continue;
    const alias = resolveWithAlias('code', raw, aliases);
    if (!alias?.auto_apply) continue;
    const canonical = text(alias.canonical).toUpperCase();
    if (!isMasterDefectCode(canonical)) continue;
    if (text(item.code) === canonical) continue;
    changes.push({
      field: `defect_breakdown[${index}].code`,
      before: item.code ?? null,
      after: canonical,
      raw,
      aliasId: alias.id,
    });
    next[index] = { ...item, raw_code: item.raw_code, code: canonical };
    aliasIds.push(alias.id);
  }
  if (!changes.length) return null;
  return { next, changes, aliasIds };
}

export function planAliasReapplyRow(row, { kinds, aliases, limitRules }) {
  if (!isUnreviewedOpenRow(row)) return null;
  const itemPlan = kinds.includes('item') ? planItemChange(row, aliases) : null;
  const codePlan = kinds.includes('code') ? planCodeChanges(row, aliases) : null;
  if (!itemPlan && !codePlan) return null;

  const nextItem = itemPlan ? itemPlan.canonical : row.item_code;
  const nextBreakdown = codePlan ? codePlan.next : asBreakdown(row.defect_breakdown);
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
  const patch = {
    raw,
    needs_review: nextNeedsReview,
  };
  const changes = [];
  const aliasIds = [];
  if (itemPlan) {
    patch.item_code = itemPlan.canonical;
    patch.item_code_source = 'alias';
    changes.push({ field: 'item_code', before: row.item_code ?? null, after: itemPlan.canonical });
    aliasIds.push(itemPlan.aliasId);
  }
  if (codePlan) {
    patch.defect_breakdown = nextBreakdown;
    changes.push({
      field: 'defect_breakdown',
      before: asBreakdown(row.defect_breakdown),
      after: nextBreakdown,
    });
    aliasIds.push(...codePlan.aliasIds);
  }
  if ((row.needs_review === true) !== nextNeedsReview) {
    changes.push({ field: 'needs_review', before: row.needs_review === true, after: nextNeedsReview });
  }
  return {
    row,
    patch,
    changes,
    aliasIds,
    samples: [
      ...(itemPlan ? [{
        rowId: row.id,
        rowIdShort: rowIdShort(row.id),
        field: '품번',
        before: itemPlan.before,
        after: itemPlan.canonical,
        aliasId: itemPlan.aliasId,
        aliasRaw: itemPlan.raw,
      }] : []),
      ...(codePlan ? codePlan.changes.map((change) => ({
        rowId: row.id,
        rowIdShort: rowIdShort(row.id),
        field: '불량코드',
        before: change.before ?? '',
        after: change.after,
        aliasId: change.aliasId,
        aliasRaw: change.raw,
      })) : []),
    ],
  };
}

async function loadContext(supabase, companyId, input) {
  const range = parseRequiredRange(input.from, input.to);
  const kinds = parseKinds(input.kind);
  const aliases = await loadAliases(supabase, companyId, kinds);
  let limitRules = new Map();
  try {
    limitRules = await loadLimitRules(supabase, companyId);
  } catch {
    limitRules = new Map();
  }
  const rows = await loadRowsInRange(supabase, companyId, range);
  const plans = [];
  for (const row of rows) {
    const plan = planAliasReapplyRow(row, { kinds, aliases, limitRules });
    if (plan) plans.push(plan);
  }
  return { range, kinds, plans };
}

function previewFromPlans(plans) {
  const aliasCounts = new Map();
  const samples = [];
  for (const plan of plans) {
    for (const sample of plan.samples) {
      const key = `${sample.aliasRaw}→${sample.after}`;
      aliasCounts.set(key, (aliasCounts.get(key) || 0) + 1);
      if (samples.length < 20) samples.push(sample);
    }
  }
  const aliasTop = [...aliasCounts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 20);
  return {
    changeRows: plans.length,
    aliasTop,
    samples,
  };
}

export async function previewAliasReapply(supabase, companyId, input = {}) {
  const { range, kinds, plans } = await loadContext(supabase, companyId, input);
  return {
    from: range.from,
    to: range.to,
    kinds,
    ...previewFromPlans(plans),
  };
}

export async function applyAliasReapply(supabase, companyId, input = {}) {
  const { plans } = await loadContext(supabase, companyId, input);
  const result = await applyRowPatches(
    supabase,
    companyId,
    plans.map((plan) => ({
      ...plan,
      afterWrite: () => bumpHits(supabase, plan.aliasIds),
    })),
    { sourceKind: 'reapply' },
  );
  return {
    ...result,
    ...previewFromPlans(plans),
  };
}
