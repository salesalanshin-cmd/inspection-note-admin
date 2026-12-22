import test from 'node:test';
import assert from 'node:assert/strict';
import { addStops, parameters, confirmedMinutes, stopBody } from '../lib/daybook/stops.js';
import { readBook, saveBook, signPhotos } from '../lib/daybook/service.js';

const date = '2026-01-02';
const name = '담당A';
const at = hm => date + 'T' + hm + ':00+09:00';
const stop = { worker_name:name, work_date:date, equipment_code:'DC1', id:'id01',
  start_at:at('10:00'), end_at:null, title:'수리', code:'R', version:1, synced_version:0 };
const body = { name, date, equipment:'DC1', start:at('10:00'), end:null, code:'R', requestId:'example_01', memo:'ซ่อม' };
const query = (q, admin = false) => parameters(new URLSearchParams({ start:date, ...q }), admin);

test('a phone can load one named calendar, never the directory or change history', () => {
  assert.throws(() => query({view:'range'}), {status:403});
  assert.throws(() => query({view:'history', name}), {status:403});
  assert.throws(() => query({view:'day'}));
  assert.throws(() => query({view:'day', start:'2026-02-31', name}));
  assert.equal(query({name,view:'range',end:'2026-02-01'}).end,'2026-02-01');
  assert.throws(() => query({view:'range',end:'2026-02-02'},true));
  assert.equal(query({name,view:'month',start:'2024-02-08'}).end,'2024-02-29');
});

test('night work date and original timestamps are preserved, client cannot claim admin', () => {
  const raw = {...body, start:'2026-01-03T01:00:12.123+09:00', translation:'정정', actor:'타인', admin:true};
  assert.deepEqual(stopBody(raw,false), {...body,start:raw.start});
  assert.equal(stopBody(raw,true).translation,raw.translation);
  assert.throws(() => stopBody(body,true));
  assert.throws(() => stopBody({...body, start:'2026-01-03T12:00:00+09:00'},false));
  assert.throws(() => stopBody({...body, end:at('09:00')},false));
  assert.throws(() => stopBody({...body, start:date+'T11:12:00'},false));
});

test('PLC is clipped to attendance, suppressed on overlap, and never counted', () => {
  const day = { date, clockIn:at('08:30'), clockOut:at('16:00'),
    events:[{kind:'in',at:at('08:30')},{kind:'defect',at:at('10:15')},{kind:'out',at:at('16:00')}] };
  addStops(day,[stop],[{...stop,id:'p1',start_at:at('07:00'),end_at:at('09:50')},
    {...stop,id:'p2',start_at:at('09:50'),end_at:at('11:00')}],[stop]);
  assert.deepEqual(day.events.map(e=>e.kind),['in','plc','downtime','defect','out']);
  assert.equal(Date.parse(day.events[1].plc.start),Date.parse(day.clockIn));
  assert.equal(day.events[2].downtime.suggestedEnd,at('10:15'));
  assert.equal(day.events[2].downtime.synced,false);
  assert.equal(confirmedMinutes([stop]),0);
  assert.equal(confirmedMinutes([{...stop,end_at:at('11:30')},
    {...stop,equipment_code:'DC2',start_at:at('10:30'),end_at:at('11:55')}]),115);
});

test('signing never returns a raw URL, duplicate paths are signed once', async () => {
  const events = ['a','b','a'].map(image => ({image,bucket:'defect-images'}));
  const db = {storage:{from:b=>({createSignedUrls:async paths=>{
    assert.equal(b,'defect-images'); assert.deepEqual(paths,['a','b']);
    return {data:[{path:'a',signedUrl:'https://example.test/a'}, {error:'missing'}]};
  }})}};
  assert.equal(await signPhotos(db,events),false);
  assert.deepEqual(events.map(e=>e.image),['https://example.test/a',null,'https://example.test/a']);
});

function context(extraWorkers = []) {
  const tables = {
    worker_directory:[{worker_name:name},{worker_name:'담당B'},{worker_name:'퇴사',removed:true},...extraWorkers],
    daybook_mes_sync:[{options:{equipment:[{code:'DC1'}],codes:[{code:'R'}]}}],
    daybook_source_events:[{id:1,worker_name:name,at:at('12:00'),kind:'production',equipment_code:'DC1',summary:'999개'}],
    daybook_downtime:[stop],
  };
  const calls=[];
  const db = {
    from(table) {
      let data = tables[table] || [];
      let scoped = false;
      const q = {
        eq(k,v) {
          if (k === 'company_id') { assert.equal(v,'tenant'); scoped=true; }
          if (k === 'worker_name') data = data.filter(row=>row.worker_name===v);
          return q;
        },
        maybeSingle(){data=data[0] || null;return q;},
        then(resolve){assert.ok(scoped);resolve({data});},
      };
      for(const method of ['select','in','not','is','gte','lte','lt','order','or','limit','range']) q[method]=()=>q;
      return q;
    },
    rpc:async (method,params)=> { calls.push({method,params});return {data:stop}; },
  };
  return {admin:false,db,companyId:'tenant',calls};
}

