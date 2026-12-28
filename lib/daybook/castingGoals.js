import { DaybookError } from './stops.js';

const tons = [150, 250, 350, 650, 800];
const valid = n => Number.isInteger(n) && n > 0 && n <= 2147483647;

function sorted(rows) {
  if (!Array.isArray(rows) || rows.length !== tons.length) return null;
  const list = [...rows].sort((a,b) => a?.tonnage - b?.tonnage);
  if (list.some((r,i) => r?.tonnage !== tons[i] || !valid(r.goal))) return null;
  return list;
}

function settings(rows) {
  const list = sorted(rows);
  const version = list?.[0]?.version;
  if (!valid(version) || list.some(r => r.version !== version))
    throw new DaybookError(503, '주조 기준 샷 5개 항목을 모두 확인할 수 없습니다.');
  return {version, updatedAt:list[0].updated_at, goals:list.map(({tonnage,goal}) => ({tonnage,goal}))};
}

export async function readGoals({db,companyId}) {
  const {data,error} = await db.from('casting_goals').select('tonnage,goal,version,updated_at')
    .eq('company_id',companyId);
  if (error) throw new DaybookError(503, '주조 기준 샷 불러오기 실패');
  return settings(data);
}

export async function saveGoals({db,companyId}, body) {
  const list = sorted(body?.goals);
  if (!list || !valid(body?.version)) throw new DaybookError(400, '톤수와 기준 샷을 확인해 주세요. 1 이상의 정수만 입력할 수 있습니다.');
  const {data,error} = await db.rpc('set_casting_goals', {
    p_company_id:companyId, p_version:body.version,
    p_goals:list.map(({tonnage,goal}) => ({tonnage,goal})),
  });
  if (error?.message?.includes('CASTING_GOALS_STALE'))
    throw new DaybookError(409, '기준 샷이 이미 변경되었습니다. 새로고침 후 확인해 주세요.');
  if (error) throw new DaybookError(503, '저장 결과를 확인할 수 없습니다. 새로고침 후 확인해 주세요.');
  return settings(data);
}

const hour = 3600000;
const rows = value => Array.isArray(value) ? value : [];
const stamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
const sortCode = (a,b) => a.equipment.localeCompare(b.equipment,'ko',{numeric:true});
const machineInfo = ({equipment,name}) => ({equipment,name:typeof name==='string' ? name : ''});

// Production dates turn over at 08:00 KST. Neither an absent shift nor a rejected
// partial counter interval is evidence of zero production.
export function counterStatus(data, now = Date.now()) {
  const all = rows(data?.casting).filter(m=>typeof m?.equipment==='string' && m.equipment);
  if (!all.length) return null;
  const linked = all.filter(m=>m.plc===true).map(machineInfo).sort(sortCode);
  const workTime = new Date(now + hour);
  const date = workTime.toISOString().slice(0,10);
  const shift = workTime.getUTCHours()<12 ? 'day' : 'night';
  const current = date+' '+shift;
  const first = new Date(now + hour - 34*24*hour).toISOString().slice(0,10);
  const updatedAt = stamp(data.options_at);
  const observedAt = stamp(data.observed_at);
  const stale = [observedAt,updatedAt].some(t=>t && now-Date.parse(t)>hour);
  const counts = new Map(), runs = new Set(), incomplete = new Set();
  const key = r => r.date+' '+r.shift+' '+r.equipment;
  for (const r of rows(data.shots)) {
    if (!r?.equipment) continue;
    const k = key(r);
    counts.set(k,!counts.has(k) && Number.isSafeInteger(r.count) && r.count>=0 ? r.count : null);
  }
  // Workers in MES periods come from actual runs, never the production plan.
  // Only a presence flag is needed here. No personnel data goes to the browser.
  for (const r of rows(data.periods)) {
    if (!r?.equipment) continue;
    if (rows(r.workers).some(w=>typeof w==='string' && w.trim())) runs.add(key(r));
    if (r.count===null) incomplete.add(key(r));
  }
  const read = k => incomplete.has(k) ? null : counts.get(k) ?? null;
  const start = Date.parse(date+(shift==='day'?'T08':'T20')+':00:00+09:00');
  const gap = rows(data.gaps).some(g=>Date.parse(g?.start)<now && Date.parse(g?.end)>start);
  const connected = linked.map(m=>{
    const k = current+' '+m.equipment;
    const count = read(k);
    const state = count===null ? (gap || incomplete.has(k) ? 'gap' : 'missing')
      : stale ? 'stale' : !observedAt || !updatedAt ? 'unknown' : count===0 ? 'zero' : 'active';
    return {...m,count,state};
  });

  // Compare complete, unambiguous shifts in both directions. A one-sided PLC
  // reading by itself is normal when just one press is running.
  const pair = ['DC4','DC5'];
  const mismatches = [];
  let compared = 0;
  if (pair.every(code=>linked.some(m=>m.equipment===code))) {
    for (const r of rows(data.shots)) {
      if (r?.equipment!=='DC4' || !/^\d{4}-\d\d-\d\d$/.test(r.date) || !['day','night'].includes(r.shift)) continue;
      const slot = r.date+' '+r.shift;
      if (r.date<first || slot>=current) continue;
      const keys = pair.map(code=>slot+' '+code);
      const values = keys.map(read);
      if (values.includes(null)) continue;
      const work = keys.map(k=>runs.has(k));
      if (work[0]===work[1]) continue;
      compared++;
      const i = work.indexOf(true);
      if (values[i]===0 && values[1-i]>0)
        mismatches.push({date:r.date,shift:r.shift,work:pair[i],signal:pair[1-i],count:values[1-i]});
    }
  }
  mismatches.sort((a,b)=>b.date.localeCompare(a.date) || b.shift.localeCompare(a.shift));
  return {machines:all.filter(m=>m.plc===false).map(machineInfo).sort(sortCode),
    updatedAt, total:all.length, unknown:all.filter(m=>typeof m.plc!=='boolean').length,
    connected, date, shift, observedAt, stale, compared, mismatches};
}

export async function readCounterStatus({db,companyId}) {
  const {data,error} = await db.from('daybook_mes_sync')
    .select('casting:options->casting->machines,shots:options->casting->shots,periods:options->casting->periods,'+
      'observed_at:options->>plcObservedAt,gaps:options->plcGaps,options_at')
    .eq('company_id',companyId).maybeSingle();
  return error ? null : counterStatus(data);
}
