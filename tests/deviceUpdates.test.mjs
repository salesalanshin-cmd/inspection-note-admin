import assert from 'node:assert/strict';
import test from 'node:test';
import { deviceUpdate, matchesUpdate, workerUpdates } from '../lib/inspection/deviceUpdates.js';

const createdAt = '2026-12-24T00:35:00Z';
const seen = '2026-12-24T09:35:00+09:00';
const before = '2026-12-24T09:34:59+09:00';
const older = 'aaaa0000-0000-4000-8000-000000000000';
const prod = {
  platform: 'ios', runtimeVersion: '1.0.0', channel: 'production-dkmetal', createdAt,
  updateId: 'aaaa0000-0000-4000-8000-000000000001',
};
const preview = {
  ...prod, channel: 'preview-dkmetal', updateId: 'aaaa0000-0000-4000-8000-000000000002',
};
const android = {
  ...preview, platform: 'android', runtimeVersion: '1.0.1-android.1',
  updateId: 'aaaa0000-0000-4000-8000-000000000003',
};
const updates = [preview, prod, android];
const iosInfo = { platform: 'ios', runtimeVersion: '1.0.0', build: '13', appVersion: '1.0.0', updateId: prod.updateId };
const androidInfo = { platform: 'android', runtimeVersion: android.runtimeVersion, build: '23', appVersion: '1.0.1', updateId: android.updateId };
const report = (worker_name, info = {}, last_seen = seen) => ({ worker_name, info: { ...iosInfo, ...info }, last_seen });
const status = (info, lastSeen, state = { updates }) => deviceUpdate(report('A', info, lastSeen), state).status;

test('iOS uses the installation channel, not just the runtime or the first release', () => {
  for (const build of ['13', '15']) {
    assert.equal(status({ build, updateId: prod.updateId.toUpperCase() }), 'current');
    assert.equal(status({ build, updateId: preview.updateId }), 'previous');
  }
  assert.equal(status({ build: '11', updateId: preview.updateId }), 'current');
  assert.equal(status({ build: '11', updateId: prod.updateId }), 'previous');
  assert.equal(status({ channel: preview.channel, updateId: preview.updateId }), 'current');
  assert.equal(status({ channel: 'unconfigured' }), 'unknown');
  assert.equal(status({ build: null }), 'current');
  assert.equal(status({ build: '99', updateId: older }), 'unknown');
});

test('Android compares the full running ID for the correct platform and runtime', () => {
  for (const build of ['21', '23']) {
    assert.equal(status({ ...androidInfo, build }), 'current');
    assert.equal(status({ ...androidInfo, build, updateId: older }), 'previous');
  }
  assert.equal(status({ ...androidInfo, runtimeVersion: '1.0.0' }), 'unknown');
  assert.equal(status({ ...androidInfo, runtimeVersion: '1.0.1' }), 'unknown');
  assert.equal(status({ ...androidInfo, updateId: prod.updateId }), 'previous');
});

test('use the release time for that route and compare instants across time zones', () => {
  assert.equal(status({ updateId: older }, before), 'offline');
  assert.equal(status({ updateId: older }, seen), 'previous');
  assert.equal(status({}, createdAt), 'current');
  assert.equal(status({ updateId: older }, seen, {
    updates: [preview, { ...prod, createdAt: '2026-12-24T00:35:01Z' }],
  }), 'offline');
});

test('unreported, ambiguous and incomplete metadata never imply a confirmed older app', () => {
  assert.equal(deviceUpdate(null, { updates }).status, 'none');
  assert.equal(deviceUpdate({}, { updates }).status, 'unknown');
  for (const updateId of [null, '', 'invalid', prod.updateId.slice(0, 8)]) {
    assert.equal(status({ updateId }), 'unknown');
  }
  assert.equal(status({}, 'bad-time'), 'unknown');
  assert.equal(status({}, seen, {}), 'unknown');
  for (const invalid of [{ createdAt: null }, { createdAt: 'bad-time' }, { updateId: null }]) {
    const state = { updates: [preview, { ...prod, ...invalid }, android] };
    assert.equal(status({}, seen, state), 'unknown');
    assert.equal(status(androidInfo, seen, state), 'current');
  }
});

test('only the effective OS policy overrides OTA status, including when the release is unavailable', () => {
  const state = { updates, policies: { ios: '1.0.1' } };
  assert.equal(status({}, seen, state), 'minimum');
  assert.equal(status({}, before, { ...state, updates: [] }), 'minimum');
  assert.equal(status(androidInfo, seen, state), 'current');
  assert.equal(status({}, seen, { updates, configured: { ios: { min_version: '1.0.1' } } }), 'current');
  assert.equal(status({}, seen, { updates, policies: { ios: '1.0.0' } }), 'current');
});

test('worker counts use the newest report after platform selection, ignoring duplicates and signed-out phones', () => {
  const names = ['A', 'B', 'C', 'D', 'E', 'F', 'A'];
  const state = { updates, policies: { android: '1.0.1' }, devices: [
    report('A', androidInfo, '2026-12-24T00:36:00Z'),
    report('A', { updateId: older }),
    report('A', { updateId: older }, before),
    report('B', { updateId: older }),
    report('C', { ...androidInfo, appVersion: '1.0.0' }),
    report('D', {}, before),
    report('E', { updateId: null }),
    report(null), report('not-in-filter'),
  ] };
  const { rows, counts } = workerUpdates(names, state);
  assert.equal(rows.get('A').status, 'current');
  assert.equal(rows.get('F').status, 'none');
  assert.deepEqual(counts, { all: 6, pending: 2, current: 1, previous: 1, minimum: 1, offline: 1, unknown: 1, none: 1 });
  assert.deepEqual(workerUpdates(names, { ...state, devices: [...state.devices].reverse() }), { rows, counts });
  const ios = workerUpdates(names, state, 'ios');
  assert.equal(ios.rows.get('A').status, 'previous');
  assert.deepEqual(ios.counts, { all: 4, pending: 2, previous: 2, offline: 1, unknown: 1 });
  assert.deepEqual(workerUpdates(names, state, 'android').counts, { all: 2, pending: 1, current: 1, minimum: 1 });
  assert.deepEqual(workerUpdates([], state).counts, { all: 0, pending: 0 });
  for (const [filter, count] of Object.entries(counts)) {
    const selected = [...rows.values()].filter(row => matchesUpdate(row.status, filter === 'all' ? '' : filter));
    assert.equal(selected.length, count, filter);
  }
  assert.deepEqual([...rows.keys()].filter(name => matchesUpdate(rows.get(name).status, 'pending')), ['B', 'C']);
});
