import test from 'node:test';
import assert from 'node:assert/strict';
import { feedbackCsv,listCatalog,recordFollowup,reviewLimit,trainingDraft,catalogImage,exportFeedback } from '../lib/limitCatalog.js';
import { captureHint,resolveFrame } from '../lib/limitFrames.js';
import { catalogPhotoPath,readCatalogPhoto } from '../lib/limitPhoto.js';
import { editDefectPhoto, setInspectionPhotoItem } from '../lib/photoItemAdmin.js';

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
      or(expr){r.or=expr;return this;},
      update(payload){r.payload=payload;return this;},
      in(key,value){r.filters[key]=value;return this;},
      is(key,value){r.filters[key]=value;return this;},
      order(key){r.sort.push(key);return this;},
      ilike(key,value){r.filters[key]=value;return this;},
      gte(key,value){r.filters[key+'_gte']=value;return this;},
      lt(key,value){r.filters[key+'_lt']=value;return this;},
      lte(key,value){r.filters[key]=value;return this;},
      range(a,b){return resolve({...r,range:[a,b]});},
      maybeSingle(){return resolve(r);},
      insert(payload){return resolve({...r,payload});},
    };
  }};
}

test('Photo item-only writes target one original in the authenticated tenant and never submit a verdict', async () => {
  const body = { id, company_id: id, previous_item_id: null, image_url: 'photo-url', item_id: ' A-41 ', source: 'good', defect_code: 'A001' };
  const db = fixture(() => ({ data: 'A-41' }));
  for (const patch of [{source:'manual'}, {id:'bad'}, {image_url:''}, {item_id:'x\nX'}, {item_id:' '},
    {previous_item_id:undefined}, {item_id:'X'.repeat(81)}]) {
    await assert.rejects(setInspectionPhotoItem(db, tenant, { ...body, ...patch }), { status: 400 });
  }
  assert.equal(db.calls.length, 0);
  for (const source of ['good', 'defect']) {
    assert.deepEqual(await setInspectionPhotoItem(db, tenant, { ...body, source }), { ok: true, item_id: 'A-41' });
    assert.deepEqual(db.calls.at(-1), { name:'set_inspection_photo_item', params:{
      p_company_id:tenant, p_id:id, p_source:source, p_previous_item_id:null, p_image_url:'photo-url', p_item_id:'A-41',
    }});
  }
  for (const [code, status] of [['23514',409], ['P0001',409], ['P0002',404], ['UNKNOWN',503]]) {
    const failed = fixture(() => ({error:{code}}));
    await assert.rejects(setInspectionPhotoItem(failed, tenant, body), {status});
    assert.equal(failed.calls.length, 1);
  }
});

test('Combined defect update is guarded by previous item, identity, tenant and image, with server-controlled fields', async () => {
  const body = {
    id, photo_id:'other', company_id:id, image_url:'u1', previous_item_id:'U', item_id:' V ', item_origin:'review',
    defect_code:'A001', defect_type:'wrong', product_name:'name', marking_data:[{x:1}], marking_count:9, is_deleted:true,
  };
  const db = fixture(() => ({ data:{ id, item_id:'V' } }));
  const answer = await editDefectPhoto(db,tenant,body);
  assert.equal(answer.row.item_id, 'V');
  const call=db.calls[0];
  assert.equal(call.name, 'defect_reports');
  assert.deepEqual(call.filters,{ company_id:tenant, id, item_id:'U', image_url:'u1' });
  assert.equal(call.or, 'is_deleted.is.null,is_deleted.eq.false');
  assert.deepEqual(call.payload, { defect_code:'A001', defect_type:'게이트 결육', product_name:'name', marking_data:[{x:1}], marking_count:1, item_id:'V' });
  const stale = fixture(() => ({ data:null }));
  await assert.rejects(editDefectPhoto(stale,tenant,{ ...body, previous_item_id:null }),{status:409});
  assert.equal(stale.calls.length, 1);
  assert.equal(stale.calls[0].filters.item_id,null);
  for(const patch of [{image_url:undefined},{defect_code:'unknown'},{marking_data:'wrong'},{item_id:123},{previous_item_id:undefined}]) {
    await assert.rejects(editDefectPhoto(db,tenant,{ ...body, ...patch }),{status:400});
  }
  assert.equal(db.calls.length, 1);
});

test('Removing a part-only override restores the effective ID without changing a retired code', async () => {
  const db = fixture(() => ({ data:{ id, item_id:'AUTO', item_origin:'alias', defect_code:'retired' } }));
  const { row } = await editDefectPhoto(db, tenant, { id, image_url:'u', previous_item_id:'X', item_id:null });
  assert.deepEqual(db.calls[0].payload, { item_id:null });
  assert.equal(row.item_id,'AUTO');
  assert.equal(row.defect_code,'retired');
});

