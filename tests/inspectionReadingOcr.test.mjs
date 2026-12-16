import sharp from 'sharp';
import { readLowerDisplay } from '../lib/inspection/segments.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectionObjectPath, parseReading, readInspectionDisplay, readingOcrConfigured } from '../lib/inspection/readingOcr.js';
import { castingTarget, readingGuide } from '../lib/inspection/readingPolicy.js';
import { processReadingRequest } from '../lib/inspection/readingOcrService.js';

const companyId = '10aa1234-437d-432a-bbca-8b96196ddc22';
const headerId = '20aa1234-437d-432a-bbca-8b96196ddc22';
const photoId = '30aa1234-437d-432a-bbca-8b96196ddc22';
const storage = 'https://fixture.invalid';
const object = 'inspection/dkmetal/2026-12-15/DC3/' + headerId + '/2_20261215_100000_01_a.jpg';
const row = { company_id: companyId, photo_id: photoId, version: 1, status: 'processing' };
const claimed = {
  claimed: true, header_id: headerId, company_code: 'dkmetal', equipment_code: 'DC3',
  work_date: '2026-12-15', item_no: 2, kind: 'production_condition', title: 'ACC 압력', unit: 'kPa',
  reading: row, photo_url: storage + '/storage/v1/object/public/defect-images/' + object,
};
const read = { status: 'read', value: '120.00', unit: 'kPa' };
const unreadable = { status: 'unreadable', value: null, unit: null };
const parse = patch => parseReading(JSON.stringify({ value: '120.00', unit: 'kPa', confidence: 'high', ...patch }), 'kPa');

test('Keep the sign, zeroes, precision and actual unit. Use the configured unit only when absent.', () => {
  assert.deepEqual(parse({ unit: null }), read);
  assert.equal(parse({ value: '0' }).value, '0');
  assert.deepEqual(parse({ value: '−0.50', unit: '°C' }), { status: 'read', value: '-0.50', unit: '°C' });
  assert.equal(parse({ unit: 'kgf/cm²' }).unit, 'kgf/cm²');
  assert.equal(parse({ unit: 'MPa' }).unit, 'MPa');
  assert.equal(parseReading('{"value":"30","unit":null,"confidence":"high"}').unit, null);
});

test('Do not turn uncertain, range, multi-value or non-numeric displays into readings', () => {
  for (const value of [null, '1,200', '1e3', '10~20', '4 / 5', '0.2 kPa', 'OK', 'undefined', '8'.repeat(33)]) {
    assert.deepEqual(parse({ value }), unreadable);
  }
  for (const confidence of ['low', 'medium', null]) assert.deepEqual(parse({ confidence }), unreadable);
  assert.deepEqual(parse({ unit: '<b>kPa</b>' }), unreadable);
  assert.throws(() => parseReading('invalid'));
});

function casting(title, value, extra, unit = 'bar') {
  return parseReading(JSON.stringify({ confidence: 'high', value, ...extra }), unit,
    { ...claimed, process: '주조', title });
}

test('Paired panel instructions provide a valid evidence format without suggesting a number', () => {
  for (const [item, sample] of [['냉각시간', '5.7'], ['이형제', '0.9'], ['AIR', '1.2'], ['용탕온도', '682']]) {
    const guide = readingGuide(castingTarget(item));
    const fields = JSON.parse(guide.match(/\{[^{}]+\}/)[0]);
    assert.match(fields.value, /^<[^0-9]+>$/);
    assert.equal(casting(item, sample, { ...fields, value: sample }).value, sample);
    assert.deepEqual(casting(item, sample, fields), unreadable);
  }
});

