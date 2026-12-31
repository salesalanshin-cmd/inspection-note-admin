const DAY = 86400000;
export const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const instant = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)$/.test(s) && Number.isFinite(Date.parse(s));
const validDay = date => typeof date === 'string' && /^20\d\d-\d\d-\d\d$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;
export const nextDate = date => new Date(Date.parse(date) + DAY).toISOString().slice(0,10);
export const text = v => typeof v === 'string' ? v.trim() : '';

export class DaybookError extends Error {
  constructor(status = 400, message = '작업자와 날짜, 입력 항목을 확인해 주세요.') {
    super(message);
    this.status = status;
  }
}

export function parameters(query, admin) {
  const view = query.get('view') || 'day';
  const caller = text(query.get('name'));
  const subject = text(query.get('subject'));
  if (caller.length > 100 || subject.length > 100 || query.getAll('name').length > 1 ||
      query.getAll('subject').length > 1) throw new DaybookError();
  // Mobile selection is a read scope only. It never grants a web session.
  if (view === 'workers') {
    if (!caller || subject || admin) throw new DaybookError();
    return { view, name:caller };
  }
  if (query.has('subject') && (!caller || !subject || admin || !['day','range','month'].includes(view))) {
    throw new DaybookError(403, '작업자 선택은 기록 조회에서만 가능합니다.');
  }
  const name = subject || caller;
  let start = query.get('start');
  let end = query.get('end') || start;
  if (!admin && (view === 'history' || (view === 'range' && !name))) throw new DaybookError(403, '관리자 전용 조회입니다.');
  if ((!name && view !== 'range') || name.length > 100) throw new DaybookError();
  if (view === 'history') {
    const id = query.get('id');
    if (!UUID.test(id)) throw new DaybookError();
    return { view, name, id };
  }
  if (!validDay(start)) throw new DaybookError();
  if (view === 'month') {
    start = start.slice(0,7) + '-01';
    end = new Date(Date.UTC(+start.slice(0,4), +start.slice(5,7), 0)).toISOString().slice(0,10);
  } else if (view === 'range') {
    if (!validDay(end) || end < start || Date.parse(end) - Date.parse(start) > 30 * DAY)
      throw new DaybookError(400, '조회 기간을 1~31일로 선택해 주세요.');
  } else if (view === 'day' || view === 'options') {
    end = start;
  } else throw new DaybookError();
  return { name, start, end, view, ...(subject && subject !== caller ? { viewer:caller } : {}) };
}

export function stopBody(raw, admin) {
  if (!raw || typeof raw !== 'object') throw new DaybookError();
  if (Object.hasOwn(raw, 'subject') || Object.hasOwn(raw, 'viewer')) {
    throw new DaybookError(403, '다른 작업자의 기록은 조회만 할 수 있습니다.');
  }
  const body = { date: raw.date, name: text(raw.name), equipment: text(raw.equipment),
    code: text(raw.code), start: raw.start, end: raw.end || null, memo: raw.memo ?? '' };
  if (!body.name || body.name.length > 100 || !body.code || !body.equipment || body.equipment.length > 80 ||
      body.code.length > 80 || !validDay(body.date) || !instant(body.start) ||
      typeof body.memo !== 'string' || body.memo.length > 500 ||
      (body.end && (!instant(body.end) || Date.parse(body.end) <= Date.parse(body.start))))
    throw new DaybookError();
  const since = Date.parse(body.start) - Date.parse(body.date + 'T00:00:00+09:00');
  if (since < 0 || since >= 36 * 3600000 || Date.parse(body.end || body.start) > Date.now() + 300000)
    throw new DaybookError(400, '근무일과 비가동/부수작업 시각을 확인해 주세요.');
  if (raw.id) {
    if (!UUID.test(raw.id) || !Number.isSafeInteger(raw.version) || raw.version < 1) throw new DaybookError();
    body.id = raw.id;
    body.version = raw.version;
  } else {
    body.requestId = text(raw.requestId);
    if (!/^[a-zA-Z0-9_-]{8,100}$/.test(body.requestId)) throw new DaybookError();
    if (raw.plcId) {
      if (!text(raw.plcId) || raw.plcId.length > 250) throw new DaybookError();
      body.plcId = raw.plcId;
    }
  }
  if (admin) {
    body.actor = text(raw.actor);
    if (!body.actor || body.actor.length > 80) throw new DaybookError(400, '변경자 이름을 확인해 주세요.');
    if (raw.translation != null) {
      if (typeof raw.translation !== 'string' || raw.translation.length > 500) throw new DaybookError();
      body.translation = raw.translation;
    }
  }
  return body;
}

