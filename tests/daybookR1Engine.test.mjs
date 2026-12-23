import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { buildDays, historyStart } from '../lib/daybook/engine.js';
import { loadDays } from '../lib/daybook/sources.js';

const d = '2026-12-21';
const at = (hm, date = d) => date + 'T' + hm + ':00+09:00';
const dateOf = n => '2026-12-' + String(n).padStart(2, '0');
const worker = (worker_name, extra = {}) => ({ worker_name, process: '검사', default_shift: 'day', ...extra });
const attendee = (worker_name, work_date = d, extra = {}) =>
  ({ worker_name, work_date, shift: 'day', judgment: 'present', ...extra });
const line = (id, qty, extra = {}) => ({
  id, is_duplicate: false, sheet_worker: 'A', work_date: d, qty, qty_kind: 'work', defect_qty: 0,
  item_code: 'part', process_code: 'IN', ...extra,
});
const photo = (id, hm, extra = {}) => ({ id, worker_name: 'A', created_at: at(hm), ...extra });
const scan = (id, qtyGood, extra = {}) => ({
  id, worker: 'A', at: at('10:30'), startAt: at('08:10'), lot: 'L1', item: 'PART',
  process: 'IN', qtyGood, qtyDefect: 0, ...extra,
});
const staff = ['A', 'B', 'C', 'D'];
const sample = extra => ({
  worker_directory: staff.map(n => worker(n)), equipment: [], attendance_daily: staff.map(n => attendee(n)), ...extra,
});
const query = { r1: true, holidays: [], name: 'A', view: 'day', start: d, end: d };
const day = (data, options) => buildDays(sample(data), { ...query, ...options }).days[0];

test('R1 지표 순서, 검출 건수·수량·불량코드·검출률, OCR 1행당 총수량, 공동 작업자 전량 인정', () => {
  const rows = [
    line('x', 90, { qty_kind: 'good', sheet_worker: 'A， B, A', defect_qty: 10,
      defect_breakdown: [{ code: 'A001', qty: 4 }, { raw_code: 'A002', qty: 6 }] }),
    line('dupe', 700, { is_duplicate: true }), line('unknown', 500, { is_duplicate: null }),
    line('gone', 300, { ocr_results: { is_deleted: true } }),
  ];
  const data = {
    worklog_rows: rows,
    ocr_results: [photo('doc', '10:00', { doc_type: 'worklog', worklog_rows: rows })],
    defect_reports: [photo('p1', '09:00'), photo('p2', '13:30'), photo('p3', '18:40')],
  };
  const a = day(data);
  assert.deepEqual(a.metrics.map(m => m.key), ['production','defects','self','activity','checks','ai']);
  assert.deepEqual(a.metrics.map(m => m.value), [100, 10, 3, 4, 0, null]);
  assert.equal(a.metrics[1].count, 3);
  assert.equal(a.metrics[1].rate, 10);
  assert.deepEqual(a.metrics[1].breakdown, [{ code: 'A001', qty: 4 }, { code: 'A002', qty: 6 }]);
  assert.match(a.metrics[0].detail, /검사 100개.*작업일보/);
  assert.match(a.metrics[1].detail, /검출 3건.*10개.*10%.*A001 4개.*A002 6개/);
  const b = day(data, { name: 'B' });
  assert.equal(b.metrics[0].value, 100);
  assert.equal(b.metrics[3].value, 0);
  assert.equal(b.events.length, 0);
  assert.equal(day(data, { name: 'C' }).metrics[0].value, null);
});

test('R1 OCR·스캔 수량이 다를 때 잠정 스캔, 관리자 수용·정정과 이력 버전 보존, 일반 응답은 후보 ID 제외', () => {
  const data = { worklog_rows: [line('x', 90, { needs_review: true })] };
  const mobileScans = [scan('mes:req:1', 100)];
  const options = { mobileScans, canReview: true };
  const regular = day(data, { mobileScans });
  assert.equal(regular.metrics[0].value, 100);
  assert.equal(regular.pendingCount, 1);
  assert.equal(regular.reviews, undefined);
  const pending = day(data, options);
  assert.equal(pending.reviews[0].decision, null);
  assert.equal(pending.reviews[0].lineId, 'x');
  assert.equal(pending.reviews[0].scanId, 'mes:req:1');
  for (const [decision, total] of [['both', 190], ['scan', 100], ['ocr', 90]]) {
    const response = day(data, { ...options, decisions: [{
      worker_name: 'A', work_date: d, line_id: 'x', scan_id: 'mes:req:1', decision, version: 2,
    }] });
    assert.equal(response.metrics[0].value, total);
    assert.equal(response.pendingCount, 0);
    assert.equal(response.reviews[0].decision, decision);
    assert.equal(response.reviews[0].version, 2);
  }
  assert.equal(day(data, { ...options, decisions: [{
    worker_name: 'B', work_date: d, line_id: 'x', scan_id: 'mes:req:1', decision: 'both',
  }] }).pendingCount, 1);
});

