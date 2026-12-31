import { formatKstHm, rowHours, kstNoon } from '../attendance/card.js';
import { indexAttendanceByWorker, resolveRecordShift } from '../attendance/resolveRecordShift.js';
import { buildDailyPerformance, getShiftStageWindow, getWorkDateForRecord, clockShiftInfo, resolveWorkerShiftInfo, inspectionWorkDate, photoStageAt } from '../analytics.js';
import { SHIFT_STAGES } from '../constants.js';
import { addIsoDays, inclusiveDays, isTestWorkerName } from '../inspectionStats.js';
import { collectRecords, workerIndex } from './engineRecords.js';
import { productionOutput } from './output.js';
import { reportMetrics, inspectionMetrics } from './metrics.js';
import { applyOutput, castingIndex, castingEvidence, reportFailures, workerPeriods } from './report14.js';
import { median, monthRanker } from './rankings.js';
import { attachLogistics } from './logistics.js';

const definition = [
  ['production', '개'], ['defects', '%'], ['self', '/3'], ['activity', '건'], ['ai', '%'], ['checks', '/2'],
];
const join = (...values) => values.filter(Boolean).join(' · ');
const rounded = n => Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
const percent = (n, total) => total > 0 ? n * 100 / total : null;
const byTime = (a, b) => Date.parse(a.at) - Date.parse(b.at);
const previousStart = start => addIsoDays(start, -1).slice(0, 7) + '-01';

export function historyStart(start, view, r1 = false) {
  const history = addIsoDays(start, -28);
  const first = start.slice(0, 7) + '-01';
  if (view === 'month' && previousStart(start) < history) return previousStart(start);
  return r1 && first < history ? first : history;
}

function average(values) {
  const numbers = values.filter(Number.isFinite);
  return rounded(numbers.reduce((sum, n) => sum + n, 0) / numbers.length);
}

// Worklog qty_kind=work already includes defects. Never use the number of
// marks on a photograph as a defective piece count.
function output(records, fallback) {
  const facts = records.map(r => r.fact).filter(Boolean);
  const direct = facts.filter(f => f.source === 'app');
  const totals = new Map();
  const items = new Set();
  let total = 0;
  let bad = 0;
  let known = true;
  let uploader = false;
  let matched = false;
  for (const fact of facts) {
    const process = fact.process || fallback;
    if (fact.source === 'ocr' && direct.some(other =>
      (other.process || fallback) === process && other.total === fact.total &&
      ((fact.lot && other.lot === fact.lot) ||
       (!fact.lot && !other.lot && fact.item && fact.item === other.item)))) {
      matched = true;
      continue;
    }
    totals.set(process, (totals.get(process) || 0) + fact.total);
    total += fact.total;
    uploader ||= fact.fallback;
    if (fact.defect == null || !Number.isFinite(+fact.defect)) known = false;
    else bad += +fact.defect;
    items.add(fact.item.toUpperCase());
  }
  const process = [...totals.keys()].sort().join('/') || fallback;
  return {
    process, items: items.has('') ? '' : [...items].sort().join('/'),
    total: totals.size ? total : null, bad: totals.size && known ? bad : null,
    detail: totals.size ? join(...Array.from(totals, ([name, count]) => name + ' ' + count + '개'),
      uploader && '업로더 기준 포함', matched && '중복 제외') : '확인된 실적 없음',
  };
}

function stageCount(photos, date, shift) {
  if (shift !== 'day' && shift !== 'night') return 0;
  const times = photos.map(r => Date.parse(r.at));
  return SHIFT_STAGES.filter(stage => {
    const { start, end } = getShiftStageWindow(kstNoon(date), shift, stage);
    return times.some(t => t >= +start && t <= +end);
  }).length;
}