test('Casting time panels require the actual label, side and setting color, not a fixed sample number', () => {
  const panel = { source: 'blue_setting', color: 'blue', side: 'left', unit: 's' };
  const cooling = { ...panel, side: 'right', heading: '형개 지연', label: '설정치' };
  const spray = { ...panel, label: '스프레이\n이형제' };
  const air = { ...panel, label: '스프레이 1차에어' };
  for (const [title, value, evidence] of [['냉각시간','6.0',cooling],['이형제','0.8',spray],['AIR','1.0',air],['AIR','1.25',air]]) {
    assert.deepEqual(casting(title, value, evidence), { status:'read', value, unit:'s' });
    assert.deepEqual(casting(title, '0.0', { ...evidence, color:'red' }), unreadable);
    assert.deepEqual(casting(title, value, { ...evidence, side:'above' }), unreadable);
    assert.deepEqual(casting(title, value, { ...evidence, unit:'bar' }), unreadable);
  }
  assert.deepEqual(casting('냉각시간','6.0',{ ...cooling, heading:'대기시간' }),unreadable);
  assert.deepEqual(casting('냉각시간','0.0',{ ...cooling, label:'현재치' }),unreadable);
  assert.deepEqual(casting('AIR','5.0',{...air,label:'스프레이 2차에어'}),unreadable);
  assert.deepEqual(casting('AIR','0.8',spray),unreadable);
  assert.deepEqual(casting('이형제','1.0',air),unreadable);
});

test('Choose the pressure pointer, position indicator, lower melt setpoint and measured die temperature', () => {
  assert.deepEqual(casting('ACC. 압력','13',{source:'needle',unit:'MPa'}),{status:'read',value:'13',unit:'MPa'});
  assert.deepEqual(casting('ACC. 압력','130',{source:'needle',unit:'bar'}),{status:'read',value:'130',unit:'bar'});
  assert.deepEqual(casting('ACC. 압력','100',{source:'marker',unit:'bar'}),unreadable);
  assert.deepEqual(casting('ACC. 압력','13',{source:'needle'}),unreadable);
  assert.equal(casting('고속위치',350,{source:'position'}).unit,'mm');
  assert.deepEqual(casting('고속위치',400,{source:'scale'}),unreadable);
  assert.deepEqual(casting('용탕온도',704,{source:'pv',position:'top'}),unreadable);
  assert.deepEqual(casting('용탕온도',704,{source:'sv',position:'top'}),unreadable);
  assert.deepEqual(casting('용탕온도',690,{source:'sv',position:'bottom',unit:'°C'}),{status:'read',value:'690',unit:'℃'});
  assert.equal(casting('용탕온도',685,{source:'sv',position:'bottom'}).value,'685');
  assert.equal(casting('용탕온도',670,{source:'sp',position:'bottom'}).value,'670');
  assert.equal(casting('금형온도',180,{source:'pv'}).value,'180');
  assert.deepEqual(casting('금형온도',180,{source:'pv',unit:'MPa'}),unreadable);
  assert.equal(parseReading('{"value":0,"confidence":"high"}','%, m/s').unit,null);
});

test('Mechanical speed valves stay manual. A mechanical booster requires both scales and the actual reading.', () => {
  const evidence = {source:'boost_scale',horizontalMarks:[2,3], verticalReference:true};
  assert.deepEqual(casting('증압밸브','1.5',evidence),{status:'read',value:'1.5',unit:'REV'});
  assert.equal(casting('증압밸브','1.75',evidence).value,'1.75');
  for (const patch of [{horizontalMarks:[2]}, {horizontalMarks:[2,2]}, {verticalReference:false}, {unit:'bar'}])
    assert.deepEqual(casting('증압밸브','1.5',{ ...evidence, ...patch }),unreadable);
  for (const title of ['저속밸브','고속밸브']) {
    assert.deepEqual(casting(title,'3.5',evidence),unreadable);
    assert.deepEqual(casting(title,'4',{source:'turns',unit:'REV'}),unreadable);
  }
});

