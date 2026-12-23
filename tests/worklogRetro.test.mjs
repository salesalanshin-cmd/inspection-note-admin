import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRowDupKey } from '../lib/worklogExtract.js';
import { evaluateQty } from '../lib/qtyLimit.js';
import { applyWorklogRetro, computeRowDupMarks, planQtyOutlierRetro, previewWorklogRetro } from '../lib/worklogRetro.js';
import { baseRow, createFakeWorklogAdminClient } from './fakeWorklogAdminClient.mjs';

describe('worklog retro rules', () => {
  it('기존 중복 키와 상한 판정을 그대로 쓴다', () => {
    const row = baseRow({ qty: 10000, item_code: 'ITEM-A' });
    assert.equal(evaluateQty(row, new Map()).outlier, true);
    assert.equal(buildRowDupKey(row), '2026-09-08|ITEM-A|LOT-1|10000|1|A90:1');
  });

  it('검토 완료 행은 수량 이상치를 바꾸지 않는다', () => {
    const planned = planQtyOutlierRetro(
      baseRow({ qty: 10000, reviewed_at: '2026-09-09T00:00:00.000Z' }),
      new Map(),
    );
    assert.equal(planned.skip, 'reviewed');
  });

  it('제외 행은 건드리지 않는다', () => {
    const planned = planQtyOutlierRetro(baseRow({ qty: 10000, excluded: true }), new Map());
    assert.equal(planned.skip, 'excluded');
  });

  it('같은 키의 두 번째 행에 dup_kind=2 를 표시한다', () => {
    const first = baseRow({ id: 'row-a', qty: 10 });
    const second = baseRow({ id: 'row-b', qty: 10 });
    const photoDup = baseRow({ id: 'row-c', qty: 10, is_duplicate: true });
    const marks = computeRowDupMarks([first, second, photoDup]);
    assert.deepEqual(marks.get('row-a'), { dup_kind: 0, dup_of: null });
    assert.deepEqual(marks.get('row-b'), { dup_kind: 2, dup_of: 'row-a' });
    assert.equal(marks.has('row-c'), false);
  });
});

describe('worklog retro preview/apply', () => {
  function seed() {
    return createFakeWorklogAdminClient({
      worklog_rows: [
        baseRow({ id: 'row-a', qty: 10000, defect_breakdown: [{ raw_code: 'A001', code: 'A001', qty: 1 }] }),
        baseRow({
          id: 'row-b',
          qty: 10000,
          defect_breakdown: [{ raw_code: 'A001', code: 'A001', qty: 1 }],
        }),
        baseRow({
          id: 'row-c',
          qty: 10000,
          reviewed_at: '2026-09-09T00:00:00.000Z',
          defect_breakdown: [{ raw_code: 'A001', code: 'A001', qty: 1 }],
        }),
      ],
      qty_limit_rule: [{ company_id: 'co-1', item_code: '*', max_daily_qty: 10000, action: 'exclude' }],
      ocr_results: [{ id: 'photo-1', company_id: 'co-1', is_deleted: false, corrections: [] }],
    });
  }

  it('미리보기는 중복 전후와 제외 건수를 보여 주고 DB를 바꾸지 않는다', async () => {
    const db = seed();
    const preview = await previewWorklogRetro(db, 'co-1', {
      from: '2026-09-01',
      to: '2026-09-30',
      qtyOutlier: true,
      rowDup: true,
    });
    assert.equal(preview.reviewedSkipped, 1);
    assert.equal(preview.outlierCount, 2);
    assert.equal(preview.excludeCount, 2);
    assert.equal(preview.dupAfter >= 1, true);
    assert.equal(preview.dupCompare73, preview.dupAfter);
    assert.equal(db.tables.worklog_rows[0].excluded, false);
  });

  it('apply 는 서버가 다시 계산하고 corrections 를 남긴다', async () => {
    const db = seed();
    const result = await applyWorklogRetro(db, 'co-1', {
      from: '2026-09-01',
      to: '2026-09-30',
      qtyOutlier: true,
      rowDup: true,
      rowIds: ['row-c'],
    });
    assert.equal(result.success > 0, true);
    assert.equal(db.tables.worklog_rows.find((row) => row.id === 'row-a').excluded, true);
    assert.equal(db.tables.worklog_rows.find((row) => row.id === 'row-c').excluded, false);
    assert.equal(db.tables.ocr_results[0].corrections[0].by, 'admin');
    assert.match(db.tables.ocr_results[0].corrections[0].source, /^retro:/);
  });
});

describe('worklog retro auth', () => {
  it('인증이 없으면 401이다', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://fixture.invalid';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'fixture';
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-only-role';
    const { POST } = await import('../app/api/worklog-review/retro/route.js');
    const response = await POST({
      cookies: { get: () => undefined },
      url: 'http://local/api/worklog-review/retro?mode=preview',
      json: async () => ({}),
    });
    assert.equal(response.status, 401);
  });
});
