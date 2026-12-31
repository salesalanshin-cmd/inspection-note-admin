import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildDays} from '../lib/daybook/engine.js';
import {attachPeriods,automaticPeriods} from '../lib/daybook/r1Periods.js';
import {readGoals,saveGoals,readCounterStatus} from '../lib/daybook/castingGoals.js';
import {readBook,saveBook} from '../lib/daybook/service.js';

const date='2026-12-21', time=hm=>date+'T'+hm+':00+09:00';
const roster=['A','B','C','D','E','F'];
const workers=roster.map((worker_name,i)=>({worker_name,process:i>3?'사상':'주조',default_shift:'day'}));
const attendance_daily=roster.map(worker_name=>({worker_name,work_date:date,shift:'day',judgment:'present'}));
const equipment=[{id:1,name:'1호기 (300톤)',external_code:'DC1'}];
const data={worker_directory:workers,attendance_daily,equipment};
const goals=[{tonnage:150,goal:3000},{tonnage:250,goal:2500},{tonnage:350,goal:2000},{tonnage:650,goal:1700},{tonnage:800,goal:1400}];
const periods=roster.slice(0,4).map((n,i)=>({equipment:'DC'+(i+1),date,shift:'day',count:[1500,2000,1400,1200][i],
  workers:[n],tonnage:i?350:650}));
const casting={periods,machines:[{equipment:'DC1',plc:true}]};
const query={r1:true,r14:true,view:'day',start:date,end:date,name:'A',holidays:[],casting,goals};
const scan=(id,worker,qtyGood,item='LH',extra={})=>({id,worker,qtyGood,item,qtyDefect:0,
  at:time('09:00'),equipment:'DC'+(roster.indexOf(worker)+1),process:'DC',lot:id,...extra});
const line={id:'line-A',sheet_worker:'A',qty:2480,defect_qty:10,qty_kind:'work',item_code:'LH',
  lot_no:'L',process_code:'DC',work_date:date,is_duplicate:false};
const scans=[scan('L','A',2470,'LH',{qtyDefect:10}),scan('R','A',2480,'RH'),
  scan('B','B',5000,'P'),scan('C','C',5000,'Q'),scan('D','D',5000,'P'),scan('E','E',9999,'P',{process:'GR'})];

