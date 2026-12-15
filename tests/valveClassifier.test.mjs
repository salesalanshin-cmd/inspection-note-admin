import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPanel, fitPanel } from '../lib/inspection/valveClassifier.js';
import { valvePrototypes as model } from '../lib/inspection/valvePrototypes.js';
import { parseReading } from '../lib/inspection/readingOcr.js';
import { valveSamples } from '../lib/inspection/bluePanel.js';
import { readPhotoPattern } from '../lib/inspection/readingPatterns.js';

const names = ['저속밸브', '고속밸브', '증압밸브'];
const claim = { company_code: 'dkmetal', process: '주조', kind: 'production_condition' };
function row(name, chars) {
  return {
    label: model.labels[name][0],
    unit: model.units[0],
    digits: [...chars].map((c) => model.glyphs[c][0]),
  };
}

test('Select by visible heading, even when the rows move or show unseen combinations', () => {
  const rows = [row(names[1], '780'), row(names[2], '503'), row(names[0], '237')];
  assert.deepEqual(
    names.map((n) => classifyPanel(model, rows, n)),
    ['2.37', '7.80', '5.03'],
  );
  assert.equal(classifyPanel(model, rows, '고속위치'), null);
  assert.equal(classifyPanel(model, rows.slice(1), names[1]), null);
  assert.equal(classifyPanel(model, [...rows, rows[0]], names[1]), 'ambiguous');
  for (const patch of [
    { unit: 'f'.repeat(60) },
    { label: '0'.repeat(216) },
    { digits: ['a'.repeat(70), ...rows[1].digits.slice(1)] },
  ]) {
    assert.equal(classifyPanel(model, [{ ...rows[1], ...patch }], names[2]), null);
  }
});

test('Training is label supervised, preserves fractional precision and rejects malformed examples', () => {
  const examples = names.map((name, i) => ({
    name,
    sample: row(name, ['230', '857', '380'][i]),
    unit: 'rev',
    value: ['2.30', '8.57', '3.80'][i],
  }));
  const trained = fitPanel(examples);
  assert.equal(classifyPanel(trained, [row(names[2], '258')], names[2]), '2.58');
  assert.throws(() => fitPanel(examples.slice(1)));
  for (const patch of [{ unit: 'mm' }, { value: '0.8' }, { value: 4.2 }, { name: 'AIR' }, { sample: {} }]) {
    assert.throws(() => fitPanel([...examples, { ...examples[0], ...patch }]));
  }
});

test('Only explicit matching digital valve openings accept bracketed REV units', async () => {
  const input = {
    source: 'screen',
    display: 'digital',
    role: 'setting',
    confidence: 'high',
    value: '4.60',
    unit: '[rev]',
  };
  for (const [i, title] of names.entries()) {
    const label = 'abc'[i] + ')' + title.replace('밸', '벨') + '개도';
    const result = (key) => parseReading(JSON.stringify({ ...input, label }), null, { ...claim, title: key });
    assert.deepEqual(result(title), { status: 'read', value: '4.60', unit: 'REV' });
    assert.equal(result(names[(i + 1) % 3]).status, 'unreadable');
  }
  assert.deepEqual(await valveSamples(Buffer.from('invalid image')), []);
});

test('Local scale and setpoint shortcuts are unavailable to other equipment, processes and companies', async () => {
  for (const patch of [
    { company_code: 'other' },
    { process: '조립' },
    { kind: 'equipment_check' },
    { equipment_code: 'DC2' },
  ]) {
    for (const title of ['ACC. 압력', '용탕온도']) {
      assert.equal(await readPhotoPattern({ ...claim, title, equipment_code: 'DCD', ...patch }, null), null);
    }
  }
});
test('Open upper and lower strokes cannot be coerced to a known closed digit', () => {
  for (const index of [19, 42]) {
    const sample = row(names[0], '208');
    const glyph = sample.digits[2];
    sample.digits[2] = glyph.slice(0, index) + '00' + glyph.slice(index + 2);
    assert.equal(classifyPanel(model, [sample], names[0]), null);
  }
});
