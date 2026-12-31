import { fetchAllPages } from '../attendance/pagedQuery.js';
import { addIsoDays } from '../inspectionStats.js';
import { buildDays, historyStart } from './engine.js';

const PHOTO = 'id,worker_name,created_at';
const LINE = 'id,ocr_result_id,sheet_worker,uploader_name,work_date,item_code,lot_no,process_code,qty,qty_kind,defect_qty,is_duplicate,needs_review,reviewed_at';
const LIVE = 'is_deleted.eq.false,is_deleted.is.null';

// All joins and reads are tenant scoped. Nothing in this list calls production MES.
// The parent photo and header joins let us skip deleted OCR and retain the actual photographer.
function sources(detail, r1) {
  const lines = r1 ? LINE + ',form_type,start_time,end_time,defect_breakdown,matched_workers:raw->matched_workers,task_note,equipment_code:raw->>equipment_code' : LINE;
  const image = detail ? ',image_url' : '';
  return [
    ['attendance_daily', 'work_date', 'id,worker_name,work_date,shift,judgment,estimated_clock_in,estimated_clock_out,first_signal_at,last_signal_at,reviewed,judgment_rationale'],
    ['good_reports', 'created_at', PHOTO + ',captured_at,item_id' + image, live],
    ['defect_reports', 'created_at', PHOTO + ',captured_at,equipment_id,equipment_name,item_id,lot_no,defect_code,defect_type,ai_suggested_code' + image, live],
    ['fives_reports', 'created_at', PHOTO + ',zone_code,sos_code,area_type' + image, live],
    ['ocr_results', 'created_at', PHOTO + ',doc_type' + image +
      (detail ? ',worklog_rows(' + lines + ')' : ''),
      (q, companyId) => detail ? live(q).eq('worklog_rows.company_id', companyId) : live(q)],
    ['worklog_rows', 'work_date', lines + ',ocr_results!inner(worker_name,is_deleted,created_at)',
      (q, companyId) => {
        const visible = q.eq('ocr_results.company_id', companyId).not('ocr_results.is_deleted', 'is', true);
        return r1 ? visible.eq('is_duplicate', false) : visible.not('is_duplicate', 'is', true);
      }],
    ['inspection_photos', 'captured_at', 'id,worker_name,captured_at,header_id,status' +
      (detail ? ',photo_url,inspection_items(title)' : '') +
      ',inspection_headers!inner(worker_name,kind,equipment_code,part_no,lot_no,round_no,round_status,is_completed,process)',
      (q, companyId) => {
        const active = q.eq('status', 'active').eq('inspection_headers.company_id', companyId);
        return detail ? active.eq('inspection_items.company_id', companyId) : active;
      }],
    ['production_events', 'occurred_at', 'id,worker_name,occurred_at,event_type,process_code,lot_id,qty_good,qty_defect,cancels_event_id,work_orders(product_code)' +
      (r1 ? ',defect_breakdown,start_event_id' : '')],
    ['lot_moves', 'occurred_at', 'id,worker_name,occurred_at,lot_id,cancels_move_id'],
    ['lot_activity_events', 'created_at', PHOTO + ',event_type,meta', live],
    ['mold_change_log', 'changed_at', 'id,changed_by,equipment_id,changed_at'],
    ['ai_correction_log', 'created_at', 'id,source_table,source_id,created_at,ai_suggested_code',
      q => q.in('source_table', ['good_reports', 'defect_reports']).not('ai_suggested_code', 'is', null)],
    ['daybook_downtime', 'work_date', 'id,worker_name,work_date,start_at,equipment_code'],
  ];
}

function live(query) {
  return query.or(LIVE);
}

