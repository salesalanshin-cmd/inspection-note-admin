import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import {
  DEFECT_SIMILARITY_MIN, prepareDefectPhoto, scoreDefectSimilarity,
} from '../lib/defectVision.js';

const rect = (x, y, width, height) => ({ type: 'rect', ratio: true, x, y, width, height });
const stripe = x => rect(x, 0.4, 0.15, 0.2);

function stripes() {
  const create = { width: 900, height: 400, channels: 3, background: '#ff0000' };
  return sharp({ create }).composite([300, 600].map((left, i) => ({
    left, top: 0, input: { create: { ...create, width: 300, background: i ? '#0000ff' : '#00ff00' } },
  })));
}

async function colourAt(image, x, channel) {
  const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
  const i = 3 * (Math.floor(info.height / 2) * info.width + Math.floor(info.width * x));
  assert.ok(data[i + channel] > 235);
  assert.ok(data[i + (channel + 1) % 3] < 20 && data[i + (channel + 2) % 3] < 20);
}

test('The JPEG and crop use EXIF display coordinates, then discard metadata', async () => {
  const jpeg = await stripes().withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const marks = JSON.stringify([rect(0.25, 0.75, 0.5, 0.15)]);
  const photo = await prepareDefectPhoto(jpeg, marks);
  assert.equal(photo.markCount, 1);
  assert.equal(photo.focusCount, 1);
  const image = await sharp(photo.image).metadata();
  const crop = await sharp(photo.focus).metadata();
  assert.deepEqual([image.width, image.height], [400, 900]);
  for (const meta of [image, crop]) {
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.orientation, undefined);
    assert.equal(meta.exif, undefined);
  }
  // 20% padding on each side of the 200 x 135 pixel mark.
  assert.ok(Math.abs(crop.width - 280) <= 1 && Math.abs(crop.height - 189) <= 1);
  await colourAt(photo.focus, 0.5, 2);
});

test('Legacy ratios, circles and pixel boxes form one unlabelled strip in input order', async () => {
  const png = await stripes().png().toBuffer();
  const markers = [
    { type: 'circle', ratio: true, cx: 0.85, cy: 0.5, r: 0.08 },
    { ratioX: 0.04, ratioY: 0.4, ratioW: 0.15, ratioH: 0.2, note: 'PRIVATE' },
    { type: 'rect', x: 396, y: 160, width: 135, height: 80 },
    stripe(0.1),
  ];
  const photo = await prepareDefectPhoto(png, markers);
  assert.equal(photo.markCount, 4);
  assert.equal(photo.focusCount, 3);
  assert.equal(photo.signature.focus.length, 3);
  assert.ok(!JSON.stringify(photo.signature).includes('PRIVATE'));
  await colourAt(photo.focus, 1 / 6, 2);
  await colourAt(photo.focus, 1 / 2, 0);
  await colourAt(photo.focus, 5 / 6, 1);
  const edge = await prepareDefectPhoto(png, { type: 'circle', ratio: true, cx: 0.01, cy: 0.02, r: 0.12 });
  assert.equal(edge.focusCount, 1);
  await colourAt(edge.focus, 0.5, 0);
});

test('Legacy canvas pixels match the admin overlay and unflagged mobile ratios still work', async () => {
  const png = await stripes().png().toBuffer();
  // These extents indicate a 200 x 100 display canvas for a 900 x 400 image.
  const marks = [
    { type: 'rect', x: 160, y: 70, width: 40, height: 30 },
    { type: 'rect', x: 0.45, y: 0.1, width: 0.1, height: 0.1 },
  ];
  const photo = await prepareDefectPhoto(png, JSON.stringify(marks));
  assert.equal(photo.focusCount, 2);
  await colourAt(photo.focus, 0.25, 2);
  await colourAt(photo.focus, 0.75, 1);
});

test('Malformed marking data is harmless and cannot obscure valid later entries', async () => {
  const png = await stripes().png().toBuffer();
  const invalid = [
    null, false, 'text', [], {}, { ...stripe(0.1), ratio: 'false' },
    rect(NaN, 0, 0.1, 0.1), rect(1.3, 0.5, 0.1, 0.1),
    rect(0, 0, 0, 1), rect(0.2, 0, -1, 0.1), rect(0, Infinity, 0.1, 0.1),
    { type: 'circle', cx: 0.5, cy: 0.5 }, { x: 1e30, y: 1e30, width: 50, height: 40 },
  ];
  for (const data of [invalid, [], null, '{oops', '[{}]', ' '.repeat(65536) + JSON.stringify([stripe(0.1)])]) {
    const result = await prepareDefectPhoto(png, data);
    assert.equal(result.markCount, 0);
    assert.equal(result.focusCount, 0);
    assert.equal(result.focus, null);
    assert.ok(Buffer.isBuffer(result.image));
  }
  const result = await prepareDefectPhoto(png, [...invalid, stripe(0.1)]);
  assert.equal(result.markCount, 1);
  await colourAt(result.focus, 0.5, 0);
});

