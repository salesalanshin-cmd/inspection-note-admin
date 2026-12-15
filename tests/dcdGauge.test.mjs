import assert from 'node:assert/strict';
import test from 'node:test';
import { readInspectionDisplay } from '../lib/inspection/readingOcr.js';
import sharp from 'sharp';
import { readDcdGauge } from '../lib/inspection/dcdGauge.js';

function dial(pointers, rotation = 0, colored = true) {
  const width = 430,
    height = 340,
    channels = 3;
  const pixels = Buffer.alloc(width * height * channels, 23);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (x - 182) / 138,
        dy = (y - 154) / 135;
      const radius = Math.hypot(dx, dy);
      if (radius > 1) continue;
      const angle = (Math.atan2(dx, -dy) * 180) / Math.PI - rotation;
      let rgb = [225, 225, 228];
      if (colored && radius > 0.85 && radius < 0.92 && Math.abs(angle) <= 135)
        rgb = angle < -54 ? [20, 145, 90] : [190, 48, 33];
      for (const p of pointers) {
        const delta = ((angle - ((p / 40) * 270 - 135)) * Math.PI) / 180;
        const across = Math.abs(Math.sin(delta) * radius),
          along = Math.cos(delta) * radius;
        if (
          radius < 0.08 ||
          (across < 0.012 && along >= 0 && along < 0.81) ||
          (across < 0.06 && along < 0 && along > -0.37)
        )
          rgb = [24, 24, 30];
      }
      pixels.set(rgb, (y * width + x) * channels);
    }
  }
  return sharp(pixels, { raw: { width, height, channels } }).jpeg({ quality: 88 }).toBuffer();
}

test('DCD dial derives changing pressure from needle and rotated arc', async () => {
  for (const [value, rotation] of [
    [5, 14],
    [12, 0],
    [25, -12],
    [34, 7],
  ]) {
    assert.equal(await readDcdGauge(await dial([value], rotation)), String(value));
  }
});
test('DCD dial rejects no pointer, competing rays and absent scale bands', async () => {
  for (const photo of [
    await dial([]),
    await dial([10, 23]),
    await dial([12], 0, false),
    Buffer.from('bad jpeg'),
    null,
  ]) {
    assert.equal(await readDcdGauge(photo), null);
  }
});
test('Local data path uses only the current saved photo and returns before external vision', async (t) => {
  const previous = process.env,
    fetch = global.fetch;
  t.after(() => {
    process.env = previous;
    global.fetch = fetch;
  });
  const storage = 'https://fixture.invalid';
  process.env = { ...previous, NEXT_PUBLIC_SUPABASE_URL: storage, ANTHROPIC_API_KEY: '' };
  global.fetch = () => {
    throw Error('unexpected remote call');
  };
  const claim = {
    company_code: 'dkmetal',
    process: '주조',
    kind: 'production_condition',
    reading: { company_id: 'demo' },
    title: 'ACC. 압력',
    item_no: 1,
    equipment_code: 'DCD',
    work_date: '2026-01-01',
    header_id: 'sample',
    photo_url:
      storage +
      '/storage/v1/object/public/defect-images/inspection/dkmetal/2026-01-01/DCD/sample/1_capture.jpg',
  };
  const jpeg = await dial([21]);
  const db = { storage: { from: () => ({ download: async () => ({ data: new Blob([jpeg]) }) }) } };
  assert.deepEqual(await readInspectionDisplay(db, claim), { status: 'read', value: '21', unit: 'MPa' });
});
