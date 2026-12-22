import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { buildDays, historyStart } from '../lib/daybook/engine.js';
import { loadDays } from '../lib/daybook/sources.js';
import { buildDailyPerformance } from '../lib/analytics.js';

const date = '2026-12-21';
const options = { view: 'day', name: 'me', start: date, end: date };
const day = (data, params = options) => buildDays(data, params).days[0];
const at = (time, d = date) => d + 'T' + time + ':00+09:00';
const worker = (worker_name, process = '검사', extra = {}) => ({ worker_name, process, default_shift: 'day', ...extra });
const sample = extra => ({ worker_directory: [worker('me')], equipment: [], ...extra });
const row = (id, time, extra = {}) => ({ id, worker_name: 'me', created_at: at(time), ...extra });

test('관리자 기간 조회의 일일 실적은 웹과 동일한 근무일 경계와 담당 업무를 쓴다', () => {
  const staff = [worker('me','주조',{ handles_fives:false, handles_documents:true, phone_number:'private' }),worker('other')];
  const defects = [row('before','07:59'),row('today','08:00'),row('peer','08:01',{ worker_name:'other' }),
    row('night','07:59',{created_at:at('07:59','2026-12-22')})];
  const docs = [row('scan','16:30')];
  const data = sample({ worker_directory:staff, defect_reports:defects, ocr_results:docs });
  const web = buildDailyPerformance(defects, [], [], docs, staff, new Date(at('12:00'))).find(r => r.worker_name==='me');
  const range = buildDays(data,{...options,view:'range',end:'2026-12-22'}).days;
  const { frequentCheck, fives, documents, defectCount, overallStatus } = web;
  assert.deepEqual(range[0].dailyPerformance,{ frequentCheck, fives, documents, defectCount, overallStatus });
  assert.equal(defectCount,2);
  assert.equal(fives.status,'na');
  assert.equal(documents.status,'ok');
  assert.equal(range[1].dailyPerformance,null);
  assert.equal(day(data).dailyPerformance.defectCount,2);
  assert.doesNotMatch(JSON.stringify(range),/private|other/);
  assert.equal(buildDays(data,options,['ocr_results']).days[0].dailyPerformance,null);
});
const line = (id, qty, extra = {}) => ({
  id, qty, qty_kind: 'work', defect_qty: 0, item_code: 'A', work_date: date,
  process_code: 'IN', uploader_name: 'me', sheet_worker: 'me', ...extra,
});

test('C1 동료·삭제된 사진·교체 사진 제외, 근태 추정과 야간 경계, 서로 다른 점검 촬영자', () => {
  const next = time => at(time, '2026-12-22');
  const h = { kind: 'production_condition', worker_name: 'peer', equipment_code: 'DCA', round_status: 'confirmed' };
  const data = sample({
    worker_directory: [worker('me'), worker('peer')],
    attendance_daily: [{ worker_name: 'me', work_date: date, shift: 'night', first_signal_at: at('20:01'),
      estimated_clock_in: at('20:00'), estimated_clock_out: next('08:00'), judgment: 'present' }],
    good_reports: [row('drop', '20:40', { is_deleted: true }), row('p', '20:05', { image_url: 'p.jpg' }),
      row('x', '20:30', { worker_name: 'peer', image_url: 'private.jpeg' }),
      row('q', '21:40', { created_at: next('03:00') }), row('other', '21:40', { created_at: next('09:00') })],
    defect_reports: [row('r', '20:00', { created_at: next('05:40'), defect_code: 'A100' })],
    inspection_photos: [
      { id: 'active', captured_at: next('03:40'), worker_name: 'me', inspection_headers: h, status: 'active', photo_url: 'good.jpeg' },
      { id: 'old', captured_at: at('21:50'), worker_name: 'me', inspection_headers: h, status: 'replaced', photo_url: 'old.jpeg' },
    ],
    daybook_downtime: [{ id: 'down', worker_name: 'me', work_date: date, start_at: at('23:50'), equipment_code: 'DCA' }],
  });
  const result = day(data);
  assert.equal(result.shift, 'night');
  assert.equal(result.estimated, true);
  assert.equal(result.minutes, 720);
  assert.deepEqual(result.events.map(r => r.kind), ['in', 'self', 'self', 'production_condition', 'defect', 'out']);
  assert.equal(result.events[3].image, 'good.jpeg');
  assert.equal(result.events[3].bucket, 'defect-images');
  assert.match(result.events[3].title, /중품/);
  assert.equal(result.metrics[2].value, 3);
  assert.match(result.metrics[2].detail, /생산조건 1\/3/);
  assert.equal(result.metrics[3].value, 5);
  assert.equal(result.dots.self, true);
  assert.doesNotMatch(JSON.stringify(result), /peer|private|old\.jpeg/);
});

