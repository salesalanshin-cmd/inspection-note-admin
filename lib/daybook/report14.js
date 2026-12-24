// Only the reconciled scan / nonduplicate worklog lines enter production.
// MES shot telemetry is a reference for a single machine and shift, never a substitute.
const normalized = value => String(value ?? '').trim().toUpperCase();
const shiftKey = (date, shift, equipment) => [date, shift, normalized(equipment)].join('|');

export function castingIndex(casting) {
  const parts = new Map(), shots = new Map(), families = new Map();
  for (const p of Array.isArray(casting?.parts) ? casting.parts : []) {
    const item = normalized(p.item), cavity = Number(p.cavity);
    if (!item || !Number.isSafeInteger(cavity) || cavity < 1) continue;
    // Multiple valid but conflicting masters cannot be resolved from the item alone.
    const family = normalized(p.family);
    const itemCavity = Number(p.itemCavity);
    const prior = parts.get(item);
    const conflict = parts.has(item) && (!prior || prior.cavity !== cavity || prior.family !== family ||
      (family && prior.itemCavity !== itemCavity));
    parts.set(item, conflict ? null : {cavity, family, itemCavity});
    if (family) {
      if (!families.has(family)) families.set(family, new Set());
      families.get(family).add(item);
    }
  }
  for (const r of Array.isArray(casting?.shots) ? casting.shots : []) {
    if (!r.equipment || !Number.isSafeInteger(r.count) || r.count < 0) continue;
    shots.set(shiftKey(r.date, r.shift, r.equipment), r.count);
  }
  return { parts, shots, families };
}

export function applyOutput(day, current, records, assigned, index, partial, catalogFailed) {
  const row = day.metrics[0];
  const casting = day.process === '주조';
  row.averageUnit = casting ? '샷' : '개';
  row.unit = row.averageUnit;
  row.pieces = current.total;
  if (partial || row.incomplete) {
    row.incomplete = true;
    if (current.total != null) {
      row.value = current.total;
      row.groups = current.groups;
      row.detail = current.detail + ' · 일부 출처 미확인';
    }
  }
  if (casting) {
    const machines = [...new Set(records.filter(r => r.kind === 'production' && r.fact && (!r.fact.process || r.fact.process==='주조') && r.equipment).map(r => r.equipment))];
    const codes = machines.length ? machines : day.equipment.length ? day.equipment : [assigned];
    if (codes.length === 1 && codes[0]) row.plcShots = index.shots.get(shiftKey(day.date, day.shift, codes[0])) ?? null;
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
      none: '작업일보·공정이동표 실적 없음',
    }[reason];
    return;
  }
  if (!casting) return;
  if (catalogFailed) {
    row.incomplete = true;
    row.unit = '개';
    row.detail += ' · 캐비티 조회 미완료';
    return;
  }
  // MES supplies total family cavity for both LH and RH. Sum pieces by divisor
  // before dividing, so partial pairs are never rounded separately.
  const groups = new Map();
  const station = f => normalized(f.equipment || (day.equipment.length === 1 ? day.equipment[0] : ''));
  const seen = new Set(current.facts.map(f => JSON.stringify([station(f), normalized(f.item)])));
  for (const f of current.facts) {
    const part = index.parts.get(normalized(f.item));
    let cavity = part?.cavity;
    if (part?.family) {
      // A family configured on the master is not evidence of paired production.
      // When only one side was recorded use its ITEM cavity, never invent its mate.
      const family = index.families.get(part.family);
      const paired = family.size > 1 && [...family].every(item => seen.has(JSON.stringify([station(f),item])));
      if (!paired) {
        if (!row.singleFamilySide) row.detail += ' · 패밀리 단일 품번 실적은 품목 캐비티 적용';
        row.singleFamilySide = true;
        cavity = Number.isSafeInteger(part.itemCavity) && part.itemCavity > 0 ? part.itemCavity : null;
      }
    }
    if (!cavity) {
      row.missingCavity = true;
      row.unit = '개';
      row.detail = '캐비티 미등록 · ' + row.detail;
      return;
    }
    groups.set(cavity, (groups.get(cavity) || 0) + f.total);
  }
  row.cavities = [...groups.keys()].sort((a,b) => a-b);
  row.cavity = groups.size === 1 ? row.cavities[0] : null;
  row.value = Array.from(groups, ([cavity, pieces]) => pieces / cavity).reduce((a,b) => a+b, 0);
}

const sourceCodes = {
  attendance_daily:'attendance', worklog_rows:'worklog', ocr_results:'worklog',
  production_events:'scan', mobileScans:'scan', mes_lot_master:'scan', lot_activity_events:'scan',
  inspection_photos:'inspection', inspections:'inspection', good_reports:'self', defect_reports:'defect',
  ai_correction_log:'ai', decisions:'review', daybook_downtime:'plc', daybook_plc:'plc',
  holidays:'holidays', equipment:'equipment', photo:'photo', extras:'activity', fives_reports:'activity',
  lot_moves:'activity', mold_change_log:'activity',
};
const names = {
  attendance:'근태', worklog:'작업일보 실적', scan:'공정이동표 실적', inspection:'검사·점검 기록',
  self:'자주검사', defect:'불량 기록', ai:'AI 판독', review:'관리자 검토 이력', plc:'비가동/부수작업',
  holidays:'MES 휴일', equipment:'MES 설비·캐비티', photo:'사진', activity:'활동 기록', other:'기록 설정',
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
