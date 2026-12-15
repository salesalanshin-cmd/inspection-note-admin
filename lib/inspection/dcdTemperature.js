import sharp from 'sharp';

// DCD 온도계 전용. 위쪽 PV는 배치 확인에만 사용하고 하단 설정값만 읽는다.
const DIGITS = [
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
];
const SEGMENTS = [
  [0.5, 0.05],
  [0.19, 0.28],
  [0.86, 0.28],
  [0.5, 0.48],
  [0.14, 0.72],
  [0.81, 0.72],
  [0.5, 0.94],
];

function runs(counts, min) {
  const out = [];
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] < min) continue;
    const last = out.at(-1);
    if (!last || i - last[1] > 3) out.push([i, i]);
    else last[1] = i;
  }
  return out;
}

function columns(mask, width, top, bottom) {
  const counts = new Uint16Array(width);
  for (let y = top; y <= bottom; y++) {
    for (let x = 0; x < width; x++) counts[x] += mask[y * width + x];
  }
  return runs(counts, 3);
}

function digit(mask, width, left, right, top, bottom) {
  const dx = right - left,
    dy = bottom - top;
  let bits = '';
  for (const [fx, fy] of SEGMENTS) {
    const sx = (fx === 0.5 ? 0.2 : 0.11) * dx;
    const sy = (fx === 0.5 ? 0.065 : 0.1) * dy;
    let count = 0,
      lit = 0;
    for (
      let y = Math.max(top, Math.round(top + dy * fy - sy));
      y <= Math.min(bottom, Math.round(top + dy * fy + sy));
      y++
    ) {
      for (let x = Math.round(left + dx * fx - sx); x <= Math.round(left + dx * fx + sx); x++) {
        count++;
        if (mask[y * width + x]) lit++;
      }
    }
    // 흐리거나 반사된 세그먼트를 가장 비슷한 숫자로 보정하지 않는다.
    const ratio = lit / count;
    if (ratio > 0.12 && ratio < 0.27) return null;
    bits += ratio >= 0.27 ? '1' : '0';
  }
  const value = DIGITS.indexOf(bits);
  return value === -1 ? null : String(value);
}

export async function readDcdTemperature(image) {
  let decoded;
  try {
    decoded = await sharp(image, { limitInputPixels: 16000000 })
      .rotate()
      .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .removeAlpha()
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch {
    return null;
  }
  const {
    data,
    info: { width, height },
  } = decoded;
  const pv = new Uint8Array(width * height),
    sv = new Uint8Array(width * height);
  const bright = new Uint16Array(height),
    yellow = new Uint16Array(height);
  for (let i = 0; i < pv.length; i++) {
    const r = data[3 * i],
      g = data[3 * i + 1],
      b = data[3 * i + 2];
    const y = Math.floor(i / width);
    if (r > 235 && g > 210 && b > 205) {
      pv[i] = 1;
      bright[y]++;
    } else if (r > 210 && g > 145 && g - b > 65 && r - b > 90) {
      sv[i] = 1;
      yellow[y]++;
    }
  }
  const upper = runs(bright, 8);
  let result = null;
  for (const [top, bottom] of runs(yellow, 8)) {
    const h = bottom - top + 1;
    if (h < 18) continue;
    const boxes = columns(sv, width, top, bottom).filter(([a, b]) => b - a + 1 >= 0.2 * h);
    if (boxes.length !== 3 || boxes.some(([a, b]) => b - a + 1 < 0.43 * h || b - a + 1 > 0.96 * h)) continue;
    const pitch = (boxes[2][0] - boxes[0][0]) / 2;
    if (Math.abs(boxes[1][0] - boxes[0][0] - pitch) > pitch * 0.2) continue;
    const start = boxes[0][0],
      end = boxes[2][1];
    if (end - start < 2 * h || end - start > 3.4 * h) continue;
    const paired = upper.some(([a, b]) => {
      const size = b - a + 1;
      if (top <= b || top - b > 0.7 * h || size < 1.35 * h || size > 2.5 * h) return false;
      const spans = columns(pv, width, a, b).filter(([l, r]) => l > start - 2 * h && r < end + h);
      if (spans.length < 2 || spans[0][0] >= start || Math.abs(spans.at(-1)[1] - end) >= 0.6 * h) return false;
      let red = 0;
      for (let y = a; y <= b; y++) {
        for (let x = start; x <= end; x++) {
          const k = 3 * (y * width + x);
          if (data[k] > 175 && data[k] - data[k + 1] > 48 && data[k] - data[k + 2] > 24) red++;
        }
      }
      return red > h * pitch * 0.2;
    });
    if (!paired) continue;
    // A decimal between digits must never be silently dropped.
    for (let i = 0; i < 2; i++) {
      const mid = (boxes[i][1] + boxes[i + 1][0]) / 2;
      let dots = 0;
      for (let y = Math.round(bottom - h * 0.12); y <= bottom; y++) {
        for (let x = Math.round(mid - pitch * 0.06); x <= Math.round(mid + pitch * 0.06); x++) {
          dots += sv[y * width + x];
        }
      }
      if (dots >= 2) return null;
    }
    // 밝은 LED는 흰 중심부가 황색 마스크에서 사라지고 주위로 빛이 번진다.
    // 하단 황색 세 자리의 위치가 확인된 경우에만 그 안에서 밝은 중심부를 찾는다.
    const y0 = Math.max(0, top - Math.round(h * 0.16));
    const y1 = Math.min(height - 1, bottom + Math.round(h * 0.16));
    const stride = end - start + 1;
    const core = new Uint8Array(stride * (y1 - y0 + 1));
    let brightPixels = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = start; x <= end; x++) {
        const k = (y * width + x) * 3;
        if (data[k] > 210 && data[k + 1] >= 205) {
          core[(y - y0) * stride + x - start] = 1;
          if (data[k + 1] > 228) brightPixels++;
        }
      }
    }
    const values = boxes.map(([l, r]) => {
      if (brightPixels < 0.42 * h * h) return digit(sv, width, l, r, top, bottom);
      // 기울어진 온도계에서는 각 숫자의 상하 끝을 따로 찾는다.
      const rows = new Uint16Array(y1 - y0 + 1);
      for (let y = 0; y < rows.length; y++) {
        for (let x = l - start; x <= r - start; x++) rows[y] += core[y * stride + x];
      }
      const frame = runs(rows, Math.max(3, Math.round(0.09 * h)));
      if (frame.length !== 1) return null;
      const [a, b] = frame[0];
      if (b - a + 1 < 0.8 * h || b - a + 1 > 1.2 * h) return null;
      return digit(core, stride, l - start, r - start, a, b);
    });
    if (values.includes(null) || result !== null) return null;
    result = values.join('');
  }
  return result;
}
