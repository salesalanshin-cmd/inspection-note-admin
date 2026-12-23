import { DEFECT_CODE_DEFINITIONS } from './defectCodeDefinitions.js';
import { normKey } from './ocrAlias.js';
import {
  classifyAliasImportRows,
  IMPORT_EXISTS,
  summarizeAliasImport,
} from './ocrAliasImport.js';
import { DEFAULT_QTY_LIMIT } from './qtyLimit.js';
import { isMasterDefectCode, OCR_EXTRA_DEFECT_CODES } from './worklogExtract.js';
import { WORKLOG_REVIEWER_NAME } from './worklogReviewData.js';

const KINDS = new Set(['item', 'code', 'worker']);
const ACTIONS = new Set(['flag', 'exclude']);
const PAGE_SIZE = 50;

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function blank(value) {
  return value == null || String(value).trim() === '';
}

export function masterCodeList() {
  return [
    ...DEFECT_CODE_DEFINITIONS.map((item) => item.code),
    ...OCR_EXTRA_DEFECT_CODES.map((item) => item.code),
  ];
}

export async function loadWorkerNames(supabase, companyId) {
  const { data, error } = await supabase
    .from('worker_directory')
    .select('worker_name')
    .eq('company_id', companyId);
  if (error) throw new Error(error.message);
  return new Set((data || []).map((row) => String(row.worker_name || '').trim()).filter(Boolean));
}

export function validateAliasInput({ kind, raw, canonical, workerNames = null }) {
  if (!KINDS.has(kind)) throw httpError('종류가 올바르지 않습니다.');
  if (blank(raw) || blank(canonical)) throw httpError('원문과 정정값을 입력하세요.');
  const rawKey = normKey(kind, raw);
  const canonicalKey = kind === 'worker' ? String(canonical).trim() : normKey(kind, canonical);
  if (!rawKey || !canonicalKey) throw httpError('원문과 정정값을 입력하세요.');
  if (rawKey === normKey(kind, canonicalKey) || (kind === 'worker' && rawKey === canonicalKey)) {
    throw httpError('원문과 정정값이 같습니다.');
  }
  if (kind === 'code') {
    if (!isMasterDefectCode(canonicalKey)) throw httpError('정정값은 마스터 불량코드여야 합니다.');
    if (isMasterDefectCode(rawKey)) throw httpError('원문이 이미 마스터 불량코드입니다.');
  }
  if (kind === 'item' && blank(canonicalKey)) throw httpError('정정 품번이 비어 있습니다.');
  if (kind === 'worker') {
    if (!(workerNames instanceof Set) || !workerNames.has(canonicalKey)) {
      throw httpError('정정값은 작업자 명단의 이름이어야 합니다.');
    }
  }
  return {
    kind,
    raw: rawKey,
    canonical: kind === 'worker' ? canonicalKey : (kind === 'code' ? canonicalKey : String(canonical).trim()),
  };
}

export function validateQtyLimitInput({ item_code, itemCode, max_daily_qty, maxDailyQty, action }) {
  const code = String(item_code ?? itemCode ?? '').trim();
  if (!code) throw httpError('품번을 입력하세요.');
  const max = Number(max_daily_qty ?? maxDailyQty);
  if (!Number.isFinite(max) || max <= 0) throw httpError('일일 상한은 0보다 커야 합니다.');
  const nextAction = String(action || '').trim();
  if (!ACTIONS.has(nextAction)) throw httpError('처리는 flag 또는 exclude 여야 합니다.');
  return { item_code: code, max_daily_qty: max, action: nextAction };
}

function parseListQuery(input = {}) {
  const kind = KINDS.has(input.kind) ? input.kind : '';
  const status = ['suggestion', 'auto', 'inactive', 'all'].includes(input.status) ? input.status : 'all';
  const q = String(input.q || '').trim();
  const page = Math.max(1, Math.floor(Number(input.page) || 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(input.pageSize) || PAGE_SIZE)));
  return { kind, status, q, page, pageSize };
}

