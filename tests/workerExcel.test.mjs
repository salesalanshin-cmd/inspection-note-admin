import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { parseWorkerPaste } from '../lib/workerBulk.js';
import { changesMesWorker, planWorkerUpload } from '../lib/workerChanges.js';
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
  it('자동 판단을 목록·붙여넣기·다운로드·재업로드에서 보존하고 엑셀 빈칸은 유지한다', async t => {
    const previous = process.env.NEXT_PUBLIC_COMPANY_CODE;
    t.after(() => {
      if (previous === undefined) delete process.env.NEXT_PUBLIC_COMPANY_CODE;
      else process.env.NEXT_PUBLIC_COMPANY_CODE = previous;
    });
    process.env.NEXT_PUBLIC_COMPANY_CODE = 'dkmetal';
    const template = XLSX.read(await makeWorkerTemplate(options), { type: 'array' });
    assert.equal(template.Workbook.Names.find(item => item.Name === 'WorkerShifts').Ref, "'입력 안내'!$E$16:$E$18");
    assert.equal(template.Sheets['입력 안내'].E18.v, '자동 판단');
    assert.equal(parseWorkerPaste('신규,태국,자동 판단')[0].shift, 'auto');
    const data = await makeWorkerExport([
      { worker_name: '교대자', default_shift: 'auto' },
      { worker_name: '빈칸', default_shift: null },
    ], options);
    const sheet = XLSX.read(data, { type: 'array' }).Sheets['작업자'];
    assert.equal(sheet.D2.v, '자동 판단');
    assert.equal(sheet.D3.v, '');
    const rows = await parseWorkerWorkbook(data, options);
    assert.deepEqual(rows.map(row => row.patch), [{ default_shift: 'auto' }, {}]);
    const workers = [{ worker_name: '교대자', default_shift: 'night' }, { worker_name: '빈칸', default_shift: 'day' }];
    assert.deepEqual(planWorkerUpload(rows, workers).map(row => row.status), ['update', 'unchanged']);
    assert.equal(changesMesWorker(workers[0], rows[0].patch), false);
    process.env.NEXT_PUBLIC_COMPANY_CODE = 'demo';
    const legacy = XLSX.read(await makeWorkerTemplate(options), { type: 'array' });
    assert.equal(legacy.Workbook.Names.find(item => item.Name === 'WorkerShifts').Ref, "'입력 안내'!$E$16:$E$17");
    assert.match((await parseWorkerWorkbook(data, options))[0].error, /근무조/);
  });

  it('입력칸 서식과 11개 목록을 실제 회사의 중복 없는 참조 범위에 연결한다', async () => {
    const equipmentList = Array.from({ length: 51 }, (_, i) => ({ id: 'e' + i, name: `설비, A&B <${i}>` }));
    const data = await makeWorkerTemplate({ ...options, equipmentList, organizationChoices: [' 1공장 ', '1공장', ''] });
    const xml = await JSZip.loadAsync(data);
    const sheet = await xml.file('xl/worksheets/sheet1.xml').async('string');
    const styles = await xml.file('xl/styles.xml').async('string');
    const book = XLSX.read(data, { type: 'array', cellStyles: true });
    const input = book.Sheets['작업자'];
    const guide = book.Sheets['입력 안내'];
    assert.equal(guide.A66.v, '설비, A&B <50>');
    assert.equal(guide.C16.v, '1공장');
    assert.equal(guide.H16.v, 'O');
    assert.equal(guide.H17.v, 'X');
    const names = new Map(book.Workbook.Names.map(n => [n.Name, n.Ref]));
    assert.equal(names.size, 8);
    assert.equal(names.get('WorkerEquipment'), "'입력 안내'!$A$16:$A$66");
    assert.equal(names.get('WorkerOrganizations'), "'입력 안내'!$C$16:$C$16");
    assert.match(sheet, /<pane [^>]*state="frozen"/);
    assert.match(styles, /FF173657/);
    assert.equal(input.A1.s.fgColor.rgb, '173657');
    assert.equal(input.B2.s.fgColor.rgb, 'FFF1D4');
    const rules = [...sheet.matchAll(/<dataValidation ([^>]*)><formula1>(\w+)<\/formula1>/g)];
    assert.equal(rules.length, 11);
    const expected = {
      C: 'Nationalities', D: 'Shifts', E: 'Organizations', F: 'Processes',
      G: 'Languages', J: 'Roles', K: 'Equipment', L: 'Duties', M: 'Duties', N: 'Duties', O: 'Duties',
    };
    for (const [col, name] of Object.entries(expected)) {
      const rule = rules.find(([, attrs]) => attrs.includes(`sqref="${col}2:${col}1003"`));
      assert.equal(rule?.[2], 'Worker' + name);
      assert.ok(names.has(rule[2]));
      assert.match(rule[1], /showDropDown="0"/);
      assert.ok(rule[1].includes(`showErrorMessage="${'CE'.includes(col) ? 0 : 1}"`));
      assert.equal(input[col + '1003'].s.fgColor.rgb, 'EDF6FF');
    }
    for (const col of 'ABHI') assert.equal(input[col + '4'].s.fgColor.rgb, 'FFFFFF');
    for (const col of 'CDEFGJK') {
      const lookup = names.get('Worker' + expected[col]).split('!')[1].split(':')[0].replaceAll('$', '');
      input[col + '1003'] = guide[lookup];
    }
    input.A1003 = { t: 's', v: '0007' };
    input.H1003 = { t: 's', v: '01000123456' };
    for (const col of 'LMNO') input[col + '1003'] = guide['LN'.includes(col) ? 'H16' : 'H17'];
    const updated = XLSX.write(book, { bookType: 'xlsx', type: 'array' });
    assert.deepEqual(await parseWorkerWorkbook(updated, { ...options, equipmentList }), [{
      name: '0007', rowNumber: 1003, patch: {
        nationality: '한국', default_shift: 'day', organization: '1공장', process: '주조', lang: 'ko',
        phone_number: '01000123456', role: 'inspector', default_equipment_id: 'e0',
        handles_frequent_check: true, handles_fives: false, handles_documents: true, handles_defects: false,
      },
    }]);
  });

  it('등록된 조직이나 구분 가능한 설비가 없으면 빈 드롭다운을 만들지 않는다', async () => {
    const data = await makeWorkerTemplate({ equipmentList: [{ id: 'a', name: '같은 이름' }, { id: 'b', name: '같은 이름' }] });
    const zip = await JSZip.loadAsync(data);
    const sheet = await zip.file('xl/worksheets/sheet1.xml').async('string');
    assert.doesNotMatch(sheet, /sqref="[EK]2:|WorkerOrganizations|WorkerEquipment/);
    assert.match(sheet, /WorkerNationalities/);
    const input = XLSX.read(data, { type: 'array', cellStyles: true }).Sheets['작업자'];
    assert.equal(input.E4.s.fgColor.rgb, 'FFFFFF');
    assert.equal(input.K4.s.fgColor.rgb, 'E5EDF4');
    assert.deepEqual(await parseWorkerWorkbook(data), []);
  });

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
