// Production readings and the OCR examples keep sign and trailing zeroes as text.
export function conditionAction(header, reading) {
  if (header?.kind !== 'production_condition' || !['open', 'confirmed'].includes(header.round_status)
      || (reading?.reading_type && reading.reading_type !== 'numeric')) return '';
  return reading?.value != null ? '수정' : '직접 입력';
}

export function correctionError({ value, unit, actor }) {
  if (typeof value !== 'string' || value.trim().length > 32 || !/^[+-]?\d+(?:\.\d+)?$/.test(value.trim()))
    return '수치를 32자 이내의 숫자로 입력하세요. 소수점은 점(.)을 사용하세요.';
  if (typeof unit !== 'string' || !unit.trim() || unit.trim().length > 24 || /[,;，\x00-\x1f\x7f]/.test(unit))
    return '사진에 표시된 단위 한 가지를 24자 이내로 입력하세요.';
  if (typeof actor !== 'string' || !actor.trim() || actor.trim().length > 80 || /[\x00-\x1f\x7f]/.test(actor))
    return '수정자 이름을 80자 이내로 입력하세요.';
  return '';
}

// An item's master unit may list several options or apply to a different machine.
export function conditionUnits({ reading, item }) {
  const hints = [reading?.unit, reading?.expected_unit, item?.unit].filter(Boolean)
    .flatMap(text => text.split(/[,;，]/)).map(unit => unit.trim()).filter(Boolean);
  if (/밸브/.test(item?.title)) hints.unshift('REV');
  if (/압력/.test(item?.title)) hints.push('MPa', 'bar');
  return [...new Set(hints)];
}
