'use client';

import useFilteredQueryFeedback from '../../hooks/useFilteredQueryFeedback';

import { notifyAction } from '../../lib/actionFeedback';

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import WorklogPhotoViewer from '../../components/WorklogPhotoViewer';
import records from '../../components/RecordTable.module.css';
import { exportDateStamp, exportWorkbook } from '../../lib/exportExcel';
import { defectGradeBChecked } from '../../lib/worklogExtract';
import { reviewReasonLabel } from '../../lib/ocrAlias';

const FORM_LABEL = {
  final_inspection: '최종검사',
  working_report: '작업일보',
};

const IMPORT_STATUS_LABEL = {
  skip: '건너뜀',
  apply: '적용',
  conflict: '충돌',
  error: '오류',
};

const inputClass = 'w-full min-w-0 rounded-lg border border-border bg-surface px-2 py-2 text-base text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 md:text-sm';

const RAW_KEY = {
  workDate: 'date',
  itemCode: 'item_code',
  lotNo: 'lot_no',
  startTime: 'start',
  endTime: 'end',
  qty: 'qty',
  taskNote: 'task_note',
  processCode: 'site',
  defectBreakdown: 'defects',
};

function emptyValues() {
  return {
    workDate: '',
    itemCode: '',
    lotNo: '',
    startTime: '',
    endTime: '',
    qty: '',
    taskNote: '',
    processCode: '',
    defectBreakdown: [],
  };
}

function valuesFromRow(row) {
  return {
    workDate: row.workDate || '',
    itemCode: row.itemCode || '',
    lotNo: row.lotNo || '',
    startTime: row.startTime || '',
    endTime: row.endTime || '',
    qty: row.qty == null ? '' : String(row.qty),
    taskNote: row.taskNote || '',
    processCode: row.processCode || '',
    defectBreakdown: (row.defectBreakdown || []).map((item) => ({
      raw_code: item.raw_code || item.code || '',
      qty: item.qty == null ? '' : String(item.qty),
      gradeB: defectGradeBChecked(item),
    })),
  };
}

function payloadFromValues(values) {
  return {
    ...values,
    qty: values.qty === '' ? null : Number(values.qty),
    defectBreakdown: (values.defectBreakdown || [])
      .filter((item) => String(item.raw_code || '').trim() || item.qty !== '')
      .map((item) => ({
        raw_code: item.raw_code,
        qty: item.qty === '' ? null : Number(item.qty),
        grade: item.gradeB ? 'B' : null,
      })),
  };
}

function rawTip(row, key) {
  if (row?.confidence !== 'low') return undefined;
  const value = row.raw?.[RAW_KEY[key]];
  const shown = value == null || value === ''
    ? '비어 있음'
    : (typeof value === 'object' ? JSON.stringify(value) : String(value));
  return `OCR 원문: ${shown}`;
}

function formatAccuracy(value) {
  if (value == null || Number.isNaN(value)) return '—';
  return `${(value * 100).toFixed(1)}%`;
}

