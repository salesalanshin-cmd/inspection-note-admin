import {test} from 'node:test';
import assert from 'node:assert/strict';
import {attachPeriods,automaticPeriods} from '../lib/daybook/r1Periods.js';
import {resolveNames,reviewR1,splitEvents} from '../lib/daybook/r1Service.js';
import { readBook } from '../lib/daybook/service.js';
const date='2026-02-05',at=h=>date+'T'+h+':00+09:00';
const sample={id:'p',equipment_code:'A',start_at:at('10:00'),end_at:at('10:10'),assigned_workers:['a','b','a']};
const now=Date.parse(at('19:00'));
const roster=new Set(['a','b','c']);
const staff=[...roster].map((worker_name,i)=>({worker_name,role:i?'worker':'manager',process:'주조'}));
const day=name=>({name,date,minutes:600,clockIn:at('08:00'),clockOut:at('18:00'),events:[]});
const periods=(data,owners=new Map())=>automaticPeriods(data,owners,roster,now);
test('short stops excluded, exactly 10 minutes included for each assignee only once',()=>{
 const d=[day('a'),day('b'),day('c')];
 const p=periods([sample,{...sample,id:'short',end_at:at('10:09')}]);
 assert.equal(p.length,1);
 attachPeriods(d,[],p,new Map(),now);
 assert.deepEqual(d.map(r=>r.downtimeMinutes),[10,10,0]);
 assert.equal(d[0].events[0].plc.title,'코드 미지정');
 assert.equal(d[0].utilizationPct,98.3);
});
test('unknown owner stays pending, manual decision resolves, overlapping machine intervals are unioned',()=>{
 const r={...sample,assigned_workers:[]};
 assert.ok(periods([r])[0].pending);
 const d=day('c');
 const m=new Map([['p',{version:1,payload:{names:['c']}}]]);
 attachPeriods([d],[{id:'h',worker_name:'c',work_date:date,title:'청소',start_at:at('10:05'),end_at:at('10:15'),equipment_code:'B'}],periods([r],m),m,now);
 assert.equal(d.downtimeMinutes,15);
 assert.equal(d.events.length,2);
});
test('assigned PLC stop only links to one manual record and hides co-worker memo',()=>{
 const d=[day('a'),day('b')];
 attachPeriods(d,[{...sample,id:'h',worker_name:'a',work_date:date,memo:'private',title:'test',plc_id:'p'}],periods([sample]),new Map(),now);
 assert.equal(d[0].events.length,1); assert.equal(d[1].events.length,1);
 assert.ok(!JSON.stringify(d[1]).includes('private'));
});
test('a delayed PLC connection cannot grow the recorded time',()=>{
 const d=day('a');
 const p=automaticPeriods([{...sample,end_at:null}],new Map(),roster,Date.parse(at('10:12')));
 attachPeriods([d],[],p,new Map(),now);
 assert.equal(d.downtimeMinutes,12);
});
test('MES identity mapping is inspection-only and ambiguous display names cannot auto-assign',()=>{
 const resolve=resolveNames(staff.map(w=>({...w,display_name:'shared'})),new Map([['mes',{worker_name:'b'}]])).resolve;
 assert.equal(resolve('shared'),'shared');
 const ev=splitEvents([{worker_name:'mes',id:1,kind:'inspection'},{worker_name:'mes',id:2,kind:'production',scan:{qtyGood:5}}],resolve,{});
 assert.equal(ev.inspections[0].worker,'b');assert.equal(ev.mobileScans[0].worker,'mes');
});
function mockDb(extraInspections=[],directory=staff) {
 const audit=[];
 const tables={worker_directory:directory,daybook_mes_sync:[{options:{holidays:[],holidayYears:[2026],inspections:[{code:'A',title:'순회검사'}]},plc_at:at('18:00')}],
   daybook_plc:[sample],daybook_downtime:[],daybook_r1_latest:audit,
   good_reports:[{worker_name:'a',id:'g',created_at:at('15:00')}],
   daybook_source_events:[{worker_name:'a',id:'i',kind:'inspection',at:at('15:30'),title:'검사 · 순회검사'},...extraInspections],
   attendance_daily:staff.map(w=>({...w,work_date:date,judgment:'present',shift:'day',reviewed:true,estimated_clock_in:at('08:00'),estimated_clock_out:at('18:00')}))};
 return {audit,from(table){
   let data=tables[table]||[],one=false;
   const q={then(done){done({data:one?data[0]||null:data})},insert(row){assert.equal(table,'daybook_r1_review');audit.push(row);return {error:null}},
     maybeSingle(){one=true;return q},eq(k,v){if(['worker_name','kind','source_id'].includes(k))data=data.filter(r=>r[k]===v);return q}};
   for(const k of ['select','order','range','not','or','in','gte','lte','lt','limit','is','gt','filter','neq'])q[k]=()=>q;
   return q;
 }};
}
test('admin logistics includes rank-excluded managers without their other records or write controls',async()=>{
 const db=mockDb([{worker_name:'a',id:'req:one',kind:'move',at:at('12:00'),logistics:{
   requestId:'one',mesApplied:true,action:'lot-move',toStage:'P2',lotNo:'lot1'}},
   {worker_name:'b',id:'req:old',kind:'move',at:at('12:30')}],
   staff.map(w=>({...w,excluded:w.worker_name==='a'})));
 const ctx={db,companyId:'co',admin:true};
 const p={view:'range',name:'',start:date,end:date,r1:true,r14:true,r18:true};
 const r=await readBook(ctx,p);
 assert.equal(r.days.find(d=>d.name==='a').logisticsEvents.length,1);
 assert.equal(r.days.find(d=>d.name==='a').logistics.incomplete,false);
 assert.equal(r.days.find(d=>d.name==='b').logistics.incomplete,true);
 assert.equal(r.workers.find(w=>w.name==='a').logisticsOnly,true);
 const day=await readBook(ctx,{...p,view:'day',name:'a'});
 assert.equal(day.readOnly,true);
 assert.deepEqual(day.days[0].events.map(e=>e.kind),['logistics']);
 assert.equal(day.days[0].metrics,undefined);
 assert.ok(!(await readBook(ctx,{...p,r18:false})).days.some(d=>d.name==='a'));
});
test('R1 day, month, range, inspection list, admin queue and legacy client use one tenant',async()=>{
 const ctx={db:mockDb(),companyId:'co',admin:false};
 const p={view:'day',name:'a',start:date,end:date,r1:true};
 const r=await readBook(ctx,p);
 assert.ok(!r.warnings?.length,JSON.stringify(r.warnings));
 assert.equal(r.canReconcile,true);assert.equal(r.days[0].downtimeMinutes,10);
 assert.equal(r.inspections[0].count,1);assert.equal(r.days[0].metrics[5].key,'ai');
 assert.equal(r.days[0].events.filter(e=>e.kind==='inspection').length,1);
 assert.equal((await readBook(ctx,{...p,view:'month'})).monthly.length,6);
 assert.equal((await readBook(ctx,{...p,view:'options'})).inspections[0].count,1);
 const a=await readBook({...ctx,admin:true},{...p,view:'range',name:''});
 assert.equal(a.reviewQueue.stops.length,1);
 assert.equal((await readBook(ctx,{...p,r1:false})).days[0].metrics[4].key,'ai');
});
test('review requires manager role or web session, matched source and latest version',async()=>{
 const ctx={db:mockDb(),companyId:'co',admin:false};
 const body={name:'a',worker:'b',date,action:'reconcile',version:0,lineId:'L',scanId:'S',decision:'both'};
 const latest=async()=>({canReconcile:true,days:[{reviews:[{...body}]}]});
 for(const f of [{name:'b'},{worker:'X'},{lineId:'x'},{version:1},{action:'owner'}])
   await assert.rejects(reviewR1(ctx,{...body,...f},latest));
 assert.equal(ctx.db.audit.length,0);
 assert.deepEqual(await reviewR1(ctx,body,latest),{ok:true,version:1});
 await assert.rejects(reviewR1(ctx,body,latest));
 assert.equal(ctx.db.audit.length,1);
});

