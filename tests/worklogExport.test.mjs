import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAliasExportRow,
  buildCorrectedExportRow,
  buildOriginalExportRow,
  buildWorklogExportSheets,
  CORRECTED_EXTRA_COLUMNS,
} from '../lib/worklogExport.js';

function sample(overrides = {}) {
  return {
    id: 'row-1',
    ocr_result_id: 'ocr-1',
    created_at: '2026-09-08T01:02:03.000Z',
    uploader_name: '업로더',
    work_date: '2026-09-08',
    process_code: 'IN',
    form_type: 'final_inspection',
    sheet_worker: '작업자',
    item_code: 'SAVED',
    lot_no: 'L1',
    qty: 120,
    qty_kind: 'good',
    defect_qty: 6,
    defect_breakdown: [],
    confidence: 'high',
    is_duplicate: false,
    needs_review: true,
    raw: { item_code: 'OCR-RAW' },
    ...overrides,
  };
}

describe('worklog export columns', () => {
  it('불량 3개는 앞 칸에 순서대로 넣고 나머지는 비운다', () => {
    const row = sample({
      defect_breakdown: [
        { raw_code: 'A10', code: 'A010', qty: 1 },
        { raw_code: 'A02', code: 'A002', qty: 2 },
        { raw_code: 'A10', code: 'A010', qty: 3 },
      ],
    });
    const original = buildOriginalExportRow(row);
    const corrected = buildCorrectedExportRow(row);
    assert.equal(original.품번, 'OCR-RAW');
    assert.equal(original.원문없음, 0);
    assert.equal(original.불량코드1, 'A10');
    assert.equal(original.불량수량1, 1);
    assert.equal(original.불량코드2, 'A02');
    assert.equal(original.불량수량2, 2);
    assert.equal(original.불량코드3, 'A10');
    assert.equal(original.불량수량3, 3);
    assert.equal(original.불량코드4, '');
    assert.equal(original.불량수량4, '');
    assert.equal(original.등급1, '');
    assert.equal(original.등급4, '');
    assert.equal(original.불량코드_기타, '');
    assert.equal(corrected.품번, 'SAVED');
    assert.equal(corrected.불량코드1, 'A010');
    assert.equal(corrected.불량코드2, 'A002');
    assert.equal(corrected.불량코드3, 'A010');
    assert.equal(corrected.미확정코드수, 0);
  });

  it('불량 6개는 1~5칸과 기타 열로 나눈다', () => {
    const breakdown = [1, 2, 3, 4, 5, 6].map((qty) => ({
      raw_code: `R${qty}`,
      code: `C${qty}`,
      qty,
    }));
    const original = buildOriginalExportRow(sample({ defect_breakdown: breakdown }));
    const corrected = buildCorrectedExportRow(sample({ defect_breakdown: breakdown }));
    assert.equal(original.불량코드5, 'R5');
    assert.equal(original.불량수량5, 5);
    assert.equal(original.불량코드_기타, 'R6:6');
    assert.equal(corrected.불량코드5, 'C5');
    assert.equal(corrected.불량코드_기타, 'C6:6');
  });

  it('불량이 없으면 불량 열을 빈칸으로 둔다', () => {
    const original = buildOriginalExportRow(sample({ defect_breakdown: [], defect_qty: 0 }));
    assert.equal(original.불량코드1, '');
    assert.equal(original.불량수량1, '');
    assert.equal(original.불량코드5, '');
    assert.equal(original.불량수량5, '');
    assert.equal(original.등급1, '');
    assert.equal(original.등급5, '');
    assert.equal(original.불량코드_기타, '');
    assert.equal(Object.prototype.hasOwnProperty.call(original, '등급1'), true);
  });

  it('등급 열은 원본과 정정에서 규칙대로 채운다', () => {
    const row = sample({
      defect_breakdown: [
        { raw_code: 'A001(B)', code: null, qty: 1 },
        { raw_code: 'A002', code: 'A002', qty: 2, grade: 'B' },
        { raw_code: 'A003(A)', code: null, qty: 3 },
        { raw_code: 'A004(B)', code: 'A004', qty: 4, grade: 'B' },
        { raw_code: 'A005', code: 'A005', qty: 5 },
        { raw_code: 'A006(B)', code: 'A006', qty: 6, grade: 'B' },
      ],
    });
    const original = buildOriginalExportRow(row);
    const corrected = buildCorrectedExportRow(row);
    assert.equal(original.등급1, 'B');
    assert.equal(original.등급2, 'B');
    assert.equal(original.등급3, '');
    assert.equal(corrected.등급1, '');
    assert.equal(corrected.등급2, 'B');
    assert.equal(corrected.등급3, '');
    assert.equal(original.불량코드_기타, 'A006(B):6:B');
    assert.equal(corrected.불량코드_기타, 'A006:6:B');

    const cleared = sample({
      defect_breakdown: [{ raw_code: 'A001(B)', code: 'A001', qty: 2, grade: null }],
    });
    assert.equal(buildOriginalExportRow(cleared).등급1, '');
    assert.equal(buildCorrectedExportRow(cleared).등급1, '');
    const keys = Object.keys(original);
    assert.equal(keys.indexOf('등급1'), keys.indexOf('불량수량1') + 1);
    assert.equal(keys.indexOf('불량코드_기타'), keys.indexOf('등급5') + 1);
  });

  it('code가 null이면 정정 시트 코드를 비우고 미확정 개수를 센다', () => {
    const row = sample({
      raw: {},
      item_code: 'FALLBACK',
      qty: 3000,
      is_duplicate: true,
      defect_breakdown: [
        { raw_code: 'A014', code: null, qty: 4 },
        { raw_code: 'NC01', code: null, qty: 5 },
      ],
    });
    const original = buildOriginalExportRow(row);
    const corrected = buildCorrectedExportRow(row);
    assert.equal(original.품번, 'FALLBACK');
    assert.equal(original.원문없음, 1);
    assert.equal(original.불량코드1, 'A014');
    assert.equal(original['수량≥3000'], 1);
    assert.equal(original.중복, 1);
    const rowDup = buildOriginalExportRow(sample({ is_duplicate: false, dup_kind: 2, excluded: true, excluded_reason: '수량 이상 ≥10000 (일일 상한 초과)' }));
    assert.equal(rowDup.중복, 2);
    assert.equal(rowDup.제외, 1);
    assert.equal(rowDup.제외사유, '수량 이상 ≥10000 (일일 상한 초과)');
    assert.equal(corrected.불량코드1, '');
    assert.equal(corrected.불량수량1, 4);
    assert.equal(corrected.불량코드2, '');
    assert.equal(corrected.불량수량2, 5);
    assert.equal(corrected.미확정코드수, 2);
  });

  it('행이 없어도 원본 시트 기존 열 순서를 유지한다', () => {
    const sheets = buildWorklogExportSheets([]);
    const originalKeys = Object.keys(sheets.original[0]);
    const correctedKeys = Object.keys(sheets.corrected[0]);
    assert.deepEqual(correctedKeys.slice(0, originalKeys.length), originalKeys);
    assert.equal(originalKeys.at(-1), '원문없음');
    assert.equal(Object.prototype.hasOwnProperty.call(sheets.original[0], '등급5'), true);
    assert.deepEqual(correctedKeys.slice(originalKeys.length), [...CORRECTED_EXTRA_COLUMNS]);
    assert.equal(Object.keys(sheets.aliases[0]).includes('종류'), true);
    assert.equal(Object.keys(sheets.aliases[0]).includes('자동적용 여부'), true);
  });

  it('정정 시트에 새 열을 뒤에 붙이고 사전 시트를 만든다', () => {
    const row = sample({
      item_code_source: 'admin',
      qty_source: 'input',
      reviewed_by: 'admin',
      raw: {
        item_code: 'OCR-RAW',
        review_reasons: [{ code: 'qty_outlier', detail: '수량 ≥ 상한' }],
      },
    });
    const sheets = buildWorklogExportSheets([row], {
      photos: new Map([['ocr-1', { id: 'ocr-1', file_name: 'sheet-a.xlsx', corrections: [
        { row_id: 'row-1', by: 'admin', field: 'qty' },
      ] }]]),
      aliases: [
        { kind: 'item', raw: 'ITEM-A', canonical: 'D000001', hits: 2, source: 'manual', auto_apply: false },
        { kind: 'worker', raw: 'WORKER-A', canonical: 'WORKER-B', hits: 1, source: 'manual', auto_apply: false },
      ],
    });
    const originalKeys = Object.keys(buildOriginalExportRow(row));
    assert.deepEqual(Object.keys(sheets.corrected[0]).slice(0, originalKeys.length), originalKeys);
    assert.equal(sheets.corrected[0].행ID, 'row-1');
    assert.equal(sheets.corrected[0].정정자, 'admin');
    assert.equal(sheets.corrected[0]['품번 출처'], 'admin');
    assert.equal(sheets.corrected[0]['수량 출처'], 'input');
    assert.equal(sheets.corrected[0]['확인 필요 사유'], '수량 이상');
    assert.equal(sheets.corrected[0]['사진 파일명'], 'sheet-a.xlsx');
    assert.match(sheets.corrected[0].내보내기시점, /SAVED/);
    assert.equal(sheets.aliases.length, 1);
    assert.deepEqual(sheets.aliases[0], buildAliasExportRow({
      kind: 'item', raw: 'ITEM-A', canonical: 'D000001', hits: 2, source: 'manual', auto_apply: false,
    }));
    const emptyCorrector = buildCorrectedExportRow(sample({ reviewed_by: null }));
    assert.equal(emptyCorrector.정정자, '');
  });
});
