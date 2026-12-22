import { confirmedMinutes, plcWindow, stopRecord } from './stops.js';
const sec = x => Date.parse(x);
const iso = t => new Date(t).toISOString();
const minute = 60000;
const uniq = list => [...new Set(list.filter(Boolean))];

export function automaticPeriods(rows, owners, activeNames, now) {
  return rows.flatMap(r => {
    const from = sec(r.start_at);
    const to = Math.min(r.end_at ? sec(r.end_at) : now, now);
    if (!(to - from >= 10 * minute)) return [];
    const override = owners.get(r.id);
    const source = override?.payload?.names || r.assigned_workers || [];
    const people = uniq(source.filter(n => activeNames.has(n)));
    return [{ ...r, from, to, people, version:override?.version || 0,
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

// Save an equipment interval once. Allocate it to each assigned worker only while on duty.
export function attachPeriods(days, manual, periods, owners, now = Date.now(), plcObservedAt = null) {
  const linked = new Map(manual.filter(m => m.plc_id).map(m => [m.plc_id, m]));
  const byId = new Map(periods.map(r => [r.id,r]));
  const roster = byName(periods, r=>r.people);
  const others = byName(manual.filter(s => !byId.has(s.plc_id)), s =>
    owners.get(s.plc_id || 'manual:'+s.id)?.payload.names || [s.worker_name]);
  for (const day of days) {
    const frame = plcWindow(day);
    const begin = sec(frame.from), limit = Math.min(sec(frame.until),now);
    const slices = [];
    const emit = (stop, r) => {
      const automatic = !!r;
      const start = sec(r?.start_at || stop.start_at);
      const end = r ? r.end_at : stop.end_at;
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
        day.events.push({ id:'manual:'+stop.id,kind:'downtime', title:'비가동/부수작업 · '+stop.title,
          at:span.start_at,endAt:to,equipment,summary:shared ? '공동 담당' : stop.memo || '',
          ...(shared ? {shared:true} : {downtime:{...downtime,automatic,end:automatic && !downtime.end ? to : downtime.end}}) });
      } else {
        const title = !r.code || r.code === 'UNASSIGNED' ? '코드 미지정' : r.title || r.code;
        day.events.push({id:'plc:'+r.id,kind:'plc',title:'비가동/부수작업 · '+title,at:span.start_at,endAt:to,
          equipment,summary:'PLC 자동 기록',plc:{id:r.id,date:day.date,equipment,start:span.start_at,end:to,
            code:r.code || 'UNASSIGNED',title,automatic:true,pending:false}});
      }
    };
    const manualDay=(others.get(day.name)||[]).filter(s=>s.work_date===day.date);
    for (const m of manualDay) emit(m);
    for (const r of roster.get(day.name)||[]) {
      if (r.from >= limit || r.to <= begin) continue;
      if (manualDay.some(m=>m.equipment_code===r.equipment_code && sec(m.start_at)<=Math.max(begin,r.from) &&
        (m.end_at ? sec(m.end_at):now)>=Math.min(limit,r.to))) continue;
      emit(linked.get(r.id),r);
    }
    day.downtimeMinutes = confirmedMinutes(slices);
    const span = day.minutes > 0 ? day.minutes : day.clockIn && !day.clockOut && limit > begin ? Math.round((limit-begin)/minute) : 0;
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