test('Recognize digital labels and units across multiple layouts of the same equipment', () => {
  const screen = { source:'screen', role:'setting', display:'digital' };
  for (const [item, label, value, unit] of [
    ['저속밸브','a)저속밸브개도','0.25','rev'], ['고속밸브','고속밸브개도','3.70','REV'],
    ['고속밸브','고속 속도','2.656','m/s'], ['저속밸브','저속속도','0.274','m/s'],
    ['증압밸브','증압 압력','45.0','bar'], ['증압밸브','증압 유량','49.0','%'], ['증압밸브','증압밸브개도','0.80','rev'],
    ['고속위치','고속','300.0','mm'], ['고속위치','고속개시위치','400.0','mm'],
    ['냉각시간','냉각 시간','4.0','s'], ['냉각시간','냉각 타이머','15.0','s'],
    ['이형제','이형제 시간','4.0','sec'], ['AIR','에어 분사#1','1.0','s'],
    ['ACC. 압력','ACC압력','11.1','MPa'],
  ]) {
    const r = casting(item, value, { ...screen, label, unit });
    assert.equal(r.value, value, item + ' / ' + label);
    assert.equal(r.unit, ({rev:'REV',sec:'s'})[unit] || unit);
  }
  for (const patch of [{label:'고속밸브'}, {unit:null}, {unit:'mm'}, {label:''}, {display:'mechanical'}, {role:'current'}]) {
    assert.deepEqual(casting('저속밸브','30.0',{ ...screen, label:'저속유량',unit:'%', ...patch }),unreadable);
  }
  assert.deepEqual(casting('증압밸브',45,{...screen,label:'증압 압력',unit:'%'}),unreadable);
  assert.deepEqual(casting('고속밸브',300,{...screen,label:'고속위치',unit:'mm'}),unreadable);
  assert.deepEqual(casting('고속위치',230,{...screen,label:'사출저속',unit:'mm'}),unreadable);
  assert.deepEqual(casting('AIR',3,{...screen,label:'스프레이2차에어',unit:'s'}),unreadable);
});

test('A cropped digital field needs a matching labelled layout. Never substitute a historical number.', () => {
  const context = { ...claimed, process:'주조', title:'고속밸브', equipment_code:'DC2' };
  const evidence = { confidence:'high',source:'reference',referenceIndex:1,sameLayout:true,display:'digital',currentValueVisible:true,value:'48.0' };
  const confirmed = [{value:'34.5',unit:'%'}];
  const run = (patch = {}, refs = confirmed) => parseReading(JSON.stringify({...evidence,...patch}), 'rev', context, refs);
  assert.deepEqual(run(),{status:'read',value:'48.0',unit:'%'});
  assert.equal(run({label:'고속'}).value,'48.0');
  for (const patch of [{sameLayout:false},{display:'mechanical'},{currentValueVisible:false},{referenceIndex:2},
    {value:null},{unit:'mm'},{role:'current'},{label:'고속위치'},{label:'저속밸브'},{label:'증압유량'}])
    assert.deepEqual(run(patch),unreadable);
  for (const refs of [[],[{value:null,unit:null}],[{value:'25',unit:null}]]) assert.deepEqual(run({},refs),unreadable);
  for (const patch of [{color:'red'}, {pairedColors:true}, {label:'2차에어'}]) {
    assert.deepEqual(parseReading(JSON.stringify({...evidence,...patch}), 's',
      {...context,title:'AIR'}, [{value:'1.2',unit:'s'}]), unreadable);
  }
  assert.deepEqual(parseReading(JSON.stringify({...evidence,position:'bottom',label:'PV'}), '℃',
    {...context,title:'용탕온도'}, [{value:'690',unit:'℃'}]),unreadable);
});

test('A digital daily inspection can use a verified layout only for the same company and visible number', () => {
  const daily = { ...claimed, kind:'equipment_check', title:'온도' };
  const refs = [{value:'28.0',unit:'℃'}];
  const run = (change={}, context=daily) => parseReading(JSON.stringify({ value:'24.0', source:'reference',
    display:'digital', referenceIndex:1, sameLayout:true, currentValueVisible:true, confidence:'high', ...change }), null, context, refs);
  assert.deepEqual(run(), { status:'read', value:'24.0', unit:'℃' });
  for (const patch of [{unit:'s'}, {sameLayout:false}, {currentValueVisible:false}, {referenceIndex:2}])
    assert.deepEqual(run(patch), unreadable);
  assert.deepEqual(run({}, {...daily,company_code:'other'}), unreadable);
});

