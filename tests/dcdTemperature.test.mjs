import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { readDcdTemperature } from '../lib/inspection/dcdTemperature.js';

// Synthetic fixture, independent of plant photos. Different upper and lower values.
function display(
  lower,
  { upper = true, inverted = false, decimal = false, background = '#ed1220', led = '#ffcc25' } = {},
) {
  const parts = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
  const bars = [
    [4, 0, 16, 5],
    [19, 4, 5, 10],
    [18, 17, 5, 11],
    [3, 27, 16, 5],
    [0, 17, 5, 11],
    [1, 4, 5, 10],
    [4, 13, 16, 5],
  ];
  const row = (text, color, x, y, scale) =>
    [...text]
      .map(
        (n, i) =>
          `<g fill="${color}" transform="translate(${x + i * 32 * scale} ${y}) scale(${scale})">${[
            ...parts[Number(n)],
          ]
            .map((k) => {
              const [x, y, w, h] = bars[k.charCodeAt(0) - 97];
              return `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`;
            })
            .join('')}</g>`,
      )
      .join('');
  const svg = `<svg width="240" height="180" xmlns="http://www.w3.org/2000/svg">
    <rect width="240" height="180" fill="${background}"/>
    ${upper ? row('648', '#fff', 33, inverted ? 92 : 20, 1.75) : ''}
    ${row(lower, led, 92, inverted ? 43 : 88, 1)}
    ${decimal ? '<rect x="151" y="115" width="4" height="4" fill="#ffcc25"/>' : ''}
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 98, chromaSubsampling: '4:4:4' }).toBuffer();
}

test('DCD lower yellow digits follow the actual segments, ignoring white PV', async () => {
  for (const value of ['690', '675', '683']) {
    assert.equal(await readDcdTemperature(await display(value)), value);
  }
});

test('DCD reads bright yellow segments and rejects two controllers in one photo', async () => {
  const bright = await display('695', { led: '#fffb70' });
  assert.equal(await readDcdTemperature(bright), '695');
  const other = await display('690');
  const pair = await sharp({ create: { width: 500, height: 180, channels: 3, background: '#222' } })
    .composite([
      { input: bright, left: 0, top: 0 },
      { input: other, left: 260, top: 0 },
    ])
    .jpeg({ quality: 98, chromaSubsampling: '4:4:4' })
    .toBuffer();
  assert.equal(await readDcdTemperature(pair), null);
});

test('DCD rejects missing or inverted PV, decimal points, damaged images and other layouts', async () => {
  for (const options of [{ upper: false }, { inverted: true }, { decimal: true }, { background: '#252525' }]) {
    assert.equal(await readDcdTemperature(await display('690', options)), null, JSON.stringify(options));
  }
  assert.equal(await readDcdTemperature(Buffer.from('invalid')), null);
});
