import { ocrDefectParts, ocrQuantities, splitWorkerNames } from '../inspectionStats.js';
import { kstMinutesFromMidnight } from '../kst.js';

const key = value => String(value ?? '').trim().toUpperCase();
const integer = number => number != null && number !== '' && Number.isSafeInteger(+number) && +number >= 0;
const totalOf = parts => parts.reduce((sum, part) => sum + part.qty, 0);
const join = values => values.filter(Boolean).join(' · ');

export function codeQuantities(breakdown, defect) {
  const parts = ocrDefectParts(breakdown).filter(p => integer(p.qty));
  const count = integer(defect) ? +defect : parts.length ? totalOf(parts) : null;
  return { breakdown: parts, defect: count };
}

// A named participant gets a whole individual result. A document uploaded by
// someone else does not assign production to its photographer.
// A worklog may contain a machine in its task note. Accept only a single
// explicit identifier. Never infer a station from a product or a mold name.
function worklogMachine(row, process) {
  if (process !== '주조') return null;
  const matches = String([row.equipment_code,row.task_note].filter(Boolean).join(' ')).toUpperCase()
    .matchAll(/(?:^|[^A-Z0-9])(?:DC([A-Z]|\d+)(?![A-Z0-9])|([A-Z]|\d+)\s*호기)/g);
  const codes = new Set([...matches].map(m=>'DC'+(m[1] || m[2])));
  return codes.size===1 ? [...codes][0] : null;
}

export function paperFacts(row, resolve, process) {
  if (row.is_duplicate !== false || row.ocr_results?.is_deleted || !row.work_date || !integer(row.qty)) return [];
  if (['casting','casting_detail','grinding','machining'].includes(row.form_type) &&
      row.needs_review && !row.reviewed_at) return [];
  const sheet = splitWorkerNames(row.sheet_worker);
  const aliases = row.matched_workers ?? row.raw?.matched_workers;
  const owners = sheet.length ? sheet.map(raw => resolve(raw) || resolve(
    (Array.isArray(aliases) ? aliases : []).find(a => a.raw === raw)?.name
  )) : [resolve(row.uploader_name || row.ocr_results?.worker_name)];
  const equipment = sheet.length && worklogMachine(row,process);
  const codes = codeQuantities(row.defect_breakdown, row.defect_qty);
  const numbers = ocrQuantities({ ...row, defect_qty: codes.defect });
  if (!numbers || !integer(numbers.inspected)) return [];
  return Array.from(new Set(owners.filter(Boolean)), worker => ({
    id: 'line:' + row.id + ':' + worker, worker, date: row.work_date, kind: 'line', ...(equipment && {equipment}),
    fact: {
      source: 'ocr', id: String(row.id), item: key(row.item_code), process,
      lot: key(row.lot_no), startTime: row.start_time, endTime: row.end_time,
      total: numbers.inspected, ...codes, fallback: !sheet.length,
      pending: !!(row.needs_review && !row.reviewed_at) || numbers.good < 0,
    },
  }));
}

// The comparison is within one Korean workday. Translate a night interval
// ending at 02:00 into the same linear timeline as its 22:00 start.
function wallMinutes(hm) {
  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(String(hm || '').trim());
  if (!match || +match[1] > 24 || (+match[1] === 24 && +match[2])) return null;
  return +match[1] * 60 + +match[2];
}

function interval(start, end) {
  let from = start, to = end;
  if (from == null && to == null) return null;
  if (from == null) from = to;
  if (from < 480) from += 1440;
  if (to == null) to = from;
  if (to < 480) to += 1440;
  if (to < from) {
    if (from > 1440) from -= 1440;
    else to += 1440;
  }
  return { from, to };
}

function timestamp(value) {
  return Number.isFinite(Date.parse(value)) ? kstMinutesFromMidnight(value) : null;
}