test('Accept only the saved JPEG for this tenant / work date / equipment / round / item', () => {
  assert.equal(inspectionObjectPath(claimed, storage), object);
  for (const photo_url of [
    claimed.photo_url.replace(storage, 'https://other.invalid'),
    claimed.photo_url.replace('/dkmetal/', '/other/'), claimed.photo_url.replace(headerId, photoId),
    claimed.photo_url.replace('DC3', 'DC4'), claimed.photo_url.replace('/2_', '/3_'),
    claimed.photo_url.replace('/2_', '/..%2F2_'), claimed.photo_url.replace('.jpg', '.pdf'),
  ]) assert.throws(() => inspectionObjectPath({ ...claimed, photo_url }, storage));
  assert.equal(readingOcrConfigured({ ANTHROPIC_API_KEY: 'fixture', OCR_ENABLED: 'true' }), true);
  assert.equal(readingOcrConfigured({ ANTHROPIC_API_KEY: 'fixture', OCR_ENABLED: 'true', INSPECTION_READING_OCR_ENABLED: 'false' }), false);
});

function fixture(claim = claimed, tenant = companyId) {
  const calls = [];
  const db = { rpc(name, args) {
    const call = { name, args };
    calls.push(call);
    if (name === 'company_id_from_key') return { data: tenant };
    if (name === 'claim_inspection_reading') return { data: claim, setHeader(key, val) { call[key] = val; } };
    if (name === 'finish_typed_inspection_reading') return { data: { ...claim.reading, status: args.p_status, judge: args.p_judge, choice_code: args.p_choice_code, version: 2 } };
    if (name === 'finish_inspection_reading') return { data: { ...row, status: args.p_status, value: args.p_value, unit: args.p_unit, version: 2 } };
    throw Error(name);
  } };
  return { calls, context: { db, companyId, configured: true, isAdmin: false, companyKey: 'fixture',
    body: { photoId, workerName: '작업자', photo_url: 'ignored', p_admin_company_id: 'ignored' },
    read: async (_db, claimData) => { assert.equal(claimData, claimed); return read; } } };
}

test('Mobile uses the worker access check. Untrusted photo URLs and admin flags never reach the DB.', async () => {
  const { calls, context } = fixture();
  const res = await processReadingRequest(context);
  assert.equal(res.body.reading.value, '120.00');
  assert.equal(calls[1]['x-company-key'], 'fixture');
  assert.deepEqual(calls[1].args, { p_photo_id: photoId, p_worker_name: '작업자', p_admin_company_id: null });
  assert.equal(calls[2].args.p_expected_version, 1);
  assert.equal(calls[2].args.p_unit, 'kPa');
});

test('Deny missing keys and wrong tenant before claim. Admin backfill binds to session company.', async () => {
  const { calls, context } = fixture(claimed, 'other');
  assert.equal((await processReadingRequest({ ...context, companyKey: '' })).status, 401);
  assert.equal((await processReadingRequest(context)).status, 403);
  assert.equal(calls.length, 1);
  const admin = { ...context, isAdmin: true, companyKey: null, body: { photoId } };
  assert.equal((await processReadingRequest(admin)).status, 200);
  assert.deepEqual(calls[1].args, { p_photo_id: photoId, p_worker_name: null, p_admin_company_id: companyId });
});

