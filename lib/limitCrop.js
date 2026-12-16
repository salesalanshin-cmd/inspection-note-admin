import sharp from 'sharp';
import { regions } from './defectVision.js';

// Coordinates always refer to the EXIF-oriented original, never to a prior crop.
const MIN_SPAN = 0.001;
const PROBE = 224;
const MIN_DETAIL = 240;

export function isValidLimitCrop(crop) {
  if (!crop || typeof crop !== 'object' || Array.isArray(crop)) return false;
  const { x, y, w, h } = crop;
  return [x, y, w, h].every(Number.isFinite) && x >= 0 && y >= 0 &&
    w >= MIN_SPAN && h >= MIN_SPAN && x + w <= 1 + 1e-9 && y + h <= 1 + 1e-9;
}

export function isLowResolution(width, height, crop) {
  return !Number.isFinite(width) || !Number.isFinite(height) || !isValidLimitCrop(crop) ||
    Math.min(width * crop.w, height * crop.h) < MIN_DETAIL;
}

async function photo(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 20 * 1024 * 1024) throw Error('PHOTO_SIZE');
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const webp = bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';
  if (!jpeg && !png && !webp) throw Error('PHOTO_FORMAT');
  const input = sharp(bytes, { limitInputPixels: 24_000_000, failOn: 'error' });
  const meta = await input.metadata();
  const { width, height } = meta.autoOrient;
  if (!['jpeg', 'png', 'webp'].includes(meta.format) || meta.pages > 1 ||
      Math.max(width, height) > 16384) throw Error('PHOTO_FORMAT');
  return { width, height, image: input.autoOrient().flatten({ background: '#fff' }).toColourspace('srgb') };
}

// Round the endpoints first, so decimal coordinates also fit a strict database constraint.
function bounds(left, top, right, bottom) {
  const scale = 1e6;
  function span(a, b) {
    const from = Math.round(Math.max(0, a) * scale);
    const to = Math.round(Math.min(1, b) * scale);
    const size = Math.max(MIN_SPAN * scale, to - from);
    const start = Math.max(0, Math.min(scale - size, Math.round((from + to - size) / 2)));
    return [start / scale, size / scale];
  }
  const [x, w] = span(left, right), [y, h] = span(top, bottom);
  return { x, y, w, h };
}

function aroundMarks(marks) {
  // Keep every marked area and its context, including disjoint successive marks.
  return bounds(
    Math.min(...marks.map(m => m.left - m.width * 0.3)),
    Math.min(...marks.map(m => m.top - m.height * 0.3)),
    Math.max(...marks.map(m => m.left + m.width * 1.3)),
    Math.max(...marks.map(m => m.top + m.height * 1.3))
  );
}

// The border estimates the background. Use RGB distances so equal-brightness
// metal and coloured pads can still be separated. Bound work independently of input size.
async function foreground(image) {
  const { data, info: { width, height } } = await image
    .resize(PROBE, PROBE, { fit: 'inside', withoutEnlargement: true })
    .blur(0.85).raw().toBuffer({ resolveWithObject: true });
  if (Math.min(width, height) < 12) return null;
  const border = [];
  const inset = Math.max(1, Math.floor(Math.min(width, height) * 0.035));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < inset || y < inset || x >= width - inset || y >= height - inset) border.push(y * width + x);
    }
  }
  const percentile = (fn, p) => border.map(fn).sort((a, b) => a - b)[Math.floor(border.length * p)];
  const [r, g, b] = [0, 1, 2].map(c => percentile(i => data[3 * i + c], 0.5));
  const distance = i => Math.max(Math.abs(data[3 * i] - r), Math.abs(data[3 * i + 1] - g), Math.abs(data[3 * i + 2] - b));
  const threshold = Math.max(24, Math.min(95, 2 * percentile(distance, 0.65) + 10));
  const mask = Buffer.alloc(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = distance(i) > threshold ? 255 : 0;
  return { mask, width, height };
}

