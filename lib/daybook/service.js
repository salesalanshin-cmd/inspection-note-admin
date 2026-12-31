import { readR1, inspectionOptions, assertPlcOwner } from './r1Service.js';
import { isLookupOnly } from './logistics.js';
import { loadDays } from './sources.js';
import { fetchAllPages } from '../attendance/pagedQuery.js';
import { DaybookError, nextDate, saveError, confirmedMinutes, plcWindow, addStops, stopRecord } from './stops.js';

const fields = 'id,worker_name,work_date,equipment_code,code,title,start_at,end_at,memo,translation,translation_edited,plc_id,version,synced_version';
const scoped = (ctx, table, select) => ctx.db.from(table).select(select).eq('company_id', ctx.companyId);

async function checked(query) {
  const { data, error } = await query;
  if (error) throw new DaybookError(503, '기록을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.');
  return data;
}

async function pages(query, timeColumn) {
  const { rows, error, truncated } = await fetchAllPages(query, { timeColumn, label:'daybook' });
  if (error || truncated) throw new DaybookError(503, '조회 범위를 줄여 다시 확인해 주세요.');
  return rows;
}

async function directory(ctx, name, list, ownReport = false, logistics = false) {
  let q = scoped(ctx, 'worker_directory', 'worker_name,display_name,process,role,default_equipment_id,removed,excluded');
  if (!list) q = q.eq('worker_name', name);
  // Exclusion from peer comparisons must not hide a current manager's own calendar.
  // The admin movement register includes their logistics only, never review or write access.
  const rows = (await checked(q.order('worker_name'))).filter(w => !w.removed && w.worker_name &&
    (!w.excluded || logistics || (ownReport && w.worker_name === name && w.role === 'manager')));
  const worker = rows.find(w => w.worker_name === name);
  if (name && !worker) throw new DaybookError(404, '등록된 작업자를 다시 선택해 주세요.');
  return { worker, workers:list ? rows.map(w => ({
    name:w.worker_name, displayName:w.display_name || w.worker_name, process:w.process || '',
    ...(logistics && w.excluded ? {logisticsOnly:true} : {}),
  })) : undefined };
}

async function settings(ctx, worker) {
  const [s, open, machine] = await Promise.all([
    checked(scoped(ctx, 'daybook_mes_sync', 'options,updated_at').maybeSingle()),
    checked(scoped(ctx, 'daybook_downtime', fields).eq('worker_name', worker.worker_name)
      .is('end_at', null).order('start_at')),
    worker.default_equipment_id && checked(scoped(ctx, 'equipment', 'external_code')
      .eq('id', worker.default_equipment_id).maybeSingle()),
  ]);
  const equipment = s?.options?.equipment || [];
  return { codes:s?.options?.codes || [], equipment, syncedAt:s?.updated_at || null,
    open:open.filter(r=>!r.plc_id).map(r => stopRecord(r)),
    defaultEquipment:equipment.find(m => m.code === machine?.external_code)?.code || null };
}

async function history(ctx, id, name) {
  const owner = await checked(scoped(ctx, 'daybook_downtime', 'id').eq('worker_name', name).eq('id', id).maybeSingle());
  if (!owner) throw new DaybookError(404, '비가동/부수작업 기록을 찾을 수 없습니다.');
  const rows = await checked(scoped(ctx, 'daybook_downtime_audit', 'actor,version,changed_at,snapshot')
    .eq('record_id', id).order('version', { ascending:false }));
  return { history:rows.map(r => ({ actor:r.actor, version:r.version, changedAt:r.changed_at, record:stopRecord(r.snapshot) })) };
}

// Never return storage paths or sign a URL supplied by the caller.
export async function signPhotos(db, events) {
  const paths = [...new Set(events.filter(e => e.image && e.bucket === 'defect-images').map(e => e.image))];
  const signed = new Map();
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i,i+100);
    try {
      const { data } = await db.storage.from('defect-images').createSignedUrls(batch, 1800);
      for (const row of data || []) if (row?.signedUrl && batch.includes(row.path)) signed.set(row.path, row.signedUrl);
    } catch { /* Preserve timeline entries on storage failure. */ }
  }
  for (const e of events) {
    if (e.image) e.image = signed.get(e.image) || null;
    delete e.bucket;
  }
  return signed.size === paths.length;
}

async function mesEvents(ctx, name, date) {
  const rows = await pages(() => scoped(ctx, 'daybook_source_events', 'id,at,kind,title,summary,equipment_code')
    .eq('worker_name', name).gte('at', date + 'T00:00:00+09:00')
    .lt('at', nextDate(date) + 'T09:00:00+09:00'), 'at');
  return rows.filter(r=>!isLookupOnly(r)).map(r => ({ id:'mes:' + r.id, at:r.at, kind:r.kind, title:r.title, summary:r.summary,
    equipment:r.equipment_code, worker:name }));
}

async function candidates(ctx, day, equipment) {
  if (!equipment.length) return [[],[]];
  const { from, until } = plcWindow(day);
  const overlap = q => q.in('equipment_code', equipment).lt('start_at', until)
    .or('end_at.is.null,end_at.gt.' + new Date(from).toISOString());
  const plc = await pages(() => overlap(scoped(ctx,'daybook_plc','id,equipment_code,start_at,end_at,title')), 'start_at');
  if (!plc.length) return [[],[]];
  const existing = await pages(() => overlap(scoped(ctx,'daybook_downtime','id,equipment_code,start_at,end_at,plc_id')), 'start_at');
  return [plc, existing];
}

function manualRows(ctx, { start, end, name, view }) {
  return pages(() => {
    let q = scoped(ctx, 'daybook_downtime', view === 'day' ? fields : 'id,worker_name,work_date,start_at,end_at')
      .gte('work_date', start).lte('work_date', end);
    if (name) q = q.eq('worker_name', name);
    return q;
  }, 'start_at');
}

