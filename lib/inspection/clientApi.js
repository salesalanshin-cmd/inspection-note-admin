/**
 * 브라우저 → 점검 관리자 API (credentials 포함 쿠키 세션).
 */

async function parseJson(res) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function toQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value == null || value === '') continue;
    qs.set(key, String(value));
  }
  return qs.toString();
}

export async function fetchInspectionHeaders(params = {}) {
  const qs = toQuery(params);
  const res = await fetch(`/api/inspection/headers?${qs}`, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return parseJson(res);
}

export async function fetchInspectionHeaderDetail(id) {
  const res = await fetch(`/api/inspection/headers/${encodeURIComponent(id)}`, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return parseJson(res);
}

export async function fetchReadingReport(params, signal) {
  const rows = [];
  let after;
  do {
    const qs = toQuery({ ...params, after });
    const res = await fetch('/api/inspection/readings?' + qs, {
      cache: 'no-store', credentials: 'same-origin', signal,
    });
    const page = await parseJson(res);
    rows.push(...page.rows);
    after = page.after;
    if (after && rows.length >= 10000)
      throw new Error('사진이 10,000장을 넘습니다. 기간을 줄이거나 품번, 설비, 항목을 선택해주세요.');
  } while (after);
  return rows;
}

export async function fetchReadingDetail(photoId, before, signal) {
  const res = await fetch('/api/inspection/readings/' + encodeURIComponent(photoId) + '?' + toQuery({ before }), {
    cache: 'no-store', credentials: 'same-origin', signal,
  });
  return parseJson(res);
}

export async function requestPhotoReading(photoId) {
  const res = await fetch('/api/inspection/readings/ocr', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ photoId }),
  });
  return parseJson(res);
}

export async function saveConditionReading(photoId, draft) {
  const res = await fetch('/api/inspection/readings/' + encodeURIComponent(photoId), {
    method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.reading) {
    throw Object.assign(new Error(data.error || '저장 결과를 확인할 수 없습니다. 사진과 이력을 다시 조회해주세요.'), { status: res.status });
  }
  return data.reading;
}

export async function fetchInspectionItems(params = {}) {
  const qs = toQuery(params);
  const res = await fetch(`/api/inspection/items?${qs}`, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return parseJson(res);
}

export async function createInspectionItem(body) {
  const res = await fetch('/api/inspection/items', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parseJson(res);
}

export async function patchInspectionItem(body) {
  const res = await fetch('/api/inspection/items', {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return parseJson(res);
}
