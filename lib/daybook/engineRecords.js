import { activeFinishes, ocrQuantities } from '../inspectionStats.js';
import { codeQuantities, paperFacts } from './output.js';
import { extractStoragePath } from '../storagePath.js';
import { ocrDocTypeLabel } from '../ocrDocTypes.js';

const text = value => typeof value === 'string' ? value.trim() : '';
const join = (...values) => values.filter(Boolean).join(' · ');
const labels = { PT: '후처리', DC: '주조', GR: '사상', DB: '사상', MC: '가공', TM: '가공', DR: '가공', IN: '검사', IS: '검사', AI: '검사' };
const quantity = value => value != null && value !== '' && Number.isSafeInteger(+value) && +value >= 0;
const processLabel = code => {
  if (Object.hasOwn(labels, code)) return labels[code];
  return ['최종검사', '완제품검사'].includes(text(code)) ? '검사' : text(code);
};

export function workerIndex(directory) {
  const workers = new Map();
  const aliases = new Map();
  for (const worker of directory) {
    const key = text(worker.worker_name);
    if (!key || worker.removed) continue;
    workers.set(key, worker);
    const display = text(worker.display_name);
    if (display) aliases.set(display, aliases.has(display) ? null : key);
  }
  const resolve = value => workers.has(text(value)) ? text(value) : aliases.get(text(value));
  return { workers, resolve };
}

