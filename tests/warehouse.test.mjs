import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestions, discrepancy } from '../lib/warehouse.js';

const now=Date.parse('2026-12-28T10:00:00+09:00');
const row={loc_code:'A11',item_code:'D070030',lot_id:'x',lot_no:'L',qty:1000,
  in_time:'2026-09-01T08:00:00+09:00',last_time:'2026-12-21T08:00:00+09:00'};
const signal={lot:'x',no:'L',item:'D070030',id:'result-01',at:'2026-12-22T08:00:00+09:00',dst:'2공장 사상 실적'};
test('warehouse: valid split is not a duplicate, over-allocation is advisory',()=>{
  const stock=[row,{...row,loc_code:'E37',qty:1160}],balances=[{...row,qty:2160}];
  assert.deepEqual(discrepancy({stock,balances}),[]);
  assert.deepEqual(suggestions({stock,balances},now),[]);
  const stale=[{...row,qty:1000}];
  assert.equal(discrepancy({stock,balances:stale})[0].local,2160);
  assert.equal(suggestions({stock,balances:stale},now)[0].rule,'double');
  assert.equal(stock[1].qty,1160);
});
test('warehouse: next process, latest placement, 60 days and missing evidence',()=>{
  const stock=[row],signals=[signal];
  assert.equal(suggestions({stock,signals},now)[0].rule,'signal');
  assert.equal(suggestions({stock:[{...row,last_time:'2026-12-23'}],signals},now).length,0);
  assert.equal(suggestions({stock:[{...row,last_time:'2026-09-01'}]},now)[0].rule,'idle');
  assert.equal(suggestions({signals},now)[0].rule,'missing');
});
test('warehouse: closed findings stay closed, negative feedback defers new recommendations of the same type only',()=>{
  const stock=[row],signals=[signal];
  const [a]=suggestions({stock,signals},now);
  const reviews=[{rule:'signal',decision:'ignore',issue_key:a.key,decided_at:new Date(now).toISOString()}];
  assert.deepEqual(suggestions({stock,signals,reviews},now),[]);
  const next={stock,signals:[{...signal,id:'result-02'}],reviews};
  assert.equal(suggestions(next,now)[0].deferred,true);
  assert.equal(suggestions(next,now+8*86400000)[0].deferred,false);
});
