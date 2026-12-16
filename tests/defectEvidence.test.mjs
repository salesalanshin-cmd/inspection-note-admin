import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { buildDefectEvidence, referenceLoader } from '../lib/defectEvidence.js';
import { composeClassifyPrompt } from '../lib/classifyPromptFormat.js';

const tenant='test-company';
const id='00000000-0000-4000-8000-000000000001';
const base='https://example.supabase.co';
const url=base+'/storage/v1/object/public/defect-images/A001/example.jpg';
const mark={x:.2,y:.2,width:.6,height:.5,type:'rect',ratio:true};
const report={id,company_id:tenant,item_id:null,image_url:url,marking_data:[mark],product_name:'P',defect_stage:'초품'};
const options={reportId:id,imageUrl:url,processHint:'주조'};
const ng={id:'ng1',kind:'ng',process:'주조',item_id:'X',active:true,revision:'B',defect_code:'A002',note:'모서리',
  company_id:tenant,source_type:'manual',priority:2,version:0};
const ok={...ng,kind:'ok',id:'ok1'};
const correctedOk={...ok,id:'from-defect',image_url:url+'-marked',source_type:'defect',
  version:1,priority:3,original_kind:'ng',note:'금형 접합선 허용',manager:'manager-name',worker_name:'operator-name'};
const correctedNg={...ng,id:'from-good',source_type:'good',version:2,priority:3,original_kind:'ok',
  image_url:base+'/storage/v1/object/public/defect-images/good/good_1234.jpg',note:'모서리 수축 확인'};