test('R1 같은 시간·LOT 한 번, 같은 품번 다른 LOT 또는 다른 작업시간 별도, 작업일보에만 있는 코드 보존', () => {
  const result = day({ worklog_rows: [
    line('pair', 100, { lot_no: 'L1', defect_qty: 5, defect_breakdown: [{ code: 'A100', qty: 5 }] }),
    line('separate-lot', 100, { lot_no: 'L2' }),
    line('separate-time', 100, { start_time: '14:00', end_time: '16:20' }),
    line('separate-process', 30, { process_code: 'MC' }),
  ] }, { mobileScans: [scan('mes:req:1', 95, { qtyDefect: 5 })] });
  assert.equal(result.metrics[0].value, 330);
  assert.equal(result.metrics[1].value, 5);
  assert.equal(result.pendingCount, 0);
  assert.equal(result.metrics[0].groups.length, 2);
  assert.deepEqual(result.metrics[1].breakdown, [{ code: 'A100', qty: 5 }]);
  assert.equal(result.events[0].title, '공정이동표 실적');
});

test('R1 LOT 없는 반복 작업은 일대일로만 연결하고 선행 결정 우선, 야간 전후 구간 분리', () => {
  const data = { worklog_rows: [line('a', 90), line('b', 100)] };
  const options = { canReview: true, mobileScans: [scan('scanA', 100), scan('scanB', 110)] };
  const result = day(data, options);
  assert.equal(result.pendingCount, 2);
  assert.equal(result.metrics[0].value, 210);
  assert.equal(result.reviews.find(r => r.scanId === 'scanA').lineId, 'b');
  const choice = day(data, { ...options, decisions: [
    { worker_name: 'A', work_date: d, line_id: 'a', scan_id: 'scanA', decision: 'both', version: 1 },
  ] });
  assert.equal(choice.metrics[0].value, 300);
  assert.equal(choice.pendingCount, 1);
  assert.equal(choice.reviews.find(r => r.scanId === 'scanB').lineId, 'b');
  const night = day({
    attendance_daily: [attendee('A', d, { shift: 'night', reviewed: true })],
    worklog_rows: [line('night1', 20, { start_time: '20:30', end_time: '23:00' }),
      line('night2', 40, { start_time: '23:01', end_time: '01:00' })],
  }, { mobileScans: [scan('late', 40, { startAt: at('23:01'), at: at('01:00', dateOf(22)) })] });
  assert.equal(night.metrics[0].value, 60);
  assert.equal(night.pendingCount, 0);
});

test('R1 MTD는 MES 휴일·주말 및 개인 결근 제외, 선택일 이후 제외, 주간 중앙값과 독립, 앱은 3명, 웹은 전원 순위', () => {
  const rows = [], attendance = [];
  const values = {
    1: [100, 20, 80, 2000], 2: [40, 40, 70, 2500], 3: [100, 50, 80, 60],
    5: [0, 0, 2000, 0], 6: [0, 0, 0, 2000], 7: [100, 30, 50, 80],
  };
  for (const [n, daily] of Object.entries(values)) for (const [i, qty] of daily.entries()) {
    const work_date = dateOf(n), name = staff[i];
    attendance.push(attendee(name, work_date, { judgment: i === 3 && n === '1' ? 'absent' : 'present' }));
    rows.push(line(name + n, qty, { sheet_worker: name, work_date, defect_qty: i }));
  }
  const data = { attendance_daily: attendance, worklog_rows: rows };
  const options = { start: dateOf(3), end: dateOf(3), holidays: [dateOf(2)] };
  const rankings = staff.map(name => day(data, { ...options, name }).metrics[0]);
  assert.deepEqual(rankings.map(r => r.average), [100, 35, 80, 60]);
  assert.deepEqual(rankings.map(r => r.percent), [25, 100, 50, 75]);
  assert.deepEqual(rankings[0].top3, [{ name: 'A', rank: 1 }, { name: 'C', rank: 2 }, { name: 'D', rank: 3 }]);
  assert.equal(rankings[0].rank, undefined);
  assert.equal(day(data, { ...options, name: 'B', admin: true }).metrics[0].rank, 4);
  const last = day(data, { ...options, start: dateOf(7), end: dateOf(7) }).metrics;
  assert.equal(last[0].average, 100);
  assert.equal(last[0].workDays, 3);
  assert.equal(last[1].top3[0].name, 'D');
  assert.equal(day(data, { ...options, holidays: null }).metrics[0].percent, null);
  assert.equal(historyStart('2026-12-31', 'day', true), '2026-12-01');
});