function pair(line, scan) {
  if (line.process !== scan.process) return null;
  const commonLot = !!line.lot && (line.lot === scan.lot || line.lot === scan.lotId);
  if (line.lot && scan.lot && !commonLot) return null;
  if (line.item && scan.item && line.item !== scan.item) return null;
  if (!commonLot && (!line.item || !scan.item)) return null;
  const paperStart = wallMinutes(line.startTime), paperEnd = wallMinutes(line.endTime);
  const scanStart = timestamp(scan.startAt), scanEnd = timestamp(scan.at);
  const paper = interval(paperStart, paperEnd);
  const actual = interval(scanStart, scanEnd);
  if (paper && actual) {
    // With only the start on paper and a finish-only scan we cannot
    // distinguish an overlapping interval from two separate runs.
    if (paperEnd != null && actual.from > paper.to) return null;
    if (paperStart != null && actual.to < paper.from) return null;
  }
  const sameTime = paper && actual && paper.from === actual.from && paper.to === actual.to;
  const sameQuantity = scan.total === line.total &&
    (scan.defect == null || line.defect == null || scan.defect === line.defect);
  const sameCodes = scan.breakdown.length === 0 || line.breakdown.length === 0 ||
    codeKey(scan.breakdown) === codeKey(line.breakdown);
  return {
    scan, line, commonLot, sameQuantity,
    exact: !!((commonLot || sameTime) && sameQuantity && sameCodes &&
      (paperStart == null || scanStart == null || paperStart === scanStart) &&
      (paperEnd == null || scanEnd == null || paperEnd === scanEnd)),
    score: Number(commonLot) * 8 + Number(!!sameTime) * 4 +
      Number(sameQuantity) * 2 + Number(!!(actual && paper)),
  };
}

function codeKey(parts) {
  return JSON.stringify(parts.map(p => [p.code, p.qty]).sort());
}

function reconcile(facts, decisions) {
  const scans = facts.filter(f => f.source === 'app');
  const paper = facts.filter(f => f.source === 'ocr');
  const matches = [];
  const refs = new Map();
  const pairId = (lineId, scanId) => JSON.stringify([String(lineId), String(scanId)]);
  const known = new Map(decisions.map(d => [pairId(d.line_id, d.scan_id), d]));
  for (const line of paper) for (const scan of scans) {
    const match = pair(line, scan);
    if (!match) continue;
    const saved = known.get(pairId(line.id, scan.id));
    if (saved && ['both', 'scan', 'ocr'].includes(saved.decision)) {
      // Reopen the pair after a quantity correction. Retain its version so
      // the next decision extends the same audit history.
      const stale = (saved.ocr_qty != null && +saved.ocr_qty !== line.total) ||
        (saved.scan_qty != null && +saved.scan_qty !== scan.total) ||
        (Object.hasOwn(saved,'ocr_defect') && saved.ocr_defect !== (line.defect??null)) ||
        (Object.hasOwn(saved,'scan_defect') && saved.scan_defect !== (scan.defect??null));
      match.saved = stale ? { ...saved, decision: null } : saved;
      match.score += stale ? 50 : 100;
    }
    matches.push(match);
    for (const fact of [line, scan]) refs.set(fact, (refs.get(fact) || 0) + 1);
  }
  // Never consume the same source twice. Explicit decisions survive later
  // imports. LOT and time evidence have priority over matching quantities.
  matches.sort((a, b) => b.score - a.score ||
    a.line.id.localeCompare(b.line.id) || a.scan.id.localeCompare(b.scan.id));
  const chosen = new Map();
  const reviews = [];
  for (const { line, scan, exact, saved, sameQuantity } of matches) {
    if (chosen.has(line) || chosen.has(scan)) continue;
    const review = !!saved || !exact || refs.get(line) > 1 || refs.get(scan) > 1;
    if (review) {
      reviews.push({
        lineId: line.id, scanId: scan.id, process: line.process, item: line.item || scan.item,
        lot: line.lot || scan.lot, ocrQty: line.total, scanQty: scan.total,
        ocrDefect: line.defect, scanDefect: scan.defect,
        startTime: line.startTime || null, endTime: line.endTime || null, scanAt: scan.at,
        decision: saved?.decision ?? null, version: saved?.version ?? 0,
      });
    }
    // Pending comparisons count the scan once. Both inputs remain intact.
    if (saved?.decision === 'both') {
      chosen.set(scan, scan);
      chosen.set(line, line);
    } else if (saved?.decision === 'ocr') {
      chosen.set(scan, null);
      chosen.set(line, line);
    } else {
      // A matching report often contains the defect codes absent on the scan.
      // Preserve these without adding its quantity a second time.
      const merged = { ...scan, merged: true, item: scan.item || line.item };
      if (sameQuantity && (!scan.breakdown.length || scan.defect == null)) {
        merged.defect = scan.defect ?? line.defect;
        if (!scan.breakdown.length) merged.breakdown = line.breakdown;
      }
      chosen.set(scan, merged);
      chosen.set(line, null);
    }
  }
  return { kept: facts.map(f => chosen.has(f) ? chosen.get(f) : f).filter(Boolean), reviews };
}

