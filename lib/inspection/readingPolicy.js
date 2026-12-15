// A single machine can have both a dial and an HMI for the same checklist item.
// Use the item name, visible evidence and same-layout examples. Never select by item number.
const compact = text => typeof text === 'string' ? text.replace(/[\s.()·:_-]/g, '').toUpperCase() : '';
const pressure = /^(?:[mk]?pa|bar|psi|kgf?\/cm[²2])$/i;
const valveUnit = /^(?:rev|회전|%|c?m\/s|[mk]?pa|bar|kgf?\/cm[²2])$/i;
const temperature = /^(?:°?[CF]|℃|℉)$/i;

const valveGuide = '디지털 화면은 해당 밸브 개도·속도·유량의 항목명과 단위가 보여야 한다. 표에서는 해당 열과 행의 제목을 합쳐 label에 쓴다. 위치(mm), 이웃 열, 다른 행의 숫자를 제외한다. ' +
  '기계식 저속·고속밸브는 항상 판독 불가다. 증압밸브 이외의 기계식 밸브는 작업자 예시도 사용하지 않는다.';
const timerGuide = '파란 설정치와 빨간 현재치가 함께 있는 패널은 pairedColors=true, source=blue_setting. 같은 행의 실제 이름 label, 수치 칸 배경색 color(blue/red), 글자 기준 수치 칸의 위치 side(left/right)를 기록한다. ' +
  '다른 디지털 화면은 source=screen으로 항목명과 단위를 확인한다. 빨간 현재치, 다른 단계·지연시간은 제외한다. ';
const seconds = { unit: 's', units: /^(?:s|sec|초)$/i, normalizeUnit: true };