const history=Array.from({length:5},(_,i)=>({id:'h'+i,final_code:'A002',image_url:url+i,defect_stage:'주조'}));
function db({row=report,samples=[ng,ok],logs=history,alias='X',reviewedItem=null}={}) {
  return {
    from(table) {
      const state={},orders=[];
      return {
        select(){return this;},order(k,o){orders.push([k,o.ascending]);return this;},or(){return this;},
        gt(k,v){state[k]='>'+v;return this;},
        eq(k,v){state[k]=v;return this;},
        async maybeSingle(){
          assert.equal(state.company_id,tenant);
          if(table==='defect_reports')return {data:row};
          if(table==='defect_limit_catalog'){
            assert.deepEqual(state,{company_id:tenant,source_type:'defect',id,active:true,version:'>0'});
            return {data:reviewedItem?{item_id:reviewedItem}:null};
          }
          assert.equal(table,'defect_product_aliases');
          assert.equal(state.product_name,'P');
          return {data:alias?{item_id:alias}:null};
        },
        async limit(n){
          assert.equal(table,'defect_limit_catalog');
          assert.ok(['ok','ng'].includes(state.kind));
          assert.deepEqual(state,{item_id:'X',company_id:tenant,active:true,kind:state.kind});
          assert.deepEqual(orders,[['priority',false],['updated_at',false]]);
          assert.equal(n,120);
          return {data:samples.filter(s=>s.kind===state.kind)};
        }
      };
    },
    async rpc(method,params){
      assert.equal(method,'defect_review_candidates_cropped');
      assert.deepEqual(params,{p_item_id:'X',p_target:id,p_company_id:tenant});
      return {data:logs};
    }
  };
}
async function pic(light) {
  const pixels=Buffer.alloc(200*160);
  for(let i=0;i<pixels.length;i++)pixels[i]=(i%200 < 92 ? 30 : 195)+light;
  return sharp(pixels,{raw:{width:200,height:160,channels:1}}).jpeg({quality:98}).toBuffer();
}
process.env.NEXT_PUBLIC_SUPABASE_URL=base;
const real=await pic(0);
const {prepareDefectPhoto}=await import('../lib/defectVision.js');
const target=await prepareDefectPhoto(real,[mark]);
const prepared=async(row,role)=>({...target,hash:row.id,focus:role==='target'?target.focus:null});
test('one full image, marked view, two active same-item samples and at most three distinct reviewed photos',async()=>{
  const calls=[];
  const connection=db({samples:[{...ok,id:'retired',active:false},{...ok,id:'wrong',item_id:'other'},
    {...ng,id:'wrong-process',process:'가공'},ok,ng],
    logs:[{...history[0],id},{...history[1],image_url:url},{...history[2],id:'invalid',final_code:'DOC-001'},...history]});
  const result=await buildDefectEvidence(connection,tenant,{...options,loadReference:async(row,role)=>{
    calls.push(row.id);return prepared(row,role);
  }});
  const {references:r,content}=result;
  assert.equal(r.partSource,'mapping');assert.equal(r.itemId,'X');
  assert.equal(r.focusCount,1);assert.equal(r.history.length,3);assert.equal(r.samples.length,2);
  assert.equal(content.filter(x=>x.type==='image').length,7);
  assert.deepEqual(calls,[id,'ok1','ng1','h0','h1','h2','h3','h4']);
  assert.ok(content[2].text.includes('마킹'));assert.ok(content[4].text.includes('품번'));
  assert.ok(content[5].text.includes('양품'));assert.ok(content[7].text.includes('불량 한도'));
  assert.ok(content[9].text.includes('A002'));
  assert.ok(!JSON.stringify(content).includes('example.supabase.co'));
});
test('ignore duplicate source hashes, unusable references and low similarity',async()=>{
  const {references}=await buildDefectEvidence(db({samples:[{...ok,source_hash:id},ng]}),tenant,{
    ...options,itemId:'X',loadReference:async(row,role)=>{
      if(row.id==='ng1')throw Error('offline');
      const img=await prepared(row,role);
      if(role==='history')return {...img,hash:row.id==='h0'?id:'copy',signature:row.id==='h1'?{}:img.signature};
      return img;
    }});
  assert.equal(references.partSource,'input');
  assert.equal(references.samples.length,0);
  assert.deepEqual(references.history.map(x=>x.id),['h2']);
  assert.ok(references.warnings.some(x=>x.includes('읽지 못한')));
});
test('clearing an old name omits aliases and photos; missing marks fall back to a single image',async()=>{
  const connection=db();
  connection.storage={from(){return {download:async()=>({data:new Blob([real])})};}};
  const {references,content}=await buildDefectEvidence(connection,tenant,{...options,productName:'',markingData:[]});
  assert.equal(references.focusCount,0);
  assert.equal(references.partSource,'none');assert.equal(content.filter(v=>v.type==='image').length,1);
});
test('unknown tenant, mismatched saved item, changed image and unrelated paths fail closed',async()=>{
  for(const row of [null,{...report,company_id:'other'},{...report,item_id:'Y'},{...report,image_url:url+'other'}]){
    await assert.rejects(buildDefectEvidence(db({row}),tenant,{...options,itemId:'X',loadReference:prepared}));
  }
  const load=referenceLoader(db(),tenant);
  for(const u of [url.replace('example.supabase','other.supabase'),url.replace('A001','inspection'),url.replace('defect-images','other'),'data:image/png;base64,A0']){
    await assert.rejects(load({...report,image_url:u},'target'),/사진 경로/);
  }
});
test('stored part ID wins over aliases, the editor can override unsaved markings',async()=>{
  const connection=db({row:{...report,item_id:'X'},alias:'Y'});
  const {references:r}=await buildDefectEvidence(connection,tenant,{...options,markingData:[],loadReference:(row,role)=>{
    if(role==='target')assert.deepEqual(row.marking_data,[]);
    return prepared(row,role);
  }});
  assert.equal(r.partSource,'record');
});
test('defect-only visual instructions do not affect document or 5S classification',()=>{
  for(const type of ['doc','sos','defect']){
    const p=composeClassifyPrompt(type,{regionCrop:true});
    assert.equal(p.includes('마킹 확대 사진'),type==='defect');
    assert.equal(p.includes('자동 수집 미확정 사례'),type==='defect');
    assert.equal(p.includes('판정사유'),type==='defect');
    assert.equal(p.includes('"comparison"'),type==='defect');
    assert.equal(p.includes('(영역 crop)'),type!=='defect');
  }
});

test('confirmed part on target overrides legacy mapping, conflicts are explicit, own decision is never sent',async()=>{
  const c=db({reviewedItem:'X',alias:'Y',logs:[],samples:[
    {...correctedOk,id}, {...correctedNg,image_url:url}, {...correctedNg,id:'reupload'},
  ]});
  await assert.rejects(buildDefectEvidence(c,tenant,{...options,itemId:'Y',loadReference:prepared}),/관리자가 확인한 품번/);
  const {references,content}=await buildDefectEvidence(c,tenant,{...options,loadReference:async(row,role)=>{
    assert.ok(role==='target'||row.id==='reupload');
    return {...await prepared(row,role),hash:'target-digest'};
  }});
  assert.equal(references.promptVersion,'defect-visual-3');
  assert.equal(references.partSource,'reviewed');
  assert.equal(references.itemId,'X');
  assert.equal(references.samples.length,0);
  assert.doesNotMatch(JSON.stringify(content),/금형 접합선|모서리 수축/);
});