export async function listOcrAliases(supabase, companyId, input = {}) {
  const filters = parseListQuery(input);
  const from = (filters.page - 1) * filters.pageSize;
  const to = from + filters.pageSize - 1;
  let query = supabase
    .from('ocr_alias')
    .select('id, kind, raw, canonical, hits, source, active, auto_apply, created_by, created_at, updated_at', { count: 'exact' })
    .eq('company_id', companyId)
    .order('updated_at', { ascending: false })
    .range(from, to);
  if (filters.kind) query = query.eq('kind', filters.kind);
  if (filters.status === 'suggestion') query = query.eq('active', true).eq('auto_apply', false);
  if (filters.status === 'auto') query = query.eq('active', true).eq('auto_apply', true);
  if (filters.status === 'inactive') query = query.eq('active', false);
  if (filters.q) {
    const safe = filters.q.replace(/[%_,]/g, '');
    if (safe) query = query.or(`raw.ilike.%${safe}%,canonical.ilike.%${safe}%`);
  }
  const { data, error, count } = await query;
  if (error) throw new Error(error.message);
  return {
    rows: data || [],
    total: count || 0,
    page: filters.page,
    pageSize: filters.pageSize,
  };
}

export async function createOcrAlias(supabase, companyId, input = {}, by = WORKLOG_REVIEWER_NAME) {
  const workerNames = input.kind === 'worker' ? await loadWorkerNames(supabase, companyId) : null;
  const next = validateAliasInput({ ...input, workerNames });
  const now = new Date().toISOString();
  const row = {
    company_id: companyId,
    kind: next.kind,
    raw: next.raw,
    canonical: next.canonical,
    hits: 0,
    source: 'manual',
    active: input.active !== false,
    auto_apply: input.auto_apply === true || input.autoApply === true,
    created_by: by,
    created_at: now,
    updated_at: now,
  };
  const { data, error } = await supabase.from('ocr_alias').insert(row).select('id, kind, raw, canonical, hits, source, active, auto_apply, created_by, created_at, updated_at').single();
  if (error) {
    if (String(error.message || '').toLowerCase().includes('duplicate') || error.code === '23505') {
      throw httpError('이미 있는 원문입니다.', 409);
    }
    throw new Error(error.message);
  }
  return { row: data };
}

export async function patchOcrAlias(supabase, companyId, id, input = {}, by = WORKLOG_REVIEWER_NAME) {
  const { data: current, error: readError } = await supabase
    .from('ocr_alias')
    .select('id, kind, raw, canonical, auto_apply, active')
    .eq('id', id)
    .eq('company_id', companyId)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!current) throw httpError('사전 항목을 찾지 못했습니다.', 404);

  const patch = { updated_at: new Date().toISOString(), created_by: by };
  if (input.canonical !== undefined) {
    const workerNames = current.kind === 'worker' ? await loadWorkerNames(supabase, companyId) : null;
    const next = validateAliasInput({
      kind: current.kind,
      raw: current.raw,
      canonical: input.canonical,
      workerNames,
    });
    patch.canonical = next.canonical;
  }
  if (input.auto_apply !== undefined || input.autoApply !== undefined) {
    patch.auto_apply = input.auto_apply === true || input.autoApply === true;
  }
  if (input.active !== undefined) patch.active = input.active === true;
  const { data, error } = await supabase
    .from('ocr_alias')
    .update(patch)
    .eq('id', id)
    .eq('company_id', companyId)
    .select('id, kind, raw, canonical, hits, source, active, auto_apply, created_by, created_at, updated_at')
    .single();
  if (error) throw new Error(error.message);
  return { row: data };
}

async function existingAliasKeys(supabase, companyId, kind) {
  const keys = new Set();
  const pageSize = 1000;
  for (let from = 0; from < 50000; from += pageSize) {
    const { data, error } = await supabase
      .from('ocr_alias')
      .select('raw')
      .eq('company_id', companyId)
      .eq('kind', kind)
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    for (const row of data || []) keys.add(normKey(kind, row.raw));
    if (!data || data.length < pageSize) break;
  }
  return keys;
}

function normalizeImportRows(kind, rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    raw: row?.raw,
    canonical: row?.canonical,
    count: row?.count,
    kind,
  }));
}

