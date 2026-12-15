import { isInspectionKind, isYmd } from './adminAccess.js';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const PHOTO_PAGE = 500;
const HISTORY_PAGE = 50;

export const READING_SELECT = 'reading:inspection_photo_readings(status,value,unit,ocr_value,ocr_unit,version,corrected_by,corrected_at)';
const PHOTO_SELECT = [
  'id,photo_url,captured_at,worker_name',
  'header:inspection_headers!inner(id,kind,work_date,process,equipment_code,round_no,round_status,lot_no,part_no)',
  'item:inspection_items!inner(id,process,title,item_no,sort_order)',
  READING_SELECT,
].join(',');

function requireInput(valid, message, status = 400) {
  if (!valid) throw Object.assign(new Error(message), { status });
}

function isDate(value) {
  const date = Date.parse(value);
  return isYmd(value) && Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === value;
}

function scopedPhotos(supabase, companyId) {
  // A left join keeps older photos and photos awaiting recognition visible.
  return supabase.from('inspection_photos').select(PHOTO_SELECT)
    .eq('company_id', companyId).eq('status', 'active')
    .eq('header.company_id', companyId).eq('item.company_id', companyId)
    .eq('reading.company_id', companyId);
}

// PostgREST exposes the PK/FK relationship as a single object on current versions.
export function singleReading(reading) {
  return (Array.isArray(reading) ? reading[0] : reading) ?? null;
}

function photoRow(photo) {
  return { ...photo, reading: singleReading(photo.reading) };
}

export async function queryReadingReport(supabase, companyId, params) {
  const start = params.get('start'), end = params.get('end'), kind = params.get('kind')?.trim();
  requireInput(isInspectionKind(kind), '점검 구분을 선택해주세요.');
  requireInput(isDate(start) && isDate(end) && start <= end, '근무일의 시작일과 종료일을 확인해주세요.');
  requireInput(Date.parse(end) - Date.parse(start) < 366 * 86400000, '한 번에 최대 366일까지 조회할 수 있습니다.');
  const item = params.get('item'), after = params.get('after');
  requireInput(!item || UUID.test(item), '점검 항목을 확인해주세요.');
  requireInput(!after || UUID.test(after), '조회 위치를 확인해주세요.');

  let query = scopedPhotos(supabase, companyId)
    .eq('header.kind', kind).neq('header.round_status', 'cancelled')
    .gte('header.work_date', start).lte('header.work_date', end);
  for (const [key, column] of [['part', 'part_no'], ['lot', 'lot_no'], ['equipment', 'equipment_code']]) {
    const code = params.get(key)?.trim().toUpperCase();
    requireInput(!code || code.length <= 100, '품번, LOT, 설비코드는 각각 100자 이내로 입력해주세요.');
    if (code) query = query.eq('header.' + column, code);
  }
  if (item) query = query.eq('item_id', item);
  if (after) query = query.gt('id', after);
  // Cursor by immutable photo id. Dates, equipment, LOT and round numbers can all repeat.
  const { data, error } = await query.order('id').limit(PHOTO_PAGE + 1);
  if (error) throw error;
  const rows = data.slice(0, PHOTO_PAGE).map(photoRow);
  return { rows, after: data.length > PHOTO_PAGE ? rows[rows.length - 1].id : null };
}

export async function queryReadingDetail(supabase, companyId, photoId, before) {
  requireInput(UUID.test(photoId), '사진을 확인해주세요.');
  requireInput(!before || (/^[1-9]\d{0,9}$/.test(before) && Number(before) <= 2147483647), '이력 조회 위치를 확인해주세요.');
  const { data, error } = await scopedPhotos(supabase, companyId).eq('id', photoId).maybeSingle();
  if (error) throw error;
  requireInput(data, '사진이 교체되었거나 찾을 수 없습니다. 다시 조회해주세요.', 404);
  const photo = photoRow(data);
  if (!photo.reading?.corrected_at) return { photo, history: [], before: null };

  let query = supabase.from('inspection_photo_reading_history')
    .select('id,old_value,old_unit,new_value,new_unit,corrected_by,corrected_at,version')
    .eq('company_id', companyId).eq('photo_id', photoId)
    .lte('version', photo.reading.version);
  if (before) query = query.lt('version', Number(before));
  const result = await query.order('version', { ascending: false }).limit(HISTORY_PAGE + 1);
  if (result.error) throw result.error;
  const history = result.data.slice(0, HISTORY_PAGE);
  return { photo, history, before: result.data.length > HISTORY_PAGE ? history[history.length - 1].version : null };
}