test('MES activity contributes to the timeline and next timestamp, never the six indicators',async()=>{
  const ctx=context();
  const day = await readBook(ctx,query({view:'day',name}));
  assert.equal(day.days.length,1);
  assert.equal(day.workers,undefined);
  assert.equal(day.days[0].metrics[0].value,null);
  assert.equal(day.days[0].metrics[3].value,1);
  assert.equal(day.days[0].events[1].summary,'999개');
  assert.equal(day.open[0].suggestedEnd,at('12:00'));
  assert.equal(day.defaultEquipment,'DC1');
  assert.deepEqual(day.warnings,undefined);
  await assert.rejects(readBook(ctx,query({view:'day',name:'퇴사'})),{status:404});
  const admin = await readBook({...ctx,admin:true},query({view:'range'},true));
  assert.equal(admin.workers.length,2);
  assert.equal(admin.days.length,2);
});

test('AI unavailability preserves original memo and an ambiguous failure is never retried',async()=>{
  const ctx=context();
  await saveBook(ctx,body,async()=>{throw Error('AI timeout');});
  assert.equal(ctx.calls.length,1);
  assert.equal(ctx.calls[0].params.p_body.memo,body.memo);
  assert.equal(ctx.calls[0].params.p_translation,null);
  assert.equal(ctx.calls[0].params.p_admin,false);
  let attempts=0;
  ctx.db.rpc=async()=>{attempts++;return {error:{message:'connection lost'}};};
  await assert.rejects(saveBook(ctx,body,async()=> '수리'),{status:503});
  assert.equal(attempts,1);
});

const manager = '팀장';
const hidden = '집계제외관리';
const roster = [
  { worker_name:manager, role:'manager', display_name:'관리 담당', process:'주조' },
  { worker_name:hidden, role:'manager', excluded:true, default_equipment_id:null },
  { worker_name:'제외검사자', role:'inspector', excluded:true },
  { worker_name:'퇴사관리', role:'manager', removed:true },
];

test('a current manager excluded from peer counts still has their own daily, weekly and monthly views',async()=>{
  const ctx=context(roster);
  for (const [view, length] of [['day',1],['range',7],['month',31]]) {
    const r=await readBook(ctx,query({name:hidden,view,end:'2026-01-08'}));
    assert.equal(r.days.length,length);
    assert.ok(r.days.every(d=>d.name===hidden && d.metrics.length===6 && d.metrics.every(m=>m.percent==null)));
    if (view==='month') assert.equal(r.monthly.length,6);
    assert.equal(r.readOnly,true);
    assert.deepEqual(r.codes,[]);
    assert.equal(r.workers,undefined);
  }
  await assert.rejects(saveBook(ctx,{...body,name:hidden},async()=>null),{status:404});
  assert.equal(ctx.calls.length,0);
  const web=await readBook({...ctx,admin:true},query({view:'range'},true));
  assert.ok(!web.days.some(d=>d.name===hidden));
  assert.ok(!web.workers.some(d=>d.name===hidden));
});

test('manager selector validates the current directory role, preserves worker keys, and hides excluded peers',async()=>{
  const ctx=context(roster);
  for (const user of [manager,hidden]) {
    const data=await readBook(ctx,query({name:user,view:'workers'}));
    assert.equal(data.manager,true);
    assert.deepEqual(data.workers.find(w=>w.name===manager),{name:manager,displayName:'관리 담당',process:'주조'});
    assert.ok(data.workers.every(w=>[manager,user,name,'담당B'].includes(w.name)));
    assert.ok(data.workers.some(w=>w.name===user));
    assert.ok(data.workers.some(w=>w.name===name));
  }
  await assert.rejects(readBook(ctx,query({name,view:'workers'})),{status:403});
  for (const user of ['퇴사관리','제외검사자','관리 담당']) {
    await assert.rejects(readBook(ctx,query({name:user,view:'workers'})),{status:404});
  }
});

test('selected single-person report matches web and cannot supply cross-worker edit options',async()=>{
  const ctx=context(roster);
  for(const view of ['day','month','range']) {
    const request={name,view,end:'2026-02-01'};
    const web=await readBook({...ctx,admin:true},query(request,true));
    const mobile=await readBook(ctx,query({...request,name:hidden,subject:name}));
    assert.deepEqual(mobile.days,web.days);
    if(view==='range') assert.equal(mobile.days.length,31);
    assert.equal(mobile.readOnly,true);
    assert.deepEqual(mobile.open,[]);
    assert.deepEqual(mobile.equipment,[]);
    assert.equal(mobile.workers,undefined);
  }
  await assert.rejects(readBook(ctx,query({name,view:'range',subject:manager,role:'manager'})),{status:403});
  await assert.rejects(readBook(ctx,query({name:manager,subject:hidden})),{status:404});
  assert.throws(()=>query({name:manager,view:'history',subject:name}),{status:403});
  assert.throws(()=>query({name:manager,view:'options',subject:name}),{status:403});
  assert.throws(()=>query({name:manager,view:'range',subject:name,end:'2026-02-02'}),{status:400});
  assert.throws(()=>query({name:manager,view:'range',subject:''}),{status:403});
  assert.throws(()=>stopBody({...body,subject:manager},false),{status:403});
  assert.equal(ctx.calls.length,0);
});