test('supervisor flips both ways take precedence, suppress stale NG history and do not disclose names',async()=>{
  const samples=[
    {...ok,id:'foreign',company_id:'other',version:9},
    {...ng,id:'wrong-part',item_id:'Y',version:4},
    {...ng,id:'wrong-stage',version:3,process:'가공'},
    {...ng,id:'archived',version:4,active:false},
    ng,ok,correctedOk,correctedNg,
  ];
  const logs=[{...history[0],id:correctedOk.id},{...history[1],image_url:correctedOk.image_url},
    {...history[2],id:'same-hash'},...history];
  const calls=[];
  const {references:r,content}=await buildDefectEvidence(db({samples,logs}),tenant,{...options,loadReference:async(row,role)=>{
    calls.push(row.id);
    const out=await prepared(row,role);
    if(row.id==='same-hash')out.hash=correctedOk.id;
    return out;
  }});
  assert.deepEqual(calls,[id,correctedOk.id,ok.id,correctedNg.id,ng.id,'same-hash',...history.map(h=>h.id)]);
  assert.deepEqual(r.samples.map(s=>[s.id,s.source,s.version,s.kind,s.code]),[
    [correctedOk.id,'defect',1,'ok',null],
    [correctedNg.id,'good',2,'ng','A002']
  ]);
  assert.deepEqual(r.history.map(h=>h.id),['h0','h1','h2']);
  const text=content.map(c=>c.text).join('\n');
  assert.match(text,/관리자 확인 견본.*판정사유.*금형 접합선 허용/);
  assert.match(text,/관리자 확인 견본.*판정사유.*모서리 수축 확인/);
  assert.doesNotMatch(text,/manager-name|operator-name|supabase\.co|미확정/);
  assert.equal(content.filter(c=>c.type==='image').length,7);
});

test('automatic examples are a last resort and marked provisional, prior approved cases win duplicate ties',async()=>{
  const autoGood={...correctedNg,kind:'ok',version:0,priority:1};
  const autoDefect={...correctedOk,kind:'ng',version:0,priority:1};
  const samples=[autoGood,ok,autoDefect];
  const o={...options,loadReference:prepared};
  const {references,content}=await buildDefectEvidence(db({samples}),tenant,o);
  assert.deepEqual(references.samples.map(s=>s.id),[ok.id,autoDefect.id]);
  assert.ok(references.warnings.some(s=>s.includes('확인 전')));
  assert.match(JSON.stringify(content),/자동 수집 미확정 사례/);
  assert.doesNotMatch(JSON.stringify(content),/금형 접합선|모서리 수축/);

  const duplicate={...history[0],id:autoDefect.id,image_url:autoDefect.image_url};
  const confirmed=await buildDefectEvidence(db({samples:[autoDefect],logs:[duplicate]}),tenant,o);
  assert.equal(confirmed.references.samples.length,0);
  assert.equal(confirmed.references.history[0].id,autoDefect.id);
  const samePhoto=await buildDefectEvidence(db({samples:[autoDefect],logs:[history[0]]}),tenant,{
    ...options,loadReference:async(row,role)=>({...await prepared(row,role),hash:role==='target'?id:'same-photo'}),
  });
  assert.equal(samePhoto.references.samples.length,0);
  assert.equal(samePhoto.references.history[0].id,history[0].id);
});

test('same UUID across source tables loads separate images with trusted paths and retains mark signatures',async()=>{
  const reads=[];
  const c=db();
  c.storage={from(bucket){
    assert.equal(bucket,'defect-images');
    return {download:async path=>{
      reads.push(path);
      return {data:new Blob([real])};
    }};
  }};
  const load=referenceLoader(c,tenant);
  const sample={...correctedOk,id:'shared-id',image_url:url,marking_data:[mark]};
  const other={...correctedNg,id:sample.id};
  const a=await load(sample,'sample');
  const b=await load(other,'sample');
  assert.equal(a.signature.focus.length,1);
  assert.equal(b.signature.focus.length,0);
  assert.equal(await load(other,'sample'),b);
  await assert.rejects(load({...other,company_id:'other'},'sample'),/출처/);
  await assert.rejects(load({...other,image_url:url},'sample'),/사진 경로/);
  assert.deepEqual(reads,['A001/example.jpg','good/good_1234.jpg']);
});

