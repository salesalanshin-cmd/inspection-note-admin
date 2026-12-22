import { correctionError } from './conditionCorrection.js';

function reject(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

export async function correctConditionReading(db, companyId, photoId, body) {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(photoId)
      || !Number.isInteger(body?.expectedVersion) || body.expectedVersion < 0 || body.expectedVersion > 2147483647)
    reject('사진과 판독 버전을 확인해주세요.');
  const problem = correctionError(body);
  if (problem) reject(problem);
  const { data, error } = await db.rpc('admin_correct_condition_reading', {
    p_company_id: companyId, p_photo_id: photoId, p_expected_version: body.expectedVersion,
    p_value: body.value.trim(), p_unit: body.unit.trim(), p_actor: body.actor.trim(),
  });
  if (error?.message === 'INSPECTION_READING_STALE')
    reject('다른 곳에서 값이 변경되었습니다. 최신 값을 확인한 뒤 다시 입력하세요.', 409);
  if (error?.code === '42501')
    reject('수정할 수 없는 사진입니다. 사진 교체 또는 회차 취소 여부를 다시 조회해주세요.', 404);
  if (error?.code === '22023') reject('수치와 단위, 수정자 이름을 확인해주세요.');
  if (error || !data || data.photo_id !== photoId.toLowerCase() || data.status !== 'manual')
    reject('저장 결과를 확인할 수 없습니다. 사진과 이력을 다시 조회해주세요.', 502);
  return { reading: data };
}
