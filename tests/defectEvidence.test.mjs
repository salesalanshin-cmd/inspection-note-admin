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
const ng={id:'ng1',kind:'ng',process:'주조',item_id:'X',active:true,revision:'B',defect_code:'A002',note:'모서리'};
const ok={...ng,kind:'ok',id:'ok1'};
const history=Array.from({length:5},(_,i)=>({id:'h'+i,final_code:'A002',image_url:url+i,defect_stage:'주조'}));
function db({row=report,samples=[ng,ok],logs=history,alias='X'}={}) {
  return {
    from(table) {
      const state={};
      return {
        select(){return this;},order(){return this;},or(){return this;},
        eq(k,v){state[k]=v;return this;},
        async maybeSingle(){
          assert.equal(state.company_id,tenant);
          if(table==='defect_reports')return {data:row};
          assert.equal(table,'defect_product_aliases');
          assert.equal(state.product_name,'P');
          return {data:alias?{item_id:alias}:null};
        },
        async limit(){
          assert.equal(table,'defect_limit_samples');
          assert.deepEqual(state,{item_id:'X',company_id:tenant,active:true});
          return {data:samples};
        }
      };
    },
    async rpc(method,params){
      assert.equal(method,'defect_review_candidates');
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
    assert.equal(p.includes('"comparison"'),type==='defect');
    assert.equal(p.includes('(영역 crop)'),type!=='defect');
  }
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
  const request=async(input,init={})=>{
    const u=new URL(input?.url||input);
    const path=u.pathname;
    if(u.host==='invalid.example' && path==='/v1/messages'){
      const body=JSON.parse(init.body);posts.push(body);
      return Response.json({content:[{type:'text',text:JSON.stringify({code:'MC002',confidence:'medium',reason:'가공부',location:'왼쪽',comparison:'표면 모양 차이'})}]});
    }
    assert.equal(u.origin,base);
    if(path.startsWith('/storage/v1/')){
      const light=path.includes('historic')?2:path.includes('/ng1.')?10:path.includes('/ok1.')?16:0;
      return new Response(await pic(light),{headers:{'content-type':'image/jpeg'}});
    }
    const one=row=>Response.json(init.headers?.get?.('Accept')==='application/vnd.pgrst.object+json'?row:[row]);
    if(path==='/rest/v1/company')return one({id:tenant});
    if(path==='/rest/v1/defect_reports')return u.searchParams.has('id')?one(report):Response.json([]);
    if(path==='/rest/v1/defect_product_aliases')return one({item_id:'X'});
    if(path==='/rest/v1/defect_limit_samples')return Response.json([ok,ng]);
    if(path==='/rest/v1/rpc/defect_review_candidates')return Response.json([hist]);
    if(path==='/rest/v1/ai_correction_log')return Response.json([]);
    throw new Error('Unexpected request '+path);
  };
  globalThis.fetch=request;
  const { classifyPhoto,classifyPhotosBatch }=await import('../lib/classifyService.js');
  const a=await classifyPhoto(url,'defect',{...options,productName:'P'});
  const [b]=await classifyPhotosBatch([{id,imageUrl:url,productName:'P',processHint:'주조'}],'defect');
  assert.equal(posts.length,2);
  for(const r of [a,b]){
    assert.equal(r.references.itemId,'X');
    assert.equal(r.references.history.length,1);
    assert.equal(r.references.samples.length,2);
    assert.equal(r.references.focusCount,1);
    assert.equal(r.needsReview,true);
    assert.equal(r.location,'왼쪽');assert.equal(r.comparison,'표면 모양 차이');
  }
  for(const body of posts){
    assert.match(body.system,/마킹 확대 사진/);
    assert.equal(body.messages[0].content.filter(p=>p.type==='image').length,5);
    assert.equal(body.messages[0].content.some(p=>p.text?.includes('historic.jpg')),false);
  }
});
