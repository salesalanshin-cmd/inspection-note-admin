import sharp from 'sharp';

// lit bars in a camera image can have near-white centers. Use the green glow
// to locate a lower display, but only the bright cores to decide which bars are on.
const digits = new Map(
  [
    '1110111',
    '0010010',
    '1011101',
    '1011011',
    '0111010',
    '1101011',
    '1101111',
    '1010010',
    '1111111',
    '1111011',
  ].map((bits, n) => [bits, String(n)]),
);

function runs(counts, min, gap = 2) {
  const ranges = [];
  counts.forEach((count, i) => {
    if (count < min) return;
    const last = ranges.at(-1);
    if (last && i - last.end <= gap) last.end = i;
    else ranges.push({ start: i, end: i });
  });
  return ranges;
}

function decode(box, coverage) {
  const { x, y, w, h } = box;
  // top, upper left, upper right, middle, lower left, lower right, bottom
  const samples = [
    [0.5, 0.1],
    [0.19, 0.28],
    [0.86, 0.28],
    [0.5, 0.5],
    [0.14, 0.72],
    [0.81, 0.72],
    [0.5, 0.9],
  ];
  const levels = samples.map(([a, b]) => coverage(x + w * a, y + h * b, w * 0.1, h * 0.068));
  if (levels.some((v) => !Number.isFinite(v) || (v > 0.15 && v < 0.35))) return null;
  return digits.get(levels.map((v) => (v >= 0.35 ? '1' : '0')).join('')) ?? null;
}

// Only for matching three-digit, red-over-green controllers. This evidence
// cannot identify SV versus PV on its own. The model still verifies the label.
export async function readLowerDisplay(image) {
  const {
    data,
    info: { width, height },
  } = await sharp(image, { limitInputPixels: 16000000 })
    .rotate()
    .resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const rows = new Uint16Array(height),
    lit = new Uint8Array(width * height);
  for (let i = 0; i < lit.length; i++) {
    if (data[3 * i] > 219 && data[3 * i + 1] >= 237 && data[3 * i + 2] >= 165) {
      lit[i] = 1;
      rows[Math.floor(i / width)]++;
    }
  }
  function coverage(cx, cy, rx, ry) {
    let sum = 0,
      total = 0;
    for (let y = Math.ceil(cy - ry); y <= cy + ry; y++) {
      for (let x = Math.ceil(cx - rx); x <= cx + rx; x++) {
        total++;
        sum += lit[y * width + x];
      }
    }
    return total ? sum / total : NaN;
  }
  const matches = [];
  for (const band of runs(rows, 9)) {
    const size = band.end - band.start + 1;
    if (size < 22 || size > height * 0.35) continue;
    const cols = new Uint16Array(width);
    for (let y = band.start; y <= band.end; y++) {
      for (let x = 0; x < width; x++) cols[x] += lit[y * width + x];
    }
    // Allow an inclined display. Determine each digit's own vertical span.
    const boxes = runs(cols, 3)
      .filter((r) => r.end - r.start >= size * 0.2)
      .map(({ start, end }) => {
        const lines = new Uint16Array(height);
        for (let y = band.start; y <= band.end; y++) {
          let n = 0;
          for (let x = start; x <= end; x++) n += lit[y * width + x];
          lines[y] = n;
        }
        const [row] = runs(lines, 3, 6).sort((a, b) => b.end - b.start - (a.end - a.start));
        return { x: start, y: row?.start, w: end - start + 1, h: row ? row.end - row.start + 1 : 0 };
      });
    if (boxes.length !== 3) continue;
    const [a, b, c] = boxes;
    const pitch = (c.x - a.x) / 2;
    if (
      !boxes.every((r) => r.h > 0) ||
      Math.abs(b.x - a.x - pitch) > pitch * 0.2 ||
      boxes.some(
        (r) =>
          r.w < pitch * 0.45 ||
          r.w > pitch * 0.98 ||
          r.h < pitch * 0.86 ||
          r.h > pitch * 2.1 ||
          Math.abs(r.h - a.h) > a.h * 0.22,
      )
    )
      continue;
    let red = 0,
      green = 0;
    for (let y = Math.max(0, Math.floor(band.start - 3.6 * a.h)); y <= band.end; y++) {
      for (let x = a.x; x < c.x + c.w; x++) {
        const k = (y * width + x) * 3,
          r = data[k],
          g = data[k + 1],
          b = data[k + 2];
        if (y < band.start - a.h * 0.5 && r > 175 && r - g > 48 && r - b > 24) red++;
        if (y >= band.start && g >= 175 && g - r > 18 && g - b > 32) green++;
      }
    }
    if (red < a.h * pitch * 0.18 || green < a.h * pitch * 0.09) continue;
    const numbers = boxes.map((r) => decode(r, coverage));
    // Never drop an illuminated decimal point to create an integer.
    const gaps = boxes
      .slice(0, 2)
      .map((r, i) => coverage((r.x + r.w + boxes[i + 1].x) / 2, r.y + 0.93 * r.h, pitch * 0.075, r.h * 0.07));
    matches.push(numbers.every(Boolean) && gaps.every((n) => n < 0.12) ? numbers.join('') : null);
  }
  // undefined means a different layout. A recognized but ambiguous display must stay empty.
  if (!matches.length) return undefined;
  return matches.length === 1 ? matches[0] : null;
}
