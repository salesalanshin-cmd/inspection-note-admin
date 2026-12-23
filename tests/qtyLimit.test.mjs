import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_QTY_LIMIT,
  evaluateQty,
  loadLimitRules,
  resolveLimit,
} from '../lib/qtyLimit.js';

function createFakeRuleClient(rows) {
  return {
    from(table) {
      assert.equal(table, 'qty_limit_rule');
      const filters = [];
      const api = {
        select() { return api; },
        eq(column, value) {
          filters.push([column, value]);
          return api;
        },
        order() { return api; },
        range() { return api; },
        then(resolve, reject) {
          try {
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

describe('resolveLimit', () => {
  it('품번 규칙, * 규칙, 코드 기본값 순으로 고른다', () => {
    const rules = new Map([
      ['D070030', { max: 5000, action: 'exclude' }],
      ['*', { max: 8000, action: 'flag' }],
    ]);
    assert.deepEqual(resolveLimit(rules, 'D070030'), { max: 5000, action: 'exclude' });
    assert.deepEqual(resolveLimit(rules, 'OTHER'), { max: 8000, action: 'flag' });
    assert.deepEqual(resolveLimit(new Map(), 'OTHER'), {
      max: DEFAULT_QTY_LIMIT.max,
      action: DEFAULT_QTY_LIMIT.action,
    });
    assert.equal(DEFAULT_QTY_LIMIT.max, 10000);
    assert.equal(DEFAULT_QTY_LIMIT.action, 'flag');
  });
});

describe('evaluateQty', () => {
  it('qty가 상한 이상이면 이상치이고 null이면 아니다', () => {
    const rules = new Map([['*', { max: 10000, action: 'flag' }]]);
    assert.equal(evaluateQty({ qty: 10000, item_code: 'A', qty_kind: 'work' }, rules).outlier, true);
    assert.equal(evaluateQty({ qty: 9999, item_code: 'A' }, rules).outlier, false);
    assert.equal(evaluateQty({ qty: null, item_code: 'A' }, rules).outlier, false);
    assert.equal(evaluateQty({ qty: 12000, item_code: 'A', qty_kind: 'good' }, rules).outlier, true);
  });

  it('품번 규칙의 exclude를 그대로 돌려준다', () => {
    const rules = new Map([['X1', { max: 4000, action: 'exclude' }]]);
    assert.deepEqual(evaluateQty({ qty: 4000, item_code: 'X1' }, rules), {
      outlier: true,
      max: 4000,
      action: 'exclude',
    });
  });
});

describe('loadLimitRules', () => {
  it('가짜 클라이언트에서 회사 규칙을 Map으로 읽는다', async () => {
    const supabase = createFakeRuleClient([
      { company_id: 'c1', item_code: '*', max_daily_qty: 9000, action: 'flag' },
      { company_id: 'c1', item_code: 'P1', max_daily_qty: 3000, action: 'exclude' },
      { company_id: 'c2', item_code: 'P1', max_daily_qty: 1, action: 'exclude' },
    ]);
    const map = await loadLimitRules(supabase, 'c1');
    assert.deepEqual(map.get('*'), { max: 9000, action: 'flag' });
    assert.deepEqual(map.get('P1'), { max: 3000, action: 'exclude' });
    assert.equal(map.has('missing'), false);
  });
});