export default function WorklogReviewPage() {
  const listFeedback = useFilteredQueryFeedback('작업일보 목록');
  const detailFeedback = useFilteredQueryFeedback('작업일보 사진');
  const [scope, setScope] = useState('needs');
  const [form, setForm] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [list, setList] = useState(null);
  const [listError, setListError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [detailError, setDetailError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [exportFrom, setExportFrom] = useState('');
  const [exportTo, setExportTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);
  const [importFile, setImportFile] = useState(null);
  const [importPreview, setImportPreview] = useState(null);
  const [importResult, setImportResult] = useState(null);
  const [importError, setImportError] = useState(null);
  const [importing, setImporting] = useState(false);
  const [bulkOffers, setBulkOffers] = useState([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  const loadList = useCallback(async () => {
    const params = new URLSearchParams({ scope, form });
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const response = await fetch(`/api/worklog-review?${params.toString()}`, { cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || '목록을 불러오지 못했습니다.');
    setList(body);
    setSelectedId((current) => {
      const pinned = typeof window === 'undefined'
        ? null
        : new URLSearchParams(window.location.search).get('photo');
      if (pinned && (!current || current === pinned)) return pinned;
      if (current && body.photos.some((photo) => photo.id === current)) return current;
      if (pinned) return pinned;
      return body.photos[0]?.id || null;
    });
  }, [scope, form, from, to]);

  useEffect(() => {
    let cancelled = false;
    setListError(null);
    const finish = listFeedback.begin();
    loadList().then(() => { if (!cancelled) finish(); }).catch((err) => {
      if (!cancelled) {
        setListError(err.message);
        finish(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadList, listFeedback]);

  const loadDetail = useCallback(async (id) => {
    const response = await fetch(`/api/worklog-review/${id}`, { cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || '사진을 불러오지 못했습니다.');
    setDetail(body);
    const next = {};
    for (const row of body.rows) next[row.id] = valuesFromRow(row);
    setDrafts(next);
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDrafts({});
      return undefined;
    }
    let cancelled = false;
    setDetailError(null);
    const finish = detailFeedback.begin();
    loadDetail(selectedId).then(() => { if (!cancelled) finish(); }).catch((err) => {
      if (!cancelled) {
        setDetailError(err.message);
        finish(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId, loadDetail, detailFeedback]);

  const dirtyIds = useMemo(() => {
    if (!detail) return [];
    return detail.rows.filter((row) => {
      const draft = drafts[row.id];
      if (!draft) return false;
      return JSON.stringify(draft) !== JSON.stringify(valuesFromRow(row));
    }).map((row) => row.id).concat(
      Object.keys(drafts).filter((id) => id.startsWith('new-'))
    );
  }, [detail, drafts]);

  function updateDraft(id, patch) {
    setDrafts((current) => ({
      ...current,
      [id]: { ...(current[id] || emptyValues()), ...patch },
    }));
  }

  async function saveRow(id) {
    const values = drafts[id];
    if (!values) return;
    let saved = false;
    setBusy(true);
    setNotice(null);
    setDetailError(null);
    try {
      const isNew = id.startsWith('new-');
      const response = await fetch(isNew ? '/api/worklog-review/rows' : `/api/worklog-review/rows/${id}`, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isNew
          ? { ocrResultId: selectedId, ...payloadFromValues(values) }
          : payloadFromValues(values)),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '저장에 실패했습니다.');
      saved = true;
      setNotice(body.corrections ? `저장했습니다. 수정 ${body.corrections}칸.` : '저장했습니다.');
      await loadDetail(selectedId);
      await loadList();
      notifyAction(isNew ? '작업일보 행을 추가했습니다.' : '작업일보 행을 수정했습니다.');
      if (!isNew) await offerBulkSameRaw(detail?.rows?.find((row) => row.id === id), body.row);
    } catch (err) {
      setDetailError(err.message);
      notifyAction(saved ? '변경을 저장했지만 최신 내용을 조회하지 못했습니다.' : '작업일보 행을 저장하지 못했습니다.', saved ? 'warning' : 'error');
    } finally {
      setBusy(false);
    }
  }

  async function deleteRow(id) {
    if (id.startsWith('new-')) {
      setDrafts((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      return;
    }
    if (!window.confirm('이 행을 삭제할까요?')) return;
    let saved = false;
    setBusy(true);
    setNotice(null);
    setDetailError(null);
    try {
      const response = await fetch(`/api/worklog-review/rows/${id}`, { method: 'DELETE' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '삭제에 실패했습니다.');
      saved = true;
      setNotice('행을 삭제했습니다.');
      await loadDetail(selectedId);
      await loadList();
      notifyAction('작업일보 행을 삭제했습니다.');
    } catch (err) {
      setDetailError(err.message);
      notifyAction(saved ? '변경을 저장했지만 최신 내용을 조회하지 못했습니다.' : '작업일보 행을 삭제하지 못했습니다.', saved ? 'warning' : 'error');
    } finally {
      setBusy(false);
    }
  }

  async function offerBulkSameRaw(before, after) {
    if (!before || !after) {
      setBulkOffers([]);
      return;
    }
    const offers = [];
    const beforeItem = before.itemCode || '';
    const afterItem = after.itemCode || '';
    if (beforeItem !== afterItem && afterItem) {
      offers.push({
        kind: 'item',
        raw: before.raw?.item_code || beforeItem,
        canonical: afterItem,
      });
    }
    const beforeDefects = before.defectBreakdown || [];
    const afterDefects = after.defectBreakdown || [];
    const len = Math.max(beforeDefects.length, afterDefects.length);
    for (let index = 0; index < len; index += 1) {
      const prev = beforeDefects[index] || {};
      const next = afterDefects[index] || {};
      if ((prev.code || '') === (next.code || '')) continue;
      if (!next.code) continue;
      offers.push({
        kind: 'code',
        raw: prev.raw_code || next.raw_code || prev.code || '',
        canonical: next.code,
      });
    }
    const unique = [];
    for (const offer of offers) {
      if (!offer.raw || unique.some((item) => item.kind === offer.kind && item.raw === offer.raw && item.canonical === offer.canonical)) continue;
      try {
        const response = await fetch('/api/worklog-review/bulk-same-raw?mode=preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(offer),
        });
        const body = await response.json();
        if (response.ok && body.changeRows > 0) unique.push({ ...offer, count: body.changeRows });
      } catch {
        // 미리보기 실패는 저장 흐름을 막지 않는다.
      }
    }
    setBulkOffers(unique);
  }

  async function applyBulkOffer(offer) {
    if (!window.confirm(`같은 원문 ${offer.count}건에도 적용할까요?`)) return;
    setBulkBusy(true);
    setDetailError(null);
    try {
      const response = await fetch('/api/worklog-review/bulk-same-raw?mode=apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(offer),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '일괄 적용에 실패했습니다.');
      setNotice(`같은 원문 적용: 성공 ${body.success} / 실패 ${body.failed}`);
      setBulkOffers((current) => current.filter((item) => item !== offer));
      await loadList();
      if (selectedId) await loadDetail(selectedId);
    } catch (err) {
      setDetailError(err.message);
    } finally {
      setBulkBusy(false);
    }
  }

  function addRow() {
    const id = `new-${crypto.randomUUID()}`;
    setDrafts((current) => ({ ...current, [id]: emptyValues() }));
  }

  async function downloadRawExport() {
    setExportError(null);
    if (!exportFrom || !exportTo) {
      setExportError('작업일 시작과 끝을 고르세요.');
      return;
    }
    setExporting(true);
    try {
      const params = new URLSearchParams({ from: exportFrom, to: exportTo });
      const response = await fetch(`/api/worklog-review/export?${params.toString()}`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '엑셀 내보내기에 실패했습니다.');
      exportWorkbook(
        [
          { name: '원본', rows: body.sheets?.original || [] },
          { name: '정정', rows: body.sheets?.corrected || [] },
          { name: '사전', rows: body.sheets?.aliases || [] },
        ],
        `worklog_export_${exportDateStamp()}.xlsx`
      );
    } catch (err) {
      setExportError(err.message);
      notifyAction('작업일보 원본·정정 엑셀 내보내기에 실패했습니다.', 'error');
    } finally {
      setExporting(false);
    }
  }

  async function previewCorrectedImport(file) {
    setImportError(null);
    setImportResult(null);
    setImportPreview(null);
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setImportError('파일 크기는 5MB 이하여야 합니다.');
      return;
    }
    setImporting(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch('/api/worklog-review/import?mode=preview', {
        method: 'POST',
        body: form,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '미리보기에 실패했습니다.');
      setImportFile(file);
      setImportPreview(body);
    } catch (err) {
      setImportError(err.message);
      notifyAction('정정본 미리보기에 실패했습니다.', 'error');
    } finally {
      setImporting(false);
    }
  }

  async function applyCorrectedImport() {
    if (!importFile || !importPreview) return;
    const summary = importPreview.summary || {};
    const ok = window.confirm(`변경 ${summary.apply || 0}행 / 충돌 ${summary.conflict || 0} / 오류 ${summary.error || 0}`);
    if (!ok) return;
    setImporting(true);
    setImportError(null);
    try {
      const form = new FormData();
      form.append('file', importFile);
      const response = await fetch('/api/worklog-review/import?mode=apply', {
        method: 'POST',
        body: form,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '적용에 실패했습니다.');
      setImportResult(body);
      notifyAction(`정정본 적용: 성공 ${body.success}행 / 실패 ${body.failed}행`);
      await loadList();
      if (selectedId) await loadDetail(selectedId);
    } catch (err) {
      setImportError(err.message);
      notifyAction('정정본 적용에 실패했습니다.', 'error');
    } finally {
      setImporting(false);
    }
  }

  const completePhoto = useCallback(async (andNext) => {
    if (!selectedId || busy) return;
    if (dirtyIds.length) {
      setDetailError('저장하지 않은 수정이 있습니다.');
      return;
    }
    const ids = list?.photos?.map((photo) => photo.id) || [];
    const nextId = ids[ids.indexOf(selectedId) + 1] || null;
    let saved = false;
    setBusy(true);
    setNotice(null);
    setDetailError(null);
    try {
      const response = await fetch(`/api/worklog-review/${selectedId}`, { method: 'POST' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '검토 완료에 실패했습니다.');
      saved = body.updated > 0;
      const message = saved ? `작업일보 ${body.updated}행의 검토를 완료했습니다.` : '검토 완료 처리할 행이 없습니다.';
      setNotice(message);
      await loadList();
      if (andNext) setSelectedId(nextId);
      else await loadDetail(selectedId);
      notifyAction(message, saved ? 'success' : 'warning');
    } catch (err) {
      setDetailError(err.message);
      notifyAction(saved ? '변경을 저장했지만 최신 내용을 조회하지 못했습니다.' : '작업일보 검토를 완료하지 못했습니다.', saved ? 'warning' : 'error');
    } finally {
      setBusy(false);
    }
  }, [selectedId, busy, dirtyIds.length, list, loadList, loadDetail]);

  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        completePhoto(true);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [completePhoto]);

  function viewPhoto(id) {
    if (!id || id === selectedId) return;
    detailFeedback.mark();
    setSelectedId(id);
  }

  function goNext() {
    if (dirtyIds.length) {
      setDetailError('저장하지 않은 수정이 있습니다.');
      return;
    }
    const ids = list?.photos?.map((photo) => photo.id) || [];
    const nextId = ids[ids.indexOf(selectedId) + 1] || null;
    if (nextId) viewPhoto(nextId);
    else setSelectedId(null);
  }

  const rows = [
    ...(detail?.rows || []),
    ...Object.keys(drafts).filter((id) => id.startsWith('new-')).map((id) => ({
      id,
      isNew: true,
      needsReview: false,
      confidence: null,
      isDuplicate: false,
      raw: null,
    })),
  ];
  const stats = list?.stats;

  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-border bg-surface px-4 py-4 md:px-6">
        <div className="text-xs font-medium text-accent">작업일보</div>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-semibold text-text">작업일보 검토</h1>
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/worklog-review/alias" className={actionClass}>정정 사전·상한</Link>
            <div className="text-sm font-medium text-text">
              검토 남은 행 {list?.summary?.remainingRows ?? '—'}개 / 사진 {list?.summary?.photoCount ?? '—'}장
            </div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end">
          <label className="text-xs text-muted">
            범위
            <select className={`${inputClass} mt-1`} value={scope} onChange={(event) => { listFeedback.mark(); setScope(event.target.value); }}>
              <option value="needs">검토 필요만</option>
              <option value="all">전체</option>
            </select>
          </label>
          <label className="text-xs text-muted">
            양식
            <select className={`${inputClass} mt-1`} value={form} onChange={(event) => { listFeedback.mark(); setForm(event.target.value); }}>
              <option value="all">전체</option>
              <option value="final_inspection">최종검사</option>
              <option value="working_report">작업일보</option>
            </select>
          </label>
          <label className="text-xs text-muted">
            근무일 시작
            <input className={`${inputClass} mt-1`} type="date" value={from} onChange={(event) => { listFeedback.mark(); setFrom(event.target.value); }} />
          </label>
          <label className="text-xs text-muted">
            근무일 끝
            <input className={`${inputClass} mt-1`} type="date" value={to} onChange={(event) => { listFeedback.mark(); setTo(event.target.value); }} />
          </label>
          <label className="text-xs text-muted">
            내보내기 작업일 시작
            <input className={`${inputClass} mt-1`} type="date" value={exportFrom} onChange={(event) => setExportFrom(event.target.value)} />
          </label>
          <label className="text-xs text-muted">
            내보내기 작업일 끝
            <input className={`${inputClass} mt-1`} type="date" value={exportTo} onChange={(event) => setExportTo(event.target.value)} />
          </label>
          <button type="button" className={`${actionClass} self-end`} disabled={exporting} onClick={downloadRawExport}>
            {exporting ? '내보내는 중...' : '엑셀 내보내기(원본·정정)'}
          </button>
          <label className={`${actionClass} self-end cursor-pointer`}>
            {importing ? '처리 중...' : '정정본 올리기'}
            <input
              type="file"
              accept=".xlsx"
              className="sr-only"
              disabled={importing}
              onChange={(event) => {
                const file = event.target.files?.[0] || null;
                event.target.value = '';
                previewCorrectedImport(file);
              }}
            />
          </label>
        </div>
        {listError ? <p className="mt-3 text-sm text-danger">{listError}</p> : null}
        {exportError ? <p className="mt-3 text-sm text-danger">{exportError}</p> : null}
        {importError ? <p className="mt-3 text-sm text-danger">{importError}</p> : null}
        {importPreview ? (
          <div className="mt-3 rounded-xl border border-border bg-surface2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-text">
                건너뜀 {importPreview.summary?.skip ?? 0}
                {' · '}
                적용 {importPreview.summary?.apply ?? 0}
                {' · '}
                충돌 {importPreview.summary?.conflict ?? 0}
                {' · '}
                오류 {importPreview.summary?.error ?? 0}
              </p>
              <button type="button" className={primaryClass} disabled={importing || !(importPreview.summary?.apply > 0)} onClick={applyCorrectedImport}>
                적용
              </button>
            </div>
            {importPreview.ignoredColumns?.length ? (
              <p className="mt-2 text-xs text-muted">무시된 열: {importPreview.ignoredColumns.join(', ')}</p>
            ) : null}
            <div className="mt-2 max-h-64 overflow-auto">
              <table className="w-full border-collapse text-xs">
                <thead className="bg-surface text-left text-muted">
                  <tr>
                    {['행 ID', '분류', '필드', '현재값 → 새 값', '사유'].map((label) => (
                      <th key={label} className="whitespace-nowrap px-2 py-1 font-medium">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(importPreview.rows || []).map((row, index) => (
                    <tr key={`${row.rowId}-${row.field}-${index}`} className="border-t border-border">
                      <td className="whitespace-nowrap px-2 py-1">{row.rowIdShort || '—'}</td>
                      <td className="whitespace-nowrap px-2 py-1">{IMPORT_STATUS_LABEL[row.status] || row.status}</td>
                      <td className="whitespace-nowrap px-2 py-1">{row.field || '—'}</td>
                      <td className="px-2 py-1">{row.field ? `${row.current} → ${row.next}` : '—'}</td>
                      <td className="px-2 py-1">{row.reason || (row.ignoredColumns?.length ? `무시된 열: ${row.ignoredColumns.join(', ')}` : '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
        {importResult ? (
          <div className="mt-3 rounded-xl border border-border bg-surface2 p-3 text-sm text-text">
            <p>성공 {importResult.success} / 실패 {importResult.failed}{importResult.failures?.length ? ` (${importResult.failures.map((item) => `${item.rowIdShort}: ${item.reason}`).join(', ')})` : ''}</p>
            <p className="mt-1 text-xs text-muted">
              이 업로드로 바뀐 행 {importResult.changedRows}개
              {importResult.source ? ` · ${importResult.source}` : ''}
            </p>
          </div>
        ) : null}
      </header>

      <div className="grid min-w-0 flex-1 grid-cols-1 content-start lg:min-h-[720px] lg:grid-cols-[minmax(12rem,15rem)_minmax(0,1fr)]">
        <aside className="border-b border-border bg-surface lg:border-b-0 lg:border-r">
          <div className="max-h-[240px] overflow-y-auto lg:max-h-[720px]">
            {(list?.photos || []).map((photo) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => viewPhoto(photo.id)}
                className={`block w-full border-b border-border px-3 py-2 text-left ${
                  photo.id === selectedId ? 'bg-accentSoft' : 'hover:bg-surface2'
                }`}
              >
                <div className="text-sm font-medium text-text">{photo.capturedAt || '촬영 시각 없음'}</div>
                <div className="mt-0.5 text-xs text-muted">
                  {FORM_LABEL[photo.formType] || photo.formType || '양식 없음'}
                  {' · '}
                  검토 {photo.needsReviewCount}
                </div>
                {photo.needsReviewCount > 0 && photo.reviewReasons?.length ? (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {photo.reviewReasons.map((label) => (
                      <span key={label} className="rounded-full bg-warnSoft px-1.5 py-0.5 text-[10px] font-medium text-warn">
                        {label}
                      </span>
                    ))}
                  </div>
                ) : null}
                {photo.hasRowDup ? (
                  <div className="mt-1">
                    <span className="rounded-full bg-warnSoft px-1.5 py-0.5 text-[10px] font-medium text-warn">행 중복 의심</span>
                  </div>
                ) : null}
              </button>
            ))}
            {list && !list.photos.length ? (
              <p className="px-3 py-6 text-sm text-muted">조건에 맞는 사진이 없습니다.</p>
            ) : null}
          </div>
        </aside>

        <section className="grid min-w-0 grid-cols-1 gap-3 p-3 2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <WorklogPhotoViewer src={detail?.photo?.imageUrl} alt="작업일보 원본" />
          <div className="flex min-w-0 flex-col rounded-xl border border-border bg-surface">
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
              <div className="min-w-0 basis-full text-sm text-muted">
                {detail?.photo ? (
                  <>
                    <span className="font-medium text-text">{FORM_LABEL[detail.photo.formType] || detail.photo.formType}</span>
                    {' · '}
                    {detail.photo.capturedAt}
                    {detail.photo.workerName ? ` · ${detail.photo.workerName}` : ''}
                    {detail.photo.formEvidence ? <div className="mt-1 break-words">{detail.photo.formEvidence}</div> : null}
                  </>
                ) : '사진을 고르세요.'}
              </div>
              <button type="button" className={actionClass} disabled={!selectedId || busy} onClick={addRow}>행 추가</button>
              <button type="button" className={primaryClass} disabled={!selectedId || busy} onClick={() => completePhoto(false)}>
                이 사진 검토 완료
              </button>
              <button type="button" className={actionClass} disabled={!selectedId || busy} onClick={goNext}>다음 사진</button>
            </div>
            <p className="px-3 py-2 text-xs text-muted">Ctrl+Enter = 이 사진 검토 완료 후 다음 사진. 노란 행은 검토가 필요하며, 신뢰도 low인 입력값은 OCR 원문과 비교할 수 있습니다.</p>
            {detailError ? <p className="px-3 pt-2 text-sm text-danger">{detailError}</p> : null}
            {notice ? <p className="px-3 pt-2 text-sm text-good">{notice}</p> : null}
            {bulkOffers.length ? (
              <div className="flex flex-wrap gap-2 px-3 pt-2">
                {bulkOffers.map((offer) => (
                  <button
                    key={`${offer.kind}-${offer.raw}-${offer.canonical}`}
                    type="button"
                    className={actionClass}
                    disabled={bulkBusy}
                    onClick={() => applyBulkOffer(offer)}
                  >
                    같은 원문 {offer.count}건에도 적용
                  </button>
                ))}
              </div>
            ) : null}
            <div className={`${records.region} min-h-0 flex-1 overflow-auto`}>
              <table aria-label="작업일보 검토 행" className={`${records.table} ${records.editable} w-full border-collapse text-sm`}>
                <thead className="sticky top-0 bg-surface2 text-left text-muted">
                  <tr>
                    {['근무일', '품번', 'LOT', '시작', '종료', '수량', '불량', '메모', '공정', '신뢰도', '중복', ''].map((label) => (
                      <th key={label || 'actions'} className="whitespace-nowrap px-2 py-2 font-medium">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const values = drafts[row.id] || emptyValues();
                    const low = row.confidence === 'low';
                    return (
                      <Fragment key={row.id}>
                        <tr className={row.needsReview ? 'bg-warnSoft' : ''}>
                          <FieldCell label="근무일" tip={rawTip(row, 'workDate')} low={low}>
                            <input className={inputClass} type="date" value={values.workDate} onChange={(event) => updateDraft(row.id, { workDate: event.target.value })} />
                          </FieldCell>
                          <FieldCell label="품번" tip={rawTip(row, 'itemCode')} low={low}>
                            <input className={inputClass} value={values.itemCode} onChange={(event) => updateDraft(row.id, { itemCode: event.target.value })} />
                          </FieldCell>
                          <FieldCell label="LOT" tip={rawTip(row, 'lotNo')} low={low}>
                            <input className={inputClass} value={values.lotNo} onChange={(event) => updateDraft(row.id, { lotNo: event.target.value })} />
                          </FieldCell>
                          <FieldCell label="시작" tip={rawTip(row, 'startTime')} low={low}>
                            <input className={inputClass} value={values.startTime} onChange={(event) => updateDraft(row.id, { startTime: event.target.value })} />
                          </FieldCell>
                          <FieldCell label="종료" tip={rawTip(row, 'endTime')} low={low}>
                            <input className={inputClass} value={values.endTime} onChange={(event) => updateDraft(row.id, { endTime: event.target.value })} />
                          </FieldCell>
                          <FieldCell label="수량" tip={rawTip(row, 'qty')} low={low}>
                            <input className={inputClass} inputMode="numeric" value={values.qty} onChange={(event) => updateDraft(row.id, { qty: event.target.value })} />
                          </FieldCell>
                          <td data-label="불량" data-wide="" className="px-2 py-1 align-top" title={rawTip(row, 'defectBreakdown')}>
                            <DefectFields
                              items={values.defectBreakdown}
                              onChange={(defectBreakdown) => updateDraft(row.id, { defectBreakdown })}
                            />
                          </td>
                          <FieldCell label="메모" tip={rawTip(row, 'taskNote')} low={low}>
                            <input className={inputClass} value={values.taskNote} onChange={(event) => updateDraft(row.id, { taskNote: event.target.value })} />
                          </FieldCell>
                          <FieldCell label="공정" tip={rawTip(row, 'processCode')} low={low}>
                            <input className={inputClass} value={values.processCode} onChange={(event) => updateDraft(row.id, { processCode: event.target.value })} />
                          </FieldCell>
                          <td data-label="신뢰도" className={`whitespace-nowrap px-2 py-2 ${low ? 'font-medium text-warn' : 'text-muted'}`}>{row.confidence || '—'}</td>
                          <td data-label="중복" className="whitespace-nowrap px-2 py-2 text-muted">{row.isDuplicate ? '예' : '아니오'}</td>
                          <td data-wide="" className="whitespace-nowrap px-2 py-1">
                            <button type="button" className={actionClass} disabled={busy} onClick={() => saveRow(row.id)}>행 저장</button>
                            <button type="button" className={`${actionClass} ml-1`} disabled={busy} onClick={() => deleteRow(row.id)}>행 삭제</button>
                          </td>
                        </tr>
                        {(row.needsReview && row.reviewReasons?.length) || row.dupKind === 2 || row.excluded ? (
                          <tr className="bg-warnSoft">
                            <td colSpan={12} data-wide="" className="px-2 pb-2 pt-0">
                              <div className="flex flex-wrap gap-1">
                                {row.needsReview && row.reviewReasons?.length
                                  ? row.reviewReasons.map((reason, index) => (
                                    <span
                                      key={`${reason?.code || reason}-${index}`}
                                      className="rounded-full border border-warn/30 bg-warnSoft px-1.5 py-0.5 text-[10px] font-medium text-warn"
                                    >
                                      {reviewReasonLabel(reason)}
                                    </span>
                                  ))
                                  : null}
                                {row.dupKind === 2 ? (
                                  <span className="rounded-full border border-warn/30 bg-warnSoft px-1.5 py-0.5 text-[10px] font-medium text-warn">
                                    행 중복 의심
                                  </span>
                                ) : null}
                                {row.excluded ? (
                                  <span className="rounded-full border border-warn/30 bg-warnSoft px-1.5 py-0.5 text-[10px] font-medium text-warn">
                                    집계 제외: {row.excludedReason || '사유 없음'}
                                  </span>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>

      <footer className="border-t border-border bg-surface px-4 py-4 md:px-6">
        <h2 className="text-sm font-semibold text-text">OCR 인식 정확도</h2>
        <p className="mt-1 text-xs text-muted">수량 정확도 = 1 - (qty를 수정한 행 / 검토한 행)</p>
        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="검토한 행" value={stats ? `${stats.reviewedRows}행` : '—'} />
          <Stat label="수정된 행" value={stats ? `${stats.editedRows}행` : '—'} />
          <Stat label="날짜 수정" value={stats ? `${stats.fieldCounts.work_date}회` : '—'} />
          <Stat label="품번 수정" value={stats ? `${stats.fieldCounts.item_code}회` : '—'} />
          <Stat label="수량 수정" value={stats ? `${stats.fieldCounts.qty}회` : '—'} />
          <Stat label="불량 수정" value={stats ? `${stats.fieldCounts.defect_breakdown}회` : '—'} />
        </div>
        <p className="mt-3 text-sm text-text">
          수량 정확도 <span className="font-semibold">{formatAccuracy(stats?.qtyAccuracy)}</span>
          {stats ? ` (수량 수정 ${stats.qtyEditedRows}행 / 검토 ${stats.reviewedRows}행)` : ''}
        </p>
      </footer>
    </div>
  );
}

function FieldCell({ label, children, tip, low }) {
  return (
    <td data-label={label} className={`px-2 py-1 align-top ${low ? 'outline outline-1 outline-warn/50' : ''}`} title={tip}>
      <label className="block">
        <span className="sr-only">{label}</span>
        {children}
      </label>
    </td>
  );
}

function DefectFields({ items, onChange }) {
  const list = items || [];
  return (
    <div className="space-y-1">
      {list.map((item, index) => (
        <div key={index} className="flex gap-1">
          <input
            className={inputClass}
            placeholder="코드"
            aria-label="불량 코드"
            value={item.raw_code}
            onChange={(event) => {
              const next = list.slice();
              next[index] = { ...item, raw_code: event.target.value };
              onChange(next);
            }}
          />
          <input
            className={`${inputClass} max-w-[64px]`}
            placeholder="수량"
            aria-label="불량 수량"
            inputMode="numeric"
            value={item.qty}
            onChange={(event) => {
              const next = list.slice();
              next[index] = { ...item, qty: event.target.value };
              onChange(next);
            }}
          />
          <label className="flex items-center gap-1 whitespace-nowrap text-xs text-muted">
            <input
              type="checkbox"
              checked={item.gradeB === true}
              onChange={(event) => {
                const next = list.slice();
                next[index] = { ...item, gradeB: event.target.checked };
                onChange(next);
              }}
            />
            B급
          </label>
        </div>
      ))}
      <button
        type="button"
        className="min-h-10 text-sm font-medium text-accent"
        onClick={() => onChange([...list, { raw_code: '', qty: '', gradeB: false }])}
      >
        + 불량
      </button>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-xl bg-surface2 px-3 py-2">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-sm font-medium text-text">{value}</div>
    </div>
  );
}

const actionClass = 'rounded-xl border border-border px-2.5 py-1.5 text-xs text-muted hover:bg-surface2 hover:text-text disabled:opacity-50';
const primaryClass = 'rounded-xl bg-accent px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50';
