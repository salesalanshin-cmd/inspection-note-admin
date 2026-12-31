// A period is a disjoint MES shot count for one shift, machine, mold and crew.
// Never use produced pieces, a cavity count, or a machine's rated tonnage.
const normalized = value => String(value ?? '').trim().toUpperCase();
const key = (...v) => JSON.stringify(v);
const add = (map,k,v) => {
  if (!map.has(k)) map.set(k,[]);
  map.get(k).push(v);
};
const validCount = n => Number.isSafeInteger(n) && n >= 0;

export function castingIndex(casting, goals, resolve, equipment, evidenceReady = true) {
  const stations = new Map(), assignments = new Map(), machines = new Map();
  for (const r of equipment || []) {
    const code = normalized(r.external_code);
    if (code) machines.set(code, {name:r.name});
  }
  for (const m of Array.isArray(casting?.machines) ? casting.machines : []) {
    const code = normalized(m.equipment);
    if (code) machines.set(code, {name:m.name || machines.get(code)?.name,plc:m.plc});
  }
  for (const r of Array.isArray(casting?.periods) ? casting.periods : []) {
    const code = normalized(r.equipment);
    if (!code || !r.date || !['day','night'].includes(r.shift)) continue;
    const workers = Array.isArray(r.workers) ? r.workers.filter(Boolean) : [];
    const people = new Set(workers.map(resolve).filter(Boolean));
    const period = {...r, equipment:code, assigned:workers.length>0, people};
    add(stations,key(r.date,r.shift,code),period);
    for (const worker of people) add(assignments,key(worker,r.date),period);
  }
  // MES publishes only unambiguous active mold cards for each connected press and exact part.
  const tools = new Map();
  if (evidenceReady && Array.isArray(casting?.toolGoals)) for (const card of casting.toolGoals) {
    const code = normalized(card?.equipment), item = normalized(card?.item);
    if (machines.get(code)?.plc !== true || !item) continue;
    const id = key(code,item), t = card.tonnage;
    tools.set(id, Number.isSafeInteger(t) && t>0 && (!tools.has(id) || tools.get(id)===t) ? t : null);
  }
  return {stations,assignments,machines,tools,claims:new Map(),goals:new Map((goals || []).map(r=>[r.tonnage,r.goal]))};
}

export function workerPeriods(index, worker, date) {
  return index?.assignments.get(key(worker,date)) || [];
}

const reasons = {
  machine:'호기 미확인', counter:'샷 신호 미확인', tonnage:'금형 톤수 미확인',
  goal:'기준 샷 미등록', assignment:'담당 구간 미확인', unavailable:'MES 샷 조회 미완료',
};

// Live R14 reports credit each operator with the shift total once per machine.
// Legacy reports retain their original, per-job attribution.
export function castingEvidence(day, records, index) {
  const codes = new Set();
  const observations = new Map();
  const live=index.notePriority;
  const startAt=Date.parse(day.date+(day.shift==='night'?'T20:00:00+09:00':'T08:00:00+09:00'));
  for (const r of records) {
    if (live && (!['production_condition','equipment_check'].includes(r.kind) ||
      !(Date.parse(r.at)>=startAt && Date.parse(r.at)<startAt+43200000))) continue;
    if (!r.equipment || !['production_condition','equipment_check','line','production'].includes(r.kind)) continue;
    if (r.fact?.process && r.fact.process!=='주조') continue;
    const code = normalized(r.equipment);
    if (index.machines.has(code) || index.stations.has(key(day.date,day.shift,code))) {
      codes.add(code);
      if (index.tools.size && (r.inspectionItem || r.fact?.item)) add(observations,code,r);
    }
  }
  if (live && !codes.size) for (const r of workerPeriods(index,day.name,day.date)) {
    if (r.shift===day.shift) codes.add(r.equipment);
  }
  if (['day','night'].includes(day.shift)) for (const equipment of codes) {
    const id = live ? key(day.date,day.shift,equipment,day.name) : key(day.date,day.shift,equipment);
    if (index.claims.has(id)) {index.claims.set(id,null);continue;}
    const start = Date.parse(day.date + (day.shift==='night' ? 'T20:00:00+09:00':'T08:00:00+09:00'));
    const from = live?start:Math.max(start,Date.parse(day.clockIn) || start);
    const to = live?start+43200000:Math.min(start+43200000,Date.parse(day.clockOut) || Infinity);
    if (to<=from) continue;
    const claim = {equipment,worker:day.name,from,to};
    if (live) claim.fullShift=true;
    const seen = (observations.get(equipment) || []).filter(r=>{
      const at = Date.parse(r.at);
      return r.kind==='line' || (at>=start && at<start+43200000);
    });
    const items = new Set(seen.map(r=>normalized(r.inspectionItem || r.fact?.item)).filter(Boolean));
    if (items.size===1 && seen.some(r=>r.complete && normalized(r.inspectionItem))) {
      claim.tool = index.tools.get(key(equipment,[...items][0]));
      if (claim.tool) claim.item = [...items][0];
    }
    index.claims.set(id,claim);
  }
  return [...codes];
}

