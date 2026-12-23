import { normKey } from './ocrAlias.js';
import { isMasterDefectCode, matchDefectCode } from './worklogExtract.js';

export const IMPORT_AUTO = '자동 적용';
export const IMPORT_HOLD = '보류(제안만)';
export const IMPORT_UNNEEDED = '불필요: 규칙이 처리';
export const IMPORT_EXISTS = '이미 있음';

const ITEM_CANONICAL_RE = /^D0?\d{5,6}$/;
const MULTI_CODE_RE = /[,/;]/;

function blank(value) {
  return value == null || String(value).trim() === '';
}

function digitsOnly(value) {
  return String(value ?? '').replace(/\D+/g, '');
}

function stripLead(value, chars) {
  const re = new RegExp(`^[${chars}]+`);
  return String(value ?? '').replace(re, '');
}

function itemDigits(value, stripD) {
  const raw = String(value ?? '').trim().toUpperCase();
  const noD = stripD ? raw.replace(/^D+/, '') : raw;
  return stripLead(digitsOnly(noD), '0');
}

function startsMq4OrL1(value) {
  const text = String(value ?? '').trim().toUpperCase();
  return text.startsWith('MQ4') || text.startsWith('L1');
}

function pairKey(kind, raw, canonical) {
  return `${normKey(kind, raw)}\0${normKey(kind, canonical)}`;
}

/**
 * CSV에서 정규화된 행을 분류한다. DB는 보지 않는다.
 * @param {'item'|'code'} kind
 * @param {Array<{ raw?: string, canonical?: string, count?: number }>} rows
 */
export function classifyAliasImportRows(kind, rows) {
  const list = Array.isArray(rows) ? rows : [];
  const prepared = list.map((row, index) => ({
    index,
    raw: row?.raw == null ? '' : String(row.raw),
    canonical: row?.canonical == null ? '' : String(row.canonical),
    count: Number.isFinite(Number(row?.count)) ? Number(row.count) : 0,
    rawKey: normKey(kind, row?.raw),
    canonicalKey: normKey(kind, row?.canonical),
  }));

  const rawToCanonicals = new Map();
  for (const row of prepared) {
    if (!row.rawKey || !row.canonicalKey) continue;
    const set = rawToCanonicals.get(row.rawKey) || new Set();
    set.add(row.canonicalKey);
    rawToCanonicals.set(row.rawKey, set);
  }

  const pairs = new Set(prepared.map((row) => pairKey(kind, row.raw, row.canonical)));
  const cycleKeys = new Set();
  for (const row of prepared) {
    if (!row.rawKey || !row.canonicalKey || row.rawKey === row.canonicalKey) continue;
    if (pairs.has(`${row.canonicalKey}\0${row.rawKey}`)) {
      cycleKeys.add(row.rawKey);
      cycleKeys.add(row.canonicalKey);
    }
  }

  return prepared.map((row) => {
    const base = {
      raw: row.raw,
      canonical: row.canonical,
      count: row.count,
      rawKey: row.rawKey,
      canonicalKey: row.canonicalKey,
    };
    if (blank(row.raw) || blank(row.canonical) || !row.rawKey || !row.canonicalKey) {
      return { ...base, status: '제외: 값 없음', load: false, auto_apply: false };
    }
    if (row.rawKey === row.canonicalKey) {
      return { ...base, status: '제외: 동일', load: false, auto_apply: false };
    }
    if ((rawToCanonicals.get(row.rawKey) || new Set()).size > 1) {
      return { ...base, status: '제외: 충돌', load: false, auto_apply: false };
    }
    if (cycleKeys.has(row.rawKey) || cycleKeys.has(row.canonicalKey)) {
      return { ...base, status: '제외: 순환', load: false, auto_apply: false };
    }

    if (kind === 'code') {
      if (MULTI_CODE_RE.test(row.raw)) {
        return { ...base, status: '제외: 복수 코드', load: false, auto_apply: false };
      }
      if (!isMasterDefectCode(row.canonicalKey)) {
        return { ...base, status: '제외: 코드표에 없음', load: false, auto_apply: false };
      }
      if (isMasterDefectCode(row.rawKey)) {
        return { ...base, status: '제외', load: false, auto_apply: false };
      }
      const ruled = matchDefectCode(row.raw);
      if (ruled && ruled === row.canonicalKey) {
        return { ...base, status: IMPORT_UNNEEDED, load: false, auto_apply: false };
      }
      if (ruled && ruled !== row.canonicalKey) {
        return { ...base, status: IMPORT_HOLD, load: true, auto_apply: false };
      }
      return { ...base, status: IMPORT_AUTO, load: true, auto_apply: true };
    }

    if (startsMq4OrL1(row.raw) || startsMq4OrL1(row.canonical)) {
      return { ...base, status: IMPORT_HOLD, load: true, auto_apply: false };
    }
    const canonicalNorm = row.canonicalKey;
    if (
      ITEM_CANONICAL_RE.test(canonicalNorm) &&
      itemDigits(row.raw, true) &&
      itemDigits(row.raw, true) === itemDigits(canonicalNorm, true)
    ) {
      return { ...base, status: IMPORT_AUTO, load: true, auto_apply: true };
    }
    return { ...base, status: IMPORT_HOLD, load: true, auto_apply: false };
  });
}

export function summarizeAliasImport(classified) {
  const summary = {};
  for (const row of classified || []) {
    summary[row.status] = (summary[row.status] || 0) + 1;
  }
  return summary;
}

export function decodeAliasCsvBytes(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || []);
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
}

export function parseAliasCsvText(text) {
  const lines = String(text || '').split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return [];
  const split = (line) => {
    const fields = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            current += '"';
            i += 1;
          } else quoted = false;
        } else current += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') {
        fields.push(current.trim());
        current = '';
      } else current += ch;
    }
    fields.push(current.trim());
    return fields;
  };
  const headers = split(lines[0]).map((header) => header.replace(/^\uFEFF/, '').trim());
  const rawIdx = headers.findIndex((header) => header === 'OCR 원문' || header === 'raw');
  const canonicalIdx = headers.findIndex((header) => header === '정정값' || header === 'canonical');
  const countIdx = headers.findIndex((header) => header === '행수' || header === 'count');
  if (rawIdx < 0 || canonicalIdx < 0) {
    throw new Error('CSV 헤더는 OCR 원문, 정정값, 행수 여야 합니다.');
  }
  return lines.slice(1).map((line) => {
    const cols = split(line);
    return {
      raw: cols[rawIdx] ?? '',
      canonical: cols[canonicalIdx] ?? '',
      count: countIdx >= 0 ? Number(cols[countIdx]) || 0 : 0,
    };
  });
}
