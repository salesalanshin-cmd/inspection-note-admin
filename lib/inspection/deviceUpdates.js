import { belowMinimum } from './deviceHealth.js';

export const trackUpdates = process.env.NEXT_PUBLIC_COMPANY_CODE?.trim() === 'dkmetal';

// Existing installations report their runtime and build, but not their EAS channel.
// On iOS a single runtime can have different TestFlight and internal releases.
const iosChannels = new Map([
  ['1.0.0/11', 'preview-dkmetal'],
  ['1.0.0/13', 'production-dkmetal'],
  ['1.0.0/15', 'production-dkmetal'],
  ['1.0.1-ios.1/16', 'production-dkmetal'],
  ['1.0.1-ios.1/17', 'production-dkmetal'],
  ['1.0.2-ios.1/18', 'production-dkmetal'],
]);
const updateId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function targetFor(info, releases) {
  const { platform, runtimeVersion, build } = info;
  const routes = releases.filter(r => r.platform === platform && r.runtimeVersion === runtimeVersion);
  const channel = info.channel || (platform === 'ios' && iosChannels.get(runtimeVersion + '/' + build));
  if (channel) return routes.find(r => r.channel === channel);
  if (platform === 'android' && routes.length === 1) return routes[0];
  // An exact match is sufficient for an unknown build. Never guess its channel on a mismatch.
  return routes.find(r => r.updateId && r.updateId === String(info.updateId || '').toLowerCase());
}

export function deviceUpdate(device, state) {
  if (!device) return { status: 'none' };
  const info = device.info || {};
  const release = targetFor(info, state.updates || []);
  const minimum = state.policies?.[info.platform];
  const base = { device, release, minimum };
  if (belowMinimum(info.appVersion, minimum)) return { ...base, status: 'minimum' };
  const seen = Date.parse(device.last_seen), published = Date.parse(release?.createdAt);
  if (!release?.updateId || !Number.isFinite(published) || !Number.isFinite(seen)) {
    return { ...base, status: 'unknown' };
  }
  if (seen < published) return { ...base, status: 'offline' };
  if (typeof info.updateId !== 'string' || !updateId.test(info.updateId)) return { ...base, status: 'unknown' };
  return { ...base, status: info.updateId.toLowerCase() === release.updateId ? 'current' : 'previous' };
}

export function matchesUpdate(status, filter) {
  if (filter === 'pending') return status === 'previous' || status === 'minimum';
  return !filter || filter === status;
}

// Apply the OS filter before choosing one report per worker. An old phone must not
// override a newer one. The installation table still shows each device separately.
export function workerUpdates(names, state, platform = '') {
  const latest = new Map();
  for (const device of state.devices) {
    if (!device.worker_name || (platform && device.info?.platform !== platform)) continue;
    const previous = latest.get(device.worker_name);
    if (!previous || (Date.parse(device.last_seen) || 0) > (Date.parse(previous.last_seen) || 0)) {
      latest.set(device.worker_name, device);
    }
  }
  const rows = new Map();
  const counts = { all: 0, pending: 0 };
  for (const name of new Set(names)) {
    if (platform && !latest.has(name)) continue;
    const update = deviceUpdate(latest.get(name), state);
    rows.set(name, update);
    counts.all++;
    counts[update.status] = (counts[update.status] || 0) + 1;
    if (matchesUpdate(update.status, 'pending')) counts.pending++;
  }
  return { rows, counts };
}
