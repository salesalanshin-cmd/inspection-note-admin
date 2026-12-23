import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { buildCorrectedExportRow } from '../lib/worklogExport.js';
import {
  classifyWorklogImportRow,
  parseWorklogImportWorkbook,
  STATUS_APPLY,
  STATUS_CONFLICT,
  STATUS_ERROR,
  STATUS_SKIP,
  summarizeWorklogImport,
} from '../lib/worklogImport.js';

function dbRow(overrides = {}) {
  return {
    id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeee0001',
    work_date: '2026-09-08',
    item_code: 'ITEM-A',
    lot_no: 'LOT-1',
    start_time: '08:00',
    end_time: '17:00',
    qty: 10,
    qty_kind: 'work',
    defect_qty: 2,
    process_code: 'IN',
    task_note: '',
    excluded: false,
    defect_breakdown: [{ raw_code: 'A001', code: 'A001', qty: 2, grade: null }],
    ...overrides,
  };
}

function fileFromDb(row, patch = {}) {
  const exported = buildCorrectedExportRow({
    ...row,
    ocr_result_id: 'ocr-1',
    created_at: '2026-09-08T01:02:03.000Z',
    uploader_name: '업로더',
    form_type: 'working_report',
    sheet_worker: '작업자',
    confidence: 'high',
    is_duplicate: false,
    needs_review: false,
    raw: {},
  });
  return { ...exported, ...patch };
}

describe('worklog import classify', () => {
  it('DB와 같으면 건너뛴다', () => {
    const row = dbRow();
    const classified = classifyWorklogImportRow(fileFromDb(row), row);
    assert.equal(classified.status, STATUS_SKIP);
    assert.equal(classified.reason, '변경 없음');
  });

  it('허용 필드가 바뀌면 적용 대상이다', () => {
    const row = dbRow();
    const classified = classifyWorklogImportRow(fileFromDb(row, { 품번: 'ITEM-B', 수량: '12' }), row);
    assert.equal(classified.status, STATUS_APPLY);
    assert.equal(classified.changes.some((change) => change.field === '품번' && change.next === 'ITEM-B'), true);
    assert.equal(classified.payload.itemCode, 'ITEM-B');
    assert.equal(classified.payload.qty, 12);
    assert.equal(classified.payload.lotNo, 'LOT-1');
  });

  it('내보내기시점과 DB가 다르면 충돌이다', () => {
    const row = dbRow();
    const file = fileFromDb(row, { 품번: 'ITEM-B' });
    const classified = classifyWorklogImportRow(file, { ...row, qty: 99 });
    assert.equal(classified.status, STATUS_CONFLICT);
    assert.equal(classified.reason, '내보낸 뒤 변경됨');
  });

  it('행 ID가 없거나 없으면 오류다', () => {
    const missing = classifyWorklogImportRow({ 품번: 'ITEM-A' }, null);
    assert.equal(missing.status, STATUS_ERROR);
    assert.equal(missing.reason, '행 ID 없음');
    const unknown = classifyWorklogImportRow({ 행ID: 'missing-id', 품번: 'ITEM-A' }, null);
    assert.equal(unknown.status, STATUS_ERROR);
    assert.equal(unknown.reason, '행을 찾을 수 없음');
  });

  it('집계 제외 행은 적용하지 않는다', () => {
    const row = dbRow({ excluded: true });
    const classified = classifyWorklogImportRow(fileFromDb(row, { 수량: '11' }), row);
    assert.equal(classified.status, STATUS_ERROR);
    assert.equal(classified.reason, '집계 제외 행');
  });

  it('마스터에 없는 불량코드는 오류다', () => {
    const row = dbRow();
    const classified = classifyWorklogImportRow(fileFromDb(row, { 불량코드1: 'ZZ99' }), row);
    assert.equal(classified.status, STATUS_ERROR);
    assert.match(classified.reason, /마스터/);
  });

  it('음수·숫자가 아닌 수량은 오류다', () => {
    const row = dbRow();
    assert.equal(classifyWorklogImportRow(fileFromDb(row, { 수량: '-1' }), row).status, STATUS_ERROR);
    assert.equal(classifyWorklogImportRow(fileFromDb(row, { 수량: 'abc' }), row).status, STATUS_ERROR);
  });

  it('불량수량 합계가 다르면 오류다', () => {
    const row = dbRow();
    const classified = classifyWorklogImportRow(fileFromDb(row, { 불량수량: '9' }), row);
    assert.equal(classified.status, STATUS_ERROR);
    assert.equal(classified.reason, '불량수량 합계와 불량 요소 합계 불일치');
  });

  it('허용하지 않은 열은 무시하고 목록에 남긴다', () => {
    const row = dbRow();
    const classified = classifyWorklogImportRow(fileFromDb(row, { LOT: 'LOT-CHANGED', 작업자: 'OTHER' }), row);
    assert.equal(classified.status, STATUS_SKIP);
    assert.equal(classified.ignoredColumns.includes('LOT'), true);
    assert.equal(classified.ignoredColumns.includes('작업자'), true);
    assert.equal(classified.payload.lotNo, 'LOT-1');
  });

  it('분류 개수를 요약한다', () => {
    const summary = summarizeWorklogImport([
      { status: STATUS_SKIP },
      { status: STATUS_APPLY },
      { status: STATUS_CONFLICT },
      { status: STATUS_ERROR },
    ]);
    assert.deepEqual(summary, { skip: 1, apply: 1, conflict: 1, error: 1 });
  });
});

describe('worklog import parse', () => {
  it('정정 시트만 읽고 행 수 상한을 둔다', async () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([{ 행ID: 'ROW-1', 품번: 'ITEM-A' }]), '정정');
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([{ 행ID: 'IGNORE' }]), '원본');
    const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
    const rows = await parseWorklogImportWorkbook(bytes);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].행ID, 'ROW-1');
  });
});
