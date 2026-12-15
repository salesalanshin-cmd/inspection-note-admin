import sharp from 'sharp';

const rad = Math.PI / 180;
// Locate a complete white dial face, allowing moderate foreshortening.
function faces(rgb, width, height) {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const r = rgb[i * 3],
      g = rgb[i * 3 + 1],
      b = rgb[i * 3 + 2];
    mask[i] = Math.min(r, g, b) > 115 && Math.max(r, g, b) - Math.min(r, g, b) < 78;
  }
  const queue = new Int32Array(mask.length);
  const found = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    let left = width,
      right = 0,
      top = height,
      bottom = 0;
    queue[0] = i;
    mask[i] = 0;
    let end = 1;
    for (let k = 0; k < end; k++) {
      const pos = queue[k],
        x = pos % width,
        y = Math.floor(pos / width);
      left = Math.min(x, left);
      right = Math.max(x, right);
      top = Math.min(y, top);
      bottom = Math.max(y, bottom);
      for (const d of [-1, 1, width, -width]) {
        if ((x === 0 && d === -1) || (x === width - 1 && d === 1)) continue;
        const z = pos + d;
        if (mask[z]) {
          queue[end++] = z;
          mask[z] = 0;
        }
      }
    }
    const w = right - left + 1,
      h = bottom - top + 1;
    const ratio = end / (w * h);
    if (
      w < 100 ||
      w / h < 0.83 ||
      w / h > 1.18 ||
      ratio < 0.62 ||
      ratio > 0.85 ||
      left < 1 ||
      top < 1 ||
      right >= width - 1 ||
      bottom >= height - 1
    )
      continue;
    found.push({ cx: (left + right) / 2, cy: (top + bottom) / 2, rx: w / 2, ry: h / 2 });
  }
  return found;
}

// This visual estimate requires DCD's 0–40 MPa scale. It does not read printed units.
export async function readDcdGauge(image) {
  if (!Buffer.isBuffer(image) || image.length === 0) return null;
  const decoded = await sharp(image, { limitInputPixels: 16_000_000 })
    .rotate()
    .resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
    .catch(() => null);
  if (!decoded) return null;
  const {
    data,
    info: { width, height },
  } = decoded;
  const candidates = faces(data, width, height);
  if (candidates.length !== 1) return null;
  const { cx, cy, rx, ry } = candidates[0];
  function index(angle, r) {
    return (
      (Math.round(cx + rx * r * Math.sin(angle * rad)) +
        width * Math.round(cy - ry * r * Math.cos(angle * rad))) *
      3
    );
  }
  // Detect both ends of the printed arc rather than assuming the photograph is level.
  const greens = [],
    reds = [];
  for (let a = -167; a <= 167; a++) {
    let red = 0,
      green = 0;
    for (let r = 79; r <= 95; r++) {
      const pos = index(a, r / 100);
      if (data[pos] - data[pos + 1] > 17) red++;
      if (data[pos + 1] - data[pos] > 26) green++;
    }
    if (red >= 2) reds.push(a);
    if (green >= 2) greens.push(a);
  }
  const start = greens.find((a) => greens.includes(a + 2) && greens.includes(a + 4)),
    finish = reds.findLast((a) => reds.includes(a - 2) && reds.includes(a - 4));
  if (start == null || finish == null) return null;
  const sweep = finish - start;
  if (sweep < 255 || sweep > 280 || greens.length < 58 || reds.length < 147) return null;
  const transition = (greens.at(-1) + reds[0]) / 2;
  if (Math.abs(greens.at(-1) - reds[0]) > 16 || Math.abs((transition - start) / sweep - 0.3) > 0.06)
    return null;

  // A long, narrow dark ray has sustained contrast on both sides. The short
  // counterweight and isolated printed digits cannot cover the entire radius.
  function light(a, r) {
    return data[index(a, r) + 1];
  }
  const scores = [];
  for (let a = start; a <= finish; a += 0.5) {
    let n = 0,
      strength = 0;
    for (let i = 17; i <= 74; i++) {
      const r = i / 100;
      const contrast = (light(a - 6 / r, r) + light(a + 6 / r, r)) / 2 - light(a, r);
      if (contrast > 40) n++;
      strength += Math.max(0, Math.min(110, contrast));
    }
    scores.push({ a, n, strength, reading: ((a - start) / (finish - start)) * 40 });
  }
  scores.sort((a, b) => b.strength - a.strength);
  const best = scores[0];
  const rival = scores.find((s) => Math.abs(s.a - best.a) > 12);
  if (best.n < 43 || best.strength < 3000 || rival.strength > best.strength * 0.75) return null;
  return String(Math.round(best.reading));
}
