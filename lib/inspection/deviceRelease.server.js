// Only called by the authenticated worker device API. Never forward request or device data.
const project = '6a754201-fe28-4420-993a-99e2ea260ba4';
const preview = 'preview-dkmetal';
const production = 'production-dkmetal';
const targets = [
  ['android', '1.0.1-android.1', preview],
  ['android', '1.0.1', preview],
  ['ios', '1.0.0', preview],
  ['ios', '1.0.0', production],
  ['ios', '1.0.1-ios.1', preview],
  ['ios', '1.0.1-ios.1', production],
  ['ios', '1.0.2-ios.1', production],
];
const updateIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[47][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const maxBytes = 256 * 1024;

async function manifest(response) {
  if (response.status !== 200 || !response.body) return null;
  const type = response.headers.get('content-type') || '';
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) return null;
    chunks.push(chunk);
  }
  const body = new Blob(chunks);
  if (/^multipart\/mixed\s*;/i.test(type)) {
    // The Expo manifest part uses form-data disposition in a multipart/mixed envelope.
    const headers = { 'content-type': type.replace(/^multipart\/mixed/i, 'multipart/form-data') };
    const parts = await new Response(body, { headers }).formData();
    if (parts.has('directive') || parts.getAll('manifest').length !== 1) return null;
    return JSON.parse(parts.get('manifest'));
  }
  if (/^application\/(?:expo\+)?json(?:;|$)/i.test(type)) return JSON.parse(await body.text());
  return null;
}

async function readTarget([platform, runtimeVersion, channel]) {
  const target = { platform, runtimeVersion, channel, updateId: null, createdAt: null };
  try {
    const response = await fetch('https://u.expo.dev/' + project, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3500),
      headers: {
        'expo-platform': platform, 'expo-runtime-version': runtimeVersion,
        'expo-channel-name': channel, 'expo-protocol-version': '1',
        'user-agent': 'ExpoUpdates/29', 'cache-control': 'no-cache',
        accept: 'multipart/mixed,application/expo+json,application/json',
      },
    });
    const release = await manifest(response);
    if (release?.extra?.eas?.projectId !== project || release.runtimeVersion !== runtimeVersion ||
        typeof release.id !== 'string' || !updateIdPattern.test(release.id) ||
        typeof release.createdAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(release.createdAt) ||
        new Date(release.createdAt).toISOString() !== release.createdAt) return target;
    // The original manifest includes app configuration. Return only public release identifiers.
    return { ...target, updateId: release.id.toLowerCase(), createdAt: release.createdAt };
  } catch {
    return target;
  }
}

let inFlight;
let cache;
export async function getDeviceReleases(companyCode) {
  if (companyCode !== 'dkmetal' || typeof window !== 'undefined') return [];
  if (cache && Date.now() < cache.until) return cache.rows;
  if (!inFlight) {
    inFlight = Promise.all(targets.map(readTarget)).then(rows => {
      const ttl = rows.every(row => row.updateId) ? 30000 : 5000;
      cache = { rows, until: Date.now() + ttl };
      return rows;
    }).finally(() => { inFlight = null; });
  }
  return inFlight;
}