test('C2 양품 + 불량, 작업량, 실적 취소와 OCR 중복, 검토 대기·복수명·오인 제외, 사진과 수량 분리', () => {
  const finishes = [
    { id: 'p1', q: 30, lot_id: 'D' }, { id: 'p2', q: 80, lot_id: 'E' },
  ].map(({ id, q, lot_id }) => ({ id, lot_id, worker_name: 'me', event_type: 'finish', occurred_at: at('17:34'),
    qty_good: q - 2, qty_defect: 2, process_code: 'MC' }));
  const lines = [
    line('a', 90, { qty_kind: 'good', defect_qty: 10, sheet_worker: '', lot_no: 'A' }),
    line('b', 70, { defect_qty: 8, uploader_name: 'peer', lot_no: 'B' }),
    line('c', 70, { is_duplicate: true }), line('d', 13, { needs_review: true }),
    line('e', 90, { sheet_worker: 'me,peer' }), line('f', 90, { sheet_worker: 'me2' }),
    line('g', 80, { ocr_results: { is_deleted: true } }),
    line('h', 30, { process_code: 'MC', lot_no: 'D' }),
    line('i', 14, { sheet_worker: 'peer' }),
  ];
  const data = sample({
    worker_directory: [worker('me'), worker('peer')],
    worklog_rows: lines,
    ocr_results: [row('paper', '14:00', { worklog_rows: lines, image_url: 'paper.png' })],
    production_events: [...finishes, { id: 'p3', event_type: 'cancel', cancels_event_id: 'p2',
      worker_name: 'me', occurred_at: at('14:00', '2026-12-24') }],
    defect_reports: [row('bad', '08:10', { marking_count: 999 })],
    lot_moves: [{ id: 'move', worker_name: 'me', occurred_at: at('13:00'), lot_id: 'LOT' }],
  });
  const result = day(data);
  assert.deepEqual(result.metrics.map(m => m.key), ['production', 'defects', 'self', 'activity', 'ai', 'checks']);
  assert.deepEqual(result.metrics.map(m => m.value), [200, 10, 1, 5, null, 0]);
  assert.match(result.metrics[0].detail, /업로더 기준/);
  assert.match(result.metrics[0].detail, /가공 30개/);
  assert.match(result.metrics[0].detail, /검사 170개/);
  assert.match(result.metrics[1].detail, /1건 · 20개/);
  assert.match(result.events.find(r => r.kind === 'document').summary, /검토 대기/);
  assert.match(result.events.find(r => r.id === 'production:p2').summary, /취소됨/);
  assert.doesNotMatch(JSON.stringify(result), /peer/);
});

test('AI 판정의 분모는 재판독된 건만, 코드 차이와 과검출·미검출은 별도 집계', () => {
  const data = sample({
    good_reports: [row('ok1', '08:00'), row('ok2', '09:00'), row('ok3', '11:00')],
    defect_reports: [
      row('ng', '14:00', { defect_code: 'A002', ai_suggested_code: 'A002' }),
      row('over', '15:00', { defect_code: 'A002', ai_suggested_code: 'OK' }),
      row('diff', '17:00', { defect_code: 'A002', ai_suggested_code: 'A001' }),
    ],
    ai_correction_log: [
      { source_table: 'good_reports', source_id: 'ok1', ai_suggested_code: 'A003', created_at: at('20:01') },
      { source_table: 'good_reports', source_id: 'ok1', ai_suggested_code: 'OK', created_at: at('19:30') },
      { source_table: 'good_reports', source_id: 'ok2', ai_suggested_code: 'GOOD', created_at: at('18:01') },
    ],
  });
  const d = day(data);
  assert.equal(d.metrics[4].value, 40);
  assert.match(d.metrics[4].detail, /2\/5 · 과검출 1 · 미검출 1 · 코드 차이 1/);
  assert.match(d.events[0].ai, /불일치.*A003/);
  assert.equal(d.events[2].ai, undefined);
  assert.equal(d.metrics[1].value, null);
});