function shotOutput(day, row, evidence, index, catalogFailed) {
  const mapped = workerPeriods(index,day.name,day.date).filter(r=>r.shift===day.shift);
  const codes = new Set(index.notePriority && evidence.length ? evidence : [...mapped.map(r=>r.equipment),...evidence]);
  // A directory default alone is not evidence of the machine operated on this date.
  day.equipment = [...new Set([...day.equipment,...codes])];
  row.value = row.plcShots = null;
  row.segments = [];
  row.incomplete = !!catalogFailed;
  let reason = catalogFailed ? 'unavailable' : !codes.size ? 'machine' :
    !['day','night'].includes(day.shift) ? 'assignment' : null;
  const segments = new Map();
  if (!reason) for (const code of codes) {
    const machine = index.machines.get(code);
    const station = index.stations.get(key(day.date,day.shift,code)) || [];
    if (machine?.plc === false || !station.length) {
      reason = 'counter';
      continue;
    }
    // A named MES crew takes precedence over inference from a photo. Only
    // entirely unassigned periods can be resolved from the worker's own record.
    const direct = station.filter(r=>r.people.has(day.name));
    const claim = index.claims.get(index.notePriority?key(day.date,day.shift,code,day.name):key(day.date,day.shift,code));
    // Short finished LOTs may cover only seconds of an otherwise anonymous shift.
    // Include the gaps exactly once only for the same sole operator and consistent tool.
    const verified = claim?.worker===day.name && claim.tool && station.every(r=>
      (index.notePriority || !r.assigned || (r.people.size===1 && r.people.has(day.name) && r.workers.length===1)) &&
      !r.toolConflict && (!normalized(r.item) || normalized(r.item)===claim.item) &&
      (r.tonnage!=null ? Number(r.tonnage)===claim.tool : r.allowToolLookup===true && !r.mold));
    const selected = verified || index.notePriority ? station : direct.length ? direct : claim?.worker===day.name ? station.filter(r=>!r.assigned) : [];
    if (!selected.length) { reason ||= 'assignment'; continue; }
    const name = String(machine?.name || '').match(/([A-Z]|\d+)\s*호기/i)?.[0] || code;
    for (const r of selected) {
      if (!validCount(r.count)) { reason = 'counter'; continue; }
      const tonnage = Number(r.tonnage) > 0 ? Number(r.tonnage) : verified ? claim.tool : null;
      const goal = index.goals.get(tonnage) || null;
      if (!tonnage) reason ||= 'tonnage';
      else if (!goal) reason ||= 'goal';
      const id = key(code,tonnage);
      const segment = segments.get(id) || {equipment:code,equipmentName:name,tonnage,count:0,goal};
      if (verified && r.tonnage==null) segment.tonnageSource = 'inspection';
      else if (!segment.tonnageSource && r.tonnageSource === 'item') segment.tonnageSource = 'item';
      segment.count += r.count;
      segments.set(id,segment);
    }
  }
  row.segments = [...segments.values()];
  if (row.segments.length) row.plcShots = row.segments.reduce((n,r)=>n+r.count,0);
  if (index.notePriority && row.plcShots===0) {
    reason='counter';
    row.plcShots=null;
    row.segments=[];
  }
  if (reason) {
    row.missingReason = reason;
    row.detail = reasons[reason] + ' · 순위 제외';
    if (row.segments.length && ['counter','assignment'].includes(reason)) {
      row.plcShots = null;
      row.detail += ' · 일부 구간만 확인';
    }
    return;
  }
  // Each shot contributes 1 / shift goal. Summing these contributions is
  // invariant to splitting a run and weights each tonnage by actual shots.
  row.value = 100 * row.segments.reduce((rate,r)=>rate+r.count/r.goal,0);
  row.detail = row.segments.length > 1 ? 'MES 샷 · 구간별 기준 적용' : 'MES 샷 · 금형 이력카드 기준';
  if (row.segments.some(r=>r.tonnageSource==='item')) row.detail += ' · 품목의 등록 금형 톤수 일치';
  if (row.segments.some(r=>r.tonnageSource==='inspection')) row.detail += ' · 점검 품번과 설비별 금형 이력카드 일치';
}

