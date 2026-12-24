import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MSG_ALREADY_REGISTERED,
  ORGANIZATION_UNSET,
  buildNewWorkerRow,
  buildRestorePatch,
  classifyWorkerImport,
  isWorkerSetupIncomplete,
  matchesOrganizationFilter,
  nationalityOptions,
  organizationOptions,
  parseWorkerPaste,
  parseShiftToken,
  shiftLabel,
  workerShiftChoices,
} from '../lib/workerBulk.js';
import { getManualWorkerShift } from '../lib/analytics.js';

describe('근무조 자동 판단과 빈칸 구분', () => {
  it('국적이 있고 자동 판단을 선택하면 미설정에 포함하지 않는다', () => {
    const set = { nationality: '한국', default_shift: 'auto' };
    const rows = [set, { ...set, default_shift: 'night' }, { ...set, default_shift: 'day' },
      { ...set, nationality: '  ' }, { ...set, default_shift: null }, { ...set, default_shift: ' ' },
      { removed: true }, { excluded: true }, undefined];
    assert.deepEqual(rows.map(isWorkerSetupIncomplete),
      [false, false, false, true, true, true, false, false, true]);
    assert.equal(shiftLabel(set.default_shift), '자동 판단');
    assert.equal(shiftLabel(null), '미지정');
  });

  it('자동 판단은 신규·복원에서 보존하되 근태의 고정 교대로 취급하지 않는다', () => {
    const row = buildNewWorkerRow({ name: '교대자', shift: 'auto', nationality: '베트남' });
    assert.equal(row.default_shift, 'auto');
    assert.equal(getManualWorkerShift([row], row.worker_name), null);
    assert.deepEqual(buildRestorePatch({ shift: 'auto' }), { removed: false, default_shift: 'auto' });
    assert.deepEqual(buildRestorePatch({ shift: '' }), { removed: false });
    assert.equal(buildNewWorkerRow({ name: '신규' }).default_shift, null);
  });

  it('디케이메탈의 자동 판단 선택지만 허용하고 다른 회사의 기존 목록을 유지한다', () => {
    assert.deepEqual(workerShiftChoices('dkmetal').map(item => item.value), ['day', 'night', 'auto']);
    assert.deepEqual(workerShiftChoices('demo').map(item => item.value), ['day', 'night']);
    for (const token of ['자동 판단', '자동판단', 'AUTO']) {
      assert.deepEqual(parseShiftToken(token, 'dkmetal'), { shift: 'auto', error: null });
      assert.ok(parseShiftToken(token, 'demo').error);
    }
  });
});

describe('parseWorkerPaste', () => {
  it('탭·쉼표 구분과 생략된 뒤 항목을 읽는다', () => {
    const rows = parseWorkerPaste('홍길동\t베트남\t야간\t주조\n김철수,태국,주간\n박민수');
    assert.deepEqual(rows, [
      { name: '홍길동', nationality: '베트남', shift: 'night', process: '주조', organization: null, error: null },
      { name: '김철수', nationality: '태국', shift: 'day', process: null, organization: null, error: null },
      { name: '박민수', nationality: null, shift: null, process: null, organization: null, error: null },
    ]);
  });

  it('교대 표기 주간/야간/day/night/주/야와 대소문자를 인식한다', () => {
    const rows = parseWorkerPaste(
      ['가,한국,주', '나,한국,야', '다,한국,day', '라,한국,NIGHT', '마,한국,주간', '바,한국,야간'].join(
        '\n'
      )
    );
    assert.deepEqual(
      rows.map((row) => row.shift),
      ['day', 'night', 'day', 'night', 'day', 'night']
    );
  });

  it('앞뒤 공백과 빈 값은 지우고, 빈 줄은 버린다', () => {
    const rows = parseWorkerPaste('  홍길동  ,  ,  day  ,   \n\n   \n,베트남,주간');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].name, '홍길동');
    assert.equal(rows[0].nationality, null);
    assert.equal(rows[0].shift, 'day');
    assert.equal(rows[0].process, null);
    assert.equal(rows[0].error, null);
    assert.equal(rows[1].error, '이름이 비어 있습니다');
  });

  it('알 수 없는 교대는 오류다', () => {
    const [row] = parseWorkerPaste('홍길동,한국,저녁,주조');
    assert.equal(row.error, '교대 표기를 알 수 없습니다');
    assert.equal(row.shift, null);
  });

  it('5열은 조직을 읽고 4열은 조직을 비운 채 그대로 동작한다', () => {
    const rows = parseWorkerPaste('홍길동,베트남,야간,주조,1공장\n김철수,태국,주간,사상');
    assert.equal(rows[0].organization, '1공장');
    assert.equal(rows[0].process, '주조');
    assert.equal(rows[1].organization, null);
    assert.equal(rows[1].shift, 'day');
    assert.equal(rows[1].error, null);
    assert.deepEqual(
      buildRestorePatch({ nationality: null, shift: null, process: null, organization: '사외' }),
      { removed: false, organization: '사외' }
    );
  });
});

