import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyAliasReapply, planAliasReapplyRow, previewAliasReapply } from '../lib/ocrAliasReapply.js';
import { aliasMapKey } from '../lib/ocrAlias.js';
import { baseRow, createFakeWorklogAdminClient } from './fakeWorklogAdminClient.mjs';

function aliasMap(entries) {
  return new Map(entries.map((entry) => [aliasMapKey(entry.kind, entry.raw), entry]));
}

describe('ocr alias reapply planning', () => {
  const aliases = aliasMap([
    { kind: 'item', raw: 'ITEM-A', id: 'al-item', canonical: 'D000001', auto_apply: true, hits: 0 },
    { kind: 'item', raw: 'ITEM-B', id: 'al-hold', canonical: 'D000002', auto_apply: false, hits: 0 },
    { kind: 'code', raw: 'A90', id: 'al-code', canonical: 'A001', auto_apply: true, hits: 0 },
    { kind: 'code', raw: 'ZZ1', id: 'al-sug', canonical: 'A002', auto_apply: false, hits: 0 },
  ]);

  it('검토 완료·제외 행은 바꾸지 않는다', () => {
    const opts = { kinds: ['item', 'code'], aliases, limitRules: new Map() };
    assert.equal(planAliasReapplyRow(baseRow({ reviewed_at: '2026-09-09T00:00:00.000Z' }), opts), null);
    assert.equal(planAliasReapplyRow(baseRow({ excluded: true }), opts), null);
  });

  it('제안 사전은 적용하지 않고 마스터 코드는 보존한다', () => {
    const opts = { kinds: ['item', 'code'], aliases, limitRules: new Map() };
    assert.equal(planAliasReapplyRow(baseRow({
      item_code: 'ITEM-B',
      item_code_raw: 'ITEM-B',
      defect_breakdown: [{ raw_code: 'ZZ1', code: null, qty: 1 }],
    }), opts), null);
    const keepMaster = planAliasReapplyRow(baseRow({
      item_code: 'D000001',
      item_code_raw: 'ITEM-A',
      defect_breakdown: [{ raw_code: 'A001', code: 'A001', qty: 1 }],
    }), opts);
    assert.equal(keepMaster, null);
  });

  it('auto_apply 사전만 품번과 빈 불량코드를 채운다', () => {
    const plan = planAliasReapplyRow(baseRow(), {
      kinds: ['item', 'code'],
      aliases,
      limitRules: new Map(),
    });
    assert.equal(plan.patch.item_code, 'D000001');
    assert.equal(plan.patch.item_code_source, 'alias');
    assert.equal(plan.patch.defect_breakdown[0].code, 'A001');
    assert.equal(plan.patch.defect_breakdown[0].raw_code, 'A90');
  });
});

describe('ocr alias reapply preview/apply', () => {
  function seed() {
    return createFakeWorklogAdminClient({
      worklog_rows: [
        baseRow(),
        baseRow({
          id: 'aaaaaaaa-0000-0000-0000-000000000002',
          reviewed_at: '2026-09-09T00:00:00.000Z',
          item_code: 'ITEM-A',
        }),
        baseRow({
          id: 'aaaaaaaa-0000-0000-0000-000000000003',
          excluded: true,
        }),
      ],
      ocr_alias: [
        { id: 'al-item', company_id: 'co-1', kind: 'item', raw: 'ITEM-A', canonical: 'D000001', auto_apply: true, active: true, hits: 0 },
        { id: 'al-code', company_id: 'co-1', kind: 'code', raw: 'A90', canonical: 'A001', auto_apply: true, active: true, hits: 1 },
      ],
      ocr_results: [{ id: 'photo-1', company_id: 'co-1', is_deleted: false, corrections: [] }],
    });
  }

  it('미리보기는 서버가 대상을 계산하고 DB를 바꾸지 않는다', async () => {
    const db = seed();
    const preview = await previewAliasReapply(db, 'co-1', {
      from: '2026-09-01',
      to: '2026-09-30',
      kind: 'both',
      rowIds: ['should-ignore'],
    });
    assert.equal(preview.changeRows, 1);
    assert.equal(db.tables.worklog_rows[0].item_code, 'ITEM-A');
    assert.equal(preview.samples[0].rowIdShort, 'aaaaaaaa');
  });

  it('apply 도 서버가 다시 계산하고 corrections 를 남긴다', async () => {
    const db = seed();
    const result = await applyAliasReapply(db, 'co-1', {
      from: '2026-09-01',
      to: '2026-09-30',
      kind: 'both',
      rowIds: ['aaaaaaaa-0000-0000-0000-000000000002'],
    });
    assert.equal(result.success, 1);
    assert.equal(db.tables.worklog_rows[0].item_code, 'D000001');
    assert.equal(db.tables.worklog_rows[0].item_code_raw, 'ITEM-A');
    assert.equal(db.tables.worklog_rows[1].item_code, 'ITEM-A');
    assert.equal(db.tables.ocr_results[0].corrections[0].by, 'admin');
    assert.match(db.tables.ocr_results[0].corrections[0].source, /^reapply:/);
    assert.equal(db.tables.ocr_alias.find((row) => row.id === 'al-item').hits, 1);
  });
});

describe('ocr alias reapply auth', () => {
  it('인증이 없으면 401이다', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://fixture.invalid';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'fixture';
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-only-role';
    const { POST } = await import('../app/api/worklog-review/alias/reapply/route.js');
    const response = await POST({
      cookies: { get: () => undefined },
      url: 'http://local/api/worklog-review/alias/reapply?mode=preview',
      json: async () => ({}),
    });
    assert.equal(response.status, 401);
  });
});