export function productionOutput(records, fallback, decisions = [], preferredProcess = null, mesCasting = false) {
  const facts = records.filter(r => r.fact).map(r => ({
    ...r.fact, equipment: r.equipment, process: r.fact.process || fallback, item: key(r.fact.item),
    lot: key(r.fact.lot), lotId: key(r.fact.lotId),
  }));
  const { kept, reviews } = reconcile(facts, decisions);
  if (preferredProcess !== null) {
    const processes = [...new Set(kept.map(f => f.process))];
    if (mesCasting && !processes.includes('주조')) processes.push('주조');
    if (processes.length > 1) {
      // Compare only the registered process when present. If there is no
      // matching registration, surface casting first to keep shot units clear.
      const primary = [preferredProcess, fallback, '주조'].find(p=>processes.includes(p)) || processes.sort()[0];
      const outputs = processes.map(process => summarize(kept.filter(f=>f.process===process), [], process));
      return { ...summarize(kept.filter(f=>f.process===primary), reviews, primary), outputs };
    }
  }
  return summarize(kept, reviews, fallback);
}

function summarize(kept, reviews, fallback) {
  const processes = new Map();
  const codes = new Map();
  const items = new Set();
  for (const fact of kept) {
    const { process, source, defect, breakdown, item } = fact;
    items.add(item);
    if (!processes.has(process)) processes.set(process, { process, qty: 0, defect: 0, sources: new Set() });
    const group = processes.get(process);
    group.qty += fact.total;
    if (group.defect == null || defect == null) group.defect = null;
    else group.defect += defect;
    group.sources.add(source === 'ocr' ? 'ocr' : 'scan');
    if (fact.merged) group.sources.add('merged');
    for (const part of breakdown) {
      const current = codes.get(part.code) || { qty: 0, bGradeQty: 0 };
      current.qty += part.qty;
      if (part.grade === 'B') current.bGradeQty += part.qty;
      codes.set(part.code, current);
    }
  }
  const labels = { ocr: '작업일보', scan: '스캔', merged: '작업일보 대조' };
  const groups = Array.from(processes.values(), ({ process, qty, defect, sources }) => ({
    process, qty, defect, sources: [...sources],
    detail: process + ' ' + qty + '개 (' + [...sources].map(s => labels[s]).join(' + ') + ')',
  }));
  const pendingCount = reviews.filter(r => !r.decision).length;
  const uploaderFallback = kept.some(f => f.fallback);
  const pendingReview = kept.some(f => f.pending);
  const breakdownRows = Array.from(codes, ([code, row]) => (
    row.bGradeQty ? { code, qty: row.qty, bGradeQty: row.bGradeQty } : { code, qty: row.qty }
  ));
  return {
    total: groups.length ? groups.reduce((sum, g) => sum + g.qty, 0) : null,
    bad: groups.length && groups.every(g => g.defect != null) ? groups.reduce((sum, g) => sum + g.defect, 0) : null,
    process: [...processes.keys()].sort().join('/') || fallback,
    items: items.has('') ? '' : [...items].sort().join('/'),
    breakdown: breakdownRows, groups, reviews, pendingCount, facts: kept,
    uploaderFallback, pendingReview,
    detail: join([...groups.map(g => g.detail),
      pendingCount && '중복 확인 ' + pendingCount + '건 (스캔 우선)',
      uploaderFallback && '업로더 기준 포함',
      pendingReview && '작업일보 검토 대기 포함',
    ]) || '확인된 실적 없음',
  };
}
