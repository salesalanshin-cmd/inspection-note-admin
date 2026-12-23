import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildReviewedSkipParsedData } from '../lib/worklogReview.js';
import {
  CORRECTION_ADDED,
  CORRECTION_DELETED,
  diffReviewFields,
  normalizeDefectInput,
  isReviewQueueRow,
  qtyAccuracy,
  summarizeReviewCorrections,
  planManualAliasFixes,
  recomputeReviewReasons,
} from '../lib/worklogReview.js';
import { defectGradeBChecked } from '../lib/worklogExtract.js';
import { aliasMapKey } from '../lib/ocrAlias.js';

describe('worklog review diff', () => {
  const before = {
    work_date: '2026-09-08',
    item_code: '94500',
    lot_no: '26.09.01 1-1',
    start_time: '08:00',
    end_time: '17:00',
    qty: 100,
    task_note: null,
    process_code: 'IN',
    defect_breakdown: [{ raw_code: 'A10', code: 'A010', qty: 2 }],
  };

  it('바뀐 칸만 corrections 항목으로 만든다', () => {
    const changes = diffReviewFields(before, { ...before, qty: 120, item_code: '94501' });
    assert.deepEqual(changes.map((change) => change.field), ['item_code', 'qty']);
    assert.equal(changes.find((change) => change.field === 'qty').before, 100);
    assert.equal(changes.find((change) => change.field === 'qty').after, 120);
  });

  it('같은 값이면 수정 기록이 없다', () => {
    assert.deepEqual(diffReviewFields(before, { ...before }), []);
  });

  it('추가와 삭제는 정해진 필드 이름을 쓴다', () => {
    assert.equal(CORRECTION_ADDED, '__added__');
    assert.equal(CORRECTION_DELETED, '__deleted__');
  });
});

describe('worklog review accuracy', () => {
  it('수량 정확도는 1에서 수량 수정 행 비율을 뺀 값이다', () => {
    assert.equal(qtyAccuracy(0, 0), null);
    assert.equal(qtyAccuracy(4, 1), 0.75);
  });

  it('검토한 행 안에서만 수정 행과 수량 수정 행을 센다', () => {
    const summary = summarizeReviewCorrections(
      [[
        { row_id: 'a', field: 'qty', before: 1, after: 2 },
        { row_id: 'a', field: 'work_date', before: '2026-09-01', after: '2026-09-02' },
        { row_id: 'b', field: 'item_code', before: '1', after: '2' },
        { row_id: 'c', field: 'qty', before: 3, after: 4 },
        { row_id: 'd', field: CORRECTION_ADDED, before: null, after: {} },
        { row_id: 'e', field: 'defect_breakdown', before: [], after: [{}] },
      ]],
      ['a', 'b', 'e']
    );
    assert.equal(summary.reviewedRows, 3);
    assert.equal(summary.editedRows, 3);
    assert.equal(summary.qtyEditedRows, 1);
    assert.equal(summary.fieldCounts.qty, 2);
    assert.equal(summary.fieldCounts.work_date, 1);
    assert.equal(summary.fieldCounts.item_code, 1);
    assert.equal(summary.fieldCounts.defect_breakdown, 1);
    assert.equal(summary.qtyAccuracy, 1 - 1 / 3);
  });
});

describe('reviewed extract skip', () => {
  it('검토된 사진은 stage를 extract로 두고 건너뛴 이유를 남긴다', () => {
    assert.deepEqual(buildReviewedSkipParsedData({ stage: 'classify', form_type: 'final_inspection' }), {
      stage: 'extract',
      form_type: 'final_inspection',
      skipped_reason: 'reviewed',
    });
  });

  it('검토 대기 행은 중복이 아니고 needs_review인 행이다', () => {
    assert.equal(isReviewQueueRow({ needs_review: true, is_duplicate: false }), true);
    assert.equal(isReviewQueueRow({ needs_review: true, is_duplicate: true }), false);
    assert.equal(isReviewQueueRow({ needs_review: false, is_duplicate: false }), false);
  });
});

