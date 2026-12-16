import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { markerToNormalizedBounds, resolveCoordinateDimensions } from './markingData.js';

const sizes = { target: 1280, sample: 850, history: 700 };
const maxRegions = 3;
const grid = 16;
export const DEFECT_SIMILARITY_MIN = 0.72;

// Keep only geometry. A note or a code attached to a marker must never enter
// either the image or the similarity features.
function geometry(m, width, height) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
  const legacy = m.ratioX !== undefined;
  if (!legacy && m.ratio != null && typeof m.ratio !== 'boolean') return null;
  const circle = !legacy && (m.type === 'circle' || m.cx !== undefined);
  const fields = legacy ? [m.ratioX, m.ratioY, m.ratioW, m.ratioH]
    : circle ? [m.cx, m.cy, m.r, m.r] : [m.x, m.y, m.width, m.height];
  if (!fields.every(Number.isFinite)) return null;
  const [x, y, w, h] = fields;
  const ratio = legacy || m.ratio === true || (m.ratio == null && fields.every(n => n <= 1));
  const maxX = ratio ? 1 : width, maxY = ratio ? 1 : height;
  if (x < 0 || y < 0 || x >= maxX || y >= maxY ||
      w <= 0 || h <= 0 || w > maxX || h > maxY) return null;
  return circle ? { type: 'circle', ratio, cx: x, cy: y, r: w }
    : { type: 'rect', ratio, x, y, width: w, height: h };
}

export function regions(data, width, height) {
  if (typeof data === 'string') {
    if (data.length > 65536) return [];
    try { data = JSON.parse(data); } catch { return []; }
  }
  const markers = (Array.isArray(data) ? data.slice(0, 128) : [data])
    .map(m => geometry(m, width, height)).filter(Boolean);
  // Use the same legacy canvas / image pixel heuristic as DefectMarkerOverlay.
  const coords = resolveCoordinateDimensions(markers, width, height);
  return markers.map(m => markerToNormalizedBounds(m, coords.width, coords.height));
}