test('Do not bill duplicate attempts, and never substitute a default zero on provider failure', async () => {
  const { context, calls } = fixture({ ...claimed, claimed: false, reading: { ...row, status: 'manual', value: '119' } });
  const res = await processReadingRequest(context);
  assert.equal(res.body.reading.value, '119');
  assert.equal(calls.length, 2);
  const broken = fixture().context;
  broken.read = async () => { throw Error('private payload'); };
  const failed = await processReadingRequest(broken);
  assert.equal(failed.body.reading.status, 'failed');
  assert.equal(failed.body.failureCode, 'READER');
  for (const [error, code] of [[new SyntaxError('private payload'), 'FORMAT'], [{status:429}, 'LIMIT'], [Error('PHOTO_DOWNLOAD'), 'PHOTO']]) {
    const result = await processReadingRequest({ ...broken, read: async () => { throw error; } });
    assert.equal(result.body.failureCode, code);
    assert.doesNotMatch(JSON.stringify(result), /private payload/);
  }
  assert.equal(failed.body.reading.value, null);
  assert.doesNotMatch(JSON.stringify(failed), /private payload/);
  assert.equal((await processReadingRequest({ ...broken, configured: false })).status, 503);
});

test('Vision transport sends the saved JPEG and requested field only, without worker or LOT identifiers', async t => {
  const saved = { ...process.env };
  const original = global.fetch;
  t.after(() => { global.fetch = original; process.env = saved; });
  process.env = { ...saved, ANTHROPIC_API_KEY: 'fixture', NEXT_PUBLIC_SUPABASE_URL: storage };
  const db = { storage: { from(bucket) {
    assert.equal(bucket, 'defect-images');
    return { download: async path => {
      assert.equal(path, object);
      return { data: new Blob([new Uint8Array([255,216,255,217])]) };
    } };
  } } };
  let sent = false;
  global.fetch = async (_url, init) => {
    const { messages } = JSON.parse(init.body);
    assert.equal(messages[0].content[0].source.data, '/9j/2Q==');
    assert.match(messages[0].content[1].text, /ACC 압력/);
    assert.doesNotMatch(JSON.stringify(messages), /worker-secret|LOT-secret|fixture.invalid/);
    sent = true;
    return Response.json({ content: [{ type: 'text', text: '{"value":"120.00","unit":"kPa","confidence":"high"}' }] });
  };
  assert.deepEqual(await readInspectionDisplay(db, { ...claimed, worker_name: 'worker-secret', lot_no: 'LOT-secret' }), read);
  assert.equal(sent, true);
});

// Generate numeric LED fixtures only. No production photographs in the repository.
async function controllerPhoto(value, dot = false) {
  const width = 260, height = 220;
  const rgb = Buffer.alloc(width * height * 3, 20);
  function fill(x,y,w,h,color) {
    for (let i=y;i<y+h;i++) for (let j=x;j<x+w;j++) rgb.set(color, 3*(i*width+j));
  }
  fill(60,40,140,28,[230,35,35]);
  const strokes = [[7,0,24,9],[0,6,10,20],[28,6,10,20],[7,23,24,9],
    [0,29,10,20],[28,29,10,20],[7,46,24,9]];
  const off = { '0':[3], '5':[2,4], '6':[2], '8':[], '9':[4] };
  [...value].forEach((digit, i) => {
    const x=60+i*48, y=124+i*2;
    strokes.forEach(([left,top,w,h],k) => {
      if(off[digit].includes(k)) return;
      fill(x+left-2,y+top-2,w+4,h+4,[155,225,60]);
      fill(x+left,y+top,w,h,[255,255,230]);
    });
  });
  if(dot) fill(100,172,6,6,[255,255,245]);
  return sharp(rgb,{raw:{width,height,channels:3}}).jpeg({quality:97}).toBuffer();
}

test('Check illuminated bars on two distinct controllers and never discard a lit decimal', async () => {
  for (const number of ['685','690','650','698']) {
    assert.equal(await readLowerDisplay(await controllerPhoto(number)),number);
  }
  assert.notEqual(await readLowerDisplay(await controllerPhoto('685',true)),'685');
  assert.deepEqual(casting('용탕온도','675',{source:'sv',position:'single'}),unreadable);
});