describe('worklog review grade', () => {
  it('저장하면 grade B를 유지하고 원문에서 다시 읽는다', () => {
    const kept = normalizeDefectInput([{ raw_code: 'A001(B)', qty: 2, grade: 'B' }]);
    assert.deepEqual(kept.breakdown, [{ raw_code: 'A001(B)', code: 'A001', qty: 2, grade: 'B' }]);
    const parsed = normalizeDefectInput([{ raw_code: 'A001 (B)', qty: 2 }]);
    assert.equal(parsed.breakdown[0].grade, 'B');
    assert.equal(parsed.breakdown[0].code, 'A001');
  });

  it('B급을 끄면 grade:null을 남기고 허용되지 않은 grade는 무시한다', () => {
    const cleared = normalizeDefectInput([{ raw_code: 'A001(B)', qty: 2, grade: null }]);
    assert.deepEqual(cleared.breakdown, [{ raw_code: 'A001(B)', code: 'A001', qty: 2, grade: null }]);
    const ignored = normalizeDefectInput([{ raw_code: 'A001', qty: 1, grade: 'A' }]);
    assert.equal(ignored.breakdown[0].grade, null);
  });

  it('저장 후 재조회하면 체크 해제가 유지된다', () => {
    const saved = normalizeDefectInput([{ raw_code: 'A001(B)', qty: 2, grade: null }]);
    assert.equal(saved.breakdown[0].grade, null);
    assert.equal(defectGradeBChecked(saved.breakdown[0]), false);
    assert.equal(defectGradeBChecked({ raw_code: 'A001(B)', code: null, qty: 2 }), true);
    assert.equal(defectGradeBChecked({ raw_code: 'A001(B)', code: 'A001', qty: 2, grade: 'B' }), true);
  });

  it('grade만 바뀌어도 corrections에 남긴다', () => {
    const before = {
      work_date: '2026-09-08',
      item_code: '94500',
      lot_no: null,
      start_time: null,
      end_time: null,
      qty: 10,
      task_note: null,
      process_code: 'IN',
      defect_breakdown: [{ raw_code: 'A001(B)', code: 'A001', qty: 2, grade: 'B' }],
    };
    const after = {
      ...before,
      defect_breakdown: [{ raw_code: 'A001(B)', code: 'A001', qty: 2, grade: null }],
    };
    const changes = diffReviewFields(before, after);
    assert.deepEqual(changes.map((change) => change.field), ['defect_breakdown']);
    assert.equal(changes[0].before[0].grade, 'B');
    assert.equal(changes[0].after[0].grade, null);
  });
});

describe('worklog review aliases', () => {
  it('수동 정정은 사전 등록 후보를 만든다', () => {
    const fixes = planManualAliasFixes({
      before: {
        item_code: '94500',
        defect_breakdown: [{ raw_code: 'A90', code: null, qty: 2 }],
      },
      after: {
        item_code: 'D070030',
        defect_breakdown: [{ raw_code: 'A009', code: 'A009', qty: 2 }],
      },
      itemCodeRaw: '94500',
    });
    assert.deepEqual(fixes, [
      { kind: 'item', rawBefore: '94500', canonical: 'D070030' },
      { kind: 'code', rawBefore: 'A90', canonical: 'A009' },
    ]);
  });

  it('이전 품번이 비어 있으면 품번 사전은 만들지 않는다', () => {
    const fixes = planManualAliasFixes({
      before: { item_code: null, defect_breakdown: [] },
      after: { item_code: 'D070030', defect_breakdown: [] },
    });
    assert.deepEqual(fixes, []);
  });

  it('사유가 해결되면 review_reasons에서 빠진다', () => {
    const aliases = new Map([
      [aliasMapKey('item', '94500'), { id: 'i1', canonical: 'D070030', auto_apply: false, hits: 1 }],
      [aliasMapKey('code', 'A90'), { id: 'c1', canonical: 'A009', auto_apply: false, hits: 1 }],
    ]);
    const open = recomputeReviewReasons({
      itemCode: '94500',
      itemCodeRaw: '94500',
      defectBreakdown: [{ raw_code: 'A90', code: null, qty: 2 }],
      aliases,
    });
    assert.equal(open.some((reason) => reason.code === 'item_suggestion'), true);
    assert.equal(open.some((reason) => reason.code === 'code_unmatched'), true);
    const closed = recomputeReviewReasons({
      itemCode: 'D070030',
      itemCodeRaw: '94500',
      defectBreakdown: [{ raw_code: 'A009', code: 'A009', qty: 2 }],
      aliases,
    });
    assert.deepEqual(closed, []);
  });

  it('수량이 상한 아래면 qty_outlier 사유가 빠진다', () => {
    const open = recomputeReviewReasons({
      itemCode: '94500',
      itemCodeRaw: '94500',
      defectBreakdown: [],
      qty: 12000,
      limitRules: new Map(),
    });
    assert.equal(open.some((reason) => reason.code === 'qty_outlier'), true);
    const closed = recomputeReviewReasons({
      itemCode: '94500',
      itemCodeRaw: '94500',
      defectBreakdown: [],
      qty: 100,
      limitRules: new Map(),
    });
    assert.equal(closed.some((reason) => reason.code === 'qty_outlier'), false);
  });
});
