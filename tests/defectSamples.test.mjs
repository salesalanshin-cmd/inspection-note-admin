import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  getSample, listSamples, sampleJpeg, sampleValues, saveSample, toggleSample, updateMapping,
} from '../lib/defectSamples.js';

const company = 'company-a';
const id = '421b81da-4d79-477a-b6e6-953d6abeaf38';
const old = { id, item_id: 'P-01', kind: 'ng', revision: '01', active: true };
const photo = () => sharp({ create: { width: 80, height: 40, channels: 3, background: '#336699' } });

function form(values = {}) {
  const input = new FormData();
  for (const [key, value] of Object.entries({ item_id: ' P-01 ', revision: ' 02 ', kind: 'ng', ...values })) {
    input.set(key, value);
  }
  return input;
}

// Record only completed Supabase queries. The response callback can model a failure at any boundary.
function fakeDb(respond = () => ({ data: null })) {
  const calls = [];
  async function run(request) {
    calls.push(request);
    return respond(request);
  }
  function query(table, params) {
    const request = { table, params, action: 'read', filters: {} };
    return {
      select(columns) { request.columns = columns; return this; },
      eq(key, value) { request.filters[key] = value; return this; },
      or(filter) { request.or = filter; return this; },
      order(...args) { request.order = args; return this; },
      limit(n) { request.limit = n; return this; },
      range(start, end) { request.range = [start, end]; return this; },
      maybeSingle() { return run(request); },
      update(row) { Object.assign(request, { action: 'update', row }); return this; },
      delete() { request.action = 'delete'; return this; },
      insert(row) { return run({ ...request, action: 'insert', row }); },
      upsert(row, options) { return run({ ...request, action: 'upsert', row, options }); },
      then(resolve, reject) { return run(request).then(resolve, reject); },
    };
  }
  const storage = {
    from(bucket) {
      assert.equal(bucket, 'defect-limit-samples');
      return {
        upload: (path, bytes, options) => run({ action: 'upload', path, bytes, options }),
        download: path => run({ action: 'download', path }),
        remove: paths => run({ action: 'remove', paths }),
      };
    },
  };
  return { calls, from: query, rpc: query, storage };
}

test('Sample fields match form defaults, allow multiline notes and reject invalid metadata', () => {
  const note = '테두리 확인\r\n균열 제외';
  assert.deepEqual(sampleValues(form({ note })), {
    item_id: 'P-01', product_name: '', revision: '02', kind: 'ng', process: '없음',
    defect_code: null, replaces_id: null, note,
  });
  for (const bad of [
    { item_id: ' ' }, { item_id: 'x'.repeat(81) }, { item_id: 'P\n01' },
    { product_name: 'x'.repeat(121) }, { note: 'x'.repeat(501) }, { note: 'a\u0000b' },
    { revision: '' }, { revision: 'x'.repeat(41) }, { kind: 'other' }, { process: 'other' },
    { defect_code: 'DOC-001' }, { replaces_id: 'invalid' },
  ]) assert.throws(() => sampleValues(form(bad)), { status: 400 });
});

test('Convert a single image to an oriented, bounded JPEG without EXIF or upscaling', async () => {
  const rotated = await photo().jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const large = await sharp({ create: { width: 2400, height: 300, channels: 4, background: '#0000' } }).png().toBuffer();
  for (const [bytes, width, height] of [[rotated, 40, 80], [large, 1920, 240], [await photo().webp().toBuffer(), 80, 40]]) {
    const meta = await sharp(await sampleJpeg(new Blob([bytes]))).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.channels, meta.exif], ['jpeg', width, height, 3, undefined]);
  }
});

test('Reject missing, oversized, fake, unsupported and animated uploads before any write', async () => {
  const pixels = Buffer.alloc(24);
  pixels.fill(255, 12);
  const animation = await sharp(pixels, { raw: { width: 2, height: 4, channels: 3, pageHeight: 2 } }).webp().toBuffer();
  const db = fakeDb();
  for (const bytes of [null, Buffer.alloc(0), Buffer.alloc(4194305), Buffer.from('broken'), await photo().gif().toBuffer(), animation]) {
    const values = bytes ? { file: new Blob([bytes], { type: 'image/jpeg' }) } : {};
    await assert.rejects(saveSample(db, company, form(values)), { status: 400 });
  }
  assert.deepEqual(db.calls, []);
});

