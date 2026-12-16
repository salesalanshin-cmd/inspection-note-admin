import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { detectLimitCrop, renderLimitCrop, isValidLimitCrop, isLowResolution } from '../lib/limitCrop.js';

const frame = { x: 0, y: 0, w: 1, h: 1 };
function blank(width = 1000, height = 800) {
  return sharp({ create: { width, height, channels: 3, background: '#275943' } });
}
function rect(left, top, width, height) {
  return { left, top, input: { create: { width, height, channels: 3, background: '#dbdfe7' } } };
}

test('Use all normalized, legacy and image marks with 30% context on each side, clipped safely', async () => {
  const bytes = await blank().jpeg().toBuffer();
  const mark = { x: 0.2, y: 0.3, width: 0.4, height: 0.1, ratio: true };
  const single = await detectLimitCrop(bytes, JSON.stringify([mark]));
  assert.deepEqual(single, { method: 'marking', crop: { x: 0.08, y: 0.27, w: 0.64, h: 0.16 }, low_resolution: true });
  assert.deepEqual(await detectLimitCrop(bytes, { x: 200, y: 240, width: 400, height: 80 }), single);
  assert.deepEqual(await detectLimitCrop(bytes, { ratioX: 0.2, ratioY: 0.3, ratioW: 0.4, ratioH: 0.1 }), single);
  const multi = await detectLimitCrop(bytes, [mark, null, { type: 'circle', cx: 0.95, cy: 0.92, r: 0.1, ratio: true }]);
  assert.deepEqual(multi.crop, { x: 0.08, y: 0.27, w: 0.92, h: 0.73 });
  const edge = await detectLimitCrop(bytes, { x: 0.999999, y: 0, width: 1e-7, height: 1e-7, ratio: true });
  assert.ok(isValidLimitCrop(edge.crop));
  assert.ok(edge.low_resolution);
  assert.equal((await sharp(await renderLimitCrop(bytes, edge.crop)).metadata()).width, 1);
});

test('Apply EXIF before extracting and strip metadata, preserving only the selected pixels', async () => {
  const bytes = await blank().composite([rect(700, 0, 300, 800)]).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const original = Buffer.from(bytes);
  const { crop } = await detectLimitCrop(bytes, { x: 0.25, y: 0.8, width: 0.5, height: 0.1, ratio: true });
  const result = await renderLimitCrop(bytes, crop, { side: 420 });
  const meta = await sharp(result).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format, meta.orientation, meta.exif], [420, 105, 'jpeg', undefined, undefined]);
  assert.ok((await sharp(result).stats()).channels[0].mean > 200);
  assert.deepEqual(bytes, original);
});

test('Offset products occupy approximately 80% at different distances, ignoring scattered highlights', async () => {
  for (const size of [100, 300, 500]) {
    const bytes = await blank().composite([rect(130, 100, size, size), rect(900, 752, 20, 20)]).jpeg().toBuffer();
    const { crop, method, low_resolution } = await detectLimitCrop(bytes);
    assert.equal(method, 'object');
    assert.equal(low_resolution, size < 240);
    assert.ok(crop.x < 0.13 && crop.y < 0.125);
    assert.ok(Math.abs(size / (1000 * crop.w) - 0.8) < 0.09);
    assert.ok(Math.abs(size / (800 * crop.h) - 0.8) < 0.09);
    const meta = await sharp(await renderLimitCrop(bytes, crop, { side: 420, blur: true })).metadata();
    assert.ok(Math.max(meta.width, meta.height) <= 420);
  }
});

test('Background low-contrast texture is softened, while central details remain intact', async () => {
  const raw = { width: 400, height: 400, channels: 3 };
  const pixels = Buffer.alloc(400 * 400 * 3);
  for (let i = 0; i < 400 * 400; i++) {
    const x = i % 400, y = Math.floor(i / 400);
    const center = x > 50 && x < 350 && y > 50 && y < 350;
    const gray = (center ? 180 : 50) + ((x & 2) ? 14 : -14);
    pixels.fill(gray, i * 3, i * 3 + 3);
  }
  const bytes = await sharp(pixels, { raw }).png().toBuffer();
  const soft = await sharp(await renderLimitCrop(bytes, frame, { blur: true, quality: 100 })).greyscale().raw().toBuffer();
  assert.ok(Math.abs(soft[10] - soft[12]) < 10);
  assert.ok(Math.abs(soft[400 * 200 + 200] - soft[400 * 200 + 202]) > 20);
});

test('Fallback is central 70% and never upscales small originals', async () => {
  const bytes = await blank(320, 240).webp().toBuffer();
  for (const marks of ['bad JSON', [false, [], { x: 0.1, y: 0, width: 0, height: 0.2 }], null]) {
    const result = await detectLimitCrop(bytes, marks);
    assert.deepEqual(result, { crop: { x: 0.15, y: 0.15, w: 0.7, h: 0.7 }, method: 'center', low_resolution: true });
    const meta = await sharp(await renderLimitCrop(bytes, result.crop)).metadata();
    assert.deepEqual([meta.width, meta.height], [224, 168]);
  }
  assert.equal(isLowResolution(320, 240, frame), false);
});

test('Reject unsafe crop geometry, oversized input, malformed documents and invalid output dimensions', async () => {
  const bytes = await blank().jpeg().toBuffer();
  for (const invalid of [null, [], {}, { ...frame, w: 0 }, { ...frame, h: Infinity },
    { ...frame, w: '1' }, { ...frame, x: -0.1 }, { ...frame, y: 0.5 }]) {
    assert.equal(isValidLimitCrop(invalid), false);
    await assert.rejects(renderLimitCrop(bytes, invalid), /PHOTO_CROP/);
  }
  for (const invalid of ['tmp.jpg', Buffer.from('<svg/>'), Buffer.alloc(20 * 1024 * 1024 + 1), bytes.subarray(0, 36)]) {
    await assert.rejects(detectLimitCrop(invalid));
  }
  await assert.rejects(renderLimitCrop(bytes, frame, { side: 9999 }));
  const sof = bytes.indexOf(Buffer.from([0xff, 0xc0]));
  bytes.writeUInt16BE(5000, sof + 5);
  bytes.writeUInt16BE(5000, sof + 7);
  await assert.rejects(detectLimitCrop(bytes), /pixel limit/i);
});