test('R1 C6 3명 33·67·100%, 주조 불량 수량은 적은 순, 3인 미만 순위·실명 비표시', () => {
  const names = ['A','B','C'];
  const data = {
    worker_directory: names.map((n, i) => worker(n, { process: '주조', default_equipment_id: n, display_name: '작업자' + i })),
    equipment: names.map(n => ({ id: n, name: n + '호기 (350톤)' })),
    worklog_rows: names.map((n, i) => line(i, 100 + i, { item_code: n, process_code: 'DC', sheet_worker: n, defect_qty: i + 1 })),
  };
  const metrics = names.map(name => day(data, { name }).metrics);
  assert.deepEqual(metrics.map(m => m[0].percent), [100, 67, 33]);
  assert.deepEqual(metrics.map(m => m[1].percent), [33, 67, 100]);
  assert.deepEqual(metrics[0][0].top3.map(m => m.name), ['작업자2', '작업자1', '작업자0']);
  data.worker_directory[2].excluded = true;
  const group = day(data).metrics[0];
  assert.equal(group.sampleSize, 2);
  assert.equal(group.percent, null);
  assert.deepEqual(group.top3, []);
});

test('R1 자주검사, 설비, 3정5S, MES 검사, AI 순서와 월간 평균, MES 중복 타임라인 제거', () => {
  const reports = {
    good_reports: [photo('a', '08:15'), photo('b', '14:20'), photo('c', '19:40')],
    fives_reports: [photo('5s1', '19:50'), photo('5s2', '19:51')],
    inspection_photos: [{ id: 'evt', worker_name: 'A', captured_at: at('09:00'), status: 'active',
      inspection_headers: { equipment_code: 'DC1', kind: 'equipment_check', is_completed: true } }],
  };
  const inspections = [
    { id: 'mes1', worker: 'A', at: at('10:10'), title: '검사 · 순회검사' },
    { id: 'mes2', worker: 'A', at: at('11:30'), title: '검사 · 수입검사' },
  ];
  const result = day(reports, { inspections, extras: inspections });
  assert.equal(result.events.filter(e => e.kind === 'inspection').length, 2);
  assert.equal(result.metrics[2].value, 3);
  assert.match(result.metrics[2].detail, /설비점검 DC1.*순회검사 1건.*수입검사 1건/);
  assert.equal(result.metrics[3].value, 7);
  assert.equal(result.metrics[4].value, 1);
  assert.match(result.metrics[4].detail, /19:50.*19:51.*2장/);
  assert.equal(result.metrics[5].value, null);
  assert.equal(result.dots.inspections, true);
  const month = buildDays(sample(reports), { ...query, inspections, start: '2026-12-01', end: '2026-12-31', view: 'month' });
  assert.equal(month.monthly[4].key, 'checks');
  assert.equal(month.monthly[5].key, 'ai');
  assert.equal(month.monthly[4].average, 1);
});

test('R1 신규 조회는 테넌트 한정, LOT 원장 품번으로 스캔 중복 제외, 외부 자료 약속과 실패 처리', async () => {
  const seen = [];
  const tables = sample({
    production_events: [{ id: 'prod', worker_name: 'A', event_type: 'finish', occurred_at: at('10:30'),
      process_code: 'IN', lot_id: 'ID', qty_good: 95, qty_defect: 5 }],
    mes_lot_master: [{ lot_id: 'ID', item_id: 'part', lot_no: 'L1' }],
    worklog_rows: [line('x', 100, { lot_no: 'L1', defect_qty: 5 })],
  });
  const db = createClient('https://test.invalid', 'stub', { global: {
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const table = url.pathname.split('/').at(-1);
      seen.push({ table, method: init.method, query: url.searchParams });
      return Response.json(tables[table] || []);
    },
  } });
  const result = await loadDays(db, 'tenant', { ...query, holidays: Promise.resolve([]), decisions: Promise.resolve([]) });
  assert.ok(seen.every(q => q.query.get('company_id') === 'eq.tenant' && q.method === 'GET'));
  assert.equal(seen.find(q => q.table === 'worklog_rows').query.get('is_duplicate'), 'eq.false');
  assert.equal(seen.find(q => q.table === 'worklog_rows').query.get('excluded'), 'eq.false');
  assert.equal(seen.find(q => q.table === 'mes_lot_master').query.get('lot_id'), 'in.(ID)');
  assert.equal(result.days[0].metrics[0].value, 100);
  assert.equal(result.days[0].pendingCount, 0);
  const failed = await loadDays(db, 'tenant', { ...query, decisions: Promise.reject(new Error('do not leak')) });
  assert.ok(failed.warnings[0].includes('decisions'));
  assert.doesNotMatch(JSON.stringify(failed), /do not leak/);
  assert.equal(failed.days[0].metrics[0].value, null);
});

