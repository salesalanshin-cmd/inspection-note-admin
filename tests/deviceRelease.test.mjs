import assert from 'node:assert/strict';
import test from 'node:test';
import { getDeviceReleases } from '../lib/inspection/deviceRelease.server.js';

const project = '6a754201-fe28-4420-993a-99e2ea260ba4';
const id = '019afbed-1c0f-74b8-84bf-f714f49f6676';
const createdAt = '2026-01-08T14:13:04.010Z';
function release(headers) {
  return { id, createdAt, runtimeVersion: headers['expo-runtime-version'],
    extra: { eas: { projectId: project }, expoClient: { extra: { private: 'internal-config' } } },
    metadata: { updateGroup: 'group-not-id' } };
}

function multipart(data) {
  const body = '--example\r\nContent-Disposition: form-data; name="manifest"\r\nContent-Type: application/json\r\n\r\n' +
    JSON.stringify(data) + '\r\n--example\r\nContent-Disposition: form-data; name="extensions"\r\n\r\n' +
    '{"internal":"do not return"}\r\n--example--\r\n';
  return new Response(body, { headers: { 'content-type': 'multipart/mixed; boundary="example"' } });
}

test('device releases are tenant scoped, deduplicated, redacted and refreshed after expiry', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    return multipart(release(options.headers));
  });
  assert.deepEqual(await getDeviceReleases('demo'), []);
  assert.equal(calls.length, 0);
  const [rows, second] = await Promise.all([getDeviceReleases('dkmetal'), getDeviceReleases('dkmetal')]);
  assert.deepEqual(rows, second);
  assert.equal(rows.length, 7);
  assert.equal(new Set(rows.map(r => [r.platform, r.runtimeVersion, r.channel].join('/'))).size, 7);
  assert.equal(rows.filter(r => r.platform === 'android').length, 2);
  for (const { platform, channel, runtimeVersion, ...actual } of rows) {
    assert.deepEqual(actual, { updateId: id, createdAt });
  }
  for (const { url, options } of calls) {
    assert.equal(url, 'https://u.expo.dev/' + project);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.body, undefined);
  }
  assert.deepEqual(await getDeviceReleases('demo'), []);
  await getDeviceReleases('dkmetal');
  assert.equal(calls.length, 7);
  now += 31000;
  await getDeviceReleases('dkmetal');
  assert.equal(calls.length, 14);
});

test('missing, oversized, invalid or mismatched responses fail independently and never use stale data', async t => {
  let now = Date.now() + 120000;
  t.mock.method(Date, 'now', () => now);
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    const valid = release(headers);
    switch (count++) {
      case 0: throw new Error('timeout');
      case 1: return new Response(null, { status: 204 });
      case 2: return multipart({ ...valid, id: 'not-a-uuid' });
      case 3: return Response.json({ ...valid, createdAt: '2026-02-31T00:00:00.000Z' });
      case 4: return Response.json({ ...valid, runtimeVersion: 'unknown' });
      case 5: return Response.json({ ...valid, extra: { eas: { projectId: 'other' } } });
      case 7: return Response.json({ ...valid, data: 'x'.repeat(300000) });
      default: return Response.json(valid);
    }
  });
  const rows = await getDeviceReleases('dkmetal');
  assert.equal(rows.filter(r => r.updateId === id && r.createdAt === createdAt).length, 1);
  assert.equal(rows.filter(r => r.updateId === null && r.createdAt === null).length, 6);
  now += 6000;
  const retry = await getDeviceReleases('dkmetal');
  assert.equal(retry.filter(r => r.updateId === null).length, 1);
});
