/**
 * OCR 별칭(ocr_alias) 조회·수동 등록.
 * RLS 정책이 없으므로 호출 측은 createServiceRoleClient() 만 넘긴다.
 *
 * review_reasons 항목 형식은 { code, detail } 이다.
 * 문자열만 쓰면 후보·원문을 화면에 붙일 수 없어서 객체를 쓴다.
 */

const KINDS = new Set(['item', 'code', 'worker']);

export function aliasMapKey(kind, key) {
  return `${kind}:${key}`;
}

/**
 * item/code: trim, 대문자, 공백 전부 제거.
 * worker: trim 만.
 */
export function normKey(kind, raw) {
  if (raw == null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  if (kind === 'worker') return trimmed;
  return trimmed.toUpperCase().replace(/\s+/g, '');
}

function blank(value) {
  return value == null || String(value).trim() === '';
}

/**
 * @returns {Map<string, { id: string, canonical: string, auto_apply: boolean, hits: number }>}
 */
export async function loadAliases(supabase, companyId, kinds) {
  const map = new Map();
  const kindList = (Array.isArray(kinds) ? kinds : []).filter((kind) => KINDS.has(kind));
  if (!companyId || !kindList.length) return map;

  const pageSize = 1000;
  for (let from = 0; from < 50000; from += pageSize) {
    const { data, error } = await supabase
      .from('ocr_alias')
      .select('id, kind, raw, canonical, auto_apply, hits')
      .eq('company_id', companyId)
      .eq('active', true)
      .in('kind', kindList)
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      const key = normKey(row.kind, row.raw);
      if (!key) continue;
      map.set(aliasMapKey(row.kind, key), {
        id: row.id,
        canonical: row.canonical,
        auto_apply: row.auto_apply === true,
        hits: Number(row.hits) || 0,
      });
    }
    if (!data || data.length < pageSize) break;
  }
  return map;
}

/** @returns {{ canonical: string, auto_apply: boolean, id: string } | null} */
export function resolveWithAlias(kind, raw, aliasMap) {
  if (!aliasMap || typeof aliasMap.get !== 'function') return null;
  const key = normKey(kind, raw);
  if (!key) return null;
  const hit = aliasMap.get(aliasMapKey(kind, key));
  if (!hit) return null;
  return {
    canonical: hit.canonical,
    auto_apply: hit.auto_apply === true,
    id: hit.id,
  };
}

/**
 * 수동 정정을 사전에 남긴다.
 * 신규: auto_apply=false, source=manual, hits=1.
 * 기존: hits+1. canonical·auto_apply 는 유지. 저장된 canonical 과 다르면 무시하고 경고.
 * @returns {Promise<{ skipped?: boolean, created?: boolean, bumped?: boolean, ignored?: boolean }>}
 */
export async function registerManualFix(supabase, companyId, { kind, rawBefore, canonical, user } = {}) {
  if (!KINDS.has(kind) || kind === 'worker') return { skipped: true };
  if (blank(rawBefore) || blank(canonical)) return { skipped: true };
  const raw = normKey(kind, rawBefore);
  const nextCanonical = String(canonical).trim();
  if (!raw || !nextCanonical) return { skipped: true };
  if (raw === normKey(kind, nextCanonical)) return { skipped: true };

  const { data: existing, error: readError } = await supabase
    .from('ocr_alias')
    .select('id, canonical, hits, auto_apply')
    .eq('company_id', companyId)
    .eq('kind', kind)
    .eq('raw', raw)
    .maybeSingle();
  if (readError) throw new Error(readError.message);

  const now = new Date().toISOString();
  if (!existing) {
    const { error } = await supabase.from('ocr_alias').insert({
      company_id: companyId,
      kind,
      raw,
      canonical: nextCanonical,
      hits: 1,
      source: 'manual',
      active: true,
      auto_apply: false,
      created_by: user || null,
      created_at: now,
      updated_at: now,
    });
    if (error) throw new Error(error.message);
    return { created: true };
  }

  if (String(existing.canonical) !== nextCanonical) {
    // eslint-disable-next-line no-console
    console.warn('[ocr_alias] canonical mismatch, skip overwrite', {
      kind,
      raw,
      stored: existing.canonical,
      incoming: nextCanonical,
    });
    return { ignored: true };
  }

  const { error } = await supabase
    .from('ocr_alias')
    .update({
      hits: (Number(existing.hits) || 0) + 1,
      updated_at: now,
    })
    .eq('id', existing.id)
    .eq('company_id', companyId);
  if (error) throw new Error(error.message);
  return { bumped: true };
}

/** 적용된 별칭 hits 증가. 실패해도 throw 하지 않는다. */
export async function bumpHits(supabase, ids) {
  const unique = [...new Set((ids || []).filter(Boolean).map(String))];
  for (const id of unique) {
    try {
      const { data, error } = await supabase
        .from('ocr_alias')
        .select('id, hits')
        .eq('id', id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) continue;
      const { error: updateError } = await supabase
        .from('ocr_alias')
        .update({
          hits: (Number(data.hits) || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id);
      if (updateError) throw new Error(updateError.message);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[ocr_alias] bumpHits failed', { id, message: err?.message || String(err) });
    }
  }
}

export const REVIEW_REASON_LABELS = Object.freeze({
  item_unresolved: '품번 없음',
  item_suggestion: '품번 후보 있음',
  code_unmatched: '불량코드 미확정',
  code_suggestion: '불량코드 후보 있음',
  grade_suffix_unknown: '등급 표기 확인 필요',
  qty_outlier: '수량 이상',
});

export function reviewReasonLabel(reason) {
  const code = typeof reason === 'string' ? reason : reason?.code;
  const base = REVIEW_REASON_LABELS[code] || code || '';
  const detail = typeof reason === 'object' && reason ? reason.detail : null;
  if (!detail) return base;
  if (code === 'item_suggestion' || code === 'code_suggestion') {
    return `${base} (${detail})`;
  }
  if (code === 'code_unmatched') {
    return `${base} (${detail})`;
  }
  if (code === 'qty_outlier') return base;
  return `${base} (${detail})`;
}