export async function readBook(ctx, p) {
  const { view, name, start, viewer } = p;
  const report = ['day', 'range', 'month'].includes(view);
  let selectedManager;
  if (view === 'workers' || viewer) {
    if (ctx.admin || (viewer && !report)) throw new DaybookError(403, '관리자 조회 범위를 확인해 주세요.');
    const selected = await directory(ctx, viewer || name, view === 'workers', true);
    selectedManager=selected.worker;
    if (selected.worker?.role !== 'manager') throw new DaybookError(403, '관리자만 작업자를 선택할 수 있습니다.');
    if (view === 'workers') return { workers:selected.workers, manager:true };
  }
  const ownReport = !ctx.admin && !viewer && report;
  const logistics=ctx.admin && p.r1 && p.r14 && p.r18 && ['day','range'].includes(view);
  const { worker, workers } = await directory(ctx, name, ctx.admin && view !== 'history', ownReport, logistics);
  const readOnly = !!viewer || !!worker?.excluded;
  if (view === 'history') return history(ctx, p.id, name);
  if (view === 'options') return { ...await settings(ctx, worker), workers,
    ...(p.r1 ? {inspections:await inspectionOptions(ctx,p)} : {}) };
  if (p.r1 && report) return readR1(ctx,p,{worker,workers,settings,signPhotos,viewer:selectedManager});
  const detail = view === 'day';
  const warnings = [];
  const extras = detail ? mesEvents(ctx, name, start).catch(() => {
    warnings.push('MES 연동 활동을 불러오지 못했습니다.');
    return [];
  }) : [];
  const [result, manual, options] = await Promise.all([
    loadDays(ctx.db, ctx.companyId, { ...p, extras }), manualRows(ctx, p),
    detail && settings(ctx, worker),
  ]);
  if (workers) {
    const active = new Set(workers.map(w => w.name));
    result.workers = workers;
    result.days = result.days.filter(d => active.has(d.name));
  }
  const byDay = new Map();
  for (const r of manual) {
    const key = r.work_date + '/' + r.worker_name;
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(r);
  }
  for (const day of result.days) {
    day.downtimeMinutes = confirmedMinutes(byDay.get(day.date + '/' + day.name) || []);
  }
  if (detail) {
    const day = result.days[0];
    if (!day) throw new DaybookError(404,'작업자를 다시 선택해 주세요.');
    const machines = new Set(options.equipment.map(e => e.code));
    day.equipment = [...new Set([...day.events.map(e => e.equipment).reverse(), ...day.equipment].filter(m => machines.has(m)))];
    options.defaultEquipment = day.equipment[0] || options.defaultEquipment;
    const stations = day.equipment.length ? day.equipment : [options.defaultEquipment].filter(Boolean);
    const [[plc, existing], signed] = await Promise.all([
      candidates(ctx, day, stations).catch(() => { warnings.push('PLC 후보 조회가 지연되고 있습니다.'); return [[],[]]; }),
      signPhotos(ctx.db, day.events),
    ]);
    if (!signed) warnings.push('일부 사진을 불러오지 못했습니다.');
    addStops(day, manual, plc, existing);
    options.open = options.open.map(s => day.events.find(e => e.downtime?.id === s.id)?.downtime || s);
    Object.assign(result, options);
  }
  if (warnings.length) result.warnings = [...(result.warnings || []), ...warnings];
  if (readOnly) Object.assign(result, {
    readOnly:true, codes:[], equipment:[], defaultEquipment:null, open:[],
  });
  return result;
}

export async function saveBook(ctx, body, translate) {
  const { name } = body;
  await directory(ctx, name, false);
  const [sync, before] = await Promise.all([
    checked(scoped(ctx, 'daybook_mes_sync', 'options').maybeSingle()),
    body.id && checked(scoped(ctx, 'daybook_downtime', fields).eq('id', body.id).eq('worker_name', name).maybeSingle()),
  ]);
  if (body.id && (!before || before.version !== body.version)) throw saveError({ message:'DAYBOOK_STALE' });
  if (before && (before.equipment_code !== body.equipment || before.work_date !== body.date ||
      (!ctx.admin && ((before.end_at && !before.plc_id) || Date.parse(before.start_at) !== Date.parse(body.start)))))
    throw saveError({ message:'DAYBOOK_LOCKED' });
  const plcId=before?.plc_id || body.plcId;
  if (plcId) {
    if (before && (Date.parse(before.start_at)!==Date.parse(body.start) ||
        (before.end_at ? Date.parse(before.end_at)!==Date.parse(body.end) : !!body.end)))
      throw saveError({message:'DAYBOOK_LOCKED'});
    const expectedPlcCode=await assertPlcOwner(ctx,{...body,plcId},readBook);
    if (expectedPlcCode!=='UNASSIGNED') body={...body,expectedPlcCode};
  }
  if ((!before && !sync?.options?.equipment?.some(e => e.code === body.equipment)) ||
      (before?.code !== body.code && !sync?.options?.codes?.some(c => c.code === body.code)))
    throw saveError({ message:'DAYBOOK_OPTIONS' });
  let translation = null;
  if (body.memo && body.memo !== before?.memo && body.translation == null) {
    try { translation = await translate(body.memo); } catch { /* Save original even if AI is unavailable. */ }
  }
  const { data, error } = await ctx.db.rpc('daybook_save', {
    p_company_id:ctx.companyId, p_name:name, p_admin:ctx.admin, p_body:body, p_translation:translation,
  });
  const row = Array.isArray(data) ? data[0] : data;
  if (error || !row?.id) throw saveError(error || {});
  return { record:stopRecord(row) };
}
