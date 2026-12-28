import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deliveryBody} from '../lib/daybook/logisticsDelivery.js';
import {groupLogistics} from '../lib/daybook/logistics.js';
import {buildDays} from '../lib/daybook/engine.js';
import {splitEvents} from '../lib/daybook/r1Service.js';
const date='2026-12-29', stamp=(hm,day=date)=>day+'T'+hm+':00+09:00';
const uid=n=>'00000001-1111-4222-8333-'+String(n).padStart(12,'0');
const raw=(n,hm,changes={})=>({requestId:uid(n),lotId:'L'+n,lotNo:'N'+n,itemId:'AB',itemName:'Cover',
  quantity:37,fromStage:'P1',toStage:'P2',at:stamp(hm),action:'lot-move',workerName:'A',state:'done',mesApplied:true,...changes});
const source=r=>({at:r.at,kind:r.action==='lot-warehouse'?'logistics':'move',worker_name:r.workerName,
 id:'req:'+r.requestId,title:'공정이동',logistics:r});
const data={worker_directory:['A','B'].map(worker_name=>({worker_name,process:'물류',role:'worker',default_shift:'day'})),equipment:[],attendance_daily:[]};
const base={name:'A',r1:true,r14:true,r18:true,start:date,end:date,view:'day',casting:{periods:[]},holidays:[]};
function run(rows,opts={},input={},fail=[]) {
  const transports=rows.map(source);
  return buildDays({...data,...input},{...base,transports,...splitEvents(transports),...opts},fail).days;
}
test('first confirmation anchors 10 minutes; interleaved types, operators, customer, OUT and bins stay separate',()=>{
 const rows=[raw(1,'09:00'),raw(2,'09:01',{toStage:'P3'}),raw(3,'09:10'),raw(4,'09:11'),
  raw(5,'09:00',{toStage:'CUST',customerName:'가'}),raw(6,'09:02',{toStage:'CUST',customerName:'나'}),
  raw(7,'09:02',{toStage:'OUT',vendorName:'가'}),raw(8,'09:02',{toStage:'OUT'}),raw(9,'09:02',{toStage:'OUT'}),
  raw(10,'09:02',{action:'lot-warehouse',toStage:'P1B2',locCode:'C36'}),raw(11,'09:02',{action:'lot-warehouse',toStage:'P1B2',locCode:'C37'})];
 const groups=groupLogistics([...rows].reverse());
 assert.equal(groups.length,10);
 assert.equal(groups[0].summary,'N1(AB), N3(AB)');
 assert.equal(groups[0].logistics.rows[0].quantity,37);
 assert.equal(groups[0].logistics.rows[0].itemName,'Cover');
 assert.equal(groups.at(-1).summary,'N4(AB)');
 assert.equal(groups.filter(g=>g.logistics.type==='storage').length,2);
 assert.equal(groups.some(g=>g.summary.includes('Cover')||g.summary.includes('37')),false);
});
test('merged time order, one row per request; no auto-debit duplicates or warehouse double-count even after ACK',()=>{
 const first=raw(1,'09:00'), second=raw(2,'09:10',{lotId:'L1',lotNo:'N1'}), store=raw(3,'11:00',{action:'lot-warehouse',toStage:'P1B2'});
 const location_move=[first,store].map((v,i)=>({move_id:i+1,kind:i?'in':'out',loc_code:'C36',event_id:v.requestId,worker_name:'A',
    occurred_at:v.at,lot_id:v.lotId,lot_no:v.lotNo,item_code:v.itemId,qty:37}));
 const input={location_move,good_reports:[{id:'g',worker_name:'A',created_at:stamp('09:05')}]};
 const rows=[first,second,store,raw(4,'09:02',{workerName:'B'})];
 const [d]=run(rows,{},input);
 assert.deepEqual(d.events.map(r=>r.kind),['logistics','self','logistics']);
 assert.equal(d.events[2].logistics.destination,'2동 보관 C36');
 assert.deepEqual(d.logistics.day,{count:3,lots:2});
 assert.equal(d.logistics.rank,undefined);
 assert.deepEqual(run(rows,{name:'B'},input)[0].logistics.day,{count:1,lots:1});
 const range=run(rows,{view:'range',admin:true,name:''},input);
 assert.deepEqual(range[0].logisticsEvents,d.events.filter(e=>e.kind==='logistics'));
 assert.equal(range[1].logisticsEvents.length,1);
 const [old]=run(rows,{r18:false},input);
 assert.equal(old.logistics,undefined);assert.equal(old.events.filter(x=>x.kind==='move').length,2);
 assert.equal(old.events.filter(x=>x.kind==='warehouse').length,2);
 assert.deepEqual(old.metrics,d.metrics);
});
test('pending, rejected, replayed and cancelled; failure in delivery mirror does not hide a confirmed movement',()=>{
 const first=raw(1,'09:00'),pendingLogistics=['pending','pending','rejected','cancelled','done'].map((state,i)=>{
   const payload=raw(i+1,'09:01'); return {id:payload.requestId,worker_name:'A',at:payload.at,state,payload};
 });
 const [d]=run([first],{pendingLogistics});
 assert.deepEqual(d.logistics.day,{count:1,lots:1});
 assert.equal(d.events.length,2);assert.equal(d.events[1].logistics.pending,true);
 assert.deepEqual(d.events[1].logistics.rows.map(r=>[r.state,r.mesApplied]),[['pending',false],['rejected',false]]);
 const [p]=run([first],{}, {},['daybook_logistics_pending']);
 assert.equal(p.logistics.incomplete,true);assert.equal(p.logistics.day.count,1);
});
test('week starts Monday, month starts on day 1, night actions use existing work date and future events never count',()=>{
 const previous=raw(1,'20:00',{at:stamp('20:00','2026-12-27')});
 const early=raw(2,'06:05'),today=raw(3,'13:00'),later=raw(4,'13:00',{at:stamp('13:00','2026-12-30')});
 const [d]=run([previous,early,today,later]);
 assert.deepEqual([d.logistics.day.count,d.logistics.week.count,d.logistics.month.count],[1,2,3]);
 const [y]=run([previous,early,today],{view:'month',start:'2026-12-28'});
 assert.equal(y.logistics.day.count,1);
 const wed=raw(8,'12:00',{at:stamp('12:00','2027-01-01')});
 const [cross]=run([today,wed],{start:'2027-01-01',end:'2027-01-01'});
 assert.deepEqual([cross.logistics.week.count,cross.logistics.month.count],[2,1]);
});
test('delivery endpoint accepts only whitelisted untrusted mirror fields and bounded batches',()=>{
 const row=raw(1,'09:01',{at:'2026-03-05T05:00:00Z',state:'pending',privateData:'x'});
 const body=rows=>deliveryBody({name:'B',rows}).rows;
 assert.equal(body([row])[0].workerName,undefined);
 assert.equal(body([row])[0].mesApplied,undefined);
 assert.equal(body([row])[0].privateData,undefined);
 for (const edit of [{toStage:'P1'},{quantity:0},{quantity:3.5},{at:'wrong'},{state:'active'},{requestId:'a'},{action:'lot-warehouse'}])
   assert.throws(()=>body([{...row,...edit}]));
 assert.throws(()=>body([row,row]));assert.throws(()=>body(Array(31).fill(row)));
 assert.equal(body([{...row,toStage:'OUT',vendorName:'파트너'}])[0].vendorName,'파트너');
 assert.equal(body([{...row,toStage:'P1B2',action:'lot-warehouse',locCode:'C36'}])[0].locCode,'C36');
 assert.equal(body([{...row,state:'done'}])[0].lotId,undefined);
});
