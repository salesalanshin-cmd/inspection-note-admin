import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildDays} from '../lib/daybook/engine.js';
import {attachPeriods,automaticPeriods} from '../lib/daybook/r1Periods.js';
import {readBook} from '../lib/daybook/service.js';

const date='2026-12-21', time=hm=>date+'T'+hm+':00+09:00';
const roster=['A','B','C','D','E','F'];
const workers=roster.map((worker_name,i)=>({worker_name,process:i>3?'사상':'주조',default_shift:'day'}));
const attendance_daily=roster.map(worker_name=>({worker_name,work_date:date,shift:'day',judgment:'present'}));
const equipment=[{id:1,name:'1호기 (300톤)',external_code:'DC1'}];
const data={worker_directory:workers,attendance_daily,equipment};
const parts=['LH','RH','P','Q'].map(item=>({item,cavity:4}));
const casting={parts,shots:[{equipment:'DC1',date,shift:'day',count:1220}]};
const query={r1:true,r14:true,view:'day',start:date,end:date,name:'A',holidays:[],casting};
const scan=(id,worker,qtyGood,item='LH',extra={})=>({id,worker,qtyGood,item,qtyDefect:0,
  at:time('09:00'),equipment:'DC1',process:'DC',lot:id,...extra});
const line={id:'line-A',sheet_worker:'A',qty:2480,defect_qty:10,qty_kind:'work',item_code:'LH',
  lot_no:'L',process_code:'DC',work_date:date,is_duplicate:false};
const scans=[scan('L','A',2470,'LH',{qtyDefect:10}),scan('R','A',2480,'RH'),
  scan('B','B',5000,'P'),scan('C','C',5000,'Q'),scan('D','D',5000,'P'),scan('E','E',9999,'P',{process:'GR'})];