export async function previewAliasImport(supabase, companyId, { kind, rows }) {
  if (kind !== 'item' && kind !== 'code') throw httpError('가져오기는 품번 또는 불량코드만 됩니다.');
  const classified = classifyAliasImportRows(kind, normalizeImportRows(kind, rows));
  const existing = await existingAliasKeys(supabase, companyId, kind);
  const marked = classified.map((row) => {
    if (row.load && existing.has(row.rawKey)) {
      return { ...row, status: IMPORT_EXISTS, load: false, auto_apply: false };
    }
    return row;
  });
  return {
    kind,
    rows: marked,
    summary: summarizeAliasImport(marked),
    autoCount: marked.filter((row) => row.status === '자동 적용').length,
    holdCount: marked.filter((row) => row.status === '보류(제안만)').length,
    skipCount: marked.filter((row) => !row.load).length,
  };
}

export async function applyAliasImport(supabase, companyId, input, by = WORKLOG_REVIEWER_NAME) {
  const preview = await previewAliasImport(supabase, companyId, input);
  const now = new Date().toISOString();
  let inserted = 0;
  let skipped = 0;
  for (const row of preview.rows) {
    if (!row.load) {
      skipped += 1;
      continue;
    }
    const { error } = await supabase.from('ocr_alias').insert({
      company_id: companyId,
      kind: preview.kind,
      raw: row.rawKey,
      canonical: preview.kind === 'code' ? row.canonicalKey : String(row.canonical).trim(),
      hits: Number(row.count) || 0,
      source: 'import',
      active: true,
      auto_apply: row.auto_apply === true,
      created_by: by,
      created_at: now,
      updated_at: now,
    });
    if (error) {
      if (String(error.message || '').toLowerCase().includes('duplicate') || error.code === '23505') {
        skipped += 1;
        continue;
      }
      throw new Error(error.message);
    }
    inserted += 1;
  }
  return { inserted, skipped, preview };
}

export async function listQtyLimitRules(supabase, companyId) {
  const { data, error } = await supabase
    .from('qty_limit_rule')
    .select('id, item_code, max_daily_qty, action')
    .eq('company_id', companyId)
    .order('item_code', { ascending: true });
  if (error) throw new Error(error.message);
  return { rows: data || [], defaultLimit: DEFAULT_QTY_LIMIT };
}

export async function createQtyLimitRule(supabase, companyId, input = {}) {
  const next = validateQtyLimitInput(input);
  if (next.item_code === '*') {
    const { data, error } = await supabase
      .from('qty_limit_rule')
      .select('id')
      .eq('company_id', companyId)
      .eq('item_code', '*')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) throw httpError('전체 기본 상한은 하나만 둘 수 있습니다.');
  }
  const { data, error } = await supabase
    .from('qty_limit_rule')
    .insert({ company_id: companyId, ...next })
    .select('id, item_code, max_daily_qty, action')
    .single();
  if (error) throw new Error(error.message);
  return { row: data };
}

export async function patchQtyLimitRule(supabase, companyId, id, input = {}) {
  const { data: current, error: readError } = await supabase
    .from('qty_limit_rule')
    .select('id, item_code, max_daily_qty, action')
    .eq('id', id)
    .eq('company_id', companyId)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!current) throw httpError('상한 규칙을 찾지 못했습니다.', 404);
  const next = validateQtyLimitInput({
    item_code: input.item_code ?? input.itemCode ?? current.item_code,
    max_daily_qty: input.max_daily_qty ?? input.maxDailyQty ?? current.max_daily_qty,
    action: input.action ?? current.action,
  });
  if (next.item_code === '*' && current.item_code !== '*') {
    const { data, error } = await supabase
      .from('qty_limit_rule')
      .select('id')
      .eq('company_id', companyId)
      .eq('item_code', '*')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) throw httpError('전체 기본 상한은 하나만 둘 수 있습니다.');
  }
  const { data, error } = await supabase
    .from('qty_limit_rule')
    .update(next)
    .eq('id', id)
    .eq('company_id', companyId)
    .select('id, item_code, max_daily_qty, action')
    .single();
  if (error) throw new Error(error.message);
  return { row: data };
}

export async function deleteQtyLimitRule(supabase, companyId, id) {
  const { data, error } = await supabase
    .from('qty_limit_rule')
    .delete()
    .eq('id', id)
    .eq('company_id', companyId)
    .select('id')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw httpError('상한 규칙을 찾지 못했습니다.', 404);
  return { deletedId: id };
}