test('Create a new private photo and insert the matching company-scoped sample once', async () => {
  const db = fakeDb();
  const result = await saveSample(db, company, form({
    kind: 'ok', process: '가공', defect_code: 'A001', product_name: ' 커버 ', file: new Blob([await photo().png().toBuffer()]),
    company_id: 'other', id, active: 'false',
  }));
  assert.equal(result.ok, true);
  assert.match(result.id, /^[a-f0-9-]{36}$/);
  assert.notEqual(result.id, id);
  assert.deepEqual(db.calls.map(c => c.action), ['upload', 'insert']);
  const [upload, insert] = db.calls;
  assert.equal(upload.path, company + '/' + result.id + '.jpg');
  assert.equal(upload.options.upsert, false);
  assert.equal(upload.options.contentType, 'image/jpeg');
  assert.equal((await sharp(upload.bytes).metadata()).format, 'jpeg');
  assert.equal(insert.table, 'defect_limit_samples');
  assert.deepEqual(insert.row, {
    source_hash: createHash('sha256').update(await photo().png().toBuffer()).digest('hex'),
    company_id: company, id: result.id, item_id: 'P-01', product_name: '커버', kind: 'ok',
    process: '가공', defect_code: 'A001', revision: '02', note: '', replaces_id: null,
  });
});

test('A revision uses a new path and links the original, reusing the photo only when requested', async () => {
  const original = await photo().jpeg().toBuffer();
  for (const replacePhoto of [false, true]) {
    const db = fakeDb(({ action }) => ({ data: action === 'read' ? old : new Blob([original]) }));
    const fields = { replaces_id: id };
    if (replacePhoto) fields.file = new Blob([await photo().negate().png().toBuffer()]);
    const result = await saveSample(db, company, form(fields));
    assert.deepEqual(db.calls[0].filters, { company_id: company, id });
    assert.deepEqual(db.calls.map(c => c.action), ['read', ...(replacePhoto ? [] : ['download']), 'upload', 'insert']);
    if (!replacePhoto) assert.equal(db.calls[1].path, company + '/' + id + '.jpg');
    const upload = db.calls.at(-2);
    assert.notEqual(result.id, id);
    assert.equal(upload.path, company + '/' + result.id + '.jpg');
    assert.equal(upload.bytes.equals(original), !replacePhoto);
    assert.equal(db.calls.at(-1).row.replaces_id, id);
  }
});

test('Missing, archived, different part or different kind cannot be revised', async () => {
  for (const data of [null, { ...old, active: false }, { ...old, item_id: 'P-02' }, { ...old, kind: 'ok' }]) {
    const db = fakeDb(() => ({ data }));
    await assert.rejects(saveSample(db, company, form({ replaces_id: id })), { status: data ? 409 : 404 });
    assert.deepEqual(db.calls.map(c => c.action), ['read']);
    assert.deepEqual(db.calls[0].filters, { company_id: company, id });
  }
  await assert.rejects(getSample({}, company, 'bad'), { status: 400 });
});

test('A failed or empty photo download prevents creating an unusable revision', async () => {
  for (const [download, status] of [[{ data: new Blob() }, 404], [{ error: { code: 'storage' } }, 503]]) {
    const db = fakeDb(({ action }) => action === 'read' ? { data: old } : download);
    await assert.rejects(saveSample(db, company, form({ replaces_id: id })), { status });
    assert.deepEqual(db.calls.map(c => c.action), ['read', 'download']);
  }
});

