import { checked, field, requireValue, validId } from './defectSamples.js';
import { DEFECT_CODE_LABELS } from './constants.js';

// Only an authenticated inspection administrator can invoke this through the app.
// The database checks the original photo and the last displayed value under a row lock.
export async function setInspectionPhotoItem(db, companyId, body) {
  requireValue(['defect', 'good'].includes(body?.source) && validId(body.id), '사진 기록을 확인해 주세요.');
  requireValue(body.previous_item_id === null || typeof body.previous_item_id === 'string', '기존 품번을 확인해 주세요.');
  const itemId = field(body.item_id, '품번', 80, true);
  const result = await db.rpc('set_inspection_photo_item', {
    p_company_id: companyId,
    p_source: body.source,
    p_id: body.id,
    p_image_url: field(body.image_url, '원본 사진', 4096, true),
    p_previous_item_id: field(body.previous_item_id, '기존 품번', 80) || null,
    p_item_id: itemId,
  });
  requireValue(result.error?.code !== 'P0001', '다른 화면에서 품번이나 사진을 수정했습니다. 최신 기록을 확인해 주세요.', 409);
  requireValue(result.error?.code !== 'P0002', '원본 사진을 찾을 수 없습니다. 목록을 다시 조회해 주세요.', 404);
  requireValue(result.error?.code !== '23514', '품번이 올바르지 않거나 MES에서 지정한 품번입니다.', 409);
  requireValue(checked(result) === itemId, '저장 결과를 확인할 수 없습니다. 목록을 다시 조회해 주세요.', 503);
  return { ok: true, item_id: itemId };
}

function defectPatch(body) {
  // Clearing a manual part may restore an alias. Leave even retired defect codes untouched.
  if (!Object.hasOwn(body, 'defect_code') && body.item_id === null) return { item_id: null };
  const code = body.defect_code;
  requireValue(typeof code === 'string' && Object.hasOwn(DEFECT_CODE_LABELS, code), '불량 코드를 선택하세요.');
  const markers = body.marking_data;
  requireValue(Array.isArray(markers) && markers.every(m => m && typeof m === 'object' && !Array.isArray(m))
    && JSON.stringify(markers).length <= 65536, '마킹 정보를 확인해 주세요.');
  requireValue(body.product_name === null || typeof body.product_name === 'string', '제품명을 확인해 주세요.');
  const patch = {
    defect_code: code,
    defect_type: DEFECT_CODE_LABELS[code],
    product_name: field(body.product_name, '제품명', 120) || null,
    marking_data: markers, marking_count: markers.length,
  };
  if (Object.hasOwn(body, 'item_id')) {
    patch.item_id = body.item_id === null ? null : field(body.item_id, '품번', 80, true);
  }
  if (body.ai_suggested_code) {
    requireValue(Object.hasOwn(DEFECT_CODE_LABELS, body.ai_suggested_code) &&
      ['high', 'medium', 'low'].includes(body.ai_confidence), 'AI 판정 결과를 확인해 주세요.');
    patch.ai_suggested_code = body.ai_suggested_code;
    patch.ai_confidence = body.ai_confidence;
    patch.ai_reason = field(body.ai_reason, '설명', 4096) || null;
  }
  return patch;
}

// A defect edit can change the item and the inspection data together. Use
// one conditional UPDATE so a stale photo cannot leave a partial edit.
export async function editDefectPhoto(db, companyId, body) {
  requireValue(validId(body?.id), '불량 기록을 확인해 주세요.');
  const image = body.image_url;
  requireValue(image === null || typeof image === 'string' && image.length <= 4096, '사진을 확인해 주세요.');
  const previous = body.previous_item_id;
  requireValue(previous === null || typeof previous === 'string' && previous.length <= 80, '기존 품번을 확인해 주세요.');
  let query = db.from('defect_reports').update(defectPatch(body))
    .eq('company_id', companyId).eq('id', body.id).or('is_deleted.is.null,is_deleted.eq.false');
  query = image === null ? query.is('image_url', null) : query.eq('image_url', image);
  query = previous === null ? query.is('item_id', null) : query.eq('item_id', previous);
  const result = await query.select('id,defect_code,defect_type,product_name,item_id,item_origin').maybeSingle();
  requireValue(result.error?.code !== '23514', '품번이 올바르지 않거나 MES에서 지정한 품번입니다.', 409);
  const row = checked(result);
  requireValue(row, '다른 화면에서 품번이나 사진을 수정했습니다. 최신 기록을 확인해 주세요.', 409);
  return { ok: true, row };
}