function timeline({ records, worker, date, shift, clockIn, clockOut, estimated, summary: dayInfo }, extras) {
  const events = [];
  const name = worker.worker_name;
  const addClock = (kind, title, at) => {
    if (at) events.push({ id: kind + ':' + date, kind, title, at, summary: estimated ? '근태 추정' : '확인된 근태' });
  };
  addClock('in', '출근', clockIn);
  for (const r of records) {
    // Downtime is enriched by the route, OCR lines describe the single parent document.
    if (r.kind === 'downtime' || r.kind === 'line') continue;
    const { id, kind, title, at, summary, equipment, image, bucket } = r;
    let stage = '';
    if (['self', 'defect', 'production_condition'].includes(kind)) {
      const photoShift = kind === 'production_condition' ? shift : dayInfo.inspectionShift;
      if (photoShift === 'day' || photoShift === 'night') {
        stage = photoStageAt(kstNoon(date), photoShift, Date.parse(at));
      }
    }
    events.push({ id, kind, title: stage ? title + ' · ' + stage : title, at,
      summary, equipment, image, bucket, ...(r.warehouse && {warehouse:r.warehouse}), ai: r.review?.label });
  }
  for (const extra of extras) {
    if (extra.worker !== name || extra.date !== date || !Number.isFinite(Date.parse(extra.at))) continue;
    const { id, kind, title, at, endAt, summary, equipment, image, bucket } = extra;
    events.push({ id, kind, title, at, endAt, summary, equipment, image, bucket });
  }
  addClock('out', '퇴근', clockOut);
  return events.sort(byTime);
}

function shiftInfo({worker,date,attendance,records}, index) {
  const assigned = [...new Set(workerPeriods(index,worker.worker_name,date).map(r=>r.shift))];
  const shift = ['day','night'].includes(attendance?.shift) ? attendance.shift :
    assigned.length===1 ? assigned[0] : attendance?.shift || clockShiftInfo(worker.worker_name,[worker],
      records.filter(r=>r.kind!=='line').map(r=>({created_at:r.at})),kstNoon(date)).shift;
  return {shift,mesCasting:assigned.includes(shift)};
}

function daySummary(entry, equipment, unavailable, options, decisions) {
  const { worker, date, attendance, records } = entry;
  const photos = records.filter(r => r.kind === 'self' || r.kind === 'defect');
  const defects = photos.filter(r => r.kind === 'defect');
  const conditions = records.filter(r => r.kind === 'production_condition');
  const activity = records.filter(r => r.kind !== 'line').sort(byTime);
  const { shift, mesCasting } = entry.shiftInfo || shiftInfo(entry);
  const clockIn = attendance?.estimated_clock_in || null;
  const clockOut = attendance?.estimated_clock_out || null;
  const hours = rowHours(attendance);
  const hasWork = !!(records.length || mesCasting || clockIn || clockOut || attendance?.judgment === 'present');
  const fallback = mesCasting ? '주조' : conditions[0]?.process || worker.process || '미분류';
  const current = options.r1 ? productionOutput(records, fallback, decisions, options.r14 ? worker.process || '' : null, mesCasting) : output(records, fallback);
  const { shift: inspectionShift } = resolveWorkerShiftInfo(worker.worker_name, [worker],
    photos.map(r => ({ created_at: r.at })), kstNoon(date), entry.attendanceRows);
  const self = stageCount(photos, date, inspectionShift);
  const condition = stageCount(conditions, date, shift);
  const machines = [...new Set(activity.map(r => r.equipment).filter(Boolean))];
  const assigned = equipment.get(worker.default_equipment_id)?.external_code;
  const casting = current.process === '주조';
  const check = activity.find(r => r.kind === 'equipment_check' && r.complete &&
    (!casting || !assigned || r.equipment === assigned));
  const fives = activity.find(r => r.kind === 'fives');
  const reviews = photos.map(r => r.review?.status).filter(Boolean);
  const count = label => reviews.filter(s => s === label).length;
  const bad = current.bad == null ? '수량 미확인' : current.bad + '개';
  const values = [
    current.total, current.bad == null ? null : percent(current.bad, current.total), self, activity.length,
    percent(count('match'), reviews.length), Number(!!check) + Number(!!fives),
  ];
  const details = [
    current.detail,
    join('불량 기록 ' + defects.length + '건', bad, casting && '주조 참고용'),
    join('자주검사 ' + photos.length + '장', '생산조건 ' + condition + '/3 (' + conditions.length + '장)'),
    '출퇴근 제외',
    reviews.length ? join('일치 ' + count('match') + '/' + reviews.length, '과검출 ' + count('over'),
      '미검출 ' + count('miss'), count('code') && '코드 차이 ' + count('code')) : 'AI 재판독 없음',
    join('점검 ' + (check ? join(check.equipment, formatKstHm(check.at)) : '미실시'),
      '3정5S ' + (fives ? formatKstHm(fives.at) : '미실시')),
  ];
  const metrics = options.r1 ? inspectionMetrics({
    current, photos, defects, conditions, check, activity, reviews, self, condition, hasWork, unavailable,
  }) : definition.map(([key, unit], i) => ({
    key, unit, value: hasWork && !unavailable.has(key) ? values[i] : null,
    detail: unavailable.has(key) ? '조회 불완전' : hasWork ? details[i] : '기록 없음',
  }));
  const machine = machines.length === 1 ? equipment.get(machines[0]) : machines.length ? null : equipment.get(worker.default_equipment_id);
  const tonnage = machine?.name?.match(/(\d+)\s*톤/)?.[1] || '';
  const day = {
    date, name: worker.worker_name, displayName: worker.display_name || worker.worker_name,
    process: current.process, shift, clockIn, clockOut, minutes: hours == null ? null : Math.round(hours * 60),
    estimated: !!(clockIn || clockOut) && !attendance?.reviewed,
    equipment: machines, downtimeMinutes: 0, metrics,
    dots: { self: metrics[2].value === 3, equipment: !!check, fives: !!fives },
  };
  if (options.r14) {
    const evidence = entry.evidence || [];
    const output = (subject, summary) => applyOutput(subject, summary, records,
      options.castingIndex, unavailable.has('production'), options.catalogFailed,evidence);
    output(day, current);
    if (current.outputs) {
      const production = day.metrics[0];
      production.primaryProcess = day.process;
      production.processOutputs = current.outputs.map(part => {
        const row = { process:part.process, value:part.total, detail:part.detail };
        output({ ...day, process:part.process, metrics:[row] }, part);
        row.value = rounded(row.value);
        return row;
      });
      production.detail += ' · ' + day.process + ' 기준 비교';
    }
  }
  if (options.r1) {
    day.pendingCount = current.pendingCount;
    if (options.admin || options.canReview) day.reviews = current.reviews;
    day.dots.inspections = metrics[2].value === 3 && (!casting || (condition === 3 && !!check));
    day.dots.activity = metrics[3].value > 0;
    day.dots.fives = metrics[4].value === 1;
  }
  return { day, inspectionShift, hasWork, tonnage, present: attendance?.judgment === 'present', items: current.items, eligible: !worker.excluded && !isTestWorkerName(worker.worker_name) };
}

