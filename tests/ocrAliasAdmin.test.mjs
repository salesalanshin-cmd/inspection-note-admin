import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateAliasInput, validateQtyLimitInput } from '../lib/ocrAliasAdmin.js';
import { normKey } from '../lib/ocrAlias.js';

describe('ocr alias admin validation', () => {
  it('item/code 키는 대문자와 공백을 정규화한다', () => {
    assert.equal(normKey('item', '  d000 001 '), 'D000001');
    assert.equal(normKey('code', ' a 90 '), 'A90');
  });

  it('code canonical 은 마스터 코드여야 하고 동일값·마스터 원문은 거부한다', () => {
    const ok = validateAliasInput({ kind: 'code', raw: 'A90', canonical: 'A009' });
    assert.equal(ok.raw, 'A90');
    assert.equal(ok.canonical, 'A009');
    assert.throws(() => validateAliasInput({ kind: 'code', raw: 'A90', canonical: 'ZZ9' }), /마스터/);
    assert.throws(() => validateAliasInput({ kind: 'code', raw: 'A009', canonical: 'A009' }), /같습니다|마스터/);
    assert.throws(() => validateAliasInput({ kind: 'code', raw: 'a 001', canonical: 'A009' }), /마스터 불량코드/);
  });

  it('item 은 비어 있지 않은 정정값을 받고 동일 정규화 키는 거부한다', () => {
    const ok = validateAliasInput({ kind: 'item', raw: 'item-a', canonical: 'D000001' });
    assert.equal(ok.raw, 'ITEM-A');
    assert.equal(ok.canonical, 'D000001');
    assert.throws(() => validateAliasInput({ kind: 'item', raw: 'ITEM-A', canonical: 'item-a' }), /같습니다/);
    assert.throws(() => validateAliasInput({ kind: 'item', raw: 'ITEM-A', canonical: '  ' }), /입력/);
  });

  it('worker canonical 은 명단 이름이어야 한다', () => {
    const names = new Set(['WORKER-A']);
    const ok = validateAliasInput({ kind: 'worker', raw: ' W ', canonical: 'WORKER-A', workerNames: names });
    assert.equal(ok.raw, 'W');
    assert.throws(
      () => validateAliasInput({ kind: 'worker', raw: 'W', canonical: 'WORKER-B', workerNames: names }),
      /명단/,
    );
  });

  it('수량 상한은 양수와 action 을 검사한다', () => {
    assert.deepEqual(validateQtyLimitInput({ item_code: '*', max_daily_qty: 10000, action: 'flag' }), {
      item_code: '*',
      max_daily_qty: 10000,
      action: 'flag',
    });
    assert.throws(() => validateQtyLimitInput({ item_code: 'ITEM-A', max_daily_qty: 0, action: 'flag' }), /0보다/);
  });
});

describe('ocr alias admin auth', () => {
  it('인증이 없으면 401이다', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://fixture.invalid';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'fixture';
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-only-role';
    const { GET: getAlias } = await import('../app/api/worklog-review/alias/route.js');
    const response = await getAlias({
      cookies: { get: () => undefined },
      url: 'http://local/api/worklog-review/alias',
    });
    assert.equal(response.status, 401);
    const body = await response.json();
    assert.equal(body.error, '인증이 필요합니다.');
  });
});
