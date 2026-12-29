import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deliveryBody} from '../lib/daybook/logisticsDelivery.js';
import {groupLogistics,summarizeParts} from '../lib/daybook/logistics.js';
import {buildDays} from '../lib/daybook/engine.js';
import {splitEvents} from '../lib/daybook/r1Service.js';
import {shipmentRequest,shipmentResult} from '../lib/daybook/shipmentCustomer.js';
const date='2026-12-29', stamp=(hm,day=date)=>day+'T'+hm+':00+09:00';
const uid=n=>'00000001-1111-4222-8333-'+String(n).padStart(12,'0');
const raw=(n,hm,changes={})=>({requestId:uid(n),lotId:'L'+n,lotNo:'N'+n,itemId:'AB',itemName:'Cover',
  quantity:37,fromStage:'P1',toStage:'P2',at:stamp(hm),action:'lot-move',workerName:'A',state:'done',mesApplied:true,...changes});
const source=r=>({at:r.at,kind:r.action==='lot-warehouse'?'logistics':'move',worker_name:r.workerName,
 id:'req:'+r.requestId,title:'공정이동',logistics:r});
const data={worker_directory:['A','B'].map(worker_name=>({worker_name,process:'물류',role:'worker',default_shift:'day'})),equipment:[],attendance_daily:[]};
const base={name:'A',r1:true,r14:true,r18:true,start:date,end:date,view:'day',casting:{periods:[]},holidays:[]};
test('R1 compact list counts distinct lots without leaking lot number, names, split quantities or missing tokens',()=>{
 const part=(n,itemId)=>raw(n,'08:10',{itemId});
 const first=part(1,' D094500 '),split={...first,requestId:uid(9)};
 const group=[first,part(2,'D105860'),part(3,'D094500'),split,part(4,'  null ')];
 assert.deepEqual(summarizeParts(group),['D094500 ×2','D105860','품번 미확인']);
 const [d]=run(group);
 assert.equal(d.events[0].summary,'D094500 ×2, D105860, 품번 미확인');
 assert.equal(d.events[0].logistics.rows.length,5);
 assert.deepEqual(d.logistics.day,{count:5,lots:4});
});
test('R1 lookup-only actions disappear even before historical refresh; real receipt and production remain',()=>{
 const receipt=source(raw(3,'16:46',{lotNo:'LOT-X',itemId:'PX',action:'lot-warehouse',toStage:'P1B2',quantity:2800}));
 const scans=['16:36','16:46'].map((hm,i)=>({id:'req:'+uid(i),worker_name:'A',at:stamp(hm),kind:'scan',
  title:'LOT 스캔',summary:'LOT LOT-X · 출발 null · 도착 null · 수량 0.0'}));
 const split=splitEvents([...scans,{...scans[0],kind:'mobile'},receipt,
  {...scans[0],id:'prod',kind:'production',scan:{qtyGood:7}},
  {...scans[0],id:'active',kind:'start',title:'공정 착수'}]);
 assert.equal(split.mobileScans.length,1);
 assert.deepEqual(split.extras.map(e=>e.kind),['start']);
 const opts=splitEvents([...scans,receipt]);
 const [day]=run([receipt.logistics],opts,{location_move:[{kind:'in',worker_name:'A',event_id:uid(3),move_id:'1',
  loc_code:'C36',lot_no:'LOT-X',occurred_at:receipt.at,qty:2800}]});
 assert.deepEqual(day.events.map(e=>[e.title,e.summary]),[['▣ 2동 보관 C36','PX']]);
 assert.equal(day.events[0].logistics.rows[0].quantity,2800);
 assert.equal(run([],splitEvents(scans))[0].events.length,0);
});
test('R1 an unassigned shipment with missing inspection stays confirmed and visible in both views',()=>{
 const row=raw(1,'08:16',{toStage:'CUST',missingInspection:true,customerName:'null',itemId:'PX',quantity:2391});
 const [detail]=run([row]), [range]=run([row],{view:'range',admin:true});
 const [e]=detail.events;
 assert.equal(e.title,'→ 고객사');
 assert.equal(e.summary,'PX');
 assert.equal(e.logistics.pending,false);
 assert.equal(e.logistics.rows[0].customerUnassigned,true);
 assert.equal(e.logistics.rows[0].missingInspection,true);
 assert.deepEqual(range.logisticsEvents,detail.events);
 assert.equal(detail.logistics.day.count,1);
 const [assigned]=run([{...row,customerName:'샘플'}]);
 assert.equal(assigned.events[0].title,'→ 고객사 샘플');
 assert.equal(assigned.events[0].logistics.rows[0].missingInspection,true);
});
test('R1 admin correction allowlists only customer fields, rejects invalid targets and mismatched receipts',()=>{
 const body={action:'assignShipmentCustomer',eventId:uid(1),requestId:uid(2),reason:'확인',customerId:'A'};
 const list={action:'shipmentCustomers',eventId:uid(1)};
 assert.deepEqual(shipmentRequest({...body,...list}),list);
 assert.deepEqual(shipmentRequest({...body,actor:'fake',quantity:300,customerName:'other'}),{...body,actor:'검사노트 관리자웹'});
 for(const patch of [{eventId:'bad'},{action:'correct'},{requestId:uid(1)},{requestId:null},{customerId:''},{reason:' '},{reason:'x'.repeat(251)}])
   assert.throws(()=>shipmentRequest({...body,...patch}));
 const result={eventId:uid(1),customerId:'A',customerName:'샘플'};
 assert.deepEqual(shipmentResult(body,result),result);
 for(const patch of [{eventId:uid(2)},{customerId:'B'},{customerName:null}])
   assert.throws(()=>shipmentResult(body,{...result,...patch}));
 assert.deepEqual(shipmentResult(list,{customers:[{id:'A',name:'샘플',other:'secret'}]}).customers,[{id:'A',name:'샘플'}]);
});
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
 assert.equal(groups[0].summary,'AB ×2');
 assert.equal(groups[0].logistics.rows[0].quantity,37);
 assert.equal(groups[0].logistics.rows[0].itemName,'Cover');
 assert.equal(groups.at(-1).summary,'AB');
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

