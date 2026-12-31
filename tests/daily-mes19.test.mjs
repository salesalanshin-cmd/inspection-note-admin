import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mapDaily} from '../lib/inspection/dailyMes.js';
const slots=[{id:'one',item_no:1},{id:'two',item_no:2}];
test('empty differs from unavailable, invalid or truncated equipment list',()=>{
  const [empty]=mapDaily({items:[]},slots);
  assert.equal(empty.mes_title,'점검 항목 미등록');
  assert.equal(empty.mes_item_code,null);
  for(const items of [null,{},[{}],Array(11).fill({})]) assert.throws(()=>mapDaily({items},slots));
});
test('mapped MES code, not the previous process slot title, controls a daily check',()=>{
  const defs=mapDaily({items:[{title:'점검',code:'A',type:'ox'},{title:'압력',code:'B',type:'numeric',unit:'MPa'}]},slots);
  assert.deepEqual(defs.map(v=>[v.item_id,v.mes_item_code,v.reading_type,v.unit]),[['one','A','ox',null],['two','B','numeric','MPa']]);
});
