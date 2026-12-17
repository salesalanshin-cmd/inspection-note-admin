import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import {
  makeWorkerExport, makeWorkerTemplate, parseWorkerWorkbook,
  WORKER_EXCEL_LABELS, WORKER_EXCEL_LIMIT, WORKER_EXCEL_MAX_BYTES,
} from '../lib/workerExcel.js';

const options = {
  equipmentList: [
    { id: 'eq1', name: '1호기', line: 'A', external_code: 'DC1' },
    { id: 'eq2', name: '1호기', line: 'B', external_code: 'DC2' },
  ],
  processChoices: ['주조', '연마'],
  organizationChoices: ['1공장'],
  nationalityChoices: ['베트남'],
};

function asFile(rows, name = '작업자') {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
}

describe('작업자 관리 엑셀', () => {
  it('양식에 예시와 안내를 제공하고 예시는 등록 대상에서 제외한다', async () => {
    const bytes = await makeWorkerTemplate(options);
    assert.ok(bytes instanceof Uint8Array);
    const book = XLSX.read(bytes, { type: 'array', cellNF: true });
    assert.deepEqual(book.SheetNames, ['작업자', '입력 안내']);
    const sheet = book.Sheets['작업자'];
    assert.ok(sheet.A2.v.startsWith('[예시]'));
    assert.ok(sheet.A3.v.startsWith('[예시]'));
    assert.equal(sheet.H4.z, '@');
    assert.equal(sheet.A4.z, '@');
    assert.equal(book.Sheets['입력 안내'].A16.v, '1호기 (A) [DC1]');
    assert.deepEqual(await parseWorkerWorkbook(bytes.buffer, options), []);
    assert.match((await parseWorkerWorkbook(asFile([['작업자명'], ['[예시] 신규직원']])))[0].error, /예시/);

    sheet.A4 = { t: 's', v: '신입' };
    sheet.H4 = { t: 's', v: '01012345678' };
    const edited = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
    assert.deepEqual(await parseWorkerWorkbook(edited, options), [
      { rowNumber: 4, name: '신입', patch: { phone_number: '01012345678' } },
    ]);
  });

  it('다운로드한 원본 이름과 일반 작업자 정보를 복원하고 권한 및 상태 정보는 포함하지 않는다', async () => {
    const patch = {
      display_name: '별칭', nationality: '베트남', default_shift: 'night', organization: '1공장',
      process: '연마', lang: 'vi', phone_number: '01000001234', note: '=문자 메모', role: 'worker',
      default_equipment_id: 'eq2', handles_frequent_check: true, handles_documents: true,
      handles_fives: false, handles_defects: false,
    };
    const bytes = await makeWorkerExport([{
      worker_name: '0002', ...patch, removed: true, excluded: true,
      company_id: 'company', equipment_codes: ['ALL'], equipment_access_role: 'manager',
    }], options);
    assert.ok(bytes instanceof Uint8Array);
    const sheet = XLSX.read(bytes, { type: 'array' }).Sheets['작업자'];
    const [headers] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
    assert.deepEqual(headers, Object.values(WORKER_EXCEL_LABELS));
    assert.equal(sheet.I2.f, undefined);
    assert.equal(sheet.G2.v, '베트남어');
    assert.equal(sheet.K2.v, '1호기 (B) [DC2]');
    assert.deepEqual(await parseWorkerWorkbook(bytes, options), [{ rowNumber: 2, name: '0002', patch }]);
  });

  it('열 순서가 바뀌어도 빈 값을 덮어쓰지 않으며 실제 행 번호를 유지한다', async () => {
    const file = asFile([
      ['조직', '담당설비', '작업자명', '근무조', '역할', '자주검사'],
      [], [' ', 'DC2', ' 김가람 ', '야간', '검사자', 'x'],
      ['', '', '우미'],
    ]);
    assert.deepEqual(await parseWorkerWorkbook(file, options), [
      { rowNumber: 3, name: '김가람', patch: {
        default_equipment_id: 'eq2', default_shift: 'night', role: 'inspector', handles_frequent_check: false,
      } },
      { rowNumber: 4, name: '우미', patch: {} },
    ]);
  });

  it('모호한 설비, 잘못된 값, 이름 누락, 수식 및 연락처의 숫자 변환을 검출한다', async () => {
    const file = asFile([
      ['작업자명', '담당 설비', '사용 언어', '역할', '근무조', '3정5S', '담당 공정', '연락처', '메모'],
      ['첫째', '1호기', '한글', '임의', '오전', '모름', '가공2', 1012345678],
      ['둘째', '없는 설비'], ['', 'DC2'],
      ['셋째', '', '', '', '', '', '', '', { t: 'n', f: '1+1', v: 2 }],
      ['가'.repeat(101)],
      ['넷째', '', '', '', '', '', '', '', { t: 'n', f: '1+1' }],
    ]);
    const rows = await parseWorkerWorkbook(file, options);
    for (const field of ['설비', '언어', '역할', '근무조', '3정5S', '공정', '연락처']) {
      assert.ok(rows[0].error.includes(field));
    }
    assert.match(rows[1].error, /설비/);
    assert.match(rows[2].error, /작업자명/);
    assert.match(rows[3].error, /수식/);
    assert.match(rows[4].error, /100/);
    assert.match(rows[5].error, /수식/);
  });

  it('띄어쓰기나 대소문자만 다른 중복 이름은 양쪽 모두 오류로 표시한다', async () => {
    const rows = await parseWorkerWorkbook(asFile([['작업자명'], ['Hong Gil'], [], ['honggil']]));
    assert.equal(rows.length, 2);
    for (const row of rows) assert.match(row.error, /2행과 4행.*중복/);
  });

  it('손상된 파일, 잘못된 양식, 미승인 열과 중복 열을 거절한다', async () => {
    await assert.rejects(parseWorkerWorkbook(new Uint8Array([0, 1])), /xlsx/);
    await assert.rejects(parseWorkerWorkbook(new Uint8Array([80, 75, 1])), /xlsx|시트/);
    await assert.rejects(parseWorkerWorkbook(asFile([['작업자명']], '표지')), /시트/);
    for (const headers of [['역할'], ['작업자명', 'removed'], ['작업자명', '역할', '역할']]) {
      await assert.rejects(parseWorkerWorkbook(asFile([headers])), /열 제목/);
    }
  });

  it('파일과 행 제한을 넘긴 경우 일부만 등록하지 않는다', async () => {
    await assert.rejects(parseWorkerWorkbook(new Uint8Array(WORKER_EXCEL_MAX_BYTES + 1)), /5MB/);
    const rows = Array.from({ length: WORKER_EXCEL_LIMIT }, (_, i) => [String(i)]);
    const file = asFile([['작업자명'], ...rows]);
    assert.equal((await parseWorkerWorkbook(file)).length, WORKER_EXCEL_LIMIT);
    for (const extra of [[], [[], [], [], []]]) {
      const tooMany = asFile([['작업자명'], ...rows, ...extra, ['추가']]);
      await assert.rejects(parseWorkerWorkbook(tooMany), /1,000/);
    }
  });
});