test('R1 월말·월초 조회는 월초부터 누적, 휴일은 직전 실적 비교군 유지, 근태가 없는 행은 순위 제외', () => {
  const each = ['A','B','C'];
  const end = '2027-01-01';
  const attendance_daily = each.flatMap(n => [1,31].map(i => attendee(n, dateOf(i))));
  const worklog_rows = each.map((n, i) => line('start' + i, 30 - i, {
    work_date: dateOf(1), sheet_worker: n, item_code: 'K',
  }));
  worklog_rows.push(line('last', 9000, { work_date: dateOf(31), item_code: 'OTHER' }),
    line('absent', 8000, { work_date: dateOf(30), item_code: 'K' }),
    line('jan', 400, { work_date: end, item_code: 'K' }));
  const response = buildDays(sample({ attendance_daily, worklog_rows }), {
    ...query, view: 'range', start: dateOf(31), end, holidays: [dateOf(31)],
  });
  const [dec, jan] = response.days.map(one => one.metrics[0]);
  assert.equal(dec.value, 9000);
  assert.equal(dec.percent, 33);
  assert.equal(dec.average, 30);
  assert.equal(dec.workDays, 1);
  assert.equal(jan.value, 400);
  assert.equal(jan.percent, null);
  assert.equal(jan.average, null);
});

test('R1 MES 앱 활동만 집계, 사진 건수와 실적 중복 방지, 타인 원본·취소 수량은 유출하지 않음', () => {
  const other = { id: 'other', worker: 'B', title: '개인 기록', kind: 'move', at: at('10:13') };
  const extras = [
    { id: 'ignored', worker: 'A', title: '제외된 실적', kind: 'production', at: at('09:01'), fact: { total: 9000 } },
    { id: 'move', worker: 'A', title: '이동', kind: 'move', at: at('10:20'), image: 'private.jpg' },
    { id: 'scan', worker: 'A', title: '스캔', kind: 'scan', at: at('10:25') },
    { id: 'scan', worker: 'A', title: '스캔 중복', kind: 'scan', at: at('10:25') }, other,
  ];
  const mobileScans = [scan('mes:req:1', 11, { qtyDefect: 4, defectBreakdown: [{ code: 'D', qty: 4 }] })];
  const result = day({}, { mobileScans, extras });
  assert.equal(result.events.length, 4);
  assert.equal(result.metrics[3].value, 3);
  assert.equal(result.metrics[0].value, 15);
  assert.deepEqual(result.metrics[0].groups[0].sources, ['scan']);
  assert.deepEqual(result.metrics[1].breakdown, [{ code: 'D', qty: 4 }]);
  assert.doesNotMatch(JSON.stringify(result), /개인 기록|private.jpg|9000|스캔 중복/);
});

test('R1 스캔과 OCR 수량이 정정되면 이전 선택을 재확인하고 버전은 유지', () => {
  const decisions = [{ worker_name: 'A', work_date: d, decision: 'both', line_id: 'X', scan_id: 'Y',
    version: 3, ocr_qty: 10, scan_qty: 15 }];
  const data = { worklog_rows: [line('X', 10)] };
  const options = { decisions, mobileScans: [scan('Y', 15)], canReview: true };
  assert.equal(day(data, options).metrics[0].value, 25);
  data.worklog_rows[0].qty = 30;
  const current = day(data, options);
  assert.equal(current.pendingCount, 1);
  assert.equal(current.reviews[0].version, 3);
  assert.equal(current.reviews[0].decision, null);
  assert.equal(current.metrics[0].value, 15);
});