test('SDK request joins the correct images in single and batch mode, with no external network',async t=>{
  const oldFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=oldFetch;});
  Object.assign(process.env,{
    NEXT_PUBLIC_SUPABASE_ANON_KEY:'offline-anon',SUPABASE_SERVICE_ROLE_KEY:'offline-service',
    NEXT_PUBLIC_COMPANY_CODE:'dkmetal',ANTHROPIC_API_KEY:'offline-anthropic',
    ANTHROPIC_BASE_URL:'https://invalid.example',
  });
  const posts=[];
  const hist={...report,id:'00000000-0000-4000-8000-000000000009',image_url:url.replace('example.jpg','historic.jpg'),final_code:'A002'};
  const reviewed={...correctedOk,image_url:url.replace('example.jpg','corrected.jpg'),marking_data:[mark]};
  let includeReviews=false;
  const request=async(input,init={})=>{
    const u=new URL(input?.url||input);
    const path=u.pathname;
    if(u.host==='invalid.example' && path==='/v1/messages'){
      const body=JSON.parse(init.body);posts.push(body);
      return Response.json({content:[{type:'text',text:JSON.stringify({code:'MC002',confidence:'medium',reason:'가공부',location:'왼쪽',comparison:'표면 모양 차이'})}]});
    }
    assert.equal(u.origin,base);
    if(path.startsWith('/storage/v1/')){
      const light=path.includes('historic')?2:path.includes('/ng1.')?10:path.includes('/ok1.')?16:
        path.includes('corrected')?20:path.includes('/good/')?26:0;
      return new Response(await pic(light),{headers:{'content-type':'image/jpeg'}});
    }
    const one=row=>Response.json(init.headers?.get?.('Accept')==='application/vnd.pgrst.object+json'?row:[row]);
    if(path==='/rest/v1/company')return one({id:tenant});
    if(path==='/rest/v1/defect_reports')return u.searchParams.has('id')?one(report):Response.json([]);
    if(path==='/rest/v1/defect_product_aliases')return one({item_id:'X'});
    if(path==='/rest/v1/defect_limit_catalog'){
      if(u.searchParams.has('id'))return Response.json([]);
      const rows=includeReviews?[ok,ng,reviewed,correctedNg]:[ok,ng];
      return Response.json(rows.filter(s=>u.searchParams.get('kind')==='eq.'+s.kind));
    }
    if(path==='/rest/v1/rpc/defect_review_candidates_cropped')return Response.json([hist]);
    if(path==='/rest/v1/defect_limit_text_examples')return Response.json([]);
    throw new Error('Unexpected request '+path);
  };
  globalThis.fetch=request;
  const { classifyPhoto,classifyPhotosBatch }=await import('../lib/classifyService.js');
  const a=await classifyPhoto(url,'defect',{...options,productName:'P'});
  const [b]=await classifyPhotosBatch([{id,imageUrl:url,productName:'P',processHint:'주조'}],'defect');
  includeReviews=true;
  const c=await classifyPhoto(url,'defect',{...options,productName:'P'});
  const [d]=await classifyPhotosBatch([{id,imageUrl:url,productName:'P',processHint:'주조'}],'defect');
  assert.equal(posts.length,4);
  for(const r of [a,b,c,d]){
    assert.equal(r.references.itemId,'X');
    assert.equal(r.references.history.length,1);
    assert.equal(r.references.samples.length,2);
    assert.equal(r.references.focusCount,1);
    assert.equal(r.needsReview,true);
    assert.equal(r.location,'왼쪽');assert.equal(r.comparison,'표면 모양 차이');
  }
  for(const r of [a,b])assert.deepEqual(r.references.samples.map(s=>s.source),['manual','manual']);
  for(const r of [c,d]){
    assert.deepEqual(r.references.samples.map(s=>[s.source,s.kind]),[['defect','ok'],['good','ng']]);
  }
  for(const body of posts.slice(2)){
    const text=body.messages[0].content.map(p=>p.text).join('\n');
    assert.match(text,/금형 접합선 허용/);
    assert.match(text,/모서리 수축 확인/);
    assert.doesNotMatch(text,/manager-name|operator-name|corrected\.jpg|good_1234\.jpg/);
  }
  for(const body of posts){
    assert.match(body.system,/마킹 확대 사진/);
    assert.equal(body.messages[0].content.filter(p=>p.type==='image').length,5);
    assert.equal(body.messages[0].content.some(p=>p.text?.includes('historic.jpg')),false);
  }
});

test('Manual comparison crop is used consistently and crop-only reviews stay provisional',async()=>{
  const c=db();
  c.storage={from:()=>({download:async()=>({data:new Blob([real])})})};
  const load=referenceLoader(c,tenant);
  const crop={x:0,y:0,w:.3,h:.6};
  const sample={...correctedOk,image_url:url,crop,crop_source:'manual',review_version:0};
  const a=await load(sample,'sample');
  const b=await load({...sample,crop_source:'auto',crop:null,stamp:'next',marking_data:[mark]},'sample');
  assert.deepEqual(a.crop,crop);
  assert.notDeepEqual(a.image,b.image);
  assert.equal(a.hash,b.hash);
  const orig=await sharp(real).metadata();
  const resized=await sharp(a.image).metadata();
  assert.equal(resized.width,Math.round(orig.width*.3));
  const mixed=db({samples:[{...correctedNg,deleted:true},{...correctedOk,review_version:0}],
    logs:[{...history[0],deleted:true}]});
  const out=await buildDefectEvidence(mixed,tenant,{...options,loadReference:prepared});
  assert.deepEqual(out.references.samples.map(s=>[s.id,s.confirmed]),[[correctedOk.id,false]]);
  assert.equal(out.references.history.length,0);
  assert.doesNotMatch(JSON.stringify(out.content),/금형 접합선|모서리 수축/);
});