export function photoRef(url) {
  if (!url) return {};
  const stored = extractStoragePath(url);
  if (stored && stored.bucket !== 'defect-images') return {};
  const path = stored?.path || text(url);
  if (!path || /(^\/|:|\\|\.\.|[?#])/.test(path)) return {};
  return { image: path, bucket: 'defect-images' };
}

// Compare the worker's decision, never an administrator's acceptance flag.
// No suggestion, no readable code or an inconclusive review contributes no denominator.
function review(row, table, suggestions) {
  const good = table === 'good_reports';
  const actual = good ? 'OK' : text(row.defect_code).toUpperCase();
  const code = text(suggestions.get(table + row.id)?.ai_suggested_code || row.ai_suggested_code).toUpperCase();
  if (!code || /^(UNKNOWN|UNSURE|NONE|N\/A|미판정|판독불가|보류)$/.test(code)) return null;
  const aiGood = /^(OK|GOOD|PASS|양품|정상)$/.test(code);
  const same = aiGood ? good : !good && actual === code;
  const status = same ? 'match' : aiGood ? 'over' : good ? 'miss' : actual ? 'code' : null;
  return { status, label: status ? (same ? 'AI 판정 일치' : 'AI 판정 불일치 (AI: ' + code + ')') : 'AI: ' + code };
}

function lineInfo(line, resolve) {
  const sheet = text(line.sheet_worker);
  const owner = resolve(sheet || line.uploader_name || line.ocr_results?.worker_name);
  const work = ocrQuantities(line);
  let reason;
  if (line.is_duplicate) reason = '중복';
  else if (!line.work_date) reason = '작업일 미확인';
  else if (!owner || /[,，]/.test(sheet)) reason = '작업자 미확정';
  else if (line.needs_review && !line.reviewed_at) reason = '검토 대기';
  else if (!work || !quantity(line.qty) || work.good < 0 || !quantity(work.defect)) reason = '수량 미확인';
  return { owner, total: work?.inspected, fallback: !sheet, reason };
}

function ocrSummary(lines, resolve, revised) {
  const totals = new Map();
  const reasons = new Set();
  for (const line of lines || []) {
    const result = lineInfo(line, resolve);
    if (revised) {
      const [first] = paperFacts(line, resolve, processLabel(line.process_code));
      if (first) {
        result.reason = null;
        result.total = first.fact.total;
      } else result.reason ||= '미확인';
    }
    const item = text(line.item_code);
    if (result.reason) reasons.add(result.reason);
    else totals.set(item, (totals.get(item) || 0) + result.total);
  }
  return join(...Array.from(totals, ([item, n]) => (item ? item + ' ' : '') + n + '개'),
    reasons.size && [...reasons].join('·') + ' 제외');
}

function production(row, sources) {
  if (row.event_type !== 'finish' || (!quantity(row.qty_good) && !quantity(row.qty_defect))) return null;
  const codes = sources && codeQuantities(row.defect_breakdown, row.qty_defect);
  const total = Number(row.qty_good || 0) + Number((codes ? codes.defect : row.qty_defect) || 0);
  const lot = sources?.lots.get(row.lot_id);
  const item = row.item_id || row.item_code || lot?.item_id || row.work_orders?.product_code;
  if (!quantity(total)) return null;
  return {
    total, defect: row.qty_defect, item: text(item), lot: text(row.lot_id),
    ...(sources && { ...codes, id: String(row.id), lot: text(row.lot_no || lot?.lot_no || row.lot_id),
      lotId: row.lot_id, at: row.occurred_at, startAt: row.startAt || sources.starts.get(row.start_event_id) }),
    process: processLabel(row.process_code), source: 'app',
  };
}

// Convert each physical storage family once. A new inspection kind, document
// category or LOT activity passes through without a new metric or UI switch.
export function collectRecords(data, resolve, append, { r1, inspections = [], mobileScans = [], extras = [] } = {}) {
  const sources = r1 && {
    lots: new Map((data.mes_lot_master || []).filter(lot => !lot.is_deleted).map(lot => [lot.lot_id, lot])),
    starts: new Map((data.production_events || []).filter(r => r.event_type === 'start').map(r => [r.id, r.occurred_at])),
  };
  if (r1) {
    for (const scan of mobileScans) {
      if (!scan?.id || !Number.isFinite(Date.parse(scan.at))) continue;
      const fact = production({
        id: scan.id, event_type: 'finish', startAt: scan.startAt,
        occurred_at: Number.isFinite(Date.parse(scan.occurredAt)) ? scan.occurredAt : scan.at,
        lot_no: scan.lot, item_code: scan.item, process_code: scan.process,
        qty_good: scan.qtyGood, qty_defect: scan.qtyDefect, defect_breakdown: scan.defectBreakdown ?? scan.breakdown,
      }, sources);
      append({ id: scan.id, worker: resolve(scan.worker), at: scan.at, date: scan.date,
        kind: 'production', title: '공정이동표 실적', equipment: scan.equipment, fact,
        summary: join(fact?.process, scan.item, scan.lot, fact && fact.total + '개') });
    }
    for (const r of inspections) {
      if (!r?.id || !Number.isFinite(Date.parse(r.at))) continue;
      append({ id: r.id, worker: resolve(r.worker), date: r.date, at: r.at, kind: 'inspection',
        title: text(r.title), summary: text(r.summary), equipment: text(r.equipment),
        incoming: !!r.incoming || /수입검사/.test(text(r.title)) });
    }
    // Other committed mobile actions count as activities only. Do not use raw
    // mirrored quantities as production, and do not attach an untrusted image.
    for (const r of extras) {
      if (!r?.id || !Number.isFinite(Date.parse(r.at))) continue;
      const kind = ['stock','correction','move','start','scan','evidence','production'].includes(r.kind)
        ? r.kind : 'mobile';
      append({ id: r.id, worker: resolve(r.worker), date: r.date, at: r.at, kind,
        timelineOnly: kind === 'production',
        title: text(r.title), summary: text(r.summary), equipment: text(r.equipment) });
    }
  }
  for (const r of data.location_move || []) {
    if (!['in','out'].includes(r.kind)) continue;
    const warehouse = {kind:r.kind,location:r.loc_code,lot:r.lot_no,item:r.item_code,qty:r.qty,destination:r.destination};
    append({id:'warehouse:'+r.move_id, worker:resolve(r.worker_name), at:r.occurred_at, kind:'warehouse',
      title:r.kind==='in' ? '창고 보관' : '창고 출고', warehouse,
      summary:join(r.loc_code,r.item_code,r.lot_no,r.qty!=null && Number(r.qty).toLocaleString('ko-KR')+'개',r.destination)});
  }
  const machines = new Map(data.equipment.map(r => [r.id, r.external_code || r.name]));
  const suggestions = new Map();
  for (const r of data.ai_correction_log || []) {
    const key = r.source_table + r.source_id;
    const old = suggestions.get(key);
    if (r.ai_suggested_code && (!old || Date.parse(r.created_at) >= Date.parse(old.created_at))) suggestions.set(key, r);
  }
  const emit = (table, row, event) => {
    if (row.is_deleted) return;
    append({
      id: table + ':' + row.id, worker: resolve(row.worker_name), at: row.captured_at || row.created_at,
      ...photoRef(row.image_url || row.photo_url), ...event,
    });
  };
  for (const table of ['good_reports', 'defect_reports']) {
    for (const r of data[table] || []) {
      const good = table === 'good_reports';
      const equipment = machines.get(r.equipment_id) || r.equipment_name;
      emit(table, r, {
        kind: good ? 'self' : 'defect', title: good ? (r1 ? '검사 · 자주검사' : '자주검사') : '불량 기록', equipment,
        summary: join(equipment, r.item_id, r.lot_no, good ? '양품' : join(r.defect_code, r.defect_type), '사진 1장'),
        review: review(r, table, suggestions),
      });
    }
  }
  for (const r of data.fives_reports || []) {
    emit('fives', r, { kind: 'fives', title: '3정5S', summary: join(r.zone_code, r.area_type, r.sos_code, '사진 1장') });
  }
  for (const r of data.ocr_results || []) {
    const worklog = r.doc_type === 'worklog' || r.worklog_rows?.length;
    emit('ocr', r, {
      kind: 'document', worklog: !!worklog, title: worklog ? '작업일보 촬영' : '기록문서',
      summary: join(worklog ? ocrSummary(r.worklog_rows, resolve, r1) : ocrDocTypeLabel(r.doc_type), '사진 1장'),
    });
  }
  for (const r of data.worklog_rows || []) {
    const photo = r.ocr_results;
    if (photo?.is_deleted || r.is_duplicate) continue;
    if (r1) {
      for (const record of paperFacts(r, resolve, processLabel(r.process_code))) append(record);
      continue;
    }
    const line = lineInfo(r, resolve);
    if (line.reason) continue;
    // The sheet date determines output. Only the actual uploader owns the image
    // and its activity count. Reading several lines is not several new records.
    append({
      id: 'line:' + r.id, worker: line.owner, date: r.work_date, kind: 'line',
      fact: { total: line.total, defect: r.defect_qty, item: text(r.item_code), lot: text(r.lot_no),
        process: processLabel(r.process_code), fallback: line.fallback, source: 'ocr' },
    });
  }
  for (const r of data.inspection_photos || []) {
    const h = r.inspection_headers;
    if (!h || r.status !== 'active') continue;
    const title = h.kind === 'equipment_check' ? '설비일상점검' : h.kind === 'production_condition' ? '생산조건' : h.kind || '점검';
    const complete = h.round_status === 'confirmed' || h.is_completed === true;
    emit('photo', r, {
      worker: resolve(text(r.worker_name) || h.worker_name), kind: h.kind, title: r1 ? '검사 · ' + title : title, equipment: h.equipment_code,
      summary: join(h.equipment_code, h.part_no, h.lot_no, r.inspection_items?.title, h.round_no && h.round_no + '회차', complete ? '완료' : '진행 중', '사진 1장'),
      complete, process: processLabel(h.process),
      inspectionItem: h.round_status === 'cancelled' || h.round_status === 'canceled' ? null : text(h.part_no),
    });
  }
  const productionEvents = data.production_events || [];
  const active = new Set(activeFinishes(productionEvents, { excludeTestWorkers: false }));
  for (const r of productionEvents) {
    const fact = active.has(r) && production(r, sources);
    const cancelled = r.event_type === 'finish' && !active.has(r);
    const label = { start: '시작', finish: '종료', cancel: '취소' }[r.event_type];
    emit('production', r, {
      at: r.occurred_at, kind: 'production', title: '생산실적 ' + (label || r.event_type), fact,
      summary: join(processLabel(r.process_code), fact?.item, r.lot_id, fact && fact.total + '개', cancelled && '취소됨'),
    });
  }
  for (const r of data.lot_moves || []) {
    emit('move', r, { kind: 'move', title: r.cancels_move_id ? '공정이동 취소' : '공정이동', at: r.occurred_at, summary: text(r.lot_id) });
  }
  for (const r of data.lot_activity_events || []) {
    const m = r.meta || {};
    if (m.source_id && (data.production_events || []).some(p => p.id === m.source_id)) continue;
    if (m.source_id && (data.lot_moves || []).some(p => p.id === m.source_id)) continue;
    // Quantity only for an explicit local output, never a moved balance or MES mirror.
    const actual = /^(production_finish|production_result|move_result|공정이동실적)$/.test(r.event_type) && !/mes/i.test(m.source || '');
    const fact = actual && production({ ...m, event_type: 'finish', id: r.id, occurred_at: r.created_at }, sources);
    emit('lot', r, { kind: 'lot', title: text(r.event_type) || 'LOT 활동', equipment: text(m.equipment_code),
      summary: join(text(m.equipment_code), text(m.item_id), text(m.lot_no || m.lot_id), fact && fact.total + '개'), fact });
  }
  for (const r of data.mold_change_log || []) {
    const equipment = machines.get(r.equipment_id);
    emit('mold', r, { worker: resolve(r.changed_by), at: r.changed_at, kind: 'mold', title: '금형 교환', equipment, summary: equipment || '' });
  }
  for (const r of data.daybook_downtime || []) {
    emit('down', r, { at: r.start_at, date: r.work_date, kind: 'downtime', equipment: r.equipment_code });
  }
}