test('Derive illuminated digits locally and request only field identification from the current image', async t => {
  const saved = process.env, original = global.fetch;
  t.after(() => { global.fetch = original; process.env = saved; });
  process.env = { ...saved, ANTHROPIC_API_KEY: 'fixture', NEXT_PUBLIC_SUPABASE_URL: storage };
  const jpeg = await controllerPhoto('685');
  const db = { storage: { from: () => ({ download: async () => ({data: new Blob([jpeg])}) }) } };
  const claim = { ...claimed, process:'주조', title:'용탕온도', unit:'℃' };
  const verified = { label:'SV', unit:'C', confidence:'high' };
  let input = verified;
  global.fetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    assert.equal(req.tool_choice.name, 'identify_lower_display');
    assert.equal(req.tools[0].input_schema.properties.value, undefined);
    assert.equal(req.messages[0].content.length, 2);
    assert.doesNotMatch(req.messages[0].content[1].text, /685/);
    return Response.json({content:[{type:'tool_use',name:req.tool_choice.name,input}]});
  };
  assert.deepEqual(await readInspectionDisplay(db,claim),{ status:'read', value:'685', unit:'℃' });
  for (const patch of [{label:'PV'},{label:'unknown'},{unit:'F'},{unit:'unknown'},{confidence:'low'},{value:'8.89'}]) {
    input = { ...verified, ...patch };
    assert.deepEqual(await readInspectionDisplay(db,claim),unreadable);
  }
});

test('Other melt temperature displays use only the structured lower SV/SP and reject conflicting labels', async t => {
  const saved = process.env, original = global.fetch;
  t.after(() => { global.fetch = original; process.env = saved; });
  process.env = { ...saved, ANTHROPIC_API_KEY: 'fixture', NEXT_PUBLIC_SUPABASE_URL: storage };
  const jpeg = await sharp({create:{width:120,height:100,channels:3,background:'black'}}).jpeg().toBuffer();
  const db = { storage: { from: () => ({ download: async () => ({
    data: new Blob([jpeg]),
  }) }) } };
  const claim = { ...claimed, process:'주조', title:'용탕온도', unit:'℃' };
  const input = { source:'sv', label:'SV', position:'bottom', value:'685', unit:'°C', confidence:'high' };
  global.fetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    assert.equal(req.tool_choice.name, 'report_melt_setpoint');
    assert.equal(req.tools[0].name, req.tool_choice.name);
    return Response.json({ content: [
      { type:'text', text:'PV 704' },
      { type:'tool_use', name:req.tool_choice.name, input },
    ] });
  };
  assert.deepEqual(await readInspectionDisplay(db,claim), {status:'read',value:'685',unit:'℃'});
  input.label = 'PV';
  assert.deepEqual(await readInspectionDisplay(db,claim),unreadable);
  input.label = 'SV';
  input.position = 'top';
  assert.deepEqual(await readInspectionDisplay(db,claim),unreadable);
});