test('C6 같은 공정·품번 상위 33·67·100%, 동점·비교 대상 없음, 이전 4주 동일 요일 중앙값', () => {
  const names = ['me', 'peer_2', 'peer_3', 'other', 'peer_test'];
  const data = sample({
    worker_directory: names.map(n => worker(n)),
    worklog_rows: [
      ...names.map((n, i) => line(n, [90, 75, 70, 200, 500][i], { sheet_worker: n, item_code: n === 'other' ? 'B' : 'A' })),
      ...['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-13', '2026-11-16']
        .map((work_date, i) => line('past' + i, [40, 10, 20, 60, 700, 800][i], { work_date })),
      line('prior', 50, { sheet_worker: 'peer_2', work_date: '2026-12-19' }),
      line('old', 700, { sheet_worker: 'peer_2', work_date: '2026-11-04' }),
      line('wrongProcess', 800, { work_date: '2026-11-23', process_code: 'MC' }),
    ],
  });
  const metrics = names.map(name => day(data, { ...options, name }).metrics[0]);
  assert.deepEqual(metrics.map(r => r.percent), [33, 67, 100, null, null]);
  assert.equal(metrics[0].median, 20);
  assert.equal(metrics[0].recentPercent, 50);
  assert.doesNotMatch(JSON.stringify(day(data)), /peer|other/);
  data.worklog_rows[1].qty = 90;
  assert.equal(day(data, { ...options, name: 'peer_2' }).metrics[0].percent, 33);
});

test('주조 담당 설비 완료, 생산조건 미완료·빈 점검 제외, 3정5S, 같은 톤수 비교, 주조 불량 경고 방향', () => {
  const photo = (id, equipment_code, round_status) => ({
    id, worker_name: 'me', captured_at: at('09:10'), status: 'active',
    inspection_headers: { equipment_code, kind: 'equipment_check', round_status },
  });
  const data = sample({
    worker_directory: [worker('me', '주조', { default_equipment_id: '1' }), worker('other', '주조', { default_equipment_id: '2' })],
    equipment: [{ id: '1', external_code: 'DCA', name: 'A호기 (350톤)' }, { id: '2', external_code: 'DCB', name: 'B호기 (350톤)' }],
    inspection_photos: [photo('open', 'DCA', 'open'), photo('confirmed', 'DCA', 'confirmed')],
    fives_reports: [row('f', '18:31')],
    worklog_rows: [line('a', 100, { process_code: 'DC', defect_qty: 3 }),
      line('b', 80, { process_code: 'DC', item_code: 'B', defect_qty: 1, sheet_worker: 'other' })],
  });
  const d = day(data);
  assert.deepEqual(d.dots, { self: false, equipment: true, fives: true });
  assert.equal(d.metrics[5].value, 2);
  assert.match(d.metrics[5].detail, /DCA · 09:10.*18:31/);
  assert.equal(d.metrics[0].percent, 50);
  assert.equal(d.metrics[1].percent, 100);
  data.inspection_photos[1] = photo('wrong', 'DCB', 'confirmed');
  assert.equal(day(data).dots.equipment, false);
});

test('MES 추가 행은 타임라인 전용, 새 LOT 유형 표시, MES 이동량·무관한 작업자 제외', () => {
  const data = sample({
    lot_activity_events: [row('extra', '12:00', { event_type: '신규 스캔', meta: { lot_no: 'a', qty_good: 900 } })],
  });
  const extra = { id: 'mes', worker: 'me', date, at: at('12:01'), title: '수입검사', qty_good: 800, fact: { total: 80 } };
  const d = day(data, { ...options, extras: [extra, { ...extra, worker: 'peer' }, { ...extra, date: '2025-12-21' }] });
  assert.deepEqual(d.events.map(e => e.title), ['신규 스캔', '수입검사']);
  assert.equal(d.metrics[3].value, 1);
  assert.equal(d.metrics[0].value, null);
  assert.doesNotMatch(JSON.stringify(d), /peer|qty_good|800|900/);
});

test('월별 6개 추이와 직전 달 평균, 휴무·분모 없음은 결측, 실제 0건은 평균에 포함', () => {
  const data = sample({
    worklog_rows: [line('p', 5, { work_date: '2026-11-01' }), line('q', 10), line('r', 0, { work_date: '2026-12-22' })],
  });
  const p = { ...options, view: 'month', start: '2026-12-01', end: '2026-12-31' };
  assert.equal(historyStart(p.start, p.view), '2026-11-01');
  assert.equal(historyStart('2027-01-01', 'month'), '2026-12-01');
  const result = buildDays(data, p);
  assert.equal(result.monthly.length, 6);
  assert.equal(result.monthly[0].previous, 5);
  assert.equal(result.monthly[0].average, 5);
  assert.deepEqual(result.monthly[0].values.slice(19, 22), [null, 10, 0]);
  assert.equal(result.monthly[1].values[21], null);
  assert.equal(result.days.length, 31);
  assert.equal(result.days[0].events, undefined);
  assert.equal(result.days[0].metrics[3].value, null);
  assert.equal(result.days[21].metrics[3].value, 0);
});