// Same-day rank is 1 + strictly better results, ties share a percentile.
// Recent distribution uses the preceding 28 calendar days of other workers,
// not repeated copies of the current worker. There is no rank for a solo cohort.
function topPercent(value, group, i, lower) {
  if (value == null) return null;
  let better = 0;
  let size = 1;
  for (const other of group) {
    const n = other.day.metrics[i].value;
    if (n == null) continue;
    size++;
    if (lower ? n < value : n > value) better++;
  }
  return size > 1 ? Math.max(1, Math.round((better + 1) * 100 / size)) : null;
}

function compare(entry, history, today, weekdays) {
  const { day, eligible, hasWork, items, tonnage } = entry;
  const sameProcess = other => day.process !== '미분류' && other.day.process === day.process;
  const peers = rows => rows.filter(other => other.day.name !== day.name && other.eligible);
  const cohorts = rows => {
    const all = eligible && hasWork ? peers(rows) : [];
    const process = all.filter(sameProcess);
    const part = items ? process.filter(other => other.items === items) : [];
    const comparable = part.length || !tonnage ? part : process.filter(other => other.tonnage === tonnage);
    return [comparable, process, process, all, all, process];
  };
  const daily = cohorts(today);
  const recent = cohorts(history);
  const usual = weekdays.filter(other => other && sameProcess(other));
  return day.metrics.map((metric, i) => {
    const lower = metric.key === 'defects' && day.process === '주조';
    return {
      ...metric, value: rounded(metric.value), median: median(usual.map(other => other.day.metrics[i].value)),
      percent: topPercent(metric.value, daily[i], i, lower),
      recentPercent: topPercent(metric.value, recent[i], i, lower),
    };
  });
}

function monthly(days, previous, schema, r14) {
  return schema.map(([key, unit], i) => {
    const production = r14 && key === 'production';
    if (production && days.some(d=>d.metrics[i].averageUnit === '%' && d.metrics[i].value != null)) unit = '%';
    else if (production && days.every(d=>d.metrics[i].averageUnit === '%')) unit = '%';
    const read = day => {
      const m = day.metrics[i];
      return production && (m.incomplete || m.unit !== unit || day.process.includes('/')) ? null : m.value;
    };
    const values = days.map(read);
    return { key, unit, average: average(values), previous: average(previous.map(read)), values };
  });
}