test('Catalog filters by company and source without leaking raw object URLs',async()=>{
  const db=fixture(()=>({data:[],count:314}));
  const res=await listCatalog(db,tenant,new URLSearchParams('source=good&kind=ok&page=3&q=F_01&unassigned=1'));
  const [req]=db.calls;
  assert.equal(req.name,'defect_limit_catalog');
  assert.deepEqual(req.filters,{company_id:tenant,source_type:'good',kind:'ok',item_id:null,active:true,search_text:'%F\\_01%'});
  assert.deepEqual(req.range,[48,71]);
  assert.doesNotMatch(req.fields,/image_url|media_key|company_id/);
  assert.equal(res.total,314);
  for(const q of ['page=-1','page=0','page=1.2','pending=admin','source_id=bad','kind=false','source=unknown']){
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
  assert.equal(name,'review_defect_limits');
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
      if(pathname==='/rest/v1/defect_limit_catalog' && searchParams.has('id')){
        const source=searchParams.get('source_type').slice(3);
        const path=paths[source];
        return Response.json([{company_id:tenant,id,active:true,source_type:source,file_name:path.split('/').pop(),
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
      assert.equal(info.width,thumb?420:672);
    }
  }
  const csv=await download(request('/export'));
  assert.match(csv.headers.get('content-type'),/^text\/csv/);
  assert.match(csv.headers.get('content-disposition'),/^attachment;/);
  assert.match(await csv.text(),/test-feedback/);
});

test('Unified reviews filter exact part and source including manual over complete KST dates',async()=>{
  const db=fixture(()=>({data:[],count:0}));
  await listCatalog(db,tenant,new URLSearchParams('source=manual&item_id=A1&from=2026-12-01&to=2026-12-16'));
  assert.deepEqual(db.calls[0].filters,{company_id:tenant,source_type:'manual',active:true,item_id:'A1',
    created_at_gte:'2026-11-30T15:00:00.000Z',created_at_lt:'2026-12-16T15:00:00.000Z'});
  for(const q of ['from=2026-12-01&to=2026-01-01','from=2026-02-29','to=undefined'])
    await assert.rejects(listCatalog(db,tenant,new URLSearchParams(q)));
});

test('One atomic call for multiple photos and no ambiguous partial or duplicate requests',async()=>{
  const db=fixture(()=>({data:[id,tenant]}));
  const items=[{source_type:'good',id,stamp:row.stamp},{source_type:'defect',id:tenant,stamp:row.stamp}];
  const req={items,manager:'QA',reason:'surface',action:'review',kind:'ng',defect_code:'A008'};
  for(const patch of [{items:[]},{items:[...items,...items]},{items:Array(25).fill(items[0])},
    {action:'crop',crop:null},{action:'void'},{reason:'a\nb'},{manager:''},{defect_code:null},{item_id:'abc'}]){
    await assert.rejects(reviewLimit(db,tenant,{...req,...patch}));
  }
  assert.equal(db.calls.length,0);
  assert.equal((await reviewLimit(db,tenant,req)).count,2);
  assert.deepEqual(db.calls[0].params.p_items,items);
  await reviewLimit(db,tenant,{...req,action:'delete'});
  assert.equal(db.calls[1].params.p_action,'delete');
  assert.equal(db.calls[1].params.p_code,null);
  assert.equal(db.calls[1].params.p_kind,null);
  assert.equal(db.calls.length,2);
  assert.ok(db.calls.every(c=>c.name==='review_defect_limits'));
});

test('Manual crop and reset are single actions, invalid rectangles rejected and hints private',async()=>{
  const db=fixture(()=>({data:[id]}));
  const crop={x:0,y:.05,w:.5,h:.5};
  const req={...row,item_id:null,action:'crop',crop};
  for(const bad of [undefined,{...crop,x:.8},{...crop,other:1},{...crop,w:0}]){
    await assert.rejects(reviewLimit(db,tenant,{...req,crop:bad}));
  }
  await reviewLimit(db,tenant,req);
  await reviewLimit(db,tenant,{...req,crop:null});
  assert.deepEqual(db.calls.map(r=>r.params.p_crop),[crop,null]);
  const hit=fixture(()=>({data:{company_id:tenant,crop,active:true,low_resolution:true}}));
  const input={source:'good',fileName:'good_123.jpg',workerName:'person'};
  assert.deepEqual(await captureHint(hit,tenant,input),{low_resolution:true});
  assert.equal(hit.calls[0].filters.worker_name,'person');
  assert.equal(hit.calls[0].filters.company_id,tenant);
  await assert.rejects(captureHint(hit,tenant,{...input,fileName:'../x.jpg'}));
  await assert.rejects(captureHint(hit,id,input));
});

test('Automatic frame caches coordinates once, manual previews never replace a decision',async()=>{
  const {default:sharp}=await import('sharp');
  const bytes=await sharp({create:{width:1000,height:600,channels:3,background:'#ff3300'}}).jpeg().toBuffer();
  const r={...row,company_id:tenant,active:true,marking_data:[{x:.2,y:.3,width:.1,height:.1,ratio:true}]};
  const db=fixture(()=>({data:true}));
  const frame=await resolveFrame(db,r,bytes);
  assert.equal(frame.blur,false);assert.equal(frame.low_resolution,true);
  assert.deepEqual(frame.crop,{x:.17,y:.27,w:.16,h:.16});
  const manual={x:.1,y:0,w:.6,h:.7};
  const preview=await resolveFrame(db,{...r,crop_source:'manual',crop:manual},bytes,{preview:true});
  assert.deepEqual(preview.crop,manual);
  assert.deepEqual(preview.auto_crop,frame.crop);
  assert.equal(db.calls.length,1);
  assert.equal(db.calls[0].name,'cache_defect_limit_crop');
  assert.equal(db.calls[0].params.p_stamp,row.stamp);
  assert.deepEqual(db.calls[0].params.p_crop,frame.crop);
});
