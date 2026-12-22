import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { createServiceRoleClient } from '../lib/supabaseAdmin.js';
import { fetchReadingDetail, fetchReadingReport, requestPhotoReading } from '../lib/inspection/clientApi.js';
import { queryReadingDetail, queryReadingReport } from '../lib/inspection/readingQueries.js';
import { correctConditionReading } from '../lib/inspection/adminCondition.js';
import { conditionAction, conditionUnits, correctionError } from '../lib/inspection/conditionCorrection.js';
import { readingStatus, updateReportReading } from '../lib/inspection/readingReport.js';
import {
  buildReadingReport, formatMeasurement, formatResult, numericReading, readingPoints, unprocessedPhotos,
} from '../lib/inspection/readingReport.js';
import { inspectionTime, lotOverlapsRound, roundInterval } from '../lib/inspection/rounds.js';
import {
  assertUpdatedRow,
  pickInspectionItemInsert,
  pickInspectionItemPatch,
  summarizeInspectionHeader,
} from '../lib/inspection/adminAccess.js';

const COMPANY = 'company-1';

describe('관리자웹 생산조건 보정', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const header = { kind: 'production_condition', round_status: 'confirmed', id: 'round' };
  const draft = { value: ' 0.00 ', unit: ' REV ', actor: ' 담당 ', expectedVersion: 0 };
  const saved = { photo_id: id, status: 'manual', reading_type: 'numeric', value: '0.00', unit: 'REV',
    corrected_by: '관리자웹 · 담당', version: 1 };

  it('진행 및 확정 회차의 미판독과 판독 실패 사진은 입력, 값이 있으면 수정', () => {
    for (const status of ['open', 'confirmed']) {
      const h = { ...header, round_status: status };
      for (const state of [null, {status:'processing'}, {status:'failed'}, {status:'unreadable'}])
        assert.equal(conditionAction(h, state), '직접 입력');
      assert.equal(conditionAction(h, saved), '수정');
      assert.equal(conditionAction(h, {status:'read', value:'0'}), '수정');
    }
    assert.equal(conditionAction({ ...header, round_status:'cancelled' }, saved), '');
    assert.equal(conditionAction({ ...header, kind:'equipment_check' }, saved), '');
    assert.equal(conditionAction(header, { reading_type:'ox' }), '');
    assert.deepEqual(conditionUnits({ item:{ title:'저속밸브', unit:'%, m/s' } }), ['REV','%','m/s']);
  });

  it('회사와 사진은 서버에서 지정하고 0과 소수점 자릿수를 유지한다', async () => {
    const db = { rpc: async (name, args) => {
      assert.equal(name, 'admin_correct_condition_reading');
      assert.deepEqual(args, {p_company_id:COMPANY, p_photo_id:id, p_expected_version:0,
        p_value:'0.00', p_unit:'REV', p_actor:'담당'});
      return { data:saved, error:null };
    } };
    const result = await correctConditionReading(db, COMPANY, id, { ...draft, companyId:'other', photoId:'other', status:'read' });
    assert.equal(result.reading, saved);
    assert.equal(correctionError({ ...draft, value:'-1.02', unit:'℃' }), '');
    for (const change of [{value:'1e3'}, {value:'123abc'}, {value:0}, {value:'2'.repeat(33)}, {actor:' '},
      {unit:''}, {unit:'%, s'}, {unit:'x'.repeat(25)}, {expectedVersion:-1}, {expectedVersion:'1'}])
      await assert.rejects(correctConditionReading(db, COMPANY, id, { ...draft, ...change }), {status:400});
  });

  it('동시 변경, 교체, 저장 결과 불명은 덮어쓰기나 자동 재시도 없이 종료한다', async () => {
    for (const [error, status] of [[{message:'INSPECTION_READING_STALE'},409], [{code:'42501'},404], [{code:'22023'},400], [null,502]]) {
      let calls = 0;
      await assert.rejects(correctConditionReading({rpc:async () => { calls++; return {error}; }}, COMPANY, id, draft), { status });
      assert.equal(calls, 1);
    }
  });

  it('미판독 선택, 단위별 추세, 관리자 구분에 동시에 반영하고 오래된 응답은 무시한다', () => {
    const photo = { id, header, item:{ id:'valve', process:'주조', sort_order:1 }, reading:null };
    const report = buildReadingReport([photo]);
    const result = updateReportReading(report, saved);
    assert.equal(unprocessedPhotos(result.rows,result.columns).length,0);
    assert.equal(report.measured,0);
    assert.equal(result.corrected,1);
    assert.equal(readingStatus(saved),'관리자 확인');
    assert.equal(readingStatus({ ...saved, corrected_by:'촬영자' }),'작업자 확인');
    assert.equal(readingPoints(result.rows,result.choices[0])[0].value,0);
    const next = updateReportReading(result,{...saved, value:'2.20', unit:'%', version:2});
    assert.equal(next.choices[0].unit,'%');
    assert.equal(readingPoints(next.rows,next.choices[0])[0].value,2.2);
    assert.equal(updateReportReading(next, saved),next);
  });
});

