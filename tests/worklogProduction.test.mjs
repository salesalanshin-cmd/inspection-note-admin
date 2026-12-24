import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXTRACT_SYSTEM_PROMPT, PRODUCTION_SYSTEM_PROMPT, PRODUCTION_PROMPT_VERSION } from '../lib/ocrExtract.js';
import { buildWorklogInserts, planWorklogDedup, savesWorklogRows } from '../lib/worklogExtract.js';
import { buildWorkerNameIndex } from '../lib/worklogWorkerMatch.js';
import { archivedProductionSuggestions, validateProductionRow, listWorklogReview } from '../lib/worklogReviewData.js';
import { paperFacts } from '../lib/daybook/output.js';

const workerIndex = buildWorkerNameIndex([{ worker_name: '테스트', process: '주조' }]);
const valid = { date: '12-21', item_code: 'P1', lot_no: 'L1', sheet_worker: '테스트',
  qty: 1200, qty_unit: 'EA', qty_header: '생산 수량', confidence: 'high', defects: [{ raw_code: 'A001', qty: 5 }] };
const insert = (form_type, fields = {}) => buildWorklogInserts({
  workerIndex, parsed: { form_type, rows: [{ ...valid, ...fields }] },
  capturedYmd: '2026-12-21', companyId: 'dk', ocrResultId: 'doc', uploaderName: '촬영자',
})[0];

describe('작업일보 생산실적 판독', () => {
  it('디케이메탈 판독 v4는 4개 생산 양식만 추가한다', () => {
    assert.equal(PRODUCTION_PROMPT_VERSION, 4);
    assert.match(EXTRACT_SYSTEM_PROMPT, /다른 양식이면 rows는 빈 배열/);
    assert.match(PRODUCTION_SYSTEM_PROMPT, /qty_header/);
    assert.match(PRODUCTION_SYSTEM_PROMPT, /SHOT/);
    for (const [form, process] of Object.entries({
      casting: '주조', casting_detail: '주조', grinding: '사상', machining: '가공',
    })) {
      assert.equal(savesWorklogRows(form, false), false);
      const r = insert(form);
      assert.equal(r.qty, 1200);
      assert.equal(r.qty_kind, 'work');
      assert.equal(r.defect_qty, 5);
      assert.equal(r.process_code, process);
      assert.equal(r.needs_review, form === 'casting_detail');
    }
    assert.equal(insert('other'), undefined);
    assert.equal(insert('self_check'), undefined);
  });

  it('SHOT, 누적, 목표, 양품, 비정상 수량을 제품 수량으로 간주하지 않는다', () => {
    for (const fields of [{ qty: -1 }, { qty: true }, { qty: 1.2 }, { qty: '12:33' }, { qty: 2 ** 31 },
      { qty_unit: 'SHOT' }, { qty_header: '누적 생산량' }, { qty_header: '목표 수량' }, { qty_header: '양품수량' }]) {
      const row = insert('casting', fields);
      assert.equal(row.qty, null);
      assert.equal(row.needs_review, true);
      assert.deepEqual(paperFacts(row, name => name, '주조'), []);
    }
  });

  it('불확실한 값은 검토 후 집계하고 직접 확인한 작업자에게 귀속한다', () => {
    for (const fields of [{ date: '12-22' }, { confidence: 'medium' }, { sheet_worker: null },
      { sheet_worker: '테스투' }, { qty_unit: null }, { qty_header: null }, { item_code: null, lot_no: null },
      { defects: [{ qty: 1210 }] }]) {
      const row = insert('casting', fields);
      assert.equal(row.needs_review, true);
      assert.deepEqual(paperFacts(row, name => name, '주조'), []);
    }
    const [r] = paperFacts({ ...insert('casting_detail'), reviewed_at: '2026-12-22' }, n => n, '주조');
    assert.equal(r.worker, '테스트');
    assert.equal(r.fact.total, 1200);
  });

  it('다른 작업자, 다른 LOT, 미검토 사진은 이전 생산 일보를 대체하지 않는다', () => {
    const row = { id: 'r', ...insert('casting') };
    const first = { id: 'p', formType: 'casting', rows: [row], capturedAt: '2026-12-21T10:00:00Z' };
    const compare = fields => planWorklogDedup([first, { ...first, id: 'q',
      capturedAt: '2026-12-21T10:30:00Z', rows: [{ ...row, id: 'next', ...fields }] }]).duplicateRows;
    assert.equal(compare({}), 1);
    const other = { ...first, id: 'q', formType: 'casting_detail', capturedAt: '2026-12-21T10:30:00Z' };
    assert.equal(planWorklogDedup([first, other]).duplicateRows, 1);
    for (const fields of [{ sheet_worker: '다름' }, { lot_no: 'L2' }, { needs_review: true }]) {
      assert.equal(compare(fields), 0);
    }
  });

  it('기존 원문은 회사·양식·미추출 여부 확인 후 저장하지 않고 참고값만 반환한다', () => {
    const photo = { company: { code: 'dkmetal' }, created_at: '2026-12-21T10:30:00Z',
      parsed_data: { stage: 'extract', row_count: 0, form_type: 'grinding' },
      extracted_text: JSON.stringify({ form_type: 'grinding', rows: [valid] }) };
    const [s] = archivedProductionSuggestions(photo);
    assert.equal(s.needsReview, true);
    assert.equal(s.qty, 1200);
    assert.equal(s.workDate, '2026-12-21');
    for (const patch of [{ company: { code: 'demo' } }, { is_deleted: true },
      { extracted_text: '{"form_type":"casting"}' }, { extracted_text: 'incomplete' },
      { parsed_data: { ...photo.parsed_data, row_count: 1 } }]) {
      assert.deepEqual(archivedProductionSuggestions({ ...photo, ...patch }), []);
    }
  });

  it('사진 검토 승인 시 작업자와 작업일, 제품 수량을 반드시 확인한다', () => {
    const row = insert('machining');
    const validate = fields => validateProductionRow({ ...row, ...fields }, '2026-12-21');
    assert.deepEqual(validate({}), ['테스트']);
    for (const fields of [{ work_date: '2026-12-22' }, { sheet_worker: '' }, { item_code: null, lot_no: null },
      { qty: null }, { defect_qty: 1201 }]) assert.throws(() => validate(fields), { status: 400 });
  });

  it('검토 대기 목록에서 주조와 사상 필터를 적용해 회사별 사진을 표시한다', async () => {
    const rows = ['casting', 'grinding'].map((form, i) => ({ ...insert(form, { confidence: 'low' }), id: i, ocr_result_id: 'p' + i }));
    const supabase = { from(table) {
      let data = table === 'worklog_rows' ? rows : [{ id: 'p0', created_at: '2026-12-21T10:30:00Z' }];
      return {
        select() { return this; }, order() { return this; },
        eq(field, value) { assert.equal(field, 'company_id'); assert.equal(value, 'dk'); return this; },
        in(field, ids) { assert.deepEqual(ids, ['p0']); return this; }, not() { data = []; return this; },
        range() { return { data }; }, then(resolve) { resolve({ data }); },
      };
    } };
    const result = await listWorklogReview(supabase, 'dk', { form: 'casting' });
    assert.equal(result.summary.remainingRows, 1);
    assert.equal(result.photos[0].formType, 'casting');
  });
});
