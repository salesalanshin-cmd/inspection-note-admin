import test from 'node:test';
import assert from 'node:assert/strict';
import { feedbackCsv,listCatalog,recordFollowup,reviewLimit,trainingDraft,catalogImage,exportFeedback } from '../lib/limitCatalog.js';
import { catalogPhotoPath,readCatalogPhoto } from '../lib/limitPhoto.js';

const tenant='d932fb0d-a7f6-425a-aa0d-f0800eb69d7e';
const id='bbca171d-4e86-436d-9492-970fb679ec81';
const row={source_type:'defect',id,stamp:'8'.repeat(32),kind:'ok',defect_code:'bad',item_id:' ABC ',manager:' QA ',reason:'흠집 아님'};
function fixture(answer) {
  const calls=[];
  function resolve(call){calls.push(call);return answer(call);}
  return {calls,rpc(name,params){return resolve({name,params});},from(name){
    const r={name,filters:{},sort:[]};
    return {
      select(fields,mode){r.fields=fields;r.mode=mode;return this;},
      eq(key,value){r.filters[key]=value;return this;},
      in(key,value){r.filters[key]=value;return this;},
      is(key,value){r.filters[key]=value;return this;},
      order(key){r.sort.push(key);return this;},
      ilike(key,value){r.filters[key]=value;return this;},
      lte(key,value){r.filters[key]=value;return this;},
      range(a,b){return resolve({...r,range:[a,b]});},
      maybeSingle(){return resolve(r);},
      insert(payload){return resolve({...r,payload});},
    };
  }};
}

test('Catalog filters by company and source without leaking raw object URLs',async()=>{
  const db=fixture(()=>({data:[],count:314}));
  const res=await listCatalog(db,tenant,new URLSearchParams('source=good&kind=ok&page=3&q=F_01&unassigned=1'));
  const [req]=db.calls;
  assert.equal(req.name,'defect_limit_catalog');
  assert.deepEqual(req.filters,{company_id:tenant,source_type:'good',kind:'ok',item_id:null,active:true,search_text:'%F\\_01%'});
  assert.deepEqual(req.range,[48,71]);
  assert.doesNotMatch(req.fields,/image_url|media_key|company_id/);
  assert.equal(res.total,314);
  for(const q of ['page=-1','page=0','page=1.2','pending=admin','source_id=bad','kind=false','source=manual']){
    await assert.rejects(listCatalog(db,tenant,new URLSearchParams(q)));
  }
});

test('History filters by event source and outstanding follow-up',async()=>{
  const db=fixture(()=>({data:[],count:0}));
  await listCatalog(db,tenant,new URLSearchParams({view:'history',source_id:id,source:'manual',pending:'training'}));
  assert.deepEqual(db.calls[0].filters,{company_id:tenant,source_type:'manual',source_id:id,training_at:null});
  assert.equal(db.calls[0].name,'defect_limit_mes_feedback');
});

test('Review requires a stamped version, identified manager and reason, and OK clears NG code',async()=>{
  const db=fixture(()=>({data:id}));
  for(const patch of [{stamp:''},{kind:'xx'},{id:'5'},{source_type:'fake'},{manager:' '},{reason:''},{kind:'ng',defect_code:'bad'}]){
    await assert.rejects(reviewLimit(db,tenant,{...row,...patch}));
  }
  assert.equal(db.calls.length,0);
  await reviewLimit(db,tenant,{...row,company_id:id});
  const {name,params}=db.calls[0];
  assert.equal(name,'review_defect_limit');
  assert.equal(params.p_company_id,tenant);
  assert.equal(params.p_manager,'QA');
  assert.equal(params.p_code,null);
  assert.equal(params.p_item_id,'ABC');
  await reviewLimit(db,tenant,{...row,source_type:'good',kind:'ng',defect_code:'MC002'});
  assert.equal(db.calls[1].params.p_code,'MC002');
});

test('Do not repeat a rejected, stale or ambiguous write',async()=>{
  for(const code of ['23505','P0001','23514','P0002','UNKNOWN']){
    const db=fixture(()=>({error:{code}}));
    await assert.rejects(reviewLimit(db,tenant,row),err=>err.status===(code==='UNKNOWN'?503:409));
    assert.equal(db.calls.length,1);
  }
});