describe('inspection admin access', () => {
  it('동일 사진을 다시 조회할 때 서버에서도 캐시 없이 최신 수치와 이력을 확인한다', async t => {
    const saved = { env: process.env, fetch: global.fetch };
    t.after(() => { process.env = saved.env; global.fetch = saved.fetch; });
    process.env = { ...saved.env, SUPABASE_SERVICE_ROLE_KEY: 'sample', NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.invalid' };
    let calls = 0;
    global.fetch = async (url, init) => {
      assert.equal(init.cache, 'no-store');
      assert.equal(new URL(url).hostname, 'fixture.invalid');
      return Response.json([{ value: ++calls === 1 ? '125' : '126.55' }]);
    };
    const db = createServiceRoleClient({ noStore: true });
    assert.notEqual(db, createServiceRoleClient());
    for (const expected of ['125', '126.55']) {
      const { data, error } = await db.from('inspection_photo_readings').select('value').eq('photo_id', 'sample');
      assert.equal(error, null);
      assert.equal(data[0].value, expected);
    }
  });

  it('허용 필드만 patch 로 남기고 company_id 불일치는 거절한다', () => {
    const ok = pickInspectionItemPatch(
      { title: '습동유', sort_order: 2, is_active: true },
      COMPANY
    );
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.patch, { title: '습동유', sort_order: 2, is_active: true });

    const badField = pickInspectionItemPatch({ secret: 1 }, COMPANY);
    assert.equal(badField.ok, false);
    assert.match(badField.error, /허용되지 않은 필드/);

    const badCompany = pickInspectionItemPatch(
      { title: '습동유', company_id: 'other' },
      COMPANY
    );
    assert.equal(badCompany.ok, false);
    assert.match(badCompany.error, /company_id/);
  });

  it('insert 도 화이트리스트·kind·item_no 를 검증하고 company 를 강제한다', () => {
    const ok = pickInspectionItemInsert(
      {
        process: '주조',
        kind: 'equipment_check',
        item_no: 1,
        title: '습동유',
        company_id: COMPANY,
      },
      COMPANY
    );
    assert.equal(ok.ok, true);
    assert.equal(ok.row.company_id, COMPANY);
    assert.equal(ok.row.sort_order, 1);
    assert.equal(ok.row.is_active, true);

    const hijack = pickInspectionItemInsert(
      {
        process: '주조',
        kind: 'equipment_check',
        item_no: 1,
        title: '습동유',
        company_id: 'other',
      },
      COMPANY
    );
    assert.equal(hijack.ok, false);

    const badKind = pickInspectionItemInsert(
      { process: '주조', kind: 'other', item_no: 1, title: 'x' },
      COMPANY
    );
    assert.equal(badKind.ok, false);
  });

  it('update 0행이면 실패로 판정한다', () => {
    const missing = assertUpdatedRow(null);
    assert.equal(missing.ok, false);
    assert.match(missing.error, /찾지 못/);

    const found = assertUpdatedRow({ id: 'a1', title: 'ok' });
    assert.equal(found.ok, true);
    assert.equal(found.row.id, 'a1');
  });
});

