// Offline supervised training. Keep the manifest and plant photographs outside the repository.
// Usage: node scripts/train-valve-panel.mjs <manifest.json> > <candidate.js>
// Each manually verified row: {file, name, unit, value (string), row (zero-based if needed)}.
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { valveSamples } from '../lib/inspection/bluePanel.js';
import { fitPanel, classifyPanel } from '../lib/inspection/valveClassifier.js';

const manifest = resolve(process.argv[2]);
const rows = JSON.parse(await readFile(manifest, 'utf8'));
const examples = [];
for (const { file, name, unit, value, row } of rows) {
  const samples = await valveSamples(await readFile(resolve(dirname(manifest), file)));
  const index = row ?? (samples.length === 1 ? 0 : -1);
  if (!Number.isInteger(index) || !samples[index]) throw Error('Select one visible valve row per example');
  examples.push({ name, sample: samples[index], unit, value });
}
const model = fitPanel(examples);
for (const { name, sample, value } of examples) {
  if (classifyPanel(model, [sample], name) !== value)
    throw Error('Conflicting training labels or ambiguous digits');
}
process.stdout.write(
  '// Quantized templates for the blue opening panel. Generated with fitPanel.\n' +
    'export const valvePrototypes = ' +
    JSON.stringify(model, null, 2) +
    ';\n',
);