function cropBox(box, width, height) {
  const left = Math.max(0, Math.floor((box.left - box.width * 0.2) * width));
  const top = Math.max(0, Math.floor((box.top - box.height * 0.2) * height));
  const right = Math.min(width, Math.ceil((box.left + box.width * 1.2) * width));
  const bottom = Math.min(height, Math.ceil((box.top + box.height * 1.2) * height));
  return { left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

// The first three bytes are mean RGB, followed by a small luminance grid.
// Store no directional metadata, paths or labels. Ignore featureless patches.
async function describe(source) {
  const rgb = await source.resize(grid, grid, { fit: 'fill' }).raw().toBuffer();
  const n = grid * grid;
  const bytes = Buffer.alloc(n + 3);
  const sums = [0, 0, 0];
  let min = 255, max = 0;
  for (let i = 0; i < n; i++) {
    const r = rgb[3 * i], g = rgb[3 * i + 1], b = rgb[3 * i + 2];
    sums[0] += r; sums[1] += g; sums[2] += b;
    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    bytes[i + 3] = y;
    min = Math.min(min, y);
    max = Math.max(max, y);
  }
  if (max - min < 12) return null;
  for (let i = 0; i < 3; i++) bytes[i] = Math.round(sums[i] / n);
  return bytes.toString('base64');
}

async function renderFocus(tiles) {
  if (!tiles.length) return null;
  const w = Math.max(...tiles.map(tile => tile.info.width));
  const h = Math.max(...tiles.map(tile => tile.info.height));
  const gap = 6;
  const create = { width: tiles.length * (w + gap) - gap, height: h, channels: 3, background: '#222' };
  return sharp({ create }).composite(tiles.map(({ data, info }, i) => ({
    input: data, raw: info,
    left: i * (w + gap) + Math.floor((w - info.width) / 2),
    top: Math.floor((h - info.height) / 2),
  }))).jpeg({ quality: 90 }).toBuffer();
}

export async function prepareDefectPhoto(buffer, markingData, { role = 'target' } = {}) {
  if (typeof role !== 'string' || !Object.hasOwn(sizes, role)) throw new Error('PHOTO_ROLE');
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 12 * 1024 * 1024) {
    throw new Error('PHOTO_SIZE');
  }
  // Keep vector documents and other non-photo inputs out of the metadata decoder.
  const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const png = buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const webp = buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP';
  if (!jpeg && !png && !webp) throw new Error('PHOTO_FORMAT');
  const source = sharp(buffer, { limitInputPixels: 24_000_000 });
  const meta = await source.metadata();
  if (!['jpeg', 'png', 'webp'].includes(meta.format) || meta.pages > 1 ||
      Math.max(meta.width, meta.height) > 16384) throw new Error('PHOTO_FORMAT');
  const { width, height } = meta.autoOrient;
  const boxes = regions(markingData, width, height);
  const oriented = source.autoOrient().flatten({ background: '#fff' }).toColourspace('srgb');
  const size = sizes[role];
  const { data: image, info } = await oriented.clone()
    .resize(size, size, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 87 }).toBuffer({ resolveWithObject: true });
  const signature = { v: 1, full: await describe(sharp(image)), focus: [] };
  const tiles = [];
  const selected = boxes.slice(0, maxRegions);
  for (const box of selected) {
    if (role === 'target') {
      // Cut before downsampling the original, so fine scratches remain visible.
      const side = selected.length === 1 ? 900 : Math.floor(1200 / selected.length);
      const tile = await oriented.clone().extract(cropBox(box, width, height))
        .resize(side, side, { fit: 'inside', withoutEnlargement: selected.length === 1 })
        .raw().toBuffer({ resolveWithObject: true });
      tiles.push(tile);
      signature.focus.push(await describe(sharp(tile.data, { raw: tile.info })));
    } else if (role === 'history') {
      // Never re-decode a large original for each historical mark.
      signature.focus.push(await describe(sharp(image).extract(cropBox(box, info.width, info.height))));
    }
  }
  return {
    image, focus: await renderFocus(tiles), markCount: boxes.length, focusCount: tiles.length,
    signature, hash: createHash('sha256').update(buffer).digest('hex'),
  };
}

function unpack(value) {
  const length = grid * grid + 3;
  if (typeof value !== 'string' || value.length !== Math.ceil(length / 3) * 4) return null;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length === length && bytes.toString('base64') === value ? bytes : null;
}

// Centred luminance correlation with a contrast penalty and a small colour
// term. This score only ranks references, it cannot identify a defect code.
function compare(a, b) {
  let sumA = 0, sumB = 0, squares = 0, product = 0;
  for (let i = 3; i < a.length; i++) {
    sumA += a[i]; sumB += b[i];
    squares += a[i] ** 2 + b[i] ** 2;
    product += a[i] * b[i];
  }
  const n = grid * grid;
  const variance = squares - (sumA ** 2 + sumB ** 2) / n;
  if (!variance) return 0;
  const structure = 2 * (product - sumA * sumB / n) / variance;
  const colour = Math.max(0, 1 - Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 180);
  return 0.8 * Math.max(0, structure) + 0.2 * colour;
}

export function scoreDefectSimilarity(a, b) {
  if (a?.v !== 1 || b?.v !== 1 || !Array.isArray(a.focus) || !Array.isArray(b.focus)) return 0;
  const fullA = unpack(a.full), fullB = unpack(b.full);
  const full = fullA && fullB ? compare(fullA, fullB) : 0;
  const patches = sig => sig.focus.slice(0, maxRegions).map(unpack).filter(Boolean);
  const left = patches(a), right = patches(b);
  // A whole-frame-only match is weaker than matching two marked areas.
  if (!left.length || !right.length) return left.length || right.length ? 0.85 * full : full;
  let best = 0;
  for (const x of left) for (const y of right) best = Math.max(best, compare(x, y));
  return fullA && fullB ? 0.65 * best + 0.35 * full : best;
}