const affected = {
  attendance_daily: definition.map(([key]) => key),
  worklog_rows: ['production', 'defects'],
  production_events: ['activity', 'production', 'defects'],
  mobileScans: ['activity', 'production', 'defects'],
  decisions: ['production', 'defects'],
  mes_lot_master: ['production', 'defects'],
  inspections: ['activity', 'self'],
  holidays: [],
  lot_activity_events: ['activity', 'production', 'defects'],
  good_reports: ['activity', 'self', 'ai'],
  defect_reports: ['activity', 'self', 'ai', 'defects'],
  fives_reports: ['activity', 'checks'],
  inspection_photos: ['activity', 'checks', 'self'],
  ai_correction_log: ['ai'],
};

// Daily performance and inspection cards share the same photo and attendance rules.
function dailyPerformanceFor(data, worker, failed, attendance) {
  const tables = ['defect_reports', 'good_reports', 'fives_reports', 'ocr_results'];
  if (!worker || worker.excluded || tables.some(table => failed.includes(table))) return () => null;
  const reports = tables.map(table => (data[table] || []).filter(r =>
    r.worker_name === worker.worker_name && !r.is_deleted));
  return date => {
    const [row] = buildDailyPerformance(...reports, [worker], kstNoon(date), undefined, attendance);
    if (!row) return null;
    const { frequentCheck, fives, documents, defectCount, overallStatus } = row;
    return { frequentCheck, fives, documents, defectCount, overallStatus };
  };
}

