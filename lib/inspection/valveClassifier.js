// A label, a unit and isolated glyphs are separate classes. There is no
// mapping from an item, photo or machine to a previous numerical value.
const labels = ['저속밸브', '고속밸브', '증압밸브'];

export function fitPanel(examples) {
  const model = { labels: {}, units: [], glyphs: {} };
  for (const { name, sample, value, unit } of examples) {
    if (
      !labels.includes(name) ||
      !/^\d\.\d\d$/.test(value) ||
      typeof value !== 'string' ||
      !/^rev$/i.test(unit) ||
      !sample ||
      sample.digits?.length !== 3
    )
      throw Error('Invalid valve example');
    (model.labels[name] ??= []).push(sample.label);
    model.units.push(sample.unit);
    const chars = value.replace('.', '');
    sample.digits.forEach((vector, i) => {
      (model.glyphs[chars[i]] ??= []).push(vector);
    });
  }
  for (const [length, vectors] of [
    [216, Object.values(model.labels).flat()],
    [60, model.units],
    [70, Object.values(model.glyphs).flat()],
  ]) {
    if (vectors.some((v) => typeof v !== 'string' || v.length !== length || !/^[0-9a-f]+$/.test(v)))
      throw Error('Invalid feature');
  }
  model.units.sort();
  if (labels.some((key) => !model.labels[key]) || Object.keys(model.glyphs).length < 2)
    throw Error('Missing classes');
  for (const group of [...Object.values(model.labels), ...Object.values(model.glyphs)]) group.sort();
  return model;
}

function distance(first, second, title = false) {
  if (!first || first.length !== second.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < first.length; i++) {
    const delta = parseInt(first[i], 16) - parseInt(second[i], 16);
    // The left side distinguishes speed and boost. The suffix is shared.
    sum += (title && i % 36 < 18 ? 3 : 1) * delta * delta;
  }
  return sum / first.length / (title ? 2 : 1);
}

function nearest(groups, row, maxError, margin, title = false) {
  const choices = Object.entries(groups)
    .map(([name, vectors]) => ({
      name,
      error: Math.min(...vectors.map((v) => distance(v, row, title))),
    }))
    .sort((a, b) => a.error - b.error);
  if (!choices[1] || !(choices[0].error <= maxError && choices[1].error - choices[0].error >= margin))
    return null;
  return choices[0].name;
}

// No training samples for every possible character yet. Check the side strokes
// independently: an open 6/9 must not be rounded to a closed 8 or 0.
function hasExpectedSides(glyph, digit) {
  const stroke = (x, y) => parseInt(glyph[7 * y + x], 16) + parseInt(glyph[7 * y + x + 1], 16);
  if (digit === '8' || digit === '0')
    return Math.min(stroke(5, 2), stroke(5, 3), stroke(0, 6), stroke(0, 7)) >= 12;
  if (digit === '5') return stroke(0, 6) < 10 && stroke(5, 2) < 10;
  if (digit === '3') return stroke(0, 3) < 12;
  return true;
}

// One decimal point and two fractional glyphs were located in the new image.
// Unknown shapes fall through to the general reader, including novel digits.
export function classifyPanel(model, rows, name) {
  const candidates = rows.filter((row) => nearest(model.labels, row.label, 15, 2.5, true) === name);
  if (candidates.length > 1) return 'ambiguous';
  if (!candidates.length) return null;
  const row = candidates[0];
  if (row.digits.length !== 3 || !model.units.some((v) => distance(v, row.unit) <= 10)) return null;
  const digits = row.digits.map((g) => nearest(model.glyphs, g, 11, 7));
  if (digits.some((d, i) => d === null || !hasExpectedSides(row.digits[i], d))) return null;
  return digits[0] + '.' + digits[1] + digits[2];
}