test('Send only verified reference JPEGs for this station, then read the new value from the current screen', async t => {
  const saved = process.env, original = global.fetch;
  t.after(() => { global.fetch = original; process.env = saved; });
  process.env = { ...saved, ANTHROPIC_API_KEY: 'fixture', NEXT_PUBLIC_SUPABASE_URL: storage };
  const downloads = [];
  const db = { storage: { from: () => ({ download: async path => {
    downloads.push(path);
    const bytes = [255,216,255,path === object ? 65 : 66,217];
    return { data:new Blob([new Uint8Array(bytes)]) };
  } }) } };
  const old = { header_id:photoId, work_date:claimed.work_date, item_no:claimed.item_no,
    photo_url:claimed.photo_url.replace(headerId,photoId), value:'34.5',unit:'%', worker_name:'private-op',lot_no:'private-lot' };
  const valve = { ...claimed, process:'주조', title:'저속밸브', unit:'%, m/s' };
  const messages = [];
  global.fetch = async (_url, init) => {
    const sent = JSON.parse(init.body);
    messages.push(sent.messages[0].content);
    return Response.json({ content:[{type:'text',text:JSON.stringify({
      confidence:'high',source:'reference',referenceIndex:1,sameLayout:true,display:'digital',currentValueVisible:true,value:'40.0',
    })}] });
  };
  const foreign = { ...old,header_id:companyId,photo_url:old.photo_url.replace(photoId,companyId).replace('/DC3/', '/DC2/') };
  assert.deepEqual(await readInspectionDisplay(db,{...valve,examples:[foreign,old]}),
    {status:'read',value:'40.0',unit:'%'});
  assert.deepEqual(downloads,[object,object.replace(headerId,photoId)]);
  const parts=messages[0];
  assert.deepEqual(JSON.parse(parts[0].text),{referenceIndex:1,confirmed:true,value:'34.5',unit:'%'});
  assert.equal(parts[1].source.data,Buffer.from([255,216,255,66,217]).toString('base64'));
  assert.equal(JSON.parse(parts[2].text).current,true);
  assert.equal(parts[3].source.data,Buffer.from([255,216,255,65,217]).toString('base64'));
  assert.doesNotMatch(JSON.stringify(parts),/private-op|private-lot|fixture.invalid|%, m\/s/);
  assert.deepEqual(await readInspectionDisplay(db,{...valve,examples:[{...old,value:null,unit:null}]}),unreadable);
  assert.equal(JSON.parse(messages[1][0].text).confirmed,false);
  for(const patch of [{kind:'equipment_check'},{examples:[foreign]},{examples:[{...old,item_no:6}]}]){
    assert.deepEqual(await readInspectionDisplay(db,{...valve,examples:[old],...patch}),unreadable);
    assert.equal(messages.at(-1).length,2);
  }
});

test('MES daily checks use the server type. A visible result is a suggestion, never a numeric measurement.', async t => {
  const saved = process.env, original = global.fetch;
  t.after(() => { global.fetch = original; process.env = saved; });
  process.env = { ...saved, ANTHROPIC_API_KEY: 'fixture', NEXT_PUBLIC_SUPABASE_URL: storage };
  const input = { code: 'X', confidence: 'high', visible: true, evidence: '기준선 아래' };
  const claim = { ...claimed, kind: 'equipment_check', title: '점검 사진 2', reading: {
    ...row, reading_type: 'ox', mes_title: '습동유 상태', mes_detail: '기준선 확인',
  } };
  const { context, calls } = fixture(claim);
  context.db.storage = { from: () => ({ download: async () => ({ data: new Blob([Uint8Array.of(255,216,255,217)]) }) }) };
  context.read = readInspectionDisplay;
  context.body.reading_type = 'numeric';
  global.fetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    assert.equal(req.tool_choice.name, 'suggest_visible_result');
    assert.equal(req.messages[0].content.length, 2);
    assert.match(req.messages[0].content[1].text, /습동유 상태/);
    return Response.json({ content: [{ type:'tool_use', name:req.tool_choice.name, input }] });
  };
  const response = await processReadingRequest(context);
  assert.equal(response.body.reading.judge, 'X');
  assert.equal(calls[2].name, 'finish_typed_inspection_reading');
  assert.deepEqual(calls[2].args, { p_company_id: companyId, p_photo_id: photoId,
    p_expected_version: 1, p_status: 'read', p_value: null, p_unit: null, p_judge: 'X', p_choice_code: null });
  for (const patch of [{code:'0'}, {code:1}, {confidence:'low'}, {visible:false}, {evidence:' '}]) {
    const previous = { ...input };
    Object.assign(input, patch);
    assert.deepEqual(await readInspectionDisplay(context.db, claim), unreadable);
    Object.assign(input, previous);
  }
  claim.reading.reading_type = 'choice';
  claim.reading.choices = [{ code: 'DRY', label: '건조' }];
  assert.deepEqual(await readInspectionDisplay(context.db, claim), unreadable);
  input.code = 'DRY';
  assert.equal((await readInspectionDisplay(context.db, claim)).choice_code, 'DRY');
});
