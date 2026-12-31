import { confirmedMinutes, plcWindow, stopRecord } from './stops.js';
const sec = x => Date.parse(x);
const iso = t => new Date(t).toISOString();
const minute = 60000;
const uniq = list => [...new Set(list.filter(Boolean))];

// Fill only a completely unassigned MES stop. The note claims were resolved
// across the entire roster, even for a request for just one worker.
export function assignFromNotes(rows,claims) {
  const byMachine = byName(claims,c=>[c.equipment]);
  const full=claims.filter(c=>c.fullShift);
  const covered=new Set(full.map(c=>c.worker));
  return rows.map(r=>{
    if (!full.length && (r.assigned_workers?.length || r.worker_periods?.length)) return r;
    const periods = [];
    for (const c of byMachine.get(r.equipment_code) || []) {
      const a=Math.max(c.from,sec(r.start_at)), b=Math.min(c.to,r.end_at ? sec(r.end_at) : Infinity);
      if (b-a>=10*minute) periods.push({worker:c.worker,start:iso(a),end:iso(b)});
    }
    if (full.length) {
      // Keep unrelated MES assignments and explicit manager overrides.
      const overlaps=c=>c.from<(r.end_at?sec(r.end_at):Infinity) && c.to>sec(r.start_at);
      const keep=n=>!covered.has(n) || !full.some(c=>c.worker===n && overlaps(c));
      const others=(r.assigned_workers||[]).filter(keep);
      return {...r,assigned_workers:uniq([...others,...periods.map(p=>p.worker)]),
        worker_periods:[...(r.worker_periods||[]).filter(p=>keep(p.worker)),...periods],fromNote:periods.length>0};
    }
    if (!periods.length) return r;
    return {...r,assigned_workers:uniq(periods.map(p=>p.worker)),worker_periods:periods,fromNote:true};
  });
}

export function automaticPeriods(rows, owners, activeNames, now) {
  return rows.flatMap(r => {
    const from = sec(r.start_at);
    const to = Math.min(r.end_at ? sec(r.end_at) : now, now);
    if (!(to - from >= 10 * minute)) return [];
    const override = owners.get(r.id);
    const source = override?.payload?.names || r.assigned_workers || [];
    const people = uniq(source.filter(n => activeNames.has(n)));
    return [{ ...r, from, to, people, fromNote:!override && r.fromNote, version:override?.version || 0,
      pending: !people.length || people.length !== source.length }];
  });
}

function byName(items, names) {
  const map = new Map();
  for (const item of items) for (const n of names(item)) {
    if (!map.has(n)) map.set(n, []);
    map.get(n).push(item);
  }
  return map;
}

// Split by the actual overlap of the MES job and the stop. Administrator
// assignments are explicit overrides. An invalid partial interval grants no time.
function workerSpans(r, name) {
  const pieces = !r.version && r.worker_periods?.filter(p => p.worker === name);
  if (!pieces?.length) return [r];
  const spans = pieces.map(p => [Math.max(r.from,sec(p.start)),Math.min(r.to,sec(p.end))])
    .filter(([a,b]) => b>a).sort(([a],[b]) => a-b);
  const intervals = [];
  for (const [from,to] of spans) {
    const last = intervals.at(-1);
    if (last && last.to >= from) last.to = Math.max(to,last.to);
    else intervals.push({from,to});
  }
  return intervals.map(({from,to}) => ({
    ...r,from,to,start_at:iso(from),end_at:!r.end_at && to===r.to ? null : iso(to),fragment:from,
  }));
}

function withMesPriority(manualDay, automatic, name, now, emit, linked) {
  for (const s of manualDay) {
    const start = sec(s.start_at), end = s.end_at ? sec(s.end_at) : now;
    let cursor = start;
    const tail = (a,b) => {
      if (b > a) emit(s,null,{from:a, to:b, open:!s.end_at && b===end});
    };
    for (const r of automatic) {
      if (s.equipment_code !== r.equipment_code || start >= r.to || end <= r.from) continue;
      r.notes.push(s.worker_name === name ? [s.title,s.memo].filter(Boolean).join(' · ') : '공동 담당');
      tail(cursor,Math.min(end,r.from));
      cursor = Math.max(cursor,r.to);
    }
    if (cursor === start) emit(s);
    else tail(cursor,end);
  }
  for (const r of automatic) {
    const stop = linked.get(r.id);
    const classified = r.code && r.code !== 'UNASSIGNED';
    if (stop && classified && stop.worker_name === name && stop.memo) r.notes.push(stop.memo);
    emit(stop || null,r);
  }
}