test('C1/C2 PLC ÷ mold target ranks casting irrespective of item, lot quantity and cavity',()=>{
  const {days}=buildDays({...data,worklog_rows:[line,{...line,id:'gone',is_duplicate:true}]},
    {...query,view:'range',name:'',mobileScans:scans,admin:true});
  const [prod,defect,self,,checks]=days[0].metrics;
  assert.deepEqual([prod.value,prod.unit,prod.pieces,prod.cavity,prod.plcShots],[88.24,'%',4960,undefined,1500]);
  assert.deepEqual(prod.segments,[{equipment:'DC1',equipmentName:'1호기',tonnage:650,count:1500,goal:1700}]);
  assert.deepEqual([prod.average,prod.sampleSize,prod.rank,prod.percent],[88.24,4,2,50]);
  assert.deepEqual(prod.top3.map(t=>t.name),['B','A','C']);
  assert.deepEqual(defect.top3.map(t=>t.rank),[1,1,1]);
  assert.equal(defect.rank,4);
  assert.equal(self.sampleSize,6);
  assert.equal(checks.sampleSize,6);
  assert.deepEqual([days[1].metrics[0].value,days[1].metrics[0].rank],[100,1]);
  assert.deepEqual([days[4].metrics[0].unit,days[4].metrics[0].value],['개',9999]);
  const legacy=buildDays(data,{...query,r14:false,mobileScans:scans}).days[0].metrics[0];
  assert.equal(legacy.unit,'개');assert.equal(legacy.rank,undefined);
});
test('C1-2 editing 650t 1700 to 1800 recalculates instantly without OCR, two workers receive ranks only',()=>{
  const revised=goals.map(g=>g.tonnage===650?{...g,goal:1800}:g);
  const context={...query,casting:{periods:periods.slice(0,2)},goals:revised};
  const prod=buildDays(data,context).days[0].metrics[0];
  assert.deepEqual([prod.value,prod.rank,prod.sampleSize,prod.pieces,prod.average],[83.33,2,2,null,83.33]);
  assert.deepEqual(prod.top3,[]);
});
test('C1 mixed mold changes and machine transfers are shot weighted, splitting a run is neutral',()=>{
  const period=(count,tonnage,equipment='DC1')=>({...periods[0],count,tonnage,equipment});
  const output=rows=>buildDays(data,{...query,casting:{periods:rows}}).days[0].metrics[0];
  const m=output([period(250,350),period(750,350),period(850,650,'DC4')]);
  assert.deepEqual([m.value,m.plcShots,m.segments.length],[100,1850,2]);
  assert.equal(output([period(1000,350),period(850,650)]).value,100);
  assert.equal(output([period(2400,350)]).value,120);
  assert.equal(output([period(0,350)]).value,0);
  assert.equal(output([period(null,350)]).value,null);
  const partial=output([period(800,350),period(null,650)]);
  assert.deepEqual([partial.value,partial.rank,partial.plcShots,partial.missingReason],[null,undefined,null,'counter']);
});
test('no count, unassigned or unverified mold never uses a machine rating or the directory default',()=>{
  const own=periods[0];
  const output=(period,machines=[])=>buildDays({...data,worker_directory:[{...workers[0],default_equipment_id:1}]},
    {...query,casting:{periods:period?[period]:[],machines}}).days[0].metrics[0];
  for (const [period,machines,reason] of [[null,[],'machine'],[own,[{equipment:'DC1',plc:false}],'counter'],
    [{...own,tonnage:null},[],'tonnage'],[{...own,tonnage:400},[],'goal'],[{...own,count:null},[],'counter']]){
    const m=output(period,machines);
    assert.deepEqual([m.value,m.missingReason,m.rank],[null,reason,undefined]);
  }
  const missing=buildDays(data,{...query,casting:{parts:[{item:'LH',cavity:4}],shots:[{equipment:'DC1',date,shift:'day',count:1220}]},
    mobileScans:scans}).days[0].metrics[0];
  assert.deepEqual([missing.value,missing.unit,missing.pieces,missing.plcShots],[null,'%',4960,null]);
});
test('casting maps an unassigned shift through inspection or worklog; a different named MES crew wins',()=>{
  const p={...periods[0],workers:[]},context={...query,casting:{periods:[p]}};
  const paper={...line,task_note:'작업 1호기 주조'};
  const photo={id:'x',worker_name:'A',status:'active',captured_at:time('09:15'),inspection_headers:{equipment_code:'DC1',kind:'production_condition'}};
  for (const source of [{worklog_rows:[paper]},{inspection_photos:[photo]}]) {
    assert.equal(buildDays({...data,...source},context).days[0].metrics[0].plcShots,1500);
    const other={...p,workers:['B']};
    assert.equal(buildDays({...data,...source},{...context,casting:{periods:[other]}}).days[0].metrics[0].missingReason,'assignment');
  }
});
test('exact confirmed shift photo plus the connected machine card resolves missing tonnage, without losing short MES runs',()=>{
  const p={...periods[0],workers:[],tonnage:null,count:170,allowToolLookup:true};
  const card={equipment:'DC1',item:'X-1',tonnage:650};
  const photo={id:'x',worker_name:'A',status:'active',captured_at:time('09:15'),
    inspection_headers:{equipment_code:'DC1',kind:'equipment_check',part_no:' x-1 ',round_status:'confirmed'}};
  const other=(changes)=>({...photo,id:'y',inspection_headers:{...photo.inspection_headers,...changes}});
  const output=(rows=[p],photos=[photo],cards=[card],failures=[],ctx={})=>
    buildDays({...data,inspection_photos:photos},{...query,casting:{...casting,periods:rows,toolGoals:cards},...ctx},failures).days[0].metrics[0];
  const m=output();
  assert.deepEqual([m.value,m.plcShots,m.segments[0].tonnage,m.segments[0].tonnageSource],[10,170,650,'inspection']);
  const direct={...p,workers:['A'],count:1,tonnage:650,tonnageSource:'item'};
  const combined=output([{...p,count:80},direct,{...p,count:89}]);
  assert.deepEqual([combined.value,combined.plcShots,combined.segments.length,combined.segments[0].tonnageSource],[10,170,1,'inspection']);
  assert.equal(output([p,{...direct,workers:['B']}]).value,null);
  assert.equal(output([p,direct,{...direct,workers:['B']}]).plcShots,1);
  assert.equal(output([p,{...direct,tonnage:350}]).plcShots,1);
  assert.equal(output([p,direct],[photo,{...photo,id:'b',worker_name:'B'}]).plcShots,1);
  for (const m of [output([{...p,mold:'M'}]),output([{...p,allowToolLookup:undefined}]),output([{...p,toolConflict:true}]),
    output([{...p,item:'X-10'}]),output([p],[photo,other({part_no:'X-2'})]),output([p],[other({round_status:'open'})]),
    output([p],[other({round_status:'cancelled',is_completed:true})]),output([p],[{...photo,captured_at:time('21:00')}]),
    output([p],[photo],[{...card,equipment:'DC2'}]),output([p],[photo],[card,{...card,tonnage:350}]),
    output([p],[photo],[card],['inspection_photos']),output([p],[photo],[card],[],{mobileScans:[scan('other','A',2,'X-2')]})]) {
    assert.equal(m.value,null);
    assert.equal(m.segments[0]?.tonnage??null,null);
  }
});
test('multiple processes on one day preserve units and primary process',()=>{
  const mobileScans=[...scans,scan('GR','A',1800,'P',{process:'GR'})];
  const day=buildDays(data,{...query,mobileScans}).days[0];
  const m=day.metrics[0];
  assert.deepEqual([day.process,m.value,m.unit,m.sampleSize,m.rank,day.metrics[1].value],['주조',88.24,'%',4,2,10]);
  assert.deepEqual(m.processOutputs.map(x=>[x.process,x.value,x.unit]),[['주조',88.24,'%'],['사상',1800,'개']]);
  const alternate=buildDays({...data,worker_directory:[{...workers[0],process:'사상'},...workers.slice(1)]},
    {...query,mobileScans}).days[0];
  assert.deepEqual([alternate.process,alternate.metrics[0].value,alternate.metrics[0].unit],['사상',1800,'개']);
});
test('C1 month and median use rates; a prior performance gives no rank to an unrecorded day',()=>{
  const old=['2026-12-07','2026-12-14','2026-12-15','2026-12-19'];
  const rows=[...attendance_daily,...old.map(work_date=>({...attendance_daily[0],work_date}))];
  const prior=old.map((date,i)=>({...periods[0],date,count:[170,340,850,1700][i]}));
  const options={...query,casting:{periods:[...prior,...periods]},holidays:[old[2]]};
  const sample={...data,attendance_daily:rows};
  const m=buildDays(sample,options).days[0].metrics[0];
  assert.deepEqual([m.value,m.median,m.average,m.workDays,m.rank],[88.24,15,39.41,3,2]);
  const absent=buildDays(sample,{...options,casting:{periods:prior}}).days[0].metrics[0];
  assert.deepEqual([absent.value,absent.average,absent.rank],[null,15,undefined]);
  const month=buildDays(sample,{...options,start:'2026-12-01',view:'month'});
  assert.equal(month.monthly[0].unit,'%');assert.equal(month.monthly[0].values[6],10);
});
test('no duplicated production and no fabricated zero for noncasting workers',()=>{
  const options={...query,name:'E'};
  const result=mobileScans=>buildDays(data,{...options,mobileScans}).days[0].metrics[0];
  assert.deepEqual([result([]).value,result([]).missingReason],[null,'none']);
  const orphan={id:'req:77',worker:'E',at:time('12:00'),kind:'production',title:'원장 미확인'};
  assert.equal(buildDays(data,{...options,extras:[orphan]}).days[0].metrics[0].missingReason,'unverified');
  const paper={...line,process_code:'GR',sheet_worker:'E',form_type:'grinding',needs_review:true};
  const scanE=scan('L','E',2470,'LH',{process:'GR',qtyDefect:10});
  assert.equal(buildDays({...data,worklog_rows:[paper]},options).days[0].metrics[0].value,null);
  assert.equal(buildDays({...data,worklog_rows:[{...paper,reviewed_at:time('10:00')}]},
    {...options,mobileScans:[scanE]}).days[0].metrics[0].value,2480);
});
test('R15 only worker warehouse movements are shown without affecting production',()=>{
  const row={move_id:1,worker_name:'A',occurred_at:time('11:00'),kind:'in',qty:1500,item_code:'P',lot_no:'L',loc_code:'A11'};
  const events=[row,{...row,move_id:2,kind:'out',destination:'2공장'},{...row,move_id:3,kind:'adjust'},{...row,move_id:4,worker_name:'B'}];
  const day=buildDays({...data,location_move:events},query).days[0];
  assert.deepEqual(day.events.map(e=>[e.kind,e.title]),[['warehouse','창고 보관'],['warehouse','창고 출고']]);
  assert.deepEqual(day.events[1].warehouse,{kind:'out',location:'A11',lot:'L',item:'P',qty:1500,destination:'2공장'});
  assert.equal(day.metrics[0].pieces,null);
  assert.equal(day.metrics[3].value,2);
});
function dbFor(failed,conf={},extra={}) {
  const tables={...data,casting_goals:goals.map(g=>({...g,version:1})),daybook_mes_sync:[{options:{holidays:[],holidayYears:[2026],casting,...conf},plc_at:time('19:00')}],
    daybook_source_events:scans.map(s=>({id:s.id,worker_name:s.worker,at:s.at,scan:s,kind:'production'})),
    good_reports:[{id:'self',worker_name:'A',created_at:time('09:15')}],
    worklog_rows:[line],...extra};
  return {from(table){
    let rows=tables[table]||[],one=false;
    const q={then(done){done(table===failed ? {error:{message:'secret'}} : {data:one?rows[0]||null:rows});},
      maybeSingle(){one=true;return q;},eq(k,v){if(['worker_name','kind'].includes(k))rows=rows.filter(x=>x[k]===v);return q;},
      not(k,op,v){if(k==='kind')rows=rows.filter(x=>x[k]!==v);return q;}};
    for(const op of ['select','order','range','or','in','gte','lte','lt','limit','is','gt','filter','neq']) q[op]=()=>q;
    return q;
  }};
}
test('C3 independent sources retain verified PLC performance and remove secrets',async()=>{
  for(const [table,code,qty] of [['worklog_rows','worklog',4960],['daybook_source_events','scan',2480],['daybook_plc','plc',4960],
    ['location_move','warehouse',4960]]){
    const r=await readBook({companyId:'company',db:dbFor(table)},query);
    assert.ok(r.warningCodes.includes(code));assert.doesNotMatch(JSON.stringify(r),/secret|일부 기록을 불러오지/);
    const prod=r.days[0].metrics[0];
    assert.deepEqual([prod.value,prod.pieces,prod.rank],[88.24,qty,2]);
    assert.equal(r.days[0].metrics[2].photoCount,1);
    if(code==='plc')assert.equal(r.days[0].downtimeIncomplete,true);
  }
  const partial=await readBook({companyId:'company',db:dbFor('worklog_rows')},{...query,name:'E'});
  assert.ok(partial.warnings.includes('작업일보 실적 불러오기 실패'));
  assert.deepEqual([partial.days[0].metrics[0].value,partial.days[0].metrics[0].rank],[9999,undefined]);
});
test('mobile only gets own production rank, historical communication gaps remain separate after reconnect',async()=>{
  const conf={plcObservedAt:'2026-12-24T09:00:00+09:00',plcGaps:[{start:time('09:00'),end:time('16:00')}]};
  const r=await readBook({companyId:'company',db:dbFor(null,conf)},query);
  assert.deepEqual(r.warningCodes,['plcGap']);
  assert.equal(r.days[0].downtimeIncomplete,true);assert.equal(r.days[0].utilizationPct,null);
  assert.equal(r.days[0].metrics[0].rank,2);
  assert.equal(r.days[0].metrics[1].rank,undefined);
  const other=await readBook({companyId:'company',db:dbFor(null,conf)},{...query,name:'E'});
  assert.deepEqual(other.warningCodes,[]);
});
test('catalog failures keep piece counts while excluding shot comparisons',async()=>{
  const r=await readBook({companyId:'company',db:dbFor(null,{casting:null,castingUnavailable:true})},query);
  const m=r.days[0].metrics[0];
  assert.ok(r.warningCodes.includes('shots'));
  assert.deepEqual([m.value,m.unit,m.incomplete,m.rank,m.pieces],[null,'%',true,undefined,4960]);
  const missing=await readBook({companyId:'company',db:dbFor('casting_goals')},query);
  assert.ok(missing.warningCodes.includes('goals'));
  const partial=missing.days[0].metrics[0];
  assert.deepEqual([partial.value,partial.plcShots,partial.rank,partial.missingReason],[null,1500,undefined,'goal']);
});
test('settings reject duplicate or invalid targets and stale versions without retries',async()=>{
  let calls=0;
  const db={...dbFor(),rpc:async(name,params)=>{
    calls++;
    assert.equal(name,'set_casting_goals');
    assert.equal(params.p_company_id,'tenant');
    if(params.p_version!==1)return {error:{message:'CASTING_GOALS_STALE'}};
    return {data:params.p_goals.map(g=>({...g,version:2}))};
  }};
  const ctx={companyId:'tenant',db};
  const fresh=await readGoals(ctx);
  assert.equal(fresh.version,1);
  for(const row of [{tonnage:650,goal:0},{tonnage:650,goal:1.5},{tonnage:800,goal:1800}]) {
    await assert.rejects(saveGoals(ctx,{version:1,goals:goals.map(g=>g.tonnage===650?row:g)}),e=>e.status===400);
  }
  assert.equal(calls,0);
  assert.equal((await saveGoals(ctx,fresh)).version,2);
  await assert.rejects(saveGoals(ctx,{...fresh,version:2}),e=>e.status===409);
  assert.equal(calls,2);
  const machines=[{equipment:'A',plc:true},{equipment:'B',plc:false},{equipment:'C',plc:null}];
  const q={select:()=>q,eq:()=>q,maybeSingle:()=>({data:{casting:machines}})};
  const status=await readCounterStatus({companyId:'tenant',db:{from:()=>q}});
  assert.deepEqual([status.total,status.machines.map(m=>m.equipment),status.unknown],[3,['B'],1]);
});
test('legacy mobile gets real PLC shots only, never a percentage rendered as pieces',async()=>{
  const ctx={companyId:'tenant',db:dbFor(null)};
  const legacy=await readBook(ctx,{...query,legacyMobile:true});
  const m=legacy.days[0].metrics[0];
  assert.deepEqual([m.value,m.unit,m.average,m.median,m.rank,m.plcShots],[1500,'샷',null,null,undefined,undefined]);
  const monthly=await readBook(ctx,{...query,legacyMobile:true,view:'month',start:'2026-12-01'});
  assert.deepEqual([monthly.monthly[0].unit,monthly.monthly[0].values.at(-1)],['샷',1500]);
  const modern=await readBook(ctx,query);
  assert.equal(modern.castingVersion,1);
  assert.equal(modern.days[0].metrics[0].unit,'%');
});
test('a casting assignment and only a grinding scan preserve both units with no casting pieces',()=>{
  const mobileScans=[scan('GR','A',1800,'P',{process:'GR'})];
  const day=buildDays(data,{...query,mobileScans}).days[0];
  assert.deepEqual([day.process,day.metrics[0].value,day.metrics[0].pieces],['주조',88.24,null]);
  assert.equal(day.metrics[0].processOutputs.find(x=>x.process==='사상').value,1800);
});
test('C4 REQ19 shared shift counts for each verified operator but not for an unrelated worker',async()=>{
  const plc={id:'note',equipment_code:'DC1',start_at:time('10:00'),end_at:time('10:20'),assigned_workers:[],worker_periods:[]};
  const photo=worker_name=>({id:'shot:'+worker_name,worker_name,captured_at:time('08:30'),status:'active',
    inspection_headers:{kind:'equipment_check',equipment_code:'DC1'}});
  const rows=[photo('A')], settings={casting:{periods:[{...periods[0],workers:[]}]},codes:[{code:'FIX'}],equipment:[{code:'DC1'}]};
  const tables={daybook_plc:[plc],daybook_source_events:[],inspection_photos:rows,worklog_rows:[]};
  let writes=0;
  const ctx={companyId:'tenant',db:dbFor(null,settings,tables)};
  ctx.db.rpc=async()=>{writes++;return {data:{id:'saved'}};};
  const book=await readBook(ctx,query);
  const day=book.days[0],event=day.events.find(e=>e.plc);
  assert.deepEqual([day.downtimeMinutes,event.plc.fromNote,day.metrics[0].plcShots],[20,true,1500]);
  const body={date,name:'A',equipment:'DC1',code:'FIX',start:event.at,end:event.endAt,plcId:plc.id};
  await assert.rejects(saveBook(ctx,{...body,name:'B'}),e=>e.status===409);
  await assert.rejects(saveBook(ctx,{...body,end:time('10:21')}),e=>e.status===409);
  await saveBook(ctx,body);
  assert.equal(writes,1);
  rows.push(photo('B'));
  for (const name of ['A','B']) {
    const shared=(await readBook(ctx,{...query,name})).days[0];
    assert.deepEqual([shared.downtimeMinutes,shared.metrics[0].plcShots],[20,1500]);
  }
  await assert.rejects(saveBook(ctx,{...body,name:'C'}),e=>e.status===409);
  assert.equal(writes,1);
});
test('C4 ten minute threshold applies to the final assigned window, including shift boundaries',()=>{
  const raw={id:'p',equipment_code:'DC1',start_at:time('10:00'),end_at:time('10:20'),assigned_workers:['A','B','C'],
    worker_periods:[{worker:'A',start:time('10:17'),end:time('10:20')},{worker:'B',start:time('10:10'),end:time('10:20')}]};
  const now=Date.parse(time('18:00'));
  const periods=automaticPeriods([raw],new Map(),new Set(roster),now);
  const subjects=['A','B','C'].map(name=>({name,date,events:[],clockIn:name==='C'?time('10:11'):time('08:00')}));
  attachPeriods(subjects,[],periods,new Map(),now,time('18:00'),true);
  assert.deepEqual(subjects.map(d=>[d.downtimeMinutes,d.events.length]),[[0,0],[10,1],[0,0]]);
});
test('C4 twenty minutes, actual worker windows, manual memo, MES priority, no duplicate minutes',()=>{
  const plc={id:'p',equipment_code:'DC1',start_at:time('10:00'),end_at:time('10:20'),assigned_workers:['A','B'],
    code:'repair',title:'정비',worker_periods:[{worker:'B',start:time('10:05'),end:time('10:18')}]};
  const now=Date.parse(time('18:00'));
  const periods=automaticPeriods([plc,{...plc,id:'short',end_at:time('10:09')}],new Map(),new Set(roster),now);
  const days=roster.map(name=>({name,date,events:[],minutes:600}));
  const note={id:'manual',equipment_code:'DC1',worker_name:'A',work_date:date,memo:'오일 점검',title:'확인',
    start_at:time('10:05'),end_at:time('10:15')};
  attachPeriods(days,[note],periods,new Map(),now,time('18:00'),true);
  assert.deepEqual(days.slice(0,3).map(d=>d.downtimeMinutes),[20,13,0]);
  assert.equal(days[0].events.length,1);
  assert.equal(days[0].events[0].plc.code,'repair');
  assert.match(days[0].events[0].summary,/오일 점검/);
  assert.doesNotMatch(JSON.stringify(days[1]),/오일/);
  const extended={...days[0],events:[]};
  attachPeriods([extended],[{...note,start_at:time('09:55'),end_at:time('10:25')}],periods,new Map(),now,null,true);
  assert.equal(extended.downtimeMinutes,30);assert.equal(extended.events.length,3);
});

test('REQ19 full shift takes the photographed press before the one-minute job, counter absence is not a ratio',async()=>{
  const sample=[284,1,480].map((count,i)=>({...periods[0],workers:i===1?['A']:[],count}));
  const settings={casting:{periods:[...sample,{...periods[1],workers:['A']}]},codes:[{code:'FIX'}],equipment:[{code:'DC1'}]};
  const tables={daybook_plc:[],daybook_source_events:[],inspection_photos:[
    {id:'capture',worker_name:'A',captured_at:time('08:45'),status:'active',inspection_headers:{kind:'production_condition',equipment_code:'DC1'}}
  ],worklog_rows:[]};
  const ctx={companyId:'tenant',db:dbFor(null,settings,tables)};
  const metric=(await readBook(ctx,query)).days[0].metrics[0];
  assert.deepEqual([metric.plcShots,metric.value],[765,45]);
  for (const part of sample) part.count=0;
  const day=(await readBook(ctx,query)).days[0];
  assert.deepEqual([day.metrics[0].value,day.metrics[0].missingReason,day.utilizationPct],[null,'counter',null]);
});
