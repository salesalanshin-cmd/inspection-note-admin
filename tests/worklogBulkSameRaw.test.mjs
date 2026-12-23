import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyBulkSameRaw,
  planBulkSameRawRow,
  previewBulkSameRaw,
  validateBulkSameRawInput,
} from '../lib/worklogBulkSameRaw.js';
import { baseRow, createFakeWorklogAdminClient } from './fakeWorklogAdminClient.mjs';

describe('worklog bulk same raw', () => {
  it('canonical 검증을 재사용한다', () => {
    assert.equal(validateBulkSameRawInput({ kind: 'item', raw: 'ITEM-A', canonical: 'D000001' }).canonical, 'D000001');
    assert.throws(() => validateBulkSameRawInput({ kind: 'code', raw: 'A90', canonical: 'ZZ9' }), /마스터/);
  });

  it('같은 원문의 검토 전 행만 고르고 검토 완료·제외는 건너뛴다', () => {
    const spec = validateBulkSameRawInput({ kind: 'item', raw: 'item-a', canonical: 'D000001' });
    const opts = { aliases: new Map(), limitRules: new Map() };
    assert.equal(planBulkSameRawRow(baseRow(), spec, opts).patch.item_code, 'D000001');
    assert.equal(planBulkSameRawRow(baseRow({ reviewed_at: '2026-09-09T00:00:00.000Z' }), spec, opts), null);
    assert.equal(planBulkSameRawRow(baseRow({ excluded: true }), spec, opts), null);
    assert.equal(planBulkSameRawRow(baseRow({ item_code: 'D000001', item_code_raw: 'ITEM-A' }), spec, opts), null);
  });

  it('마스터에 맞는 불량코드는 보존한다', () => {
    const spec = validateBulkSameRawInput({ kind: 'code', raw: 'A90', canonical: 'A001' });
    const plan = planBulkSameRawRow(baseRow({
      defect_breakdown: [{ raw_code: 'A90', code: 'A002', qty: 1 }],
    }), spec, { aliases: new Map(), limitRules: new Map() });
    assert.equal(plan, null);
  });

  it('apply 는 서버가 다시 계산하고 없는 사전은 제안으로 남긴다', async () => {
    const db = createFakeWorklogAdminClient({
      worklog_rows: [
        baseRow(),
        baseRow({ id: 'aaaaaaaa-0000-0000-0000-000000000002', reviewed_at: '2026-09-09T00:00:00.000Z' }),
      ],
      ocr_alias: [],
      ocr_results: [{ id: 'photo-1', company_id: 'co-1', is_deleted: false, corrections: [] }],
    });
    const preview = await previewBulkSameRaw(db, 'co-1', {
      kind: 'item',
      raw: 'ITEM-A',
      canonical: 'D000001',
      from: '2026-09-01',
      to: '2026-09-30',
      rowIds: ['nope'],
    });
    assert.equal(preview.changeRows, 1);
    const result = await applyBulkSameRaw(db, 'co-1', {
      kind: 'item',
      raw: 'ITEM-A',
      canonical: 'D000001',
      from: '2026-09-01',
      to: '2026-09-30',
      rowIds: ['aaaaaaaa-0000-0000-0000-000000000002'],
    });
    assert.equal(result.success, 1);
    assert.equal(db.tables.worklog_rows[0].item_code, 'D000001');
    assert.equal(db.tables.worklog_rows[1].item_code, 'ITEM-A');
    assert.match(db.tables.ocr_results[0].corrections[0].source, /^bulk:/);
    assert.equal(db.tables.ocr_alias[0].auto_apply, false);
    assert.equal(db.tables.ocr_alias[0].canonical, 'D000001');
  });
});

describe('worklog bulk same raw auth', () => {
  it('인증이 없으면 401이다', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://fixture.invalid';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'fixture';
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-only-role';
    const { POST } = await import('../app/api/worklog-review/bulk-same-raw/route.js');
    const response = await POST({
      cookies: { get: () => undefined },
      url: 'http://local/api/worklog-review/bulk-same-raw?mode=preview',
      json: async () => ({}),
    });
    assert.equal(response.status, 401);
  });
});
