/**
 * 일일 수량 상한(qty_limit_rule) 조회·판정.
 * 기본값은 DEFAULT_QTY_LIMIT 한 곳에만 둔다.
 */

export const DEFAULT_QTY_LIMIT = Object.freeze({ max: 10000, action: 'flag' });

const ACTIONS = new Set(['flag', 'exclude']);

function normalizeAction(value) {
  const action = String(value || '').trim();
  return ACTIONS.has(action) ? action : DEFAULT_QTY_LIMIT.action;
}

function normalizeMax(value) {
  const max = Number(value);
  return Number.isFinite(max) ? max : DEFAULT_QTY_LIMIT.max;
}

/**
 * @returns {Promise<Map<string, { max: number, action: 'flag'|'exclude' }>>}
 */
export async function loadLimitRules(supabase, companyId) {
  const map = new Map();
  if (!companyId) return map;
  const pageSize = 1000;
  for (let from = 0; from < 50000; from += pageSize) {
    const { data, error } = await supabase
      .from('qty_limit_rule')
      .select('item_code, max_daily_qty, action')
      .eq('company_id', companyId)
      .order('item_code', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      const key = row?.item_code == null ? '' : String(row.item_code).trim();
      if (!key) continue;
      map.set(key, {
        max: normalizeMax(row.max_daily_qty),
        action: normalizeAction(row.action),
      });
    }
    if (!data || data.length < pageSize) break;
  }
  return map;
}

/** 품번 규칙 → '*' → 코드 기본값 */
export function resolveLimit(rules, itemCode) {
  const map = rules instanceof Map ? rules : new Map();
  const key = itemCode == null ? '' : String(itemCode).trim();
  if (key && map.has(key)) return map.get(key);
  if (map.has('*')) return map.get('*');
  return { max: DEFAULT_QTY_LIMIT.max, action: DEFAULT_QTY_LIMIT.action };
}

/**
 * 판정 값은 qty. qty_kind 는 보지 않는다. qty 가 null 이면 이상치가 아니다.
 * @returns {{ outlier: boolean, max: number, action: string }}
 */
export function evaluateQty(row, rules) {
  const limit = resolveLimit(rules, row?.item_code);
  if (row?.qty == null || row.qty === '') {
    return { outlier: false, max: limit.max, action: limit.action };
  }
  const qty = Number(row.qty);
  if (!Number.isFinite(qty)) {
    return { outlier: false, max: limit.max, action: limit.action };
  }
  return {
    outlier: qty >= limit.max,
    max: limit.max,
    action: limit.action,
  };
}

export function qtyOutlierReason() {
  return { code: 'qty_outlier', detail: '수량 ≥ 상한' };
}

export function qtyExcludeReason(max) {
  return `수량 이상 ≥${max} (일일 상한 초과)`;
}

export function isQtyLimitExcludeReason(reason) {
  return typeof reason === 'string' && /^수량 이상 ≥/.test(reason);
}