test('admin can read each unmapped MES event, never assigning it to a worker or returning it to mobile',async()=>{
 const extra=['17:00','09:00'].map((h,i)=>({worker_name:'MES-unmapped',kind:'inspection',
   id:'orphan-'+i,at:at(h),title:i?'검사 · 순회검사':'검사 · 출하검사',summary:'not for review'}));
 const ctx={db:mockDb(extra),companyId:'co',admin:true};
 const p={view:'range',name:'',start:date,end:date,r1:true};
 const result=await readBook(ctx,p);
 const row=result.reviewQueue.aliases.find(r=>r.pending);
 assert.equal(row.count,2);
 assert.equal(row.at,at('17:00'));
 assert.deepEqual(row.events,extra.map(({at,title})=>({at,title})));
 const app=await readBook({...ctx,admin:false},{...p,view:'day',name:'a'});
 assert.ok(!app.reviewQueue);
 assert.equal(app.days[0].events.filter(e=>e.kind==='inspection').length,1);
});
test('stale SHOT data with no intervals does not suggest perfect casting uptime',()=>{
 const list=['주조','가공','주조'].map((process,i)=>({...day(['c','b','a'][i]),process}));
 attachPeriods(list,[],periods([{...sample,assigned_workers:['a']}]),new Map(),now,at('14:30'));
 assert.deepEqual(list.map(d=>d.utilizationPct),[null,100,98.3]);
 assert.equal(list[0].downtimePct,null);
 assert.equal(list[2].downtimeMinutes,10);
 attachPeriods(list,[],[],new Map(),now,at('18:00'));
 assert.equal(list[0].utilizationPct,100);
});