test('Follow-ups are separate immutable confirmations scoped by the server',async()=>{
  const db=fixture(()=>({data:null}));
  const data={id,manager:'QA',channel:'mes',comment:'완료',company_id:id};
  await recordFollowup(db,tenant,data);
  assert.deepEqual(db.calls[0].payload,{company_id:tenant,event_id:id,manager:'QA',channel:'mes',comment:'완료'});
  assert.equal(db.calls[0].name,'defect_limit_followups');
  await assert.rejects(recordFollowup(db,tenant,{...data,comment:' '}));
  await assert.rejects(recordFollowup(db,tenant,{...data,channel:'unknown'}));
  await assert.rejects(recordFollowup(fixture(()=>({error:{code:'23505'}})),tenant,data),{status:409});
});

test('Allow only corresponding good picture paths, restrict event to the old snapshot',async()=>{
  process.env.NEXT_PUBLIC_SUPABASE_URL='https://example.supabase.co';
  const src={source_type:'good',image_url:'https://example.supabase.co/storage/v1/object/public/defect-images/good/good_1234.jpg',file_name:'good_1234.jpg'};
  assert.equal(catalogPhotoPath(src),'good/good_1234.jpg');
  for(const path of ['https://evil.example/','good/%2e%2e%2Fabc.jpg','docs/report.jpg','good/not-good.jpg']){
    assert.equal(catalogPhotoPath({...src,image_url:src.image_url.replace('good/good_1234.jpg',path)}),null);
  }
  assert.equal(catalogPhotoPath({...src,source_type:'defect'}),null);
  const db=fixture(r=>({data:r.name==='defect_limit_events'?{media_key:'old'}:null}));
  await assert.rejects(catalogImage(db,tenant,new URLSearchParams({event:id,source:'good',id})),{status:404});
  assert.equal(db.calls[1].filters.media_key,'old');
  assert.ok(db.calls.every(c=>c.filters.company_id===tenant));
});

test('Large camera files are accepted only for display and still capped',async()=>{
  process.env.NEXT_PUBLIC_SUPABASE_URL='https://example.supabase.co';
  const src={source_type:'defect',image_url:'https://example.supabase.co/storage/v1/object/public/defect-images/A008/test.jpg'};
  const blob={size:18*1024*1024,arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer};
  const db={storage:{from:()=>({download:async()=>({data:blob})})}};
  await assert.rejects(readCatalogPhoto(db,src),{status:404});
  assert.deepEqual(await readCatalogPhoto(db,src,{forDisplay:true}),Buffer.from([1,2,3]));
  blob.size=20*1024*1024+1;
  await assert.rejects(readCatalogPhoto(db,src,{forDisplay:true}),{status:404});
});

test('Training notice is only a draft and stale versions cannot be published',async()=>{
  const event={source_type:'good',source_id:id,version:2,item_id:'A1',reason:'가공면 확인',kind:'ok',
    worker_name:'worker-secret',manager:'manager-secret',media_key:'v1'};
  const db=fixture(r=>({data:r.name==='defect_limit_events'?event:{version:2,item_id:'A1'}}));
  const draft=await trainingDraft(db,tenant,id);
  assert.match(draft.body,/가공면 확인/);
  assert.doesNotMatch(JSON.stringify(draft),/secret|v1/);
  assert.ok(db.calls.every(c=>!c.payload&&c.filters.company_id===tenant));
  await assert.rejects(trainingDraft(fixture(r=>({data:r.name==='defect_limit_events'?event:{version:3,item_id:'A1'}})),tenant,id),{status:409});
});