const targets = {
  ACC압력: { units: pressure, label: /^(?:고속사출|증압|사출전)?ACC(?:선택\/)?(?:압력|압|圧|PRESSURE)$/,
    guide: 'ACC 압력. 실제 측정 바늘의 가는 끝과 눈금·단위가 보이면 source=needle. 빨간 기준침과 반대쪽 추는 제외한다. 두 눈금 모두 명확하면 바깥 bar를 우선한다. 디지털 ACC 압력은 source=screen. 서로 다른 ACC 압력이 여러 개면 확인 사례 없이 임의 선택하지 않는다.' },
  저속밸브: { units: valveUnit, label: /^(?:A|사출)?저속(?:[밸벨]브(?:개도)?|속도|유량|개도)$/, guide: valveGuide },
  고속밸브: { units: valveUnit, label: /^(?:B|사출)?고속(?:[밸벨]브(?:개도)?|속도|유량|개도)$/, guide: valveGuide },
  증압밸브: { units: valveUnit, label: /^(?:C|사출)?증압(?:[밸벨]브(?:개도)?|속도|유량|개도|압력)$/,
    guide: valveGuide + ' 기계식 증압밸브는 source=boost_scale. 가로 눈금의 숫자 두 개(예를 들어 2와 3)를 horizontalMarks 배열에, 세로 자의 기준선이 식별되면 verticalReference=true를 기록한다. ' +
      '두 축을 함께 읽어 전체 회전수와 소수부(REV)를 구한다. 가로 숫자 자체나 두 숫자의 평균을 쓰지 않는다. 기준이 불명확하면 판독 불가다.' },
  고속위치: { unit: 'mm', units: /^(?:mm|cm)$/i, label: /^(?:사출)?(?:고속|高速)(?:(?:전환|개시)?위치|개시|切替位置)?$/,
    guide: '고속 전환 위치. 자의 지침과 눈금이 만나는 지점은 source=position. 디지털은 고속·고속개시·高速 열의 위치값만 사용한다. 속도·저속·증압 열은 제외한다.' },
  냉각시간: { ...seconds, label: /^(?:냉각시간|냉각타이머?|冷却タイマ[ー]?|다이타이머|형시간|응고시간)$/,
    blueLabel: /^설정치$/, side: 'right', heading: '형개지연',
    guide: timerGuide + '형개지연 패널에서는 제목을 heading에 쓰고 설정치 오른쪽 파란 값만 본다. 별도 화면의 냉각 시간, 다이 타이머, 冷却タイマ도 확인한다.' },
  이형제: { ...seconds, label: /^(?:이형제(?:분사|뿌림)?(?:시간)?|스프레이1|スプレイ1|スプレー1)$/,
    blueLabel: /^(스프레이)?(1차)?이형제$/, side: 'left',
    guide: timerGuide + '이형제 왼쪽 파란 설정치 또는 다른 화면의 이형제시간·이형제 분사·스프레이1 설정 시간을 확인한다. 에어 시간과 혼동하지 않는다.' },
  AIR: { ...seconds, label: /^(?:(?:스프레이)?1차(?:에어|AIR)|(?:에어|AIR)(?:분사)?#?1|エア1|형청소1시간)$/,
    blueLabel: /^스프레이1차(에어|AIR)$/, side: 'left',
    guide: timerGuide + '스프레이 1차에어 왼쪽 파란 설정치 또는 별도 화면의 에어1·에어 분사#1·エア1을 확인한다. 2차에어와 이형제는 제외한다.' },
  용탕온도: { unit: '℃', units: /^(?:°?C|℃)$/i, normalizeUnit: true,
    guide: '용탕온도는 하단 설정값 SV 또는 SP만 선택한다. source=sv 또는 sp, position=bottom. 설정값만 잘라 찍었고 SV나 SP 글자가 분명하면 position=single. 위쪽 PV, 보온로 외 다른 온도계는 제외한다. 색만으로 판단하지 않는다.' },
  금형온도: { unit: '℃', units: temperature,
    guide: '실측 온도. 여러 수치가 있으면 측정값 PV만 source=pv로 읽는다. 단일 실측 온도 표시는 source=single_temperature. 외관만 있으면 판독 불가.' },
};

export function castingItemKey(claim) {
  if (claim.company_code?.trim().toLowerCase() !== 'dkmetal' || claim.process !== '주조'
      || claim.kind !== 'production_condition') return '';
  return compact(claim.title);
}

export function castingTarget(name) {
  return Object.hasOwn(targets, name) ? targets[name] : null;
}

export function readingGuide(target) {
  return '현재 사진에서 점검 항목명에 맞는 수치 하나만 찾아라. 같은 설비도 회차마다 화면이 다를 수 있다. ' +
    'source=screen은 현재 디지털 화면에 보이는 항목명 label, 명시된 단위 unit, 표시 목적 role(setting 또는 display), display=digital을 함께 기록한다. ' +
    '여러 행·열이 있으면 항목명과 값의 연결이 확실할 때만 답한다. ' + (target?.guide || '');
}

function visibleMarks(marks) {
  return Array.isArray(marks) && marks.length === 2 &&
    marks.every(mark => ['number', 'string'].includes(typeof mark) && /^\d+(\.\d+)?$/.test(mark)) &&
    Number(marks[0]) !== Number(marks[1]);
}

// Returning null means no defensible reading. A reference can identify the field, never supply today's value.
export function referenceUnit(result, references) {
  const ref = Number.isInteger(result.referenceIndex) && references[result.referenceIndex - 1];
  const unit = result.unit?.trim();
  if (!ref?.value || !ref.unit || result.sameLayout !== true || result.display !== 'digital' ||
      result.currentValueVisible !== true || (unit && unit.toUpperCase() !== ref.unit.toUpperCase()) ||
      result.pairedColors === true || (result.role && !['setting', 'display'].includes(result.role))) return null;
  return ref.unit;
}

export function castingUnit(name, target, result, references) {
  const { source } = result;
  let unit = result.unit?.trim() || '';
  if (source === 'reference') {
    unit = referenceUnit(result, references);
    if (!unit) return null;
    // A matching example can resolve missing context but cannot override contrary evidence.
    const label = compact(result.label);
    if (target.label && label && !target.label.test(label) &&
        !(name.endsWith('밸브') && label === name.slice(0, -2))) return null;
    if (target.blueLabel && result.color === 'red') return null;
    if (name === '용탕온도' && (result.position !== 'bottom' || (label && !/^(SV|SP)$/.test(label)))) return null;
    if (name === '금형온도' && (result.role === 'setting' || (label && label !== 'PV'))) return null;
  } else if (source === 'screen') {
    if (result.display !== 'digital' || !target.label?.test(compact(result.label)) || !['setting', 'display'].includes(result.role) ||
        !unit || result.color === 'red' || result.pairedColors === true) return null;
  } else if (target.blueLabel) {
    if (source !== 'blue_setting' || result.color !== 'blue' || result.side !== target.side ||
        !target.blueLabel.test(compact(result.label)) || (target.heading && compact(result.heading) !== target.heading)) return null;
  } else if (name === '증압밸브') {
    if (source !== 'boost_scale' || !visibleMarks(result.horizontalMarks) || result.verticalReference !== true ||
        (unit && !/^(?:rev|회전)$/i.test(unit))) return null;
    unit = 'REV';
  } else if (name === 'ACC압력') {
    if (source !== 'needle') return null;
  } else if (name === '고속위치') {
    if (source !== 'position') return null;
  } else if (name === '용탕온도') {
    if (!['sv', 'sp'].includes(source) || !['bottom','single'].includes(result.position)) return null;
  } else if (name === '금형온도') {
    if (!['pv', 'single_temperature'].includes(source)) return null;
  } else return null;
  if (name === '증압밸브' && compact(result.label).endsWith('압력') && !pressure.test(unit)) return null;
  unit ||= target.unit;
  if (!unit || !target.units.test(unit)) return null;
  if (/^(rev|회전)$/i.test(unit)) return 'REV';
  return target.normalizeUnit ? target.unit : unit;
}