test('Clean up only an explicit constraint failure and never retry an uncertain insert', async () => {
  const input = form({ file: new Blob([await photo().png().toBuffer()]) });
  for (const [stage, code, status] of [['upload', 'storage', 503], ['insert', '23505', 409], ['insert', 'timeout', 503]]) {
    const db = fakeDb(({ action }) => action === stage ? { error: { code } } : { data: null });
    await assert.rejects(saveSample(db, company, input), { status });
    const expected = stage === 'upload' ? ['upload'] : ['upload', 'insert'];
    if (status === 409) expected.push('remove');
    assert.deepEqual(db.calls.map(c => c.action), expected);
    if (status === 409) assert.deepEqual(db.calls.at(-1).paths, [db.calls[0].path]);
  }
  const disconnected = fakeDb(({ action }) => {
    if (action === 'insert') throw new Error('connection lost');
    return { data: null };
  });
  await assert.rejects(saveSample(disconnected, company, input), /connection lost/);
  assert.deepEqual(disconnected.calls.map(c => c.action), ['upload', 'insert']);
});

test('Sample search is scoped and capped. Aliases and old product names include every page.', async () => {
  const rows = Array.from({ length: 501 }, (_, i) => ({ product_name: 'Cover ' + i }));
  const db = fakeDb(request => {
    if (request.table === 'defect_limit_catalog') {
      assert.deepEqual(request.filters, { company_id: company, source_type: 'manual', deleted: false });
      assert.deepEqual(request.order, ['created_at', { ascending: false }]);
      assert.equal(request.or, 'item_id.ilike."%P\\_01\\%%",product_name.ilike."%P\\_01\\%%"');
      return { data: rows.slice(0, request.limit) };
    }
    if (request.table === 'defect_product_aliases') {
      assert.deepEqual(request.filters, { company_id: company });
    } else {
      assert.equal(request.table, 'defect_product_names');
      assert.deepEqual(request.params, { p_company_id: company });
    }
    const [start, end] = request.range;
    return { data: rows.slice(start, end + 1) };
  });
  const result = await listSamples(db, company, ' P_01% ');
  assert.deepEqual(result.samples, rows.slice(0, 200));
  assert.equal(result.truncated, true);
  assert.deepEqual(result.products, rows);
  assert.deepEqual(result.mappings, rows);
  const noQuery = fakeDb(({ table }) => ({ data: table === 'defect_limit_catalog' ? rows.slice(0, 200) : [] }));
  assert.equal((await listSamples(noQuery, company, '')).truncated, false);
  assert.equal(noQuery.calls[0].or, undefined);
});

test('Mapping and unlink operations use an exact name in the current company only', async () => {
  const db = fakeDb();
  for (const body of [{ product_name: '커버' }, { product_name: '', item_id: 'P' }, { product_name: '커버', item_id: null }]) {
    await assert.rejects(updateMapping(db, company, body), { status: 400 });
  }
  for (const item_id of [' P-01 ', '']) {
    const result = await updateMapping(db, company, { company_id: 'other', product_name: ' 커버 ', item_id });
    assert.deepEqual(result, { ok: true });
  }
  assert.deepEqual(db.calls.map(c => [c.table, c.action]), [
    ['defect_product_aliases', 'upsert'], ['defect_product_aliases', 'delete'],
  ]);
  const [link, unlink] = db.calls;
  assert.equal(link.options.onConflict, 'company_id,product_name');
  assert.deepEqual([link.row.company_id, link.row.product_name, link.row.item_id], [company, '커버', 'P-01']);
  assert.deepEqual(unlink.filters, { company_id: company, product_name: '커버' });
});

test('Archive and restore only the intended sample and surface rejected reactivation', async () => {
  const db = fakeDb(() => ({ data: { id } }));
  for (const body of [{ id, active: 'true' }, { id: 'bad', active: true }]) {
    await assert.rejects(toggleSample(db, company, body), { status: 400 });
  }
  for (const active of [false, true]) {
    assert.deepEqual(await toggleSample(db, company, { id, active, item_id: 'other' }), { ok: true });
    const change = db.calls.at(-1);
    assert.equal(change.table, 'defect_limit_samples');
    assert.equal(change.action, 'update');
    assert.deepEqual(change.filters, { company_id: company, id });
    assert.deepEqual(change.row, { active });
  }
  assert.equal(db.calls.length, 2);
  for (const [response, status] of [[{ data: null }, 404], [{ error: { code: '23514' } }, 409], [{ error: { code: 'other' } }, 503]]) {
    await assert.rejects(toggleSample(fakeDb(() => response), company, { id, active: true }), { status });
  }
});
