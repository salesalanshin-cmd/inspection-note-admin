import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { classifyAliasImportRows } from '../lib/ocrAliasImport.js';

function statusOf(kind, rows, raw) {
  return classifyAliasImportRows(kind, rows).find((row) => row.raw === raw)?.status;
}

describe('classifyAliasImportRows', () => {
  it('빈 값과 동일 값은 제외한다', () => {
    const rows = classifyAliasImportRows('item', [
      { raw: '', canonical: 'D000001', count: 1 },
      { raw: 'ITEM-A', canonical: 'ITEM-A', count: 1 },
    ]);
    assert.equal(rows[0].status, '제외: 값 없음');
    assert.equal(rows[1].status, '제외: 동일');
  });

  it('같은 원문이 다른 정정값이면 모두 충돌이다', () => {
    const rows = classifyAliasImportRows('item', [
      { raw: 'ITEM-A', canonical: 'D000001', count: 1 },
      { raw: 'item-a', canonical: 'D000002', count: 1 },
    ]);
    assert.equal(rows.every((row) => row.status === '제외: 충돌'), true);
  });

  it('A→B 와 B→A 는 순환으로 제외한다', () => {
    const rows = classifyAliasImportRows('item', [
      { raw: 'ITEM-A', canonical: 'ITEM-B', count: 1 },
      { raw: 'ITEM-B', canonical: 'ITEM-A', count: 1 },
    ]);
    assert.equal(rows.every((row) => row.status === '제외: 순환'), true);
  });

  it('불량코드 자동·보류·불필요·복수·코드표 없음을 가른다', () => {
    assert.equal(statusOf('code', [{ raw: 'A90', canonical: 'A009', count: 2 }], 'A90'), '자동 적용');
    assert.equal(statusOf('code', [{ raw: 'A01', canonical: 'A010', count: 1 }], 'A01'), '보류(제안만)');
    assert.equal(statusOf('code', [{ raw: 'A10', canonical: 'A010', count: 1 }], 'A10'), '불필요: 규칙이 처리');
    assert.equal(statusOf('code', [{ raw: 'A01,A02', canonical: 'A001', count: 1 }], 'A01,A02'), '제외: 복수 코드');
    assert.equal(statusOf('code', [{ raw: 'A90', canonical: 'ZZ9', count: 1 }], 'A90'), '제외: 코드표에 없음');
    assert.equal(statusOf('code', [{ raw: 'A001', canonical: 'A009', count: 1 }], 'A001'), '제외');
  });

  it('품번 D 접두 보정은 자동이고 그 밖과 MQ4·L1 은 보류한다', () => {
    assert.equal(statusOf('item', [{ raw: '000001', canonical: 'D000001', count: 3 }], '000001'), '자동 적용');
    assert.equal(statusOf('item', [{ raw: 'ITEM-A', canonical: 'D000001', count: 1 }], 'ITEM-A'), '보류(제안만)');
    assert.equal(statusOf('item', [{ raw: 'MQ4-01', canonical: 'D000001', count: 1 }], 'MQ4-01'), '보류(제안만)');
    assert.equal(statusOf('item', [{ raw: 'L1-22', canonical: 'D000002', count: 1 }], 'L1-22'), '보류(제안만)');
  });
});
