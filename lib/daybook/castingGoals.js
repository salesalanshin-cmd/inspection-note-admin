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

export async function readCounterStatus({db,companyId}) {
  const {data,error} = await db.from('daybook_mes_sync')
    .select('casting:options->casting->machines,options_at').eq('company_id',companyId).maybeSingle();
  if (error || !Array.isArray(data?.casting) || !data.casting.length) return null;
  const machines = data.casting.filter(r => r.equipment && r.plc === false)
    .map(({equipment,name}) => ({equipment,name})).sort((a,b)=>a.equipment.localeCompare(b.equipment,'ko',{numeric:true}));
  return {machines, updatedAt:data.options_at, total:data.casting.length,
    unknown:data.casting.filter(r => typeof r.plc !== 'boolean').length};
}