test('Limit image sizes by role, keep full detail for small target marks and hash the original bytes', async () => {
  const source = await sharp({ create: {
    width: 1600, height: 2400, channels: 4, background: '#ace8',
  } }).webp().toBuffer();
  const hash = createHash('sha256').update(source).digest('hex');
  for (const [role, size] of [['target', 1280], ['sample', 850], ['history', 700]]) {
    const photo = await prepareDefectPhoto(source, [rect(0.1, 0.1, 0.1, 0.1)], { role });
    assert.equal(photo.hash, hash);
    const meta = await sharp(photo.image).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.height, size);
    assert.equal(meta.channels, 3);
    if (role === 'target') {
      assert.ok((await sharp(photo.focus).metadata()).height >= 336);
    } else {
      assert.equal(photo.focus, null);
      assert.equal(photo.focusCount, 0);
    }
  }
});

test('Reject invalid, non-raster and oversize inputs before image processing', async () => {
  for (const invalid of [null, 'path.jpg', Buffer.alloc(0), Buffer.from('broken'),
    Buffer.from('<svg width="50" height="50"></svg>'), Buffer.alloc(12 * 1024 * 1024 + 1)]) {
    await assert.rejects(prepareDefectPhoto(invalid, []));
  }
  const jpeg = await stripes().jpeg().toBuffer();
  await assert.rejects(prepareDefectPhoto(jpeg, [], { role: 'other' }), /PHOTO_ROLE/);
  // Change only the JPEG frame dimensions, avoiding a large test allocation.
  const frame = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(frame > 0);
  jpeg.writeUInt16BE(5000, frame + 5);
  jpeg.writeUInt16BE(5000, frame + 7);
  await assert.rejects(prepareDefectPhoto(jpeg, []), /pixel limit/i);
});

async function part({ horizontal = false, shift = 0, light = 0, inverted = false } = {}) {
  const width = 960, height = 960;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = Math.abs(x - width / 2 - shift), v = Math.abs(y - height / 2 - shift);
      const groove = horizontal ? v < 20 && u < 120 : u < 20 && v < 120;
      const shade = u < 380 && v < 330 && !groove ? 180 : 45;
      const i = 3 * (y * width + x);
      pixels[i] = pixels[i + 1] = pixels[i + 2] = (inverted ? 220 - shade : shade) + light;
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg().toBuffer();
}

test('Matching tolerates light and position changes, rejects different marks on the same part', async () => {
  const marks = [rect(0.35, 0.35, 0.3, 0.3)];
  const target = await prepareDefectPhoto(await part(), marks);
  const history = async options => prepareDefectPhoto(await part(options), marks, { role: 'history' });
  const similar = await history({ shift: 12, light: 15 });
  const other = await history({ horizontal: true });
  const opposite = await history({ inverted: true });
  const current = JSON.parse(JSON.stringify(target.signature));
  assert.notEqual(target.hash, similar.hash);
  assert.equal(scoreDefectSimilarity(current, target.signature), 1);
  const near = scoreDefectSimilarity(current, similar.signature);
  assert.ok(near >= DEFECT_SIMILARITY_MIN && near <= 1);
  assert.equal(near, scoreDefectSimilarity(similar.signature, current));
  for (const candidate of [other, opposite]) {
    const score = scoreDefectSimilarity(current, candidate.signature);
    assert.ok(score >= 0 && score < DEFECT_SIMILARITY_MIN);
  }
  const unmarked = { ...current, focus: [] };
  assert.ok(scoreDefectSimilarity(unmarked, { ...other.signature, focus: [] }) > DEFECT_SIMILARITY_MIN);
  assert.ok(scoreDefectSimilarity(unmarked, similar.signature) > DEFECT_SIMILARITY_MIN);
});

test('Blank photos and malformed feature data cannot qualify as references', async () => {
  const png = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#777' } }).png().toBuffer();
  const { signature } = await prepareDefectPhoto(png, []);
  assert.equal(scoreDefectSimilarity(signature, signature), 0);
  for (const bad of [null, 'string', {}, { v: 1, full: '!', focus: [null] }, { v: 1, full: 'a'.repeat(65536), focus: [] }]) {
    assert.equal(scoreDefectSimilarity(bad, bad), 0);
  }
});