test('고객사 지정은 같은 사이트의 디케이메탈 관리자만 요청할 수 있다',async t=>{
 const fixture={
   SESSION_SECRET:'offline-test-session',ADMIN_PASSWORD:'offline-only-test',
   COMPANY_CODE:'dkmetal',NEXT_PUBLIC_COMPANY_CODE:'dkmetal',
   NEXT_PUBLIC_SUPABASE_URL:'https://qa.invalid',NEXT_PUBLIC_SUPABASE_ANON_KEY:'qa',
   SUPABASE_SERVICE_ROLE_KEY:'test-role'
 };
 for(const [key,value] of Object.entries(fixture)){
   const prev=process.env[key];
   t.after(()=>{if(prev==null)delete process.env[key];else process.env[key]=prev;});
   process.env[key]=value;
 }
 const network=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected upstream');});
 const {generateSessionToken,SESSION_COOKIE_NAME}=await import('../lib/session.js');
 const {POST}=await import('../app/api/daybook/shipment-customer/route.js');
 const make=(authenticated=true,headers={})=>({
   headers:new Headers({host:'qa.invalid',origin:'https://qa.invalid','content-type':'application/json','x-company-key':'mobile',...headers}),
   cookies:{get:name=>authenticated && name===SESSION_COOKIE_NAME ? {value:generateSessionToken()} : undefined},
   json:async()=>({action:'incomingList'})
 });
 assert.equal((await POST(make(false))).status,401);
 process.env.COMPANY_CODE='other';
 assert.equal((await POST(make())).status,403);
 process.env.COMPANY_CODE='dkmetal';
 assert.equal((await POST(make(true,{origin:'https://other.invalid'}))).status,403);
 assert.equal((await POST(make(true,{'content-type':'text/plain'}))).status,415);
 assert.equal((await POST(make())).status,400);
 assert.equal(network.mock.callCount(),0);
});