test('동명이인 표시명은 할당 안 함, 권한 없는 형식·기간 방어, 저장소 버킷 제한', () => {
  const data = sample({
    worker_directory: [worker('me', '주조', { display_name: '공통' }), worker('other', '가공', { display_name: '공통' })],
    good_reports: [row('g', '13:00', { worker_name: '공통' }),
      row('ad', '08:00', { image_url: 'https://example.invalid/storage/v1/object/sign/company-documents/secret?token=bad' })],
  });
  assert.equal(day(data).events.length, 1);
  assert.equal(day(data).events[0].image, undefined);
  assert.throws(() => buildDays(data, { ...options, name: undefined }));
  assert.throws(() => buildDays(data, { ...options, view: 'range', start: '2025-01-01' }));
});

test('Supabase는 전부 회사 조건을 적용한 조회만, 부분 장애 시 영향받은 지표 제외', async () => {
  const queries = [];
  const db = createClient('https://test.invalid', 'stub', { global: {
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const table = url.pathname.split('/').at(-1);
      queries.push({ table, query: url.searchParams, method: init.method });
      if (table === 'worklog_rows') return Response.json({ message: 'hidden detail' }, { status: 400 });
      if (table === 'worker_directory') return Response.json([worker('me')]);
      if (table === 'good_reports') return Response.json([row('p', '10:00')]);
      return Response.json([]);
    },
  } });
  const result = await loadDays(db, 'tenant', options);
  assert.equal(queries.length, 15);
  assert.ok(queries.every(q => q.query.get('company_id') === 'eq.tenant' && q.method === 'GET'));
  assert.match(queries.find(q => q.table === 'attendance_daily').query.getAll('work_date')[0], /2026-11-22/);
  assert.match(queries.find(q => q.table === 'inspection_photos').query.get('inspection_headers.company_id'), /eq.tenant/);
  assert.match(result.warnings[0], /worklog_rows/);
  assert.doesNotMatch(result.warnings[0], /hidden detail/);
  assert.equal(result.days[0].metrics[0].value, null);
  assert.equal(result.days[0].metrics[2].value, 1);
});

test('월현황과 일일 실적, 타임라인은 퇴근 5S와 무관하게 해당 근무일의 중품·종품을 집계한다', () => {
  const data = sample({
    worker_directory: [worker('me','주조',{ default_shift:null })],
    attendance_daily:[{worker_name:'me', work_date: date, shift:'day', judgment:'present'}],
    good_reports:[row('p','15:20'),row('q','18:32')],
    fives_reports:[row('5s','19:55')],
  });
  const d = day(data);
  assert.deepEqual(d.events.filter(e=>e.kind==='self').map(e=>e.title), ['자주검사 · 중품','자주검사 · 종품']);
  assert.equal(d.metrics.find(m=>m.key==='self').value,2);
  assert.equal(d.dailyPerformance.frequentCheck.detail,'초품');
  assert.equal(d.dots.self,false);
  data.good_reports.push(row('r','09:45'));
  const complete=day(data);
  assert.equal(complete.dots.self,true);
  assert.equal(complete.dailyPerformance.frequentCheck.status,'ok');
});
test('월말 야간 검사 사진이 다음날에 전송되어도 일일 실적·사진과 함께 근무 시작일에 한 번만 집계한다', () => {
  const start = '2026-11-30', end = '2026-12-01';
  const data = sample({
    worker_directory:[worker('me','주조',{default_shift:null})],
    attendance_daily:[start,end].map(work_date=>({worker_name:'me',work_date,shift:'day',judgment:'present'})),
    good_reports:['22:00','03:26','07:55'].map((time,i)=>row(i,'13:00',{created_at:at('13:00',end),
      captured_at:at(time,i?end:start)})),
  });
  const [first,second]=buildDays(data,{name:'me',view:'range',start,end}).days;
  assert.equal(first.dots.self,true);
  assert.equal(first.dailyPerformance.frequentCheck.status,'ok');
  assert.equal(second.dailyPerformance,null);
  const detail=day(data,{name:'me',view:'day',start,end:start});
  assert.deepEqual(detail.events.map(e=>e.title),['자주검사 · 초품','자주검사 · 중품','자주검사 · 종품']);
});
