import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import * as XLSX from 'xlsx';
import { initialSearch, listQuery, slotName, judgment, receiptSheets, collectReceipts, photoUrl } from '../lib/incomingInspections.js';
import { openRef, publicRegister, readOriginal, photoStream } from '../lib/incomingEvidence.server.js';
import { generateSessionToken, SESSION_COOKIE_NAME } from '../lib/session.js';

const date = { start: '2024-01-01', end: '2024-12-31' };
const row = { id: '00000000-0000-4000-8000-000000000001', kind: 'RM', lot: '001', receiptId: 'R-1',
  date: '2024-01-01', status: 'RECEIPT', judgment: 'pass', quantity: 0 };
const id = '00000000-0000-4000-8000-000000000002';
const path = 'fixture/' + row.id + '/2/' + id + '.jpg';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const photo = { id, slot: 2, at: '2024-01-01T15:00:01Z', locator: 'supabase://test-images/' + path };
const result = photos => ({ total: 1, offset: 0, rows: [{ ...row, photos, privateField: 'hidden' }] });

function testConfig(t) {
  const fixture = {
    SESSION_SECRET: 'test-only-session-secret', ADMIN_PASSWORD: 'test-only-password',
    COMPANY_CODE: 'dkmetal', NEXT_PUBLIC_COMPANY_CODE: 'dkmetal',
    NEXT_PUBLIC_SUPABASE_URL: 'https://storage.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fixture',
    SUPABASE_SERVICE_ROLE_KEY: 'test-only-role',
  };
  for (const [key, value] of Object.entries(fixture)) {
    const previous = process.env[key];
    t.after(() => { if (previous == null) delete process.env[key]; else process.env[key] = previous; });
    process.env[key] = value;
  }
}

test('한국 시간 최근 30일과 윤년을 포함한 기간, 읽기 전용 검색 조건', () => {
  const search = initialSearch(new Date('2024-01-31T15:00:00Z'));
  assert.deepEqual([search.start, search.end], ['2024-01-03', '2024-02-01']);
  for (const kind of ['', 'RM', 'PM', 'OM', 'UN']) {
    const filters = { ...date, kind, item: 'A', lot: '001', supplier: 'S', worker: 'W', offset: 100, limit: 100 };
    assert.deepEqual(listQuery({ ...filters, lot: ' 001 ', action: 'correct', extra: true }),
      { ...filters, action: 'incomingList' });
  }
  for (const bad of [{ start: '2024-02-30' }, { end: '2025-01-01' }, { end: '2023-12-31' },
    { kind: 'X' }, { offset: -1 }, { limit: 101 }, { limit: 1.5 }, { worker: [] }, { lot: 'x'.repeat(101) }])
    assert.throws(() => listQuery({ ...date, ...bad }));
});

test('원재료·구매품·외주품 사진명과 판정, 기존 수량표와 외주 LOT 식별', () => {
  assert.equal(slotName(row, 2), '잉곳 외관');
  assert.equal(slotName({ kind: 'PM' }, 3), '검사 부위 근접');
  assert.equal(judgment({ ...row, kind: 'PM' }), '적합');
  const outsource = { ...row, kind: 'OM', photos: [{ slot: 5 }] };
  assert.equal(slotName(outsource, 5), '수량표');
  outsource.photos[0].evidenceKind = 'outsourceLot';
  assert.equal(slotName(outsource, 5), 'LOT 번호');
});

test('엑셀은 화면 페이지만 읽지 않고 전체 201건을 조회하며 사진 누락 칸과 0 수량을 보존한다', async () => {
  const calls = [];
  const all = Array.from({ length: 201 }, (_, i) => ({ ...row, id: String(i), photos: i === 200 ? [photo] : [] }));
  const records = await collectReceipts({ ...date, offset: 12 }, async ({ offset, limit }) => {
    calls.push([offset, limit]);
    return { total: all.length, rows: all.slice(offset, offset + limit) };
  });
  assert.deepEqual(calls, [[0, 100], [100, 100], [200, 100]]);
  const [ledger, photos] = receiptSheets(records);
  assert.equal(ledger.rows.length, 201);
  assert.equal(ledger.rows[200]['입고수량'], 0);
  assert.equal(ledger.rows[200]['LOT(당사)'], '001');
  assert.equal(ledger.rows[200]['사진 1'], '');
  assert.equal(ledger.rows[200]['사진 2'], '잉곳 외관');
  assert.equal(photos.rows.length, 1);
  assert.equal(photos.rows[0]['촬영일시(한국시간)'], '2024-01-02 00:00:01');
  assert.equal(photos.rows[0]['기록 ID'], '200');
  assert.ok(!JSON.stringify(photos).includes('supabase://'));
  const book = XLSX.utils.book_new();
  for (const sheet of [ledger, photos])
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(sheet.rows), sheet.name);
  const saved = XLSX.read(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  assert.deepEqual(saved.SheetNames, ['수입검사대장', '사진 목록']);
  assert.equal(XLSX.utils.sheet_to_json(saved.Sheets['수입검사대장'])[200]['LOT(당사)'], '001');
  assert.equal(XLSX.utils.sheet_to_json(saved.Sheets['사진 목록'])[0]['번호'], 2);
});