// Find an actual connected object instead of stretching the crop to include
// isolated highlights, dirt, or a dark line along the edge of the workbench.
function findPart({ mask, width, height }) {
  const queue = new Int32Array(mask.length);
  let best = null, bestScore = 0, total = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    let count = 0, left = width, top = height, right = 0, bottom = 0;
    function visit(index) {
      if (mask[index]) {
        mask[index] = 0;
        queue[count++] = index;
      }
    }
    visit(i);
    for (let cursor = 0; cursor < count; cursor++) {
      const j = queue[cursor], x = j % width, y = Math.floor(j / width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
      if (x) visit(j - 1);
      if (x + 1 < width) visit(j + 1);
      if (y) visit(j - width);
      if (y + 1 < height) visit(j + width);
    }
    total += count;
    const w = right - left, h = bottom - top;
    const edges = (left === 0) + (top === 0) + (right === width) + (bottom === height);
    if (edges >= 3 || Math.min(w, h) < 4 || count < mask.length * 0.0015 || count / (w * h) < 0.08) continue;
    const offset = Math.hypot((left + right) / width - 1, (top + bottom) / height - 1);
    const score = count / (1 + offset + edges);
    if (score > bestScore) {
      bestScore = score;
      best = { left: left / width, top: top / height, w: w / width, h: h / height, count };
    }
  }
  // A cluttered scene with no predominant object is unsafe to crop tightly.
  return best && best.count >= total * 0.35 ? best : null;
}

function aroundPart({ left, top, w, h }) {
  // 12.5% margin on both ends gives 80% object coverage. At the edges
  // shift the frame instead of cutting into the product.
  const width = Math.min(1, w / 0.8), height = Math.min(1, h / 0.8);
  const x = Math.max(0, Math.min(1 - width, left - (width - w) / 2));
  const y = Math.max(0, Math.min(1 - height, top - (height - h) / 2));
  return bounds(x, y, x + width, y + height);
}

export async function detectLimitCrop(bytes, markingData = null) {
  const { width, height, image } = await photo(bytes);
  const marks = regions(markingData, width, height).filter(Boolean);
  let crop, method, detail;
  if (marks.length) {
    crop = aroundMarks(marks);
    method = 'marking';
  } else {
    const probe = await foreground(image);
    const part = probe && findPart(probe);
    crop = part ? aroundPart(part) : { x: 0.15, y: 0.15, w: 0.7, h: 0.7 };
    method = part ? 'object' : 'center';
    if (part) detail = { ...crop, w: part.w, h: part.h };
  }
  return { crop, method, low_resolution: isLowResolution(width, height, detail || crop) };
}

// Blur only likely background near the margins. Preserve the centre and
// expand foreground edges slightly so a scratch cannot be blurred into a boundary.
async function softenBackground(data, raw) {
  const probe = await foreground(sharp(data, { raw }));
  if (!probe) return data;
  const { mask, width, height } = probe;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= width * 0.15 && x < width * 0.85 && y >= height * 0.15 && y < height * 0.85) {
        mask[y * width + x] = 255;
      }
    }
  }
  const alpha = await sharp(mask, { raw: { width, height, channels: 1 } })
    .erode(1).blur(1.2).greyscale().raw().toBuffer();
  const blurred = await sharp(data, { raw }).blur(Math.max(1, Math.min(raw.width, raw.height) / 70)).raw().toBuffer();
  for (let y = 0; y < raw.height; y++) {
    const row = Math.floor(y * height / raw.height) * width;
    for (let x = 0; x < raw.width; x++) {
      const weight = alpha[row + Math.floor(x * width / raw.width)];
      if (weight === 255) continue;
      const i = (y * raw.width + x) * 3;
      for (let c = i; c < i + 3; c++) data[c] = Math.round((data[c] * weight + blurred[c] * (255 - weight)) / 255);
    }
  }
  return data;
}

export async function renderLimitCrop(bytes, crop, { side = 1920, quality = 90, blur = false } = {}) {
  if (!isValidLimitCrop(crop)) throw Error('PHOTO_CROP');
  if (!Number.isInteger(side) || side < 1 || side > 1920 ||
      !Number.isInteger(quality) || quality < 1 || quality > 100) throw Error('PHOTO_OUTPUT');
  const { width, height, image } = await photo(bytes);
  const left = Math.min(width - 1, Math.round(crop.x * width));
  const top = Math.min(height - 1, Math.round(crop.y * height));
  const box = {
    left, top,
    width: Math.max(1, Math.min(width, Math.round((crop.x + crop.w) * width)) - left),
    height: Math.max(1, Math.min(height, Math.round((crop.y + crop.h) * height)) - top),
  };
  const frame = image.extract(box).resize(side, side, { fit: 'inside', withoutEnlargement: true });
  if (!blur) return frame.jpeg({ quality }).toBuffer();
  const { data, info } = await frame.raw().toBuffer({ resolveWithObject: true });
  const raw = { width: info.width, height: info.height, channels: 3 };
  return sharp(await softenBackground(data, raw), { raw }).jpeg({ quality }).toBuffer();
}
