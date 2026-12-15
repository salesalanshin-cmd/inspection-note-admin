import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { findSimilarExamples, layoutSignature } from '../lib/inspection/readingSimilarity.js';

async function panel(inverted = false, shift = 0, level = 0) {
  const pixels = Buffer.alloc(160 * 160 * 3);
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 160; x++) {
      const field = (x > 10 + shift && x < 85 + shift && y > 25 && y < 145) ||
        (x > 100 && x < 150 && y > 115 && y < 135);
      const lit = inverted ? !field : field;
      const i = (y * 160 + x) * 3;
      pixels[i] = level + (lit ? 45 : 22);
      pixels[i+1] = level + (lit ? 170 : 40);
      pixels[i+2] = level + (lit ? 220 : 24);
    }
  }
  const jpeg = await sharp(pixels, {raw: {width:160,height:160,channels:3}}).jpeg().toBuffer();
  return {type:'image', source:{type:'base64',media_type:'image/jpeg',data:jpeg.toString('base64')}};
}

const claim = {
  company_code:'dkmetal', reading:{company_id:'tenant',photo_id:'now'}, kind:'production_condition',
  header_id:'current', photo_url:'now.jpg', item_no:4,
};
const ref = (id, distance = null) => ({
  header_id:'header-' + id, item_no:4, photo_id:id, photo_url:id+'.jpg', value:'1.5', unit:'REV', distance,
});
const differences = (a,b) => [...a].filter((bit,index) => bit !== b[index]).length;

test('Layout signatures tolerate small shifts and light changes but separate different panels', async () => {
  const current = await layoutSignature(await panel());
  assert.match(current, /^[01]{256}$/);
  assert.ok(differences(current, await layoutSignature(await panel(false, 3, 15))) <= 56);
  assert.ok(differences(current, await layoutSignature(await panel(true))) > 56);
  assert.equal(await layoutSignature(null), null);
  assert.equal(await layoutSignature({source:{media_type:'image/jpeg',data:'/9j/2Q=='}}), null);
});

test('Closest confirmed layouts win over recency. Save signatures of previously unindexed manual examples.', async () => {
  const image = await panel(), other = await panel(true);
  const calls = [], fetched = [];
  const db = { rpc: async (name, args) => {
    calls.push([name,args]);
    return {data:[ref('recent', 108), ref('older', 18), ref('different'),ref('same')]};
  }};
  const examples = await findSimilarExamples(db, claim, image, async row => {
    fetched.push(row.photo_id);
    if (row.photo_id === 'different') return other;
    return row.photo_id === 'same' ? image : panel(false, 2);
  });
  assert.equal(examples.length, 2);
  assert.equal(examples[0].image, image);
  assert.deepEqual(fetched, ['older','different','same']);
  assert.deepEqual(calls.map(([,args])=>args.p_photo_id).sort(),['different','now','same']);
  for (const [name,args] of calls) {
    assert.equal(name,'match_inspection_reading_examples');
    assert.equal(args.p_company_id, 'tenant');
    assert.match(args.p_layout,/^[01]{256}$/);
  }
});

test('Drop duplicates, mismatched items, current photo, outliers and unverified values', async () => {
  const image = await panel();
  const run = rows => findSimilarExamples({rpc:async()=>({data:rows})},
    {...claim,examples:[ref('recent')]}, image, async () => image);
  assert.deepEqual(await run([ref('now'), {...ref('old'),item_no:3},ref('distant',70), {...ref('empty'),unit:null}]),[]);
  assert.equal((await run([ref('old',1),ref('old',3)])).length,1);
  assert.deepEqual(await run([{...ref('x'),header_id:'current'},ref('invalid',-1)]),[]);
  const daily = await findSimilarExamples({rpc:async()=>({data:[ref('old',3)]})},
    {...claim,kind:'equipment_check'},image,async()=>image);
  assert.equal(daily.length,1);
});

test('Index outages do not retry mutations. Validate layouts locally even during fallback.', async () => {
  let calls = 0;
  const db = {rpc:async()=>{calls++;throw Error('connection lost')}};
  const image = await panel();
  const examples = await findSimilarExamples(db, {...claim,examples:[ref('unrelated'),ref('similar')]},
    image,async row => panel(row.photo_id === 'unrelated'));
  assert.equal(calls,1);
  assert.equal(examples.length,1);
  assert.deepEqual(await findSimilarExamples({}, {...claim,examples:[ref('missing')]},
    image,async()=>{throw Error('deleted')}),[]);
});