test('페이지 사이에 총건수 변경, 빈 페이지, 중복 또는 초과 반환이 생기면 불완전한 내보내기를 중단한다', async () => {
  for (const next of [{ total: 1, rows: [] }, { total: 2, rows: [] }, { total: 2, rows: [row] },
    { total: 2, rows: [{ id: 'x' }, { id: 'y' }] }]) {
    await assert.rejects(collectReceipts(date, async ({ offset }) => offset ? next : { total: 2, rows: [row] }));
  }
});

test('공개 응답에 저장 위치와 해시를 노출하지 않고 잘못된 위치와 만료된 참조를 제외한다', t => {
  testConfig(t);
  const valid = { ...photo, sha256: hash('example') };
  const payload = publicRegister(result([valid, { ...valid, slot: 3 }, { ...valid, locator: 'other' }]), 0);
  const [{ ref }, wrongSlot, wrongStore] = payload.rows[0].photos;
  assert.ok(!JSON.stringify(payload).includes('test-images'));
  assert.ok(!JSON.stringify(payload).includes(valid.sha256));
  assert.ok(!('privateField' in payload.rows[0]));
  assert.equal(wrongSlot.ref, null);
  assert.equal(wrongStore.ref, null);
  assert.equal(openRef(ref, 1).path, path);
  assert.equal(openRef(ref, 2 * 3600000), null);
  assert.equal(openRef('not-a-reference'), null);
});

test('기존 MES 원본은 지정한 문서와 칸으로만 가져오며 이미지 손상과 파일 형식 오류를 거부한다', async () => {
  const bytes = Buffer.from([255, 216, 255, 217]);
  const source = { doc: row.id, id, slot: 2, hash: hash(bytes) };
  const fromMes = async request => {
    assert.deepEqual(request, { action: 'incomingLegacy', requestId: row.id, resultId: id, offset: 2 });
    return { image: bytes.toString('base64') };
  };
  assert.deepEqual(await readOriginal(source, null, fromMes), bytes);
  await assert.rejects(readOriginal({ ...source, hash: hash('other') }, null, fromMes));
  await assert.rejects(readOriginal({ ...source, hash: hash('txt') }, null,
    async () => ({ image: Buffer.from('txt').toString('base64') })));
  const data = Buffer.alloc(145000, 17).subarray(11, 144301);
  assert.deepEqual(Buffer.from(await new Response(photoStream(data)).arrayBuffer()), data);
});

test('목록과 사진 모두 관리자 세션, 회사, 요청 출처를 확인하고 유효한 사진만 표시한다', async t => {
  testConfig(t);
  const jpeg = await sharp({ create: { width: 640, height: 320, channels: 3, background: '#dcdcdc' } }).jpeg().toBuffer();
  const storage = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), 'https://storage.invalid/storage/v1/object/test-images/' + path);
    return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } });
  });
  const { POST } = await import('../app/api/incoming-inspections/route.js');
  const { GET } = await import('../app/api/incoming-inspections/photo/route.js');
  const make = (url = '/', authenticated = true, headers = {}) => ({
    url: 'https://admin.invalid' + url, headers: new Headers(headers),
    cookies: { get: name => authenticated && name === SESSION_COOKIE_NAME ? { value: generateSessionToken() } : undefined },
  });
  for (const route of [POST, GET]) {
    assert.equal((await route(make('/', false))).status, 401);
    process.env.COMPANY_CODE = 'other';
    assert.equal((await route(make())).status, 403);
    process.env.COMPANY_CODE = 'dkmetal';
    assert.equal((await route(make('/', true, { origin: 'https://elsewhere.invalid' }))).status, 403);
  }
  assert.equal((await POST(make())).status, 415);
  const malformed = make('/', true, { 'content-type': 'application/json' });
  malformed.json = async () => ({ ...date, offset: -1 });
  assert.equal((await POST(malformed)).status, 400);
  assert.equal((await GET(make('/?size=thumb&ref=bad'))).status, 403);
  assert.equal(storage.mock.callCount(), 0);
  const safe = publicRegister(result([{ ...photo, sha256: hash(jpeg) }])).rows[0].photos[0];
  for (const size of ['thumb', 'preview', 'original', 'download']) {
    const response = await GET(make(photoUrl(row, safe, size)));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.ok(response.headers.get('content-disposition').startsWith(size === 'download' ? 'attachment' : 'inline'));
    const bytes = Buffer.from(await response.arrayBuffer());
    if (size === 'original' || size === 'download') assert.deepEqual(bytes, jpeg);
    else assert.equal((await sharp(bytes).metadata()).width, size === 'thumb' ? 288 : 640);
  }
  assert.equal((await GET(make(photoUrl(row, safe, 'thumb'), false))).status, 401);
});