export function buildDays(data, options, failed = []) {
  const { start, end, name, view, r1, holidays, admin, decisions = [] } = options;
  const r14 = r1 && options.r14;
  let { extras = [] } = options;
  if (inclusiveDays(start, end) < 1 || inclusiveDays(start, end) > 31 || (!name && view !== 'range')) {
    throw new Error('조회 기간과 작업자를 확인해 주세요.');
  }
  const { workers, resolve } = workerIndex(data.worker_directory);
  const evidenceReady = !failed.some(s=>['attendance_daily','inspection_photos','worklog_rows','mobileScans','decisions'].includes(s));
  if (r14) options = { ...options, castingIndex: castingIndex(options.casting,options.goals,resolve,data.equipment,evidenceReady) };
  const attendance = indexAttendanceByWorker(data.attendance_daily || []);
  const performance = name && view !== 'month' ? dailyPerformanceFor(data, workers.get(name), failed, attendance) : null;
  const equipment = new Map();
  for (const r of data.equipment) {
    equipment.set(r.id, r);
    if (r.external_code) equipment.set(r.external_code, r);
  }
  const targets = name ? [name].filter(n => workers.has(n)) : [...workers.keys()];
  const first = historyStart(start, view, r1);
  const key = (n, date) => date + '/' + n;
  const bySubject = new Map();
  if (r1) for (const decision of decisions) {
    const k = key(decision.worker_name, decision.work_date);
    if (!bySubject.has(k)) bySubject.set(k, []);
    bySubject.get(k).push(decision);
  }
  // R1 includes app activity in all reports. Legacy clients display mirrors
  // only in the timeline, without counting them in scores.
  if (!r1 && view === 'day') extras = extras.map(event => {
    if (event.date || event.worker !== name || !Number.isFinite(Date.parse(event.at))) return event;
    const shift = resolveRecordShift({ timestamp: event.at, workerName: name, attendanceRows: attendance.get(name) });
    return { ...event, date: shift.source === 'attendance' ? shift.workDate : getWorkDateForRecord(event.at) };
  });
  const calendar = new Map();
  function ensure(n, date) {
    const k = key(n, date);
    if (!calendar.has(k)) calendar.set(k, { date, worker: workers.get(n), records: [], attendanceRows: attendance.get(n) });
    return calendar.get(k);
  }
  for (const r of data.attendance_daily || []) {
    if (workers.has(r.worker_name) && r.work_date >= first && r.work_date <= end) {
      ensure(r.worker_name, r.work_date).attendance = r;
    }
  }
  if (r14) options.castingIndex.notePriority=!!options.notePriority;
  if (r14) for (const periods of options.castingIndex.assignments.values()) {
    const {date,people} = periods[0];
    if (date >= first && date <= end) for (const n of people) if (workers.has(n)) ensure(n,date);
  }
  const seen = new Set();
  collectRecords(data, resolve, record => {
    const n = record.worker;
    if (!workers.has(n) || seen.has(record.id)) return;
    let date = record.date;
    if (record.kind === 'self' || record.kind === 'defect') {
      date = inspectionWorkDate({ worker_name: n, created_at: record.at }, attendance.get(n));
    }
    if (!date) {
      if (!Number.isFinite(Date.parse(record.at))) return;
      const resolved = resolveRecordShift({ timestamp: record.at, workerName: n, attendanceRows: attendance.get(n) });
      date = resolved.source === 'attendance' ? resolved.workDate : getWorkDateForRecord(record.at);
    }
    if (date < first || date > end) return;
    seen.add(record.id);
    ensure(n, date).records.push(record);
  }, options);
  if (r1) extras = [];
  const dates = Array.from({ length: inclusiveDays(start, end) }, (_, i) => addIsoDays(start, i));
  for (const date of dates) for (const n of targets) ensure(n, date);

  const unavailable = new Set(failed.flatMap(table => {
    if (r14 && table === 'attendance_daily') return [];
    if (r14 && ['daybook_plc','equipment','settings','casting','casting_goals','daybook_logistics_pending'].includes(table)) return [];
    if (r14 && table === 'inspections') return ['activity'];
    return affected[table] || ['activity'];
  }));
  if (r14) {
    for (const entry of calendar.values()) {
      const {worker,date,attendance,records} = entry;
      entry.shiftInfo = shiftInfo(entry,options.castingIndex);
      if (worker.excluded || isTestWorkerName(worker.worker_name) || (!records.length && !(options.notePriority && entry.shiftInfo.mesCasting))) continue;
      if (worker.process!=='주조' && !entry.shiftInfo.mesCasting &&
          !records.some(r=>r.process==='주조' || r.fact?.process==='주조')) continue;
      entry.evidence = castingEvidence({date,name:worker.worker_name,shift:entry.shiftInfo.shift,
        clockIn:attendance?.estimated_clock_in,clockOut:attendance?.estimated_clock_out},records,options.castingIndex);
    }
    if (evidenceReady)
      options.onCastingEvidence?.([...options.castingIndex.claims.values()].filter(Boolean));
  }
  const byDate = new Map();
  const previous = [];
  for (const entry of calendar.values()) {
    const summary = daySummary(entry, equipment, unavailable, options,
      bySubject.get(key(entry.worker.worker_name, entry.date)));
    entry.summary = summary;
    if (!summary.hasWork) continue;
    if (!byDate.has(entry.date)) byDate.set(entry.date, []);
    byDate.get(entry.date).push(summary);
    if (entry.date < start && entry.worker.worker_name === name) previous.push(summary.day);
  }
  const days = [];
  const rankings = r1 && monthRanker(byDate, start, failed.includes('attendance_daily') ? null : holidays, admin, r14);
  for (const date of dates) {
    const rank = r1 && rankings(date);
    const prior = Array.from({ length: 28 }, (_, i) => addIsoDays(date, -i - 1));
    const history = !r1 && prior.flatMap(d => byDate.get(d) || []);
    const weekdays = prior.filter((_, i) => (i + 1) % 7 === 0);
    for (const n of targets) {
      const entry = calendar.get(key(n, date));
      const day = { ...entry.summary.day };
      if (performance) day.dailyPerformance = performance(date);
      const usual = weekdays.map(d => calendar.get(key(n, d))?.summary);
      day.metrics = r1 ? rank(entry.summary, usual) : compare(entry.summary, history, byDate.get(date) || [], usual);
      if (view === 'day') day.events = timeline({ ...entry, ...day }, extras);
      days.push(day);
    }
  }
  const result = { days };
  if (r14 && options.r18) {
    attachLogistics(days,options,data.location_move,failed,resolve,(workerName,timestamp)=>{
      const shift=resolveRecordShift({timestamp,workerName,attendanceRows:attendance.get(workerName)});
      return shift.source==='attendance' ? shift.workDate : getWorkDateForRecord(timestamp);
    });
  }
  if (view === 'month') result.monthly = monthly(days, previous, r1 ? reportMetrics : definition, r14);
  if (r14) { result.castingVersion = 1; reportFailures(result, failed); }
  else if (failed.length) result.warnings = ['일부 기록을 불러오지 못해 관련 지표를 제외했습니다. (' + failed.join(', ') + ')'];
  if (r1 && !holidays) (result.warnings ||= []).push(r14 ? 'MES 휴일 정보가 없어 출근일 평균과 기간 순위는 제외합니다.' : '해당 연도의 MES 휴일 정보를 확인할 수 없어 순위를 표시하지 않습니다.');
  return result;
}
