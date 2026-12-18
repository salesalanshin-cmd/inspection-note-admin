// Original row identity includes the source table. A filename, product name or
// signed image URL alone does not identify a photo.
export function photoItemLocked(row) {
  return !!String(row.item_id ?? '').trim() && !row.item_origin;
}

export async function savePhotoItem(record, source, itemId, defectEdit = null) {
  const response = await fetch('/api/inspection/photo-item', {
    method: defectEdit ? 'PUT' : 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...(defectEdit || { item_id: itemId }), source, id: record.id, image_url: record.image_url ?? null,
      previous_item_id: record.item_id ?? null,
    }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok || (defectEdit ? result.row?.id !== record.id : result.item_id !== itemId)) {
    throw new Error(result?.error || '저장 결과를 확인할 수 없습니다. 새로고침 후 품번을 확인하세요.');
  }
  const saved = defectEdit ? result.row : { ...record, item_id: result.item_id, item_origin: 'admin' };
  if (saved.item_id !== record.item_id || saved.item_origin !== record.item_origin) {
    announcePhotoItem(source, record.id);
  }
  return saved;
}

export function patchPhotoItem(state, source, record) {
  const key = source === 'good' ? 'goods' : source === 'defect' ? 'defects' : null;
  if (!key || !record?.id) return state;
  const rows = state[key];
  const index = rows.findIndex(row => row.id === record.id && row.image_url === record.image_url);
  if (index < 0) return state;
  const next = rows.slice();
  next[index] = { ...rows[index], item_id: record.item_id, item_origin: record.item_origin };
  return { ...state, [key]: next };
}

// Only invalidate in other tabs; neither the part nor a signed photo URL is
// stored in browser storage. Each tab re-reads the row under its own tenant.
const changeKey = 'inspection:photo-item-changed';
export function announcePhotoItem(source, id) {
  try {
    localStorage.setItem(changeKey, JSON.stringify({ source, id, time: Date.now() }));
  } catch { /* A browser storage restriction must not turn a successful write into an error. */ }
}

export function watchPhotoItems(onChange) {
  function receive(event) {
    if (event.key !== changeKey || !event.newValue) return;
    let change;
    try { change = JSON.parse(event.newValue); } catch { return; }
    if (change?.source === 'aliases' ||
        (['defect', 'good'].includes(change?.source) && typeof change.id === 'string' && /^[a-f0-9-]{36}$/i.test(change.id))) {
      onChange(change);
    }
  }
  window.addEventListener('storage', receive);
  return () => window.removeEventListener('storage', receive);
}
