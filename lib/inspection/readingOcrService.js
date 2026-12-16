import { isJudgment } from './readingJudgment.js';
import { readInspectionDisplay, readingOcrConfigured } from './readingOcr.js';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const failure = (status, error) => ({ status, body: { error } });

function databaseError(error) {
  if (error?.code === '42501') return failure(403, '사진 상태와 작업자 권한을 확인해주세요.');
  return failure(503, '사진 판독 기록을 확인하지 못했습니다. 조회 후 다시 확인해주세요.');
}

// Mobile uses the same x-company-key and equipment access as photo registration.
// A signed-in administrator can request a reading for an older photo of their company.
export async function processReadingRequest({
  db, companyId, isAdmin, companyKey, body, read = readInspectionDisplay,
  configured = readingOcrConfigured(),
}) {
  if (!companyId || (!companyKey && !isAdmin)) return failure(401, '인증이 필요합니다.');
  const photoId = body?.photoId;
  const workerName = typeof body?.workerName === 'string' ? body.workerName.trim() : '';
  if (typeof photoId !== 'string' || !uuid.test(photoId)
      || (!isAdmin && (!workerName || workerName.length > 100))) {
    return failure(400, '사진 또는 작업자를 확인해주세요.');
  }
  if (!isAdmin) {
    const tenant = await db.rpc('company_id_from_key', { p_key: companyKey });
    if (tenant.error) return databaseError(tenant.error);
    if (tenant.data !== companyId) return failure(403, '회사 설정을 확인해주세요.');
  }
  if (!configured) return failure(503, '자동 판독 설정을 확인해주세요. 앱에서 직접 입력할 수 있습니다.');

  const claimQuery = db.rpc('claim_inspection_reading', {
    p_photo_id: photoId,
    p_worker_name: isAdmin ? null : workerName,
    p_admin_company_id: isAdmin ? companyId : null,
  });
  if (!isAdmin) claimQuery.setHeader('x-company-key', companyKey);
  const { data: claim, error } = await claimQuery;
  if (error || !claim?.reading) return databaseError(error);
  if (claim.reading.company_id !== companyId || claim.reading.photo_id !== photoId) {
    return failure(403, '사진 정보를 확인해주세요.');
  }
  if (!claim.claimed) return { status: 200, body: { reading: claim.reading } };

  let result, failureCode;
  try {
    result = await read(db, claim);
  } catch (error) {
    // The SDK may include provider payloads and photo URLs in exceptions.
    failureCode = error instanceof SyntaxError ? 'FORMAT' :
      error?.status === 429 ? 'LIMIT' :
      ['PHOTO_DOWNLOAD', 'PHOTO_FORMAT', 'PHOTO_PATH', 'PHOTO_ORIGIN'].includes(error?.message) ? 'PHOTO' : 'READER';
    result = { status: 'failed', value: null, unit: null };
  }
  const typed = isJudgment(claim);
  const saved = await db.rpc(typed ? 'finish_typed_inspection_reading' : 'finish_inspection_reading', {
    p_company_id: companyId,
    p_photo_id: photoId,
    p_expected_version: claim.reading.version,
    p_status: result.status,
    p_value: result.value,
    p_unit: result.unit,
    ...(typed && { p_judge: result.judge ?? null, p_choice_code: result.choice_code ?? null }),
  });
  if (saved.error || !saved.data) return databaseError(saved.error);
  // A manual correction may have won while the provider was running.
  const bodyResult = { reading: saved.data };
  if (failureCode && saved.data.status === 'failed') bodyResult.failureCode = failureCode;
  return { status: 200, body: bodyResult };
}
