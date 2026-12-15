import sharp from 'sharp';

// Locate the blue HMI column before segmenting rows. A wider photograph
// can contain diagrams and a second column of unrelated numbers.
function spans(counts, min, gap = 0) {
  const out = [];
  counts.forEach((c, i) => {
    if (c < min) return;
    const last = out.at(-1);
    if (last && i - last[1] <= gap + 1) last[1] = i;
    else out.push([i, i]);
  });
  return out;
}

async function blueRows(buf) {
  const raw = await sharp(buf, { limitInputPixels: 16000000 })
    .rotate()
    .resize({ width: 840, height: 840, fit: 'inside', withoutEnlargement: true })
    .sharpen({ sigma: 1.7, m1: 1, m2: 1.8 })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
    .catch(() => null);
  if (!raw) return [];
  const {
    data,
    info: { width: w, height: h },
  } = raw;
  const cols = new Uint16Array(w),
    ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) {
    const r = data[3 * i],
      g = data[3 * i + 1],
      b = data[3 * i + 2];
    if (b > 94 && b - r > 64 && b - g > 31) cols[i % w]++;
    if (r > 133 && g > 120 && b - r < 61 && g - r < 51) ink[i] = 1;
  }
  const areas = [];
  for (const [l, r] of spans(cols, h * 0.31, 8)) {
    const width = r - l + 1;
    if (width < 165) continue;
    const rows = new Uint16Array(h);
    for (let y = 0; y < h; y++) for (let x = l; x <= r; x++) rows[y] += ink[y * w + x];
    const lines = [];
    for (const [t, b] of spans(rows, width * 0.033, 1)) {
      if (b - t < 10) continue;
      const pixels = new Uint16Array(w);
      for (let y = t; y <= b; y++) for (let x = l; x <= r; x++) pixels[x] += ink[y * w + x];
      const boxes = spans(pixels, Math.max(2, (b - t) * 0.045));
      if (boxes.length) lines.push({ t, b, boxes });
    }
    areas.push({ lines, ink, w, h });
  }
  return areas;
}

// Pool the stroke density into four-bit cells at a fixed scale. Use a wider
// grid for the six Korean characters and a taller one for individual digits.
function feature(area, left, right, top, bottom, nx, ny) {
  const a = new Float64Array(nx * ny);
  const { ink, w } = area;
  const dx = (right - left + 1) / nx,
    dy = (bottom - top + 1) / ny;
  for (let y = top; y <= bottom; y++) {
    const row = Math.floor((y - top + 0.5) / dy) * nx;
    for (let x = left; x <= right; x++) if (ink[y * w + x]) a[row + Math.floor((x - left + 0.5) / dx)]++;
  }
  return Array.from(a, (n) => Math.round(15 * Math.min(1, n / (dx * dy))).toString(16)).join('');
}

export async function valveSamples(buf) {
  const samples = [];
  for (const area of await blueRows(buf)) {
    const { lines, ink, w, h } = area;
    for (let i = 1; i < lines.length; i++) {
      const title = lines[i - 1];
      const { t, b, boxes } = lines[i];
      const height = b - t + 1,
        gap = t - title.b,
        th = title.b - title.t + 1;
      if (
        height < 27 ||
        th / height < 0.45 ||
        th / height > 0.76 ||
        gap > height * 0.32 ||
        boxes.length < 5 ||
        b >= h - 1 ||
        title.t === 0
      )
        continue;
      const left = title.boxes[0][0],
        right = title.boxes.at(-1)[1];
      const [first, dot] = boxes;
      if (
        (right - left) / height < 3.95 ||
        (right - left) / height > 5.35 ||
        (first[0] - left) / height < 0.99 ||
        (first[0] - left) / height > 1.6 ||
        dot[1] - dot[0] > 0.2 * height ||
        dot[0] - first[1] > 0.35 * height ||
        boxes[2][0] - dot[1] < 0.28 * height ||
        boxes[2][0] - dot[1] > 0.6 * height
      )
        continue;
      let dotTop = b,
        dotBottom = t;
      for (let y = t; y <= b; y++)
        for (let x = dot[0]; x <= dot[1]; x++) {
          if (!ink[y * w + x]) continue;
          dotTop = Math.min(dotTop, y);
          dotBottom = Math.max(dotBottom, y);
        }
      if (dotTop < b - 0.23 * height || dotBottom < b - 0.09 * height || dotBottom - dotTop < 0.04 * height)
        continue;
      let [second, third] = boxes.slice(2);
      // When zoomed out the two fractional glyphs can touch after downsampling.
      if (second[1] - second[0] > height * 0.98) {
        const mid = Math.floor((second[0] + second[1]) / 2);
        third = [mid + 1, second[1]];
        second = [second[0], mid];
      }
      const digits = [first, second, third];
      if (
        digits.some(([a, z]) => z - a < 0.29 * height || z - a > 0.73 * height) ||
        third[0] - second[1] > 0.22 * height
      )
        continue;
      const u = boxes.find(([a]) => a > third[1])?.[0],
        v = boxes.at(-1)[1];
      if (
        !u ||
        (v - u) / height < 0.79 ||
        (v - u) / height > 1.26 ||
        (u - third[1]) / height < 0.32 ||
        u - third[1] > height * 0.76
      )
        continue;
      samples.push({
        label: feature(area, left, right, title.t, title.b, 36, 6),
        unit: feature(area, u, v, b - Math.round(0.47 * height), b, 12, 5),
        digits: digits.map(([a, z]) => feature(area, a, z, t, b, 7, 10)),
      });
    }
  }
  return samples;
}
