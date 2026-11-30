const versionPattern = /^[0-9]{1,6}(?:\.[0-9]{1,6}){0,3}$/;
export const deviceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function belowMinimum(version, minimum) {
  if (!versionPattern.test(minimum || '')) return false;
  if (!versionPattern.test(version || '')) return false;
  const a = version.split('.').map(Number), b = minimum.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length,b.length); i++) {
    const delta = (a[i] || 0) - (b[i] || 0);
    if (delta) return delta < 0;
  }
  return false;
}

export function validPolicy(input) {
  if (!['android','ios'].includes(input?.platform) || 'installUrl' in input) return false;
  return (input.minVersion === null && input.installVersion === null) ||
    (typeof input.minVersion === 'string' && versionPattern.test(input.minVersion) &&
     typeof input.installVersion === 'string' && versionPattern.test(input.installVersion) &&
     !belowMinimum(input.installVersion,input.minVersion));
}

export function workerDeviceRows(names, devices) {
  const rows = [...devices];
  const reported = new Set(devices.map(d => d.worker_name));
  for (const worker_name of new Set(names)) if (!reported.has(worker_name)) rows.push({worker_name});
  return rows.sort((a,b) => (a.worker_name || '').localeCompare(b.worker_name || '', 'ko') ||
    (b.last_seen || '').localeCompare(a.last_seen || ''));
}
