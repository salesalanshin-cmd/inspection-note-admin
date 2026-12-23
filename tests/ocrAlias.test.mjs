import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aliasMapKey,
  bumpHits,
  normKey,
  registerManualFix,
  resolveWithAlias,
} from '../lib/ocrAlias.js';

function createFakeAliasClient(initial = []) {
  const rows = initial.map((row) => ({ ...row }));
  return {
    rows,
    from(table) {
      assert.equal(table, 'ocr_alias');
      const filters = [];
      let pendingUpdate = null;
      let pendingInsert = null;
      const api = {
        select() { return api; },
        insert(row) {
          pendingInsert = row;
          return api;
        },
        update(patch) {
          pendingUpdate = patch;
          return api;
        },
        eq(column, value) {
          filters.push([column, value]);
          return api;
        },
        in() { return api; },
        order() { return api; },
        range() { return api; },
        async maybeSingle() {
          const found = rows.find((row) => filters.every(([column, value]) => row[column] === value));
          if (pendingUpdate && found) Object.assign(found, pendingUpdate);
          return { data: found || null, error: null };
        },
        then(resolve, reject) {
          try {
            if (pendingInsert) {
              rows.push({ id: `id-${rows.length + 1}`, ...pendingInsert });
              resolve({ data: pendingInsert, error: null });
              return;
            }
            if (pendingUpdate) {
              const found = rows.find((row) => filters.every(([column, value]) => row[column] === value));
              if (found) Object.assign(found, pendingUpdate);
              resolve({ data: found || null, error: null });
              return;
            }
            const matched = rows.filter((row) => filters.every(([column, value]) => row[column] === value));
            resolve({ data: matched, error: null });
          } catch (err) {
            reject(err);
          }
        },
      };
      return api;
    },
  };
}

describe('normKey', () => {
  it('item/code 는 대문자와 공백 제거, worker 는 trim 만', () => {
    assert.equal(normKey('item', '  d070 030 '), 'D070030');
    assert.equal(normKey('code', ' a 01 '), 'A01');
    assert.equal(normKey('worker', '  홍 길동 '), '홍 길동');
    assert.equal(normKey('item', '   '), '');
  });
});

describe('resolveWithAlias', () => {
  it('auto_apply true/false 행을 그대로 돌려준다', () => {
    const map = new Map([
      [aliasMapKey('code', 'A01'), { id: 'a1', canonical: 'A010', auto_apply: true, hits: 2 }],
      [aliasMapKey('item', '94500'), { id: 'i1', canonical: 'D070030', auto_apply: false, hits: 1 }],
    ]);
    assert.deepEqual(resolveWithAlias('code', 'a 01', map), {
      canonical: 'A010',
      auto_apply: true,
      id: 'a1',
    });
    assert.deepEqual(resolveWithAlias('item', '94500', map), {
      canonical: 'D070030',
      auto_apply: false,
      id: 'i1',
    });
    assert.equal(resolveWithAlias('code', 'ZZ', map), null);
  });
});

describe('registerManualFix', () => {
  it('신규는 auto_apply=false, source=manual, hits=1 로 넣는다', async () => {
    const supabase = createFakeAliasClient();
    const result = await registerManualFix(supabase, 'c1', {
      kind: 'item',
      rawBefore: '94500',
      canonical: 'D070030',
      user: 'admin',
    });
    assert.equal(result.created, true);
    assert.equal(supabase.rows.length, 1);
    assert.equal(supabase.rows[0].auto_apply, false);
    assert.equal(supabase.rows[0].source, 'manual');
    assert.equal(supabase.rows[0].hits, 1);
    assert.equal(supabase.rows[0].raw, '94500');
  });

  it('이미 있으면 hits만 올리고 canonical·auto_apply는 유지한다', async () => {
    const supabase = createFakeAliasClient([{
      id: 'x1',
      company_id: 'c1',
      kind: 'code',
      raw: 'A90',
      canonical: 'A009',
      hits: 3,
      auto_apply: true,
    }]);
    const result = await registerManualFix(supabase, 'c1', {
      kind: 'code',
      rawBefore: 'A90',
      canonical: 'A009',
      user: 'admin',
    });
    assert.equal(result.bumped, true);
    assert.equal(supabase.rows[0].hits, 4);
    assert.equal(supabase.rows[0].canonical, 'A009');
    assert.equal(supabase.rows[0].auto_apply, true);
  });

  it('canonical이 다르면 덮어쓰지 않고 무시한다', async () => {
    const supabase = createFakeAliasClient([{
      id: 'x1',
      company_id: 'c1',
      kind: 'code',
      raw: 'A90',
      canonical: 'A009',
      hits: 3,
      auto_apply: false,
    }]);
    const result = await registerManualFix(supabase, 'c1', {
      kind: 'code',
      rawBefore: 'A90',
      canonical: 'A010',
      user: 'admin',
    });
    assert.equal(result.ignored, true);
    assert.equal(supabase.rows[0].canonical, 'A009');
    assert.equal(supabase.rows[0].hits, 3);
  });
});

describe('bumpHits', () => {
  it('실패해도 throw 하지 않는다', async () => {
    const supabase = {
      from() {
        return {
          select() { return this; },
          eq() { return this; },
          update() { return this; },
          async maybeSingle() { return { data: null, error: { message: 'fail' } }; },
        };
      },
    };
    await bumpHits(supabase, ['missing']);
  });
});
