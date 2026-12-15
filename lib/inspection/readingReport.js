const labels = {
  processing: '판독 중', unreadable: '판독 불가', failed: '판독 실패', manual: '작업자 확인', read: '자동 판독',
};

export function readingStatus(reading) {
  return labels[reading?.status] || '미판독';
}

export function formatMeasurement(value, unit) {
  const text = String(value ?? '').trim();
  return text ? [text, unit?.trim()].filter(Boolean).join(' ') : '—';
}

export function numericReading(reading) {
  if (!['read', 'manual'].includes(reading?.status)) return null;
  const value = String(reading.value ?? '').trim();
  return /^[+-]?\d+(\.\d+)?$/.test(value) && Number.isFinite(Number(value)) ? Number(value) : null;
}

function byCapture(a, b) {
  return Date.parse(a.captured_at) - Date.parse(b.captured_at) || a.id.localeCompare(b.id);
}

// Keep whole rounds together. A missing item, an unread photo and a zero are distinct.
export function buildReadingReport(photos) {
  const items = new Map(), rounds = new Map(), lots = new Set(), series = new Map();
  let measured = 0, corrected = 0;
  for (const photo of [...photos].sort(byCapture)) {
    const { item, header, reading } = photo;
    if (header.round_status === 'cancelled' || (photo.status && photo.status !== 'active')) continue;
    if (header.lot_no) lots.add(header.lot_no);
    if (!items.has(item.id)) items.set(item.id, item);
    if (!rounds.has(header.id)) rounds.set(header.id, { header, photos: new Map() });
    rounds.get(header.id).photos.set(item.id, photo);
    if (numericReading(reading) === null) continue;
    measured++;
    if (reading.status === 'manual') corrected++;
    const unit = reading.unit?.trim() || '';
    const key = JSON.stringify([item.id, unit]);
    if (!series.has(key)) series.set(key, { key, item: items.get(item.id), unit, count: 0 });
    series.get(key).count++;
  }

  const columns = [...items.values()].sort((a, b) =>
    a.process.localeCompare(b.process, 'ko') || a.sort_order - b.sort_order || a.item_no - b.item_no
  );
  const rows = [...rounds.values()];
  const choices = [...series.values()].sort((a, b) =>
    columns.indexOf(a.item) - columns.indexOf(b.item) || b.count - a.count
  );
  return { rows, columns, choices, lotCount: lots.size, measured, corrected };
}

// No conversion or fallback to a checklist unit. An unrecorded unit has its own series.
export function readingPoints(rows, choice) {
  if (!choice) return [];
  return rows.map(row => row.photos.get(choice.item.id)).filter(Boolean)
    .filter(({ reading }) => numericReading(reading) === null || (reading.unit?.trim() || '') === choice.unit)
    .sort(byCapture)
    .map((photo, index) => ({ photo, index, value: numericReading(photo.reading) }));
}

export const OCR_BATCH_SIZE = 10;

export function unprocessedPhotos(rows, columns) {
  return rows.flatMap(row => columns.map(item => row.photos.get(item.id)))
    .filter(photo => photo && !photo.reading);
}