describe('classifyWorkerImport', () => {
  const directory = [
    { worker_name: '홍길동', removed: false, nationality: '한국' },
    { worker_name: 'Kim', removed: true, nationality: '베트남', default_shift: 'night' },
    { worker_name: '이퇴사', removed: true },
  ];

  it('활성은 중복, 퇴사는 복원, 없으면 신규', () => {
    const parsed = parseWorkerPaste('홍길동\n이퇴사,네팔,야,사상\n신규자');
    const classified = classifyWorkerImport(parsed, directory);
    assert.equal(classified[0].status, 'duplicate');
    assert.equal(classified[0].message, MSG_ALREADY_REGISTERED);
    assert.equal(classified[1].status, 'restore');
    assert.equal(classified[1].existing.worker_name, '이퇴사');
    assert.deepEqual(buildRestorePatch(classified[1]), {
      removed: false,
      nationality: '네팔',
      default_shift: 'night',
      process: '사상',
    });
    assert.equal(classified[2].status, 'new');
  });

  it('대소문자와 공백만 달라도 같은 이름으로 본다', () => {
    const parsed = parseWorkerPaste(' kim \n홍 길동\nKIM,태국,주');
    const classified = classifyWorkerImport(parsed, directory);
    assert.equal(classified[0].status, 'restore');
    assert.equal(classified[0].existing.worker_name, 'Kim');
    assert.equal(classified[1].status, 'duplicate');
    assert.equal(classified[2].status, 'duplicate');
  });

  it('복원 패치는 비어 있는 국적·교대·공정을 덮어쓰지 않는다', () => {
    assert.deepEqual(buildRestorePatch({ nationality: null, shift: null, process: '  ' }), {
      removed: false,
    });
  });

  it('복원할 때 지원하는 언어를 선택한 경우에만 기존 사용 언어를 변경한다', () => {
    for (const lang of ['ko', 'km', 'uz', 'ne', 'kk', 'id', 'si']) {
      assert.deepEqual(buildRestorePatch({ lang }), { removed: false, lang });
    }
    for (const lang of [undefined, '', 'unsupported']) {
      assert.deepEqual(buildRestorePatch({ lang }), { removed: false });
    }
  });

  it('오류 행은 등록 대상이 아니다', () => {
    const [row] = classifyWorkerImport(parseWorkerPaste('홍길동,한국,낮'), directory);
    assert.equal(row.status, 'error');
  });
});

describe('buildNewWorkerRow', () => {
  it('미지정 국적·교대·공정·표시명은 null이고 이름은 trim 한다', () => {
    const row = buildNewWorkerRow(
      {
        name: '  신규자  ',
        displayName: '  ',
        nationality: '',
        shift: '',
        process: ' ',
        role: 'worker',
        note: '',
      },
      'company-1'
    );
    assert.equal(row.worker_name, '신규자');
    assert.equal(row.company_id, 'company-1');
    assert.equal(row.display_name, null);
    assert.equal(row.nationality, null);
    assert.equal(row.default_shift, null);
    assert.equal(row.process, null);
    assert.equal(row.organization, null);
    assert.equal(row.note, '');
    assert.equal(row.role, 'worker');
    assert.equal(row.lang, 'ko');
    assert.equal(row.excluded, false);
  });

  it('국적과 별도로 선택한 사용 언어를 저장한다', () => {
    assert.ok(nationalityOptions([]).includes('스리랑카'));
    assert.equal(buildNewWorkerRow({ name: '신규자', nationality: '스리랑카' }, 'company-1').lang, 'ko');
    for (const lang of ['ko', 'en', 'vi', 'th', 'km', 'uz', 'ne', 'kk', 'id', 'si']) {
      const row = buildNewWorkerRow({ name: '신규자', nationality: '베트남', lang }, 'company-1');
      assert.equal(row.nationality, '베트남');
      assert.equal(row.lang, lang);
    }
    assert.equal(buildNewWorkerRow({ name: '신규자', lang: 'unsupported' }, 'company-1').lang, 'ko');
  });
});

describe('조직 필터', () => {
  const directory = [
    { worker_name: '홍길동', organization: '1공장' },
    { worker_name: '김철수', organization: '사외' },
    { worker_name: '박민수', organization: '  ' },
    { worker_name: '최미정', organization: null },
  ];

  it('전체, 조직 이름, 미설정을 가른다', () => {
    assert.deepEqual(organizationOptions(directory), ['1공장', '사외']);
    assert.equal(matchesOrganizationFilter('1공장', ''), true);
    assert.equal(matchesOrganizationFilter('사외', '1공장'), false);
    assert.equal(matchesOrganizationFilter('1공장', '1공장'), true);
    assert.equal(matchesOrganizationFilter(null, ORGANIZATION_UNSET), true);
    assert.equal(matchesOrganizationFilter('  ', ORGANIZATION_UNSET), true);
    assert.equal(matchesOrganizationFilter('1공장', ORGANIZATION_UNSET), false);
  });
});