describe('inspection header 집계', () => {
  it('부분 확정과 취소 회차의 원래 촬영 수 및 회차 번호를 유지한다', () => {
    for (const status of ['confirmed', 'cancelled']) {
      const h = summarizeInspectionHeader({round_no: 3, round_status: status, required_count: 10}, 7);
      assert.equal(h.progress_label, '7/10');
      assert.equal(h.round_status, status);
      assert.equal(h.round_no, 3);
    }
  });

  it('같은 설비의 야간 LOT와 겹치는 회차만 포함하고 열린 회차는 다음 근무일 08시에 끝난다', () => {
    const h = { equipment_code: 'DC1', work_date: '2026-11-25', created_at: '2026-11-26T02:00:00+09:00' };
    const clock = Date.parse('2026-11-27T12:00:00+09:00');
    assert.equal(inspectionTime(h.created_at), '2026-11-26 02:00');
    assert.equal(roundInterval(h, clock).to, '2026-11-25T23:00:00.000Z');
    const lot = {equipmentId: 'DC1', startAt:'2026-11-26T01:48:00+09:00', endAt:'2026-11-26T02:04:00+09:00'};
    assert.equal(lotOverlapsRound(lot,h,clock), true);
    assert.equal(lotOverlapsRound({...lot, equipmentId:'DC2'},h,clock), false);
    assert.equal(lotOverlapsRound({...lot, endAt:'2026-11-26T01:59:00+09:00'},h,clock), false);
    assert.equal(lotOverlapsRound({...lot, startAt:'2026-11-26T08:01:00+09:00', endAt:null},h,clock), false);
  });
  it('완료/미완료와 N/required 진행 표시를 만든다', () => {
    const incomplete = summarizeInspectionHeader(
      {
        id: 'h1',
        equipment_code: 'DC-01',
        equipment_name: '350T #1',
        required_count: 10,
        is_completed: false,
        completed_at: null,
        worker_name: '홍길동',
        kind: 'equipment_check',
      },
      7
    );
    assert.equal(incomplete.status, 'incomplete');
    assert.equal(incomplete.progress_label, '7/10');
    assert.equal(incomplete.active_count, 7);
    assert.equal(incomplete.is_completed, false);
    assert.equal(incomplete.equipment_name, '350T #1');

    const complete = summarizeInspectionHeader(
      {
        id: 'h2',
        required_count: 10,
        is_completed: true,
        completed_at: '2026-11-17T01:00:00Z',
      },
      10
    );
    assert.equal(complete.status, 'completed');
    assert.equal(complete.progress_label, '10/10');
    assert.equal(complete.completed_at, '2026-11-17T01:00:00Z');
  });
});