// Save an equipment interval once. Allocate it to each assigned worker only while on duty.
export function attachPeriods(days, manual, periods, owners, now = Date.now(), plcObservedAt = null, r14 = false) {
  const linked = new Map(manual.filter(m => m.plc_id).map(m => [m.plc_id, m]));
  const byId = new Map(periods.map(r => [r.id,r]));
  const roster = byName(periods, r=>r.people);
  const others = byName(manual.filter(s => !byId.has(s.plc_id)), s =>
    owners.get(s.plc_id || 'manual:'+s.id)?.payload.names || [s.worker_name]);
  for (const day of days) {
    const frame = plcWindow(day,r14);
    const begin = sec(frame.from), limit = Math.min(sec(frame.until),now);
    const slices = [];
    const emit = (stop, r, tail) => {
      const automatic = !!r;
      const start = tail?.from ?? sec(r?.start_at || stop.start_at);
      const end = tail ? (tail.open ? null : iso(tail.to)) : r ? r.end_at : stop.end_at;
      const annotation = r?.notes?.length ? '수기 메모 · ' + r.notes.join(' / ') : '';
      const suffix = tail ? ':' + start : r?.fragment ? ':' + r.fragment : '';
      const a = Math.max(start, begin);
      const b = Math.min(end ? sec(end) : now, limit, r?.to ?? Infinity);
      const from = automatic ? a : start;
      const to = automatic && (end || sec(frame.until) <= now) ? iso(b) : end;
      if (automatic && !(b > a)) return;
      const span = {start_at:iso(from),end_at:to};
      if (end || automatic) slices.push({start_at:iso(from), end_at:iso(automatic ? b : sec(end))});
      if (!day.events) return;
      const equipment = r?.equipment_code || stop.equipment_code;
      if (stop) {
        const downtime=stopRecord(stop,day.events);
        const shared = stop.worker_name !== day.name;
        day.events.push({ id:'manual:'+stop.id+suffix,kind:'downtime', title:'비가동/부수작업 · '+stop.title,
          at:span.start_at,endAt:to,equipment,summary:[shared ? '공동 담당' : stop.memo,annotation].filter(Boolean).join(' · '),
          ...(annotation && {annotation}),
          ...(shared ? {shared:true} : {downtime:{...downtime,automatic,...(r?.fromNote && {fromNote:true}),end:downtime.end}}) });
      } else {
        const title = !r.code || r.code === 'UNASSIGNED' ? '코드 미지정' : r.title || r.code;
        day.events.push({id:'plc:'+r.id+suffix,kind:'plc',title:'비가동/부수작업 · '+title,at:span.start_at,endAt:to,
          equipment,summary:['PLC 자동 기록',r.fromNote && '검사노트 호기 기준',annotation].filter(Boolean).join(' · '),plc:{id:r.id,date:day.date,equipment,start:span.start_at,end:to,
            code:r.code || 'UNASSIGNED',title,automatic:true,pending:false,...(r.fromNote && {fromNote:true})}});
      }
    };
    const manualDay=(others.get(day.name)||[]).filter(s=>s.work_date===day.date);
    const automatic = (roster.get(day.name)||[]).flatMap(r=>workerSpans(r,day.name))
      .filter(r => r.from < limit && r.to > begin)
      .map(r=>({...r,from:Math.max(begin,r.from),to:Math.min(limit,r.to),notes:[]}))
      // The displayed segment itself must still be ten minutes after clipping
      // to the actual job and the worker's attendance window.
      .filter(r=>!r14 || r.to-r.from>=10*minute)
      .sort((a,b)=>a.from-b.from);
    if (r14) withMesPriority(manualDay,automatic,day.name,now,emit,linked);
    else {
      for (const m of manualDay) emit(m);
      for (const r of automatic) {
        if (manualDay.some(m=>m.equipment_code===r.equipment_code && sec(m.start_at)<=r.from &&
          (m.end_at ? sec(m.end_at):now)>=r.to)) continue;
        emit(linked.get(r.id),r);
      }
    }
    day.downtimeMinutes = confirmedMinutes(slices);
    const span = r14 && day.process==='주조' ? Math.max(0,(limit-begin)/minute) : day.minutes > 0 ? day.minutes : day.clockIn && !day.clockOut && limit > begin ? Math.round((limit-begin)/minute) : 0;
    const inside = slices.map(s=>({start_at:iso(Math.max(begin,sec(s.start_at))),end_at:iso(Math.min(limit,sec(s.end_at)))}))
      .filter(s=>s.start_at<s.end_at);
    day.downtimePct = span ? Math.min(100, Math.round(1000*confirmedMinutes(inside)/span)/10) : null;
    day.utilizationPct = span ? Math.round((100-day.downtimePct)*10)/10 : null;
    // Missing SHOT telemetry cannot establish 100% uptime. Keep actual recorded
    // intervals and manual-only processes usable even during a collection outage.
    if (day.process === '주조' && !inside.length && limit - sec(plcObservedAt) > 3600000) {
      day.downtimePct = null;
      day.utilizationPct = null;
    }
    if (day.events) day.events.sort((a,b)=>sec(a.at)-sec(b.at));
  }
}
