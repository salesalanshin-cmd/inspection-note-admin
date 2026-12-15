import { valveSamples } from './bluePanel.js';
import { classifyPanel } from './valveClassifier.js';
import { valvePrototypes } from './valvePrototypes.js';
import { readDcdGauge } from './dcdGauge.js';
import { readDcdTemperature } from './dcdTemperature.js';
import { castingItemKey } from './readingPolicy.js';

// Rules with a known mechanical scale or an unmarked setpoint are tied to
// calibrated equipment. A labelled, bracketed REV panel is portable.
const methods = [
  {
    items: ['ACC압력'],
    equipment: 'DCD',
    unit: 'MPa',
    read: readDcdGauge,
  },
  {
    items: ['용탕온도'],
    equipment: 'DCD',
    unit: '℃',
    read: readDcdTemperature,
  },
  {
    items: ['저속밸브', '고속밸브', '증압밸브'],
    unit: 'REV',
    read: async (buf, item) => classifyPanel(valvePrototypes, await valveSamples(buf), item),
  },
];

export async function readPhotoPattern(claim, image) {
  const item = castingItemKey(claim);
  for (const method of methods) {
    if (!method.items.includes(item) || (method.equipment && method.equipment !== claim.equipment_code))
      continue;
    const result = await method.read(Buffer.from(image.source.data, 'base64'), item);
    if (result === 'ambiguous') return { status: 'unreadable', value: null, unit: null };
    if (typeof result === 'string' && /^\d+(?:\.\d+)?$/.test(result))
      return { status: 'read', value: result, unit: method.unit };
  }
  // No match. Let the existing reference and vision reader check other layouts.
  return null;
}