test('CSV protects spreadsheet formulas and exports all matching pages with no update',async()=>{
  const event={id,kind:'ok',previous_kind:'ng',reason:' =cmd("a")\nvalue',worker_name:'worker-secret',created_at:'2026-12-16T00:00:00Z'};
  const text=feedbackCsv([event]);
  assert.match(text,/' =cmd\(""a""\) value/);
  assert.match(text,/2026-12-16 09:00:00/);
  assert.doesNotMatch(text,/worker-secret/);
  const db=fixture(r=>({data:r.range[0]===0?Array(500).fill(event):[event]}));
  const resp=await exportFeedback(db,tenant,new URLSearchParams('pending=mes'));
  assert.equal((await resp.text()).trim().split('\r\n').length,502);
  assert.ok(db.calls.every(r=>r.name==='defect_limit_mes_feedback'&&!r.payload&&r.filters.mes_at===null));
});

test('Authenticated catalog routes return actual JPEG previews, full photos and CSV, preserving JSON for lists',async t=>{
  const origin='https://example.supabase.co';
  const env={NEXT_PUBLIC_SUPABASE_URL:origin,NEXT_PUBLIC_SUPABASE_ANON_KEY:'test-anon',
    SUPABASE_SERVICE_ROLE_KEY:'test-service',NEXT_PUBLIC_COMPANY_CODE:'test',
    SESSION_SECRET:'test-session',ADMIN_PASSWORD:'test-only'};
  for(const [key,value] of Object.entries(env)){
    const old=process.env[key];
    t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
    process.env[key]=value;
  }
  const {default:sharp}=await import('sharp');
  const bytes=await sharp({create:{width:960,height:720,channels:3,background:'#345678'}}).jpeg().toBuffer();
  const paths={good:'good/good_1234.jpg',defect:'A008/defect_5678.jpg'};
  // Reproduce a nonstandard end-of-spectral-selection byte in an otherwise readable sequential JPEG.
  const cameraBytes=Buffer.from(bytes);
  const sos=cameraBytes.indexOf(Buffer.from([0xff,0xda]));
  assert.ok(sos>0);
  cameraBytes[sos+cameraBytes.readUInt16BE(sos+2)]=0;
  t.mock.method(globalThis,'fetch',async input=>{
    const {pathname,searchParams}=new URL(input.url||input);
    if(pathname==='/rest/v1/company')return Response.json([{id:tenant}]);
    if(pathname.startsWith('/rest/v1/')){
      assert.equal(searchParams.get('company_id'),'eq.'+tenant);
      if(pathname==='/rest/v1/defect_limit_sources'){
        const source=searchParams.get('source_type').slice(3);
        const path=paths[source];
        return Response.json([{company_id:tenant,id,source_type:source,file_name:path.split('/').pop(),
          image_url:origin+'/storage/v1/object/public/defect-images/'+path}]);
      }
      if(pathname==='/rest/v1/defect_limit_catalog')return Response.json([{id}],{headers:{'Content-Range':'0-0/1'}});
      if(pathname==='/rest/v1/defect_limit_mes_feedback')return Response.json([{id,kind:'ng',reason:'test-feedback'}]);
    }
    if(Object.values(paths).some(path=>pathname.endsWith('/defect-images/'+path))){
      return new Response(pathname.endsWith(paths.defect)?cameraBytes:bytes,{headers:{'Content-Type':'image/jpeg'}});
    }
    throw new Error('Unexpected request: '+pathname);
  });
  const {NextRequest}=await import('next/server');
  const {POST:login}=await import('../app/api/login/route.js');
  const {GET:image}=await import('../app/api/limit-samples/catalog/image/route.js');
  const {GET:download}=await import('../app/api/limit-samples/catalog/export/route.js');
  const {GET:list}=await import('../app/api/limit-samples/catalog/route.js');
  const signedIn=await login(new Request(origin+'/api/login',{method:'POST',body:JSON.stringify({password:env.ADMIN_PASSWORD})}));
  const cookie=signedIn.headers.get('set-cookie').split(';')[0];
  const endpoint=origin+'/api/limit-samples/catalog';
  const request=suffix=>new NextRequest(endpoint+suffix,{headers:{cookie}});
  assert.equal((await image(new NextRequest(endpoint+'/image'))).status,401);
  assert.equal((await (await list(request(''))).json()).total,1);
  for(const source of Object.keys(paths)){
    for(const thumb of [true,false]){
      const res=await image(request('/image?source='+source+'&id='+id+(thumb?'&size=thumb':'')));
      assert.equal(res.status,200);
      assert.equal(res.headers.get('content-type'),'image/jpeg');
      assert.equal(res.headers.get('cache-control'),'private, no-store');
      const info=await sharp(Buffer.from(await res.arrayBuffer())).metadata();
      assert.equal(info.format,'jpeg');
      assert.equal(info.width,thumb?420:960);
    }
  }
  const csv=await download(request('/export'));
  assert.match(csv.headers.get('content-type'),/^text\/csv/);
  assert.match(csv.headers.get('content-disposition'),/^attachment;/);
  assert.match(await csv.text(),/test-feedback/);
});
