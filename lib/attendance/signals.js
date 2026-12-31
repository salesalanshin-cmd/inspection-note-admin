import {
  buildWorkerDirIndex,
  fetchLotAttendanceSignals,
  resolveWorkerName,
} from './lotSources.js';
import { fetchAllPages } from './pagedQuery.js';
import { summarizeSignals } from './signalUtils.js';
import { getAttendanceSignalQueryRange } from './shift.js';

export { summarizeSignals };

/**
 * 출근 신호 합집합 (OR).
 * 3정5S·자주검사·불량·문서스캔·LOT 이동·실적. 같은 규칙으로 교대/출퇴근을 판정한다.
 * 조회 범위: ATTENDANCE_SIGNAL_QUERY (기본 D-1 17:00 ~ D+1 09:00).
 * 교대 구간 필터는 judge/shift 쪽에서 수행.
 */

const NOT_DELETED = 'is_deleted.eq.false,is_deleted.is.null';

/**
 * @param {object} supabase
 * @param {string} companyId
 * @param {string} workDate YYYY-MM-DD
 * @param {Array} [directory] worker_directory rows
 * @returns {Promise<Map<string, object[]>>} worker_name → signals
 */
export async function collectSignalsForWorkDate(
  supabase,
  companyId,
  workDate,
  directory = null,
  extended = false
) {
  const { start, end } = getAttendanceSignalQueryRange(workDate);
  const startIso = start.toISOString();
  const endIso = end.toISOString();

  let dirRows = directory;
  if (!dirRows) {
    const { data, error } = await supabase
      .from('worker_directory')
      .select('worker_name, display_name')
      .eq('company_id', companyId);
    if (error) {
      // eslint-disable-next-line no-console
      console.warn('[attendance/signals] directory', error.message);
      dirRows = [];
    } else {
      dirRows = data || [];
    }
  }

  const dirIndex = buildWorkerDirIndex(dirRows);
  const unmatched = [];

  const [fives, goods, defects, documents, lotRows, inspections] = await Promise.all([
    fetchSignalRows(supabase, 'fives_reports', companyId, startIso, endIso),
    fetchSignalRows(supabase, 'good_reports', companyId, startIso, endIso, extended),
    fetchSignalRows(supabase, 'defect_reports', companyId, startIso, endIso, extended),
    fetchSignalRows(supabase, 'ocr_results', companyId, startIso, endIso),
    fetchLotAttendanceSignals(supabase, companyId, startIso, endIso),
    extended ? fetchAllPages(()=>supabase.from('inspection_photos')
      .select('id,captured_at,worker_name,inspection_headers!inner(kind,worker_name,round_status)')
      .eq('company_id',companyId).eq('inspection_headers.company_id',companyId)
      .eq('status','active').neq('inspection_headers.round_status','cancelled')
      .gte('captured_at',startIso).lt('captured_at',endIso),{timeColumn:'captured_at',label:'점검 사진'}) : null,
  ]);

  /** @type {Map<string, object[]>} */
  const byWorker = new Map();

  const push = (workerName, signal) => {
    const name = String(workerName || '').trim();
    if (!name || !signal?.at) return;
    const list = byWorker.get(name) || [];
    list.push(signal);
    byWorker.set(name, list);
  };

  if (inspections?.error) throw inspections.error;
  if (inspections?.truncated) throw new Error('점검 사진 조회 상한을 초과했습니다.');
  for (const row of inspections?.rows || []) {
    const h=row.inspection_headers;
    const name=resolveWorkerName(row.worker_name?.trim() || h.worker_name,dirIndex,unmatched);
    if (name) push(name,{type:h.kind,at:row.captured_at,sourceId:row.id});
  }
  for (const row of fives) {
    const name = resolveWorkerName(row.worker_name, dirIndex, unmatched);
    if (!name) continue;
    push(name, { type: 'fives', at: row.created_at, sourceId: row.id });
  }
  for (const row of goods) {
    const name = resolveWorkerName(row.worker_name, dirIndex, unmatched);
    if (!name) continue;
    push(name, { type: 'frequent', at: row.captured_at || row.created_at, sourceId: row.id });
  }
  for (const row of defects) {
    const name = resolveWorkerName(row.worker_name, dirIndex, unmatched);
    if (!name) continue;
    push(name, { type: 'defect', at: row.captured_at || row.created_at, sourceId: row.id });
  }
  for (const row of documents) {
    if (!String(row.worker_name || '').trim()) continue;
    const name = resolveWorkerName(row.worker_name, dirIndex, unmatched);
    if (!name) continue;
    push(name, { type: 'document', worklog:row.doc_type==='worklog', at: row.created_at, sourceId: row.id });
  }
  for (const row of lotRows) {
    const name = resolveWorkerName(row.worker_name, dirIndex, unmatched);
    if (!name) continue;
    push(name, {
      type: row.type,
      at: row.at,
      sourceId: row.id,
      eventType: row.eventType || null,
    });
  }

  if (unmatched.length) {
    const unique = [...new Set(unmatched)].slice(0, 30);
    // eslint-disable-next-line no-console
    console.warn('[attendance/signals] worker_directory 매칭 실패', {
      workDate,
      count: unique.length,
      samples: unique,
    });
  }

  for (const [name, list] of byWorker) {
    list.sort((a, b) => new Date(a.at) - new Date(b.at));
    byWorker.set(name, list);
  }

  return byWorker;
}

async function fetchSignalRows(supabase, table, companyId, startIso, endIso, captured = false) {
  const fields='id, worker_name, created_at'+(table==='ocr_results'?',doc_type':'')+(captured?',captured_at':'');
  async function read(timeColumn) {
    const { rows, error, truncated } = await fetchAllPages(() => {
      let query=supabase.from(table).select(fields).eq('company_id', companyId).or(NOT_DELETED);
      if (captured && timeColumn==='created_at') query=query.is('captured_at',null);
      return query.gte(timeColumn,startIso).lt(timeColumn,endIso);
    }, { timeColumn, label: table });
    if (error) throw error;
    if (truncated) throw new Error(table+' 근태 신호 조회 상한을 초과했습니다.');
    return rows;
  }
  if (!captured) return read('created_at');
  // 지연 업로드도 촬영일로 조회한다. 촬영시각 없는 기존 자료에만 등록시각을 적용한다.
  const [photos,legacy]=await Promise.all([read('captured_at'),read('created_at')]);
  const ids=new Set(photos.map(row=>row.id));
  return photos.concat(legacy.filter(row=>!ids.has(row.id)));
}