export function applyOutput(day, current, records, index, partial, catalogFailed, evidence) {
  const row = day.metrics[0];
  const casting = day.process === '주조';
  row.unit = row.averageUnit = casting ? '%' : '개';
  row.pieces = current.total;
  if (casting) {
    shotOutput(day,row,evidence,index,catalogFailed);
    if (partial) {
      row.piecesIncomplete = true;
      row.detail += ' · 참고 수량 일부 미확인';
    }
    return;
  }
  if (partial || row.incomplete) {
    row.incomplete = true;
    if (current.total != null) {
      row.value = current.total;
      row.groups = current.groups;
      row.detail = current.detail + ' · 일부 출처 미확인';
    }
  }
  const unverified = records.some(r => r.kind === 'production' && r.timelineOnly && /원장/.test(r.title + r.summary));
  if (unverified && current.total != null) {
    row.missingReason = 'unverified';
    row.detail += ' · 원장 미확인 전표 제외';
  }
  if (current.total == null) {
    const document = records.some(r => r.worklog);
    const scan = records.some(r => r.kind === 'production' || r.kind === 'scan');
    const reason = row.incomplete ? 'unavailable' : unverified ? 'unverified' : document ? 'ocr' : scan ? 'scan' : 'none';
    row.missingReason = reason;
    row.detail = {
      unavailable: '생산 실적 출처 확인 필요',
      unverified: '공정이동표 저장 이력은 있으나 MES 원장 미확인 · 합계 제외',
      ocr: '작업일보 촬영 기록은 있으나 반영된 실적 없음',
      scan: '공정이동표 실적 없음',
      none: '작업일보 미촬영 · 공정이동표 실적 없음',
    }[reason];
    return;
  }
}

const sourceCodes = {
  attendance_daily:'attendance', worklog_rows:'worklog', ocr_results:'worklog',
  production_events:'scan', mobileScans:'scan', mes_lot_master:'scan', lot_activity_events:'scan',
  inspection_photos:'inspection', inspections:'inspection', good_reports:'self', defect_reports:'defect',
  ai_correction_log:'ai', decisions:'review', daybook_downtime:'plc', daybook_plc:'plc',
  holidays:'holidays', equipment:'equipment', photo:'photo', extras:'activity', fives_reports:'activity',
  casting:'shots', casting_goals:'goals', location_move:'warehouse', daybook_logistics_pending:'warehouse',
  lot_moves:'activity', mold_change_log:'activity',
};
const names = {
  attendance:'근태', worklog:'작업일보 실적', scan:'공정이동표 실적', inspection:'검사·점검 기록',
  self:'자주검사', defect:'불량 기록', ai:'AI 판독', review:'관리자 검토 이력', plc:'비가동/부수작업',
  holidays:'MES 휴일', equipment:'MES 설비', shots:'MES 샷', goals:'주조 기준 샷', warehouse:'창고 이동 기록', photo:'사진', activity:'활동 기록', other:'기록 설정',
};

export function reportFailures(result, failed) {
  const codes = new Set(result.warningCodes || []);
  for (const source of new Set(failed)) {
    console.warn('[daybook] read failed', sourceCodes[source] ? source : 'settings');
    codes.add(sourceCodes[source] || 'other');
  }
  result.warningCodes = [...codes];
  const messages = result.warningCodes.map(code => names[code] && names[code] + ' 불러오기 실패').filter(Boolean);
  if (messages.length) result.warnings = [...new Set([...(result.warnings || []), ...messages])];
}
