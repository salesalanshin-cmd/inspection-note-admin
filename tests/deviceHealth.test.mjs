import assert from 'node:assert/strict';
import test from 'node:test';
import {belowMinimum,validPolicy,workerDeviceRows} from '../lib/inspection/deviceHealth.js';

test('native versions are numeric, never OTA/build versions', () => {
  assert.equal(belowMinimum('1.9','1.10'),true);
  assert.equal(belowMinimum('1.10.0','1.10'),false);
  assert.equal(belowMinimum('1.2','1.1.9'),false);
  assert.equal(belowMinimum('1.0',null),false);
  assert.equal(belowMinimum(null,'1.0'),false);
});
test('minimum requires a matching install target; a checkbox or client URL is not proof', () => {
  assert.equal(validPolicy({platform:'ios',minVersion:'1.0.2'}),false);
  assert.equal(validPolicy({platform:'ios',minVersion:'1.0.2',storeVerified:true}),false);
  assert.equal(validPolicy({platform:'ios',minVersion:'1.2',installVersion:'1.10'}),true);
  assert.equal(validPolicy({platform:'ios',minVersion:'1.10',installVersion:'1.2'}),false);
  assert.equal(validPolicy({platform:'ios',minVersion:'1.0',installVersion:'1.0',installUrl:'x'}),false);
  assert.equal(validPolicy({platform:'ios',minVersion:null,installVersion:null}),true);
  assert.equal(validPolicy({platform:'web',minVersion:null}),false);
  assert.equal(validPolicy({platform:'android',minVersion:'preview',storeVerified:true}),false);
});
test('all installations, workers with no report, and signed-out devices remain visible', () => {
  const result = workerDeviceRows(['A','B'], [{id:'1',worker_name:'A'}, {id:'2',worker_name:'A'}, {id:'3',worker_name:null}]);
  assert.equal(result.length,4);
  assert.deepEqual(result.filter(r=>r.worker_name==='B'),[{worker_name:'B'}]);
});

test('MES 통신 오류는 관리자만 회사·기기별로 조회하며 한국 날짜와 수신 시각을 구분한다',async t=>{
  const config={
    NEXT_PUBLIC_COMPANY_CODE:'dkmetal',COMPANY_CODE:'dkmetal',SESSION_SECRET:'test-session',ADMIN_PASSWORD:'test-only',
    NEXT_PUBLIC_SUPABASE_URL:'https://offline.invalid',NEXT_PUBLIC_SUPABASE_ANON_KEY:'test-anon',SUPABASE_SERVICE_ROLE_KEY:'test-role',
  };
  for(const [key,value] of Object.entries(config)){
    const old=process.env[key];
    t.after(()=>{if(old==null)delete process.env[key];else process.env[key]=old;});
    process.env[key]=value;
  }
  const requests=[];
  let fail=false;
  const device='11335577-ffff-4444-8888-000000000001';
  const rows=Array.from({length:51},(_,i)=>({device_id:device,event_id:String(i),kind:'timeout'}));
  const fetchMock=t.mock.method(globalThis,'fetch',async (url,options)=>{
    const u=new URL(url);
    assert.equal(u.hostname,'offline.invalid');
    assert.equal(options.method,'GET');
    if(u.pathname==='/rest/v1/company') return Response.json([{id:'tenant'}]);
    assert.equal(u.pathname,'/rest/v1/inspection_mes_errors');
    requests.push(u.searchParams);
    return fail ? Response.json({message:'private failure'},{status:400}) : Response.json(rows);
  });
  const {GET}=await import('../app/api/workers/devices/mes-errors/route.js');
  const {generateSessionToken,SESSION_COOKIE_NAME}=await import('../lib/session.js');
  const load=(params={},auth=true)=>GET({
    cookies:{get:key=>auth && key===SESSION_COOKIE_NAME ? {value:generateSessionToken()} : undefined},
    nextUrl:{searchParams:new URLSearchParams(params)},
  });
  assert.equal((await load({},false)).status,401);
  assert.equal(fetchMock.mock.callCount(),0);
  process.env.COMPANY_CODE='other';
  assert.equal((await load()).status,403);
  process.env.COMPANY_CODE='dkmetal';
  for(const params of [{device:'untrusted'},{kind:'server'},{date:'2026-02-29'},{page:'-1'},{asOf:'later'}]){
    assert.equal((await load(params)).status,400);
  }
  assert.equal(requests.length,0);
  const response=await load({device,date:'2026-12-29',kind:'timeout',company_id:'other'});
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  const first=await response.json();
  assert.equal(first.rows.length,50);
  assert.equal(first.more,true);
  const q=requests[0];
  assert.equal(q.get('company_id'),'eq.tenant');
  assert.equal(q.get('device_id'),'eq.'+device);
  assert.equal(q.get('kind'),'eq.timeout');
  assert.deepEqual(q.getAll('occurred_at'),['gte.2026-12-28T15:00:00.000Z','lt.2026-12-29T15:00:00.000Z']);
  assert.equal(q.get('received_at'),'lte.'+first.asOf);
  assert.equal(q.get('limit'),'51');
  assert.match(q.get('order'),/^occurred_at.desc,device_id.asc,event_id.asc$/);
  assert.doesNotMatch(q.get('select'),/\*|secret|payload|body|token|message|install_key/);
  rows.length=0;
  const next=await (await load({page:1,asOf:first.asOf})).json();
  assert.equal(requests[1].get('offset'),'50');
  assert.equal(requests[1].get('received_at'),'lte.'+first.asOf);
  assert.equal(requests[1].has('device_id'),false);
  assert.equal(requests[1].has('occurred_at'),false);
  assert.deepEqual(next.rows,[]);
  assert.equal(next.more,false);
  fail=true;
  const error=await load();
  assert.equal(error.status,503);
  assert.doesNotMatch(await error.text(),/private failure/);
});
