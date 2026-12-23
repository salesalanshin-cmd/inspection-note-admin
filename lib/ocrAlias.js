/**
 * OCR 별칭 키 정규화.
 * item/code: trim, 대문자, 공백 전부 제거.
 * worker: trim 만.
 */
export function normKey(kind, raw) {
  if (raw == null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  if (kind === 'worker') return trimmed;
  return trimmed.toUpperCase().replace(/\s+/g, '');
}
