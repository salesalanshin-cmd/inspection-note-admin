import {test} from 'node:test';
import assert from 'node:assert/strict';
import {counterStatus,readCounterStatus} from '../lib/daybook/castingGoals.js';

const t = '2026-12-28T09:00:00+09:00';
const now = Date.parse(t);
const shot = (equipment,count,date='2026-12-27',shift='night')=>({equipment,date,shift,count});
function snapshot() {
  return {casting:['DC5','DC4','DC3','DC2','DC1'].map(equipment=>({equipment,plc:true})),
    observed_at:t,options_at:t,shots:[shot('DC4',1234),shot('DC5',0)],
    periods:[{...shot('DC5',0),workers:['private']}],gaps:[]};
}

test('counts valid zero separately from absent, rejected, and stale samples',()=>{
  const data=snapshot();
  data.shots.push(shot('DC1',504,'2026-12-28','day'),shot('DC2',0,'2026-12-28','day'));
  data.periods.push(shot('DC3',null,'2026-12-28','day'));
  const status=counterStatus(data,now);
  assert.deepEqual(status.connected.map(m=>[m.count,m.state]),
    [[504,'active'],[0,'zero'],[null,'gap'],[null,'missing'],[null,'missing']]);
  data.gaps=[{start:'2026-12-28T08:15:00+09:00',end:t}];
  assert.equal(counterStatus(data,now).connected[4].state,'gap');
  assert.equal(counterStatus(data,now+3600001).connected[1].state,'stale');
  data.observed_at=null;
  assert.equal(counterStatus(data,now).connected[0].state,'unknown');
});

test('MES-only crew and opposite-only positive PLC on a closed shift, both directions, no worker disclosure',()=>{
  const data=snapshot();
  data.shots.push(shot('DC4',0,'2026-12-25'),shot('DC5',510,'2026-12-25'));
  data.periods.push({...shot('DC4',0,'2026-12-25'),workers:['private']});
  const result=counterStatus(data,now);
  assert.equal(result.compared,2);
  assert.deepEqual(result.mismatches.map(r=>[r.work,r.signal,r.count]),[['DC5','DC4',1234],['DC4','DC5',510]]);
  assert.ok(!JSON.stringify(result).includes('private'));
  for (const [time,n] of [['07:59:59',1],['08:00:00',2]]) {
    const r=counterStatus(data,Date.parse('2026-12-28T'+time+'+09:00'));
    assert.equal(r.mismatches.length,n);
    assert.equal(r.shift,n===1?'night':'day');
  }
});

test('no false crossing on missing, ambiguous, unrelated or invalid evidence',()=>{
  for (const change of [
    d=>{d.periods=[];}, d=>{d.periods[0].workers=['  '];},
    d=>{d.periods.push({...shot('DC4',1234),workers:['also']});},
    d=>{d.periods[0].shift='day';}, d=>{d.periods[0].count=null;},
    d=>{d.shots.pop();}, d=>{d.shots[0].count=0;}, d=>{d.shots[1].count=2;},
    d=>{d.shots[1].count=null;}, d=>{d.shots.push(shot('DC5',0));},
    d=>{d.casting[0].plc=false;}, d=>{d.shots[0].equipment='DC2';},
  ]) {
    const d=snapshot(); change(d);
    assert.deepEqual(counterStatus(d,now).mismatches,[]);
  }
  assert.deepEqual(counterStatus(snapshot(),now+35*86400000).mismatches,[]);
});

test('single scoped snapshot and absent diagnostics remain independent of settings',async()=>{
  let result={data:snapshot()};
  const q={select:()=>q,eq:(k,v)=>{assert.deepEqual([k,v],['company_id','co']);return q;},maybeSingle:()=>result};
  const ctx={db:{from:name=>{assert.equal(name,'daybook_mes_sync');return q;}},companyId:'co'};
  assert.equal((await readCounterStatus(ctx)).total,5);
  result={error:{message:'missing'}};
  assert.equal(await readCounterStatus(ctx),null);
  assert.equal(counterStatus({}),null);
});