test('C1·C2 family cavity uses the sum including defects, de-duplicates paper, same-process rank and three leaders',()=>{
  const {days}=buildDays({...data,worklog_rows:[line,{...line,id:'gone',is_duplicate:true}]},
    {...query,view:'range',name:'',mobileScans:scans,admin:true});
  const [prod,defect,self,,checks]=days[0].metrics;
  assert.deepEqual([prod.value,prod.unit,prod.pieces,prod.cavity,prod.plcShots],[1240,'샷',4960,4,1220]);
  assert.deepEqual([prod.average,prod.sampleSize,prod.rank,prod.percent],[1240,4,4,100]);
  assert.deepEqual(prod.top3.map(t=>t.name),['B','C','D']);
  assert.deepEqual(defect.top3.map(t=>t.rank),[1,1,1]);
  assert.equal(defect.rank,4);
  assert.equal(self.sampleSize,6);
  assert.equal(checks.sampleSize,6);
  assert.deepEqual([days[4].metrics[0].unit,days[4].metrics[0].value],['개',9999]);
  const legacy=buildDays(data,{...query,r14:false,mobileScans:scans}).days[0].metrics[0];
  assert.equal(legacy.unit,'개'); assert.equal(legacy.rank,undefined);
});
test('family master uses the paired total only with both products at the same station',()=>{
  const family={parts:['LH','RH'].map(item=>({item,cavity:4,itemCavity:2,family:'mold'}))};
  const output=mobileScans=>buildDays(data,{...query,casting:family,mobileScans}).days[0].metrics[0];
  const left=scan('s1','A',1000),right=scan('s2','A',1000,'RH');
  const both=output([left,right]);
  assert.deepEqual([both.value,both.pieces,both.cavity],[500,2000,4]);
  const single=output([left]);
  assert.deepEqual([single.value,single.pieces,single.cavity,single.singleFamilySide],[500,1000,2,true]);
  assert.equal(output([left,{...right,equipment:'DC2'}]).value,1000);
});
test('multiple processes on one day count each result in its own unit and compare only within the primary process',()=>{
  const mobileScans=[...scans,scan('GR','A',1800,'P',{process:'GR'})];
  const day=buildDays(data,{...query,mobileScans}).days[0];
  const m=day.metrics[0];
  assert.deepEqual([day.process,m.value,m.unit,m.sampleSize,m.rank,day.metrics[1].value],['주조',1240,'샷',4,4,10]);
  assert.deepEqual(m.processOutputs.map(x=>[x.process,x.value,x.unit]),[['주조',1240,'샷'],['사상',1800,'개']]);
  const alternate=buildDays({...data,worker_directory:[{...workers[0],process:'사상'},...workers.slice(1)]},
    {...query,mobileScans}).days[0];
  assert.deepEqual([alternate.process,alternate.metrics[0].value,alternate.metrics[0].unit],['사상',1800,'개']);
});
test('C1 no fabricated zero, missing cavity excluded and no cross-process rank',()=>{
  const result=mobileScans=>buildDays(data,{...query,mobileScans}).days[0].metrics[0];
  const missing=result([scan('missing','A',16,'unknown'),...scans.slice(2)]);
  assert.deepEqual([missing.value,missing.unit,missing.missingCavity,missing.average,missing.rank],[16,'개',true,null,undefined]);
  assert.deepEqual([result([]).value,result([]).missingReason],[null,'none']);
  const sparse=result([scans[0],scans[2],scans[5]]);
  assert.equal(sparse.sampleSize,2);assert.deepEqual(sparse.top3,[]);
  const wait={...line,form_type:'casting_detail',needs_review:true};
  assert.equal(buildDays({...data,worklog_rows:[wait]},query).days[0].metrics[0].value,null);
  assert.equal(buildDays({...data,worklog_rows:[{...wait,reviewed_at:time('10:00')}]},query).days[0].metrics[0].value,620);
  const orphan={id:'req:77',worker:'A',at:time('12:00'),kind:'production',title:'원장 미확인'};
  assert.equal(buildDays(data,{...query,extras:[orphan]}).days[0].metrics[0].missingReason,'unverified');
});
test('C1 median and month weekday average use shots, never mix units, exclude holidays and missing masters',()=>{
  const old=['2026-12-07','2026-12-14','2026-12-15','2026-12-19'];
  const rows=[...attendance_daily,...old.map(work_date=>({...attendance_daily[0],work_date}))];
  const mobileScans=[scan('today','A',400),...old.map((date,i)=>scan(date,'A',[40,80,800,800][i],i===0?'unknown':'LH',{date}))];
  const report=buildDays({...data,attendance_daily:rows},{...query,mobileScans,holidays:[old[2]]});
  const m=report.days[0].metrics[0];
  assert.deepEqual([m.value,m.median,m.average,m.workDays],[100,20,60,2]);
  const month=buildDays({...data,attendance_daily:rows},{...query,start:'2026-12-01',view:'month',mobileScans});
  assert.equal(month.monthly[0].unit,'샷');assert.equal(month.monthly[0].values[6],null);
});
function dbFor(failed,conf={}) {
  const tables={...data,daybook_mes_sync:[{options:{holidays:[],holidayYears:[2026],casting,...conf},plc_at:time('19:00')}],
    daybook_source_events:scans.map(s=>({id:s.id,worker_name:s.worker,at:s.at,scan:s,kind:'production'})),
    good_reports:[{id:'self',worker_name:'A',created_at:time('09:15')}],
    worklog_rows:[line]};
  return {from(table){
    let rows=tables[table]||[],one=false;
    const q={then(done){done(table===failed ? {error:{message:'secret'}} : {data:one?rows[0]||null:rows});},
      maybeSingle(){one=true;return q;},eq(k,v){if(['worker_name','kind'].includes(k))rows=rows.filter(x=>x[k]===v);return q;},
      not(k,op,v){if(k==='kind')rows=rows.filter(x=>x[k]!==v);return q;}};
    for(const op of ['select','order','range','or','in','gte','lte','lt','limit','is','gt','filter','neq']) q[op]=()=>q;
    return q;
  }};
}
test('C3 one failed source keeps other data, names the source and omits credentials and misleading rank',async()=>{
  for(const [table,code,qty] of [['worklog_rows','worklog',1240],['daybook_source_events','scan',620],['daybook_plc','plc',1240]]){
    const r=await readBook({companyId:'company',db:dbFor(table)},query);
    assert.ok(r.warningCodes.includes(code));assert.doesNotMatch(JSON.stringify(r),/secret|일부 기록을 불러오지/);
    assert.equal(r.days[0].metrics[0].value,qty);
    assert.equal(r.days[0].metrics[2].photoCount,1);
    if(code==='plc')assert.equal(r.days[0].downtimeIncomplete,true);
    else assert.equal(r.days[0].metrics[0].rank,undefined);
  }
});
test('mobile only gets own production rank, historical communication gaps remain separate after reconnect',async()=>{
  const conf={plcObservedAt:'2026-12-24T09:00:00+09:00',plcGaps:[{start:time('09:00'),end:time('16:00')}]};
  const r=await readBook({companyId:'company',db:dbFor(null,conf)},query);
  assert.deepEqual(r.warningCodes,['plcGap']);
  assert.equal(r.days[0].downtimeIncomplete,true);assert.equal(r.days[0].utilizationPct,null);
  assert.equal(r.days[0].metrics[0].rank,4);
  assert.equal(r.days[0].metrics[1].rank,undefined);
  const other=await readBook({companyId:'company',db:dbFor(null,conf)},{...query,name:'E'});
  assert.deepEqual(other.warningCodes,[]);
});
test('catalog failures keep piece counts while excluding shot comparisons',async()=>{
  const r=await readBook({companyId:'company',db:dbFor(null,{casting:null,castingUnavailable:true})},query);
  const m=r.days[0].metrics[0];
  assert.ok(r.warningCodes.includes('equipment'));
  assert.deepEqual([m.value,m.unit,m.incomplete,m.rank,m.missingCavity],[4960,'개',true,undefined,undefined]);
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