describe('점검 수치 조회와 이력', () => {
  const photoId = '88134567-0abc-47de-81ba-9523d0641187';
  const item = { id: '28134567-0abc-47de-81ba-9523d0641187', process: '주조', item_no: 1, sort_order: 1, title: 'ACC. 압력' };
  const header = { id: 'h1', work_date: '2026-11-25', equipment_code: 'DC1', part_no: 'D098010',
    lot_no: '261125KA', kind: 'production_condition', round_no: 1, round_status: 'confirmed' };
  const photo = { id: photoId, item, header, captured_at: '2026-11-25T10:00:00+09:00',
    reading: { status: 'manual', value: '+002.50', unit: 'bar', ocr_value: '3.50', ocr_unit: 'bar',
      corrected_by: '검사자', corrected_at: '2026-11-25T11:00:00+09:00', version: 60 } };
  const request = criteria => new URLSearchParams({ kind: 'production_condition', start: '2026-11-25', end: '2026-12-13', ...criteria });

  function fakeDatabase(...pages) {
    const calls = [];
    const db = createClient('https://fixture.invalid', 'offline', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (url, options) => {
        const { pathname, searchParams } = new URL(url);
        calls.push({ pathname, query: searchParams, method: options.method });
        return Response.json(pages.shift());
      } },
    });
    return { db, calls };
  }

  it('품번·LOT·항목·근무일 양끝을 적용하고 모든 조인을 같은 회사로 제한한다', async () => {
    const { db, calls } = fakeDatabase([photo, { ...photo, id: 'older', reading: [] }]);
    const page = await queryReadingReport(db, COMPANY, request({
      part: ' d098010 ', lot: '261125ka', item: item.id, equipment: 'dc1', company_id: 'other',
    }));
    const { query, pathname, method } = calls[0];
    assert.equal(pathname, '/rest/v1/inspection_photos');
    assert.equal(method, 'GET');
    for (const alias of ['', 'header.', 'item.', 'reading.']) assert.equal(query.get(alias + 'company_id'), 'eq.' + COMPANY);
    assert.equal(query.get('status'), 'eq.active');
    assert.equal(query.get('header.round_status'), 'neq.cancelled');
    assert.equal(query.get('header.kind'), 'eq.production_condition');
    assert.deepEqual(query.getAll('header.work_date'), ['gte.2026-11-25', 'lte.2026-12-13']);
    assert.equal(query.get('header.part_no'), 'eq.D098010');
    assert.equal(query.get('header.lot_no'), 'eq.261125KA');
    assert.equal(query.get('header.equipment_code'), 'eq.DC1');
    assert.equal(query.get('item_id'), 'eq.' + item.id);
    assert.equal(page.rows[0].reading.value, '+002.50');
    assert.equal(page.rows[1].reading, null);
    assert.equal(page.after, null);
  });

  it('공통 슬롯을 설비 기준별로 구분하고 O/X와 선택은 수치 차트에서 제외한다', async () => {
    const daily = (id, equipment, reading) => ({ ...photo, id, reading,
      header: { ...header, id, process: item.process, kind: 'equipment_check', equipment_code: equipment } });
    const ox = { reading_type: 'ox', status: 'manual', judge: 'X', remark: '점검 필요', ocr_judge: 'O',
      mes_title: '누유', mes_item_code: 'a' };
    const { db, calls } = fakeDatabase([
      daily('1', 'DC1', ox),
      daily('2', 'CO1', { status: 'manual', reading_type: 'numeric', value: '0', mes_title: '토출압력', mes_item_code: 'b' }),
      daily('3', 'CO2', null),
      daily('4', 'FN1', { status: 'manual', reading_type: 'choice', choice_code: 'dry', mes_title: '상태', mes_item_code: 'c' }),
      daily('5', 'NO_TYPE', null),
    ], [{ item_id: item.id, process: item.process, equipment_code: 'CO2', reading_type: 'numeric', mes_title: '토출압력', mes_item_code: 'b', type_missing: false }]);
    const { rows } = await queryReadingReport(db, COMPANY, request({ kind: 'equipment_check' }));
    assert.equal(calls[1].query.get('company_id'), 'eq.' + COMPANY);
    assert.equal(rows[0].item.title, '누유');
    assert.equal(rows[2].item.title, '토출압력');
    assert.equal(rows[2].reading, null);
    assert.equal(formatResult(ox), 'X 부적합 · 점검 필요');
    assert.equal(formatResult({ choice_code: 'dry' }, [{ code: 'dry', label: '건조' }]), '건조');
    assert.equal(numericReading({ ...ox, value: '1' }), null);
    const report = buildReadingReport(rows);
    assert.equal(report.columns.length, 4);
    assert.equal(report.missing.length, 1);
    assert.equal(report.missing[0].equipment, 'NO_TYPE');
    assert.equal(report.judgments, 2);
    assert.equal(report.measured, 1);
    assert.equal(report.choices.length, 1);
    assert.deepEqual(readingPoints(report.rows, report.choices[0]).map(p => p.value), [0, null]);
    assert.deepEqual(unprocessedPhotos(report.rows, report.columns).map(p => p.id), ['3','5']);
  });

  it('품번 없는 설비점검도 500장 이후를 마지막 사진 ID로 조회한다', async () => {
    const first = Array.from({ length: 501 }, (_, i) => ({ id: '88134567-0abc-47de-81ba-' + String(i).padStart(12, '0') }));
    const { db, calls } = fakeDatabase(first, [first[500]]);
    const criteria = { kind: 'equipment_check' };
    const page = await queryReadingReport(db, COMPANY, request(criteria));
    assert.equal(page.rows.length, 500);
    assert.equal(page.after, first[499].id);
    assert.equal(calls[0].query.get('header.kind'), 'eq.equipment_check');
    assert.equal(calls[0].query.has('header.part_no'), false);
    assert.equal(calls[0].query.get('order'), 'id.asc');
    assert.equal(calls[0].query.get('limit'), '501');
    const last = await queryReadingReport(db, COMPANY, request({ ...criteria, after: page.after }));
    assert.equal(calls[1].query.get('id'), 'gt.' + first[499].id);
    assert.equal(last.rows[0].id, first[500].id);
    assert.equal(last.after, null);
  });

  it('존재하지 않는 날짜, 과도한 조회 범위, 잘못된 구분과 커서를 차단한다', async () => {
    for (const invalid of [{ start: '2026-02-30' }, { end: '2026-01-01' }, { end: '' },
      { start: '2025-01-01' }, { item: 'x' }, { after: 'x' }, { kind: 'all' }]) {
      await assert.rejects(queryReadingReport(null, COMPANY, request(invalid)), { status: 400 });
    }
    await assert.rejects(queryReadingDetail(null, COMPANY, photoId, '0'), { status: 400 });
    await assert.rejects(queryReadingDetail(null, COMPANY, 'wrong'), { status: 400 });
  });

  it('다른 회사 또는 교체된 사진이 조회되지 않으면 이력을 읽지 않는다', async () => {
    const { db, calls } = fakeDatabase([]);
    await assert.rejects(queryReadingDetail(db, COMPANY, photoId), { status: 404 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].query.get('id'), 'eq.' + photoId);
    assert.equal(calls[0].query.get('status'), 'eq.active');
    assert.equal(calls[0].query.get('company_id'), 'eq.' + COMPANY);
  });

  it('최초 판독과 현재값·수정자를 유지하고 현재 버전 이하의 이력만 최신순으로 나눠 읽는다', async () => {
    const log = Array.from({ length: 51 }, (_, i) => ({ version: 60 - i, corrected_by: '검사자', old_value: '3.50', new_value: '+002.50' }));
    const { db, calls } = fakeDatabase([photo], log, [photo], [log[50]]);
    const detail = await queryReadingDetail(db, COMPANY, photoId);
    assert.equal(detail.photo.reading.ocr_value, '3.50');
    assert.equal(detail.photo.reading.value, '+002.50');
    assert.equal(detail.history[0].corrected_by, '검사자');
    assert.equal(detail.history.length, 50);
    assert.equal(detail.before, 11);
    assert.equal(calls[1].pathname, '/rest/v1/inspection_photo_reading_history');
    assert.equal(calls[1].query.get('company_id'), 'eq.' + COMPANY);
    assert.equal(calls[1].query.get('photo_id'), 'eq.' + photoId);
    assert.equal(calls[1].query.get('order'), 'version.desc');
    const more = await queryReadingDetail(db, COMPANY, photoId, String(detail.before));
    assert.deepEqual(calls[3].query.getAll('version'), ['lte.60', 'lt.11']);
    assert.equal(more.history[0].version, 10);
    assert.equal(more.before, null);
  });

  it('같은 LOT·회차 번호여도 헤더별 행을 유지하고 항목과 단위별로 시계열을 분리한다', () => {
    const another = (id, minute, reading) => ({ ...photo, id, item: { ...item }, header: { ...header, id },
      captured_at: '2026-11-25T10:' + minute + ':00+09:00', reading });
    const report = buildReadingReport([
      another('h3', '15', { status: 'read', value: '0', unit: 'bar' }),
      another('h2', '12', { status: 'read', value: '10.1', unit: 'MPa' }),
      another('h4', '20', { status: 'read', value: '20', unit: null }),
      another('h5', '08', null), photo,
      { ...photo, id: 'secondItem', item: { ...item, id: '2', item_no: 2, sort_order: 2 } },
      { ...photo, id: 'cancelled', header: { ...header, id: 'cancel', round_status: 'cancelled' } },
      { ...photo, id: 'replaced', status: 'replaced' },
    ]);
    assert.equal(report.rows.length, 5);
    assert.equal(report.lotCount, 1);
    assert.equal(report.rows[0].photos.size, 2);
    assert.equal(report.measured, 5);
    assert.equal(report.corrected, 2);
    assert.equal(report.choices.length, 4);
    assert.equal(report.choices[0].unit, 'bar');
    const points = readingPoints(report.rows, report.choices[0]);
    assert.deepEqual(points.map(p => p.value), [2.5, null, 0]);
    assert.equal(formatMeasurement(points[0].photo.reading.value, 'bar'), '+002.50 bar');
    assert.deepEqual(unprocessedPhotos(report.rows, report.columns).map(p => p.id), ['h5']);
  });

  it('판독 중·실패한 사진은 0이나 미판독 사진으로 처리하지 않는다', () => {
    for (const reading of [null, { status: 'read', value: '' }, { status: 'read', value: '1.2 bar' },
      { status: 'unreadable' }, { status: 'failed' }, { status: 'processing' }]) {
      assert.equal(numericReading(reading), null);
      const report = buildReadingReport([{ ...photo, reading }]);
      assert.equal(report.rows.length, 1);
      assert.equal(report.choices.length, 0);
      assert.equal(unprocessedPhotos(report.rows, report.columns).length, reading ? 0 : 1);
    }
  });

  it('목록과 사진 이력 조회는 쿠키 세션을 사용하고 새로고침할 때 저장된 값을 다시 읽는다', async t => {
    const page2 = { ...photo, id: 'second' };
    const changed = { ...photo, reading: { ...photo.reading, value: '2.45' } };
    const pages = [{ rows: [photo], after: photoId }, { rows: [page2], after: null },
      { rows: [changed], after: null }, { photo: changed, history: [] }];
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      calls.push({ url, init });
      return Response.json(pages.shift());
    });
    assert.deepEqual(await fetchReadingReport({ part: 'D098010' }), [photo, page2]);
    assert.match(calls[1].url, new RegExp('after=' + photoId));
    assert.deepEqual(await fetchReadingReport({ part: 'D098010' }), [changed]);
    assert.equal((await fetchReadingDetail(photoId)).photo.reading.value, '2.45');
    assert.ok(calls.every(c => c.init.cache === 'no-store' && c.init.credentials === 'same-origin'));
  });

  it('외부 판독 요청은 사진 ID만 전송하고 연결 오류 시 재요청하지 않는다', async t => {
    const send = t.mock.method(globalThis, 'fetch', async (url, init) => {
      assert.equal(url, '/api/inspection/readings/ocr');
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(init.body), { photoId });
      throw Error('network error');
    });
    await assert.rejects(requestPhotoReading(photoId), /network error/);
    assert.equal(send.mock.callCount(), 1);
  });
});