async function readSource(db, companyId, from, end, [table, column, fields, scope]) {
  const start = table === 'attendance_daily' ? addIsoDays(from, -1) : from;
  const until = addIsoDays(end, 1);
  const dateOnly = column === 'work_date';
  const { rows, error, truncated } = await fetchAllPages(() => {
    let q = db.from(table).select(fields).eq('company_id', companyId);
    if (table === 'good_reports' || table === 'defect_reports') {
      const lo = start + 'T00:00:00+09:00';
      const hi = until + 'T09:00:00+09:00';
      return scope(q.or('and(created_at.gte.' + lo + ',created_at.lt.' + hi + '),' +
        'and(captured_at.gte.' + lo + ',captured_at.lt.' + hi + ')'), companyId);
    }
    q = q.gte(column, dateOnly ? start : start + 'T00:00:00+09:00');
    // A later re-read or reversal still applies when looking back at an earlier date.
    if (table !== 'ai_correction_log') {
      if (table === 'production_events') {
        q = q.or('occurred_at.lt.' + until + 'T09:00:00+09:00,event_type.eq.cancel');
      } else if (dateOnly) {
        q = q.lte(column, table === 'attendance_daily' ? until : end);
      } else {
        q = q.lt(column, until + 'T09:00:00+09:00');
      }
    }
    return scope ? scope(q, companyId) : q;
  }, { timeColumn: column, label: table, maxPages: 30, idColumn:table==='location_move'?'move_id':'id' });
  if (error || truncated) {
    console.warn('[daybook] source query failed',table,truncated ? 'page limit' : String(error.code || 'unknown').slice(0,20));
    throw new Error(table + ' 조회 실패');
  }
  return rows;
}

async function directory(db, companyId, table, fields, key) {
  const { data, error } = await db.from(table).select(fields).eq('company_id', companyId)
    .order(key, { ascending: true }).limit(1000);
  if (error || !data || data.length >= 1000) throw new Error('작업자·설비 목록을 확인할 수 없습니다.');
  return data;
}

async function lotDetails(db, companyId, events) {
  const ids = [...new Set((events || []).filter(e => e.event_type === 'finish').map(e => e.lot_id).filter(Boolean))];
  const lots = [];
  for (let i = 0; i < ids.length; i += 80) {
    const { data, error } = await db.from('mes_lot_master').select('lot_id,lot_no,item_id,is_deleted')
      .eq('company_id', companyId).in('lot_id', ids.slice(i, i + 80));
    if (error) throw new Error('실적 품번을 불러오지 못했습니다.');
    lots.push(...(data || []));
  }
  return lots;
}

// Settle the caller's independent, tenant-scoped bridge reads immediately.
// Missing holidays must never silently turn all weekdays into working days.
async function supplements(options, failed) {
  const fields = options.r1 ? ['extras', 'decisions', 'inspections', 'mobileScans', 'holidays'] : ['extras'];
  const results = await Promise.all(fields.map(async field => {
    const fallback = field === 'holidays' ? null : [];
    try {
      const value = await options[field];
      if (Array.isArray(value)) return [field, value];
      if (value === undefined || (field === 'holidays' && value === null)) return [field, fallback];
    } catch { /* Report only a source label. */ }
    failed.push(field);
    return [field, fallback];
  }));
  return Object.fromEntries(results);
}

export async function loadDays(db, companyId, options) {
  if (!companyId) throw new Error('회사 정보가 필요합니다.');
  const { view, start, end } = options;
  const from = historyStart(start, view, options.r1);
  const tables = {};
  const failed = [...(options.sourceFailures || [])];
  const queue = sources(view === 'day', options.r1);
  if (options.r14) queue.push(['location_move','occurred_at','move_id,event_id,source_id,kind,lot_id,lot_no,item_code,qty,loc_code,destination,worker_name,occurred_at',
    q=>q.in('kind',['in','out'])]);
  // Bound parallel requests as well as page count. The number of queries is independent
  // of worker count and no nested loop performs I/O.
  async function drain() {
    while (queue.length) {
      const source = queue.shift();
      const [table] = source;
      try {
        tables[table] = await readSource(db, companyId, from, end, source);
      } catch {
        failed.push(table);
      }
    }
  }
  const [workers, equipment, extra] = await Promise.all([
    directory(db, companyId, 'worker_directory',
      'worker_name,display_name,process,default_shift,default_equipment_id,removed,excluded,handles_frequent_check,handles_fives,handles_documents', 'worker_name'),
    directory(db, companyId, 'equipment', 'id,name,external_code', 'id').catch(error => {
      if (!options.r14) throw error;
      failed.push('equipment');
      return [];
    }),
    supplements(options, failed),
    ...Array.from({ length: 6 }, drain),
  ]);
  if (sources(false).every(([table]) => failed.includes(table))) throw new Error('기록을 불러오지 못했습니다.');
  if (options.r1) {
    try { tables.mes_lot_master = await lotDetails(db, companyId, tables.production_events); }
    catch { failed.push('mes_lot_master'); }
  }
  return buildDays({ ...tables, worker_directory: workers, equipment }, { ...options, ...extra }, failed);
}