export function saveError(error) {
  const messages = {
    DAYBOOK_WORKER: '현재 등록된 작업자를 선택해 주세요.',
    DAYBOOK_OPTIONS: 'MES의 설비·비가동/부수작업 코드를 다시 조회해 주세요.',
    DAYBOOK_OVERLAP: '이 설비에 같은 시간대의 비가동/부수작업이 있습니다. 기존 기록을 확인해 주세요.',
    DAYBOOK_STALE: '기록이 변경되었습니다. 다시 조회해 주세요.',
    DAYBOOK_LOCKED: '작업일과 설비를 확인해 주세요. 완료한 기록은 관리자만 수정할 수 있습니다.',
    DAYBOOK_PLC: 'PLC 후보가 변경되었습니다. 다시 조회해 주세요.',
    DAYBOOK_INVALID: '비가동/부수작업 시각, 사유 코드와 메모를 확인해 주세요.',
    23505: '이미 등록된 기록이 있습니다. 다시 조회해 주세요.',
    23514: '시작·종료 시각과 근무일을 확인해 주세요.',
  };
  const message = messages[error.message] || messages[error.code];
  return message ? new DaybookError(409, message) :
    new DaybookError(503, '저장 결과를 확인할 수 없습니다. 다시 입력하기 전에 기록을 조회해 주세요.');
}

export function stopRecord(r, events = []) {
  const next = !r.end_at && events.find(e => !['in','out','plc','downtime'].includes(e.kind)
    && Date.parse(e.at) > Date.parse(r.start_at));
  return {
    id: r.id, date: r.work_date, version: r.version, worker: r.worker_name,
    equipment: r.equipment_code, code: r.code, title: r.title,
    start: r.start_at, end: r.end_at, memo: r.memo, translation: r.translation,
    translationEdited: !!r.translation_edited, plcId: r.plc_id,
    suggestedEnd: next?.at || null, synced: r.synced_version >= r.version,
  };
}

// One person's overlapping stops on different machines must not inflate elapsed time.
// An open interval has no confirmed duration. The next activity is a suggestion only.
export function confirmedMinutes(stops) {
  let total = 0, last = 0;
  for (const stop of stops.filter(s => s.end_at).sort((a,b) => Date.parse(a.start_at) - Date.parse(b.start_at))) {
    const end = Date.parse(stop.end_at);
    total += Math.max(0, end - Math.max(Date.parse(stop.start_at), last));
    last = Math.max(last, end);
  }
  return Math.round(total / 60000);
}

export function plcWindow(day,fullShift=false) {
  const night = day.shift === 'night';
  if (fullShift && day.process==='주조') {
    const from=day.date+(night?'T20:00:00+09:00':'T08:00:00+09:00');
    return {from,until:new Date(Date.parse(from)+43200000).toISOString()};
  }
  const from = day.clockIn || day.date + (night ? 'T19:00:00+09:00' : 'T08:00:00+09:00');
  let until = day.clockOut || (night ? nextDate(day.date) + 'T09:00:00+09:00' : day.date + 'T20:00:00+09:00');
  if (Date.parse(until) <= Date.parse(from)) until = new Date(Date.parse(from) + 12 * 3600000).toISOString();
  return { from, until };
}

export function addStops(day, mine, candidates, existing, now = Date.now()) {
  const { from, until } = plcWindow(day);
  const events = day.events;
  for (const s of mine) {
    const downtime = stopRecord(s, events);
    events.push({ id:'manual:' + s.id, kind:'downtime', title:'비가동/부수작업 · ' + s.title,
      at:s.start_at, endAt:s.end_at, equipment:s.equipment_code, summary:s.memo || '', downtime });
  }
  for (const r of candidates) {
    const start = Math.max(Date.parse(from), Date.parse(r.start_at));
    const end = Math.min(Date.parse(until), r.end_at ? Date.parse(r.end_at) : now, now);
    if (start >= end || existing.some(s => s.plc_id === r.id ||
        (s.equipment_code === r.equipment_code && Date.parse(s.start_at) < end && (!s.end_at || Date.parse(s.end_at) > start)))) continue;
    const plc = { id:r.id, date:day.date, equipment:r.equipment_code, start:new Date(start).toISOString(),
      end:r.end_at || Date.parse(until) <= now ? new Date(end).toISOString() : null };
    events.push({ id:'plc:' + r.id, kind:'plc', title:'PLC 비가동/부수작업 후보', at:plc.start, endAt:plc.end,
      equipment:r.equipment_code, summary:r.title || '자동 감지 · 합계 제외', plc });
  }
  events.sort((a,b) => Date.parse(a.at) - Date.parse(b.at));
}
