'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { notifyAction } from '../../../lib/actionFeedback';
import {
  decodeAliasCsvBytes,
  parseAliasCsvText,
} from '../../../lib/ocrAliasImport';
import { DEFAULT_QTY_LIMIT } from '../../../lib/qtyLimit';

const inputClass = 'w-full min-w-0 rounded-lg border border-border bg-surface px-2 py-2 text-base text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 md:text-sm';
const actionClass = 'rounded-xl border border-border px-2.5 py-1.5 text-xs text-muted hover:bg-surface2 hover:text-text disabled:opacity-50';
const primaryClass = 'rounded-xl bg-accent px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50';

const KIND_LABEL = { item: '품번', code: '불량코드', worker: '작업자' };
const TABS = [
  { id: 'alias', label: '정정 사전' },
  { id: 'limit', label: '수량 상한' },
  { id: 'import', label: 'CSV 가져오기' },
];

async function readJson(response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || '요청에 실패했습니다.');
  return body;
}

export default function WorklogAliasAdminPage() {
  const [tab, setTab] = useState('alias');
  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-border bg-surface px-4 py-4 md:px-6">
        <div className="text-xs font-medium text-accent">작업일보</div>
        <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-semibold text-text">정정 사전·상한</h1>
          <Link href="/worklog-review" className={actionClass}>작업일보 검토</Link>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={tab === item.id ? primaryClass : actionClass}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>
      <div className="p-4 md:p-6">
        {tab === 'alias' ? <AliasTab /> : null}
        {tab === 'limit' ? <LimitTab /> : null}
        {tab === 'import' ? <ImportTab /> : null}
      </div>
    </div>
  );
}

function AliasTab() {
  const [kind, setKind] = useState('all');
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ kind: 'item', raw: '', canonical: '', auto_apply: false });
  const [edit, setEdit] = useState(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ status, page: String(page) });
    if (kind !== 'all') params.set('kind', kind);
    if (q.trim()) params.set('q', q.trim());
    const body = await readJson(await fetch(`/api/worklog-review/alias?${params}`, { cache: 'no-store' }));
    setData(body);
  }, [kind, status, q, page]);

  useEffect(() => {
    setError(null);
    load().catch((err) => setError(err.message));
  }, [load]);

  async function createRow(event) {
    event.preventDefault();
    if (form.auto_apply && !window.confirm('이 값은 앞으로 자동으로 바뀝니다')) return;
    setBusy(true);
    setError(null);
    try {
      await readJson(await fetch('/api/worklog-review/alias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      }));
      setForm({ kind: form.kind, raw: '', canonical: '', auto_apply: false });
      await load();
      notifyAction('정정 사전 항목을 추가했습니다.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function patchRow(id, patch) {
    if (patch.auto_apply === true && !window.confirm('이 값은 앞으로 자동으로 바뀝니다')) return;
    setBusy(true);
    setError(null);
    try {
      await readJson(await fetch(`/api/worklog-review/alias/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }));
      setEdit(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const pages = Math.max(1, Math.ceil((data?.total || 0) / (data?.pageSize || 50)));

  return (
    <div className="space-y-4">
      <form className="grid gap-2 rounded-xl border border-border bg-surface p-3 md:grid-cols-5" onSubmit={createRow}>
        <select className={inputClass} value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}>
          <option value="item">품번</option>
          <option value="code">불량코드</option>
          <option value="worker">작업자</option>
        </select>
        <input className={inputClass} placeholder="원문" value={form.raw} onChange={(event) => setForm({ ...form, raw: event.target.value })} />
        <input className={inputClass} placeholder="정정값" value={form.canonical} onChange={(event) => setForm({ ...form, canonical: event.target.value })} />
        <label className="flex items-center gap-2 text-sm text-text">
          <input type="checkbox" checked={form.auto_apply} onChange={(event) => setForm({ ...form, auto_apply: event.target.checked })} />
          자동적용
        </label>
        <button type="submit" className={primaryClass} disabled={busy}>추가</button>
      </form>

      <div className="flex flex-wrap gap-2">
        <select className={inputClass} value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }}>
          <option value="all">종류 전체</option>
          <option value="item">품번</option>
          <option value="code">불량코드</option>
          <option value="worker">작업자</option>
        </select>
        <select className={inputClass} value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
          <option value="all">상태 전체</option>
          <option value="suggestion">제안</option>
          <option value="auto">자동</option>
          <option value="inactive">비활성</option>
        </select>
        <input className={inputClass} placeholder="검색" value={q} onChange={(event) => { setQ(event.target.value); setPage(1); }} />
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <div className="overflow-auto rounded-xl border border-border">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface2 text-left text-muted">
            <tr>
              {['종류', '원문', '정정값', '적용 횟수', '출처', '자동적용', '사용', '수정'].map((label) => (
                <th key={label} className="whitespace-nowrap px-2 py-2 font-medium">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(data?.rows || []).map((row) => (
              <tr key={row.id} className="border-t border-border">
                <td className="px-2 py-2">{KIND_LABEL[row.kind] || row.kind}</td>
                <td className="px-2 py-2">{row.raw}</td>
                <td className="px-2 py-2">
                  {edit?.id === row.id ? (
                    <input className={inputClass} value={edit.canonical} onChange={(event) => setEdit({ ...edit, canonical: event.target.value })} />
                  ) : row.canonical}
                </td>
                <td className="px-2 py-2">{row.hits}</td>
                <td className="px-2 py-2">{row.source}</td>
                <td className="px-2 py-2">
                  <input
                    type="checkbox"
                    checked={row.auto_apply === true}
                    disabled={busy}
                    onChange={(event) => patchRow(row.id, { auto_apply: event.target.checked })}
                  />
                </td>
                <td className="px-2 py-2">
                  <input
                    type="checkbox"
                    checked={row.active === true}
                    disabled={busy}
                    onChange={(event) => patchRow(row.id, { active: event.target.checked })}
                  />
                </td>
                <td className="px-2 py-2">
                  {edit?.id === row.id ? (
                    <button type="button" className={primaryClass} disabled={busy} onClick={() => patchRow(row.id, { canonical: edit.canonical })}>저장</button>
                  ) : (
                    <button type="button" className={actionClass} onClick={() => setEdit({ id: row.id, canonical: row.canonical })}>수정</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-2 text-sm text-muted">
        <button type="button" className={actionClass} disabled={page <= 1} onClick={() => setPage(page - 1)}>이전</button>
        <span>{page} / {pages}</span>
        <button type="button" className={actionClass} disabled={page >= pages} onClick={() => setPage(page + 1)}>다음</button>
      </div>
    </div>
  );
}

function LimitTab() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ item_code: '', max_daily_qty: '', action: 'flag' });
  const [edit, setEdit] = useState(null);

  const load = useCallback(async () => {
    const body = await readJson(await fetch('/api/worklog-review/qty-limit', { cache: 'no-store' }));
    setRows(body.rows || []);
  }, []);

  useEffect(() => {
    load().catch((err) => setError(err.message));
  }, [load]);

  async function createRow(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await readJson(await fetch('/api/worklog-review/qty-limit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, max_daily_qty: Number(form.max_daily_qty) }),
      }));
      setForm({ item_code: '', max_daily_qty: '', action: 'flag' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    setBusy(true);
    setError(null);
    try {
      await readJson(await fetch(`/api/worklog-review/qty-limit/${edit.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item_code: edit.item_code,
          max_daily_qty: Number(edit.max_daily_qty),
          action: edit.action,
        }),
      }));
      setEdit(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function removeRow(id) {
    if (!window.confirm('이 상한 규칙을 삭제할까요?')) return;
    setBusy(true);
    setError(null);
    try {
      await readJson(await fetch(`/api/worklog-review/qty-limit/${id}`, { method: 'DELETE' }));
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="rounded-xl bg-surface2 px-3 py-2 text-sm text-text">
        규칙이 없으면 코드 기본값 상한 {DEFAULT_QTY_LIMIT.max}, 처리 {DEFAULT_QTY_LIMIT.action} 을 씁니다. 이 기본값은 화면에만 안내합니다.
      </p>
      <form className="grid gap-2 rounded-xl border border-border bg-surface p-3 md:grid-cols-4" onSubmit={createRow}>
        <input className={inputClass} placeholder="품번 또는 *" value={form.item_code} onChange={(event) => setForm({ ...form, item_code: event.target.value })} />
        <input className={inputClass} placeholder="일일 상한" value={form.max_daily_qty} onChange={(event) => setForm({ ...form, max_daily_qty: event.target.value })} />
        <select className={inputClass} value={form.action} onChange={(event) => setForm({ ...form, action: event.target.value })}>
          <option value="flag">flag</option>
          <option value="exclude">exclude</option>
        </select>
        <button type="submit" className={primaryClass} disabled={busy}>추가</button>
      </form>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <div className="overflow-auto rounded-xl border border-border">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface2 text-left text-muted">
            <tr>
              {['품번', '일일 상한', '처리', ''].map((label) => (
                <th key={label || 'actions'} className="px-2 py-2 font-medium">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-border">
                <td className="px-2 py-2">
                  {edit?.id === row.id ? <input className={inputClass} value={edit.item_code} onChange={(event) => setEdit({ ...edit, item_code: event.target.value })} /> : row.item_code}
                </td>
                <td className="px-2 py-2">
                  {edit?.id === row.id ? <input className={inputClass} value={edit.max_daily_qty} onChange={(event) => setEdit({ ...edit, max_daily_qty: event.target.value })} /> : row.max_daily_qty}
                </td>
                <td className="px-2 py-2">
                  {edit?.id === row.id ? (
                    <select className={inputClass} value={edit.action} onChange={(event) => setEdit({ ...edit, action: event.target.value })}>
                      <option value="flag">flag</option>
                      <option value="exclude">exclude</option>
                    </select>
                  ) : row.action}
                </td>
                <td className="px-2 py-2 whitespace-nowrap">
                  {edit?.id === row.id ? (
                    <button type="button" className={primaryClass} disabled={busy} onClick={saveEdit}>저장</button>
                  ) : (
                    <button type="button" className={actionClass} onClick={() => setEdit({ ...row })}>수정</button>
                  )}
                  <button type="button" className={`${actionClass} ml-1`} disabled={busy} onClick={() => removeRow(row.id)}>삭제</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ImportTab() {
  const [kind, setKind] = useState('item');
  const [rows, setRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const grouped = useMemo(() => {
    const map = new Map();
    for (const row of preview?.rows || []) {
      const list = map.get(row.status) || [];
      list.push(row);
      map.set(row.status, list);
    }
    return [...map.entries()];
  }, [preview]);

  async function onFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setPreview(null);
    setResult(null);
    try {
      const text = decodeAliasCsvBytes(await file.arrayBuffer());
      setRows(parseAliasCsvText(text));
    } catch (err) {
      setError(err.message);
    }
  }

  async function runPreview() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const body = await readJson(await fetch('/api/worklog-review/alias/import?mode=preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, rows }),
      }));
      setPreview(body);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function runApply() {
    if (!preview) return;
    const ok = window.confirm(`자동 ${preview.autoCount}건 / 보류 ${preview.holdCount}건 / 제외 ${preview.skipCount}건을 적용할까요?`);
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      const body = await readJson(await fetch('/api/worklog-review/alias/import?mode=apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, rows }),
      }));
      setResult(body);
      notifyAction(`신규 ${body.inserted}건, 건너뜀 ${body.skipped}건`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <select className={inputClass} value={kind} onChange={(event) => { setKind(event.target.value); setPreview(null); }}>
          <option value="item">품번</option>
          <option value="code">불량코드</option>
        </select>
        <input className={inputClass} type="file" accept=".csv,text/csv" onChange={onFile} />
        <button type="button" className={actionClass} disabled={!rows.length || busy} onClick={runPreview}>미리보기</button>
        <button type="button" className={primaryClass} disabled={!preview || busy} onClick={runApply}>적용</button>
      </div>
      <p className="text-xs text-muted">헤더: OCR 원문, 정정값, 행수. UTF-8(BOM 허용)과 CP949를 읽습니다. 서버에는 정규화 전 행만 보내고 분류는 서버가 다시 합니다.</p>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {preview ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 text-sm">
            {Object.entries(preview.summary || {}).map(([status, count]) => (
              <span key={status} className="rounded-full bg-surface2 px-2 py-1">{status} {count}</span>
            ))}
          </div>
          {grouped.map(([status, list]) => (
            <div key={status} className="overflow-auto rounded-xl border border-border">
              <div className="bg-surface2 px-3 py-2 text-sm font-medium">{status}</div>
              <table className="w-full border-collapse text-sm">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="px-2 py-2">원문</th>
                    <th className="px-2 py-2">정정값</th>
                    <th className="px-2 py-2">행수</th>
                    <th className="px-2 py-2">분류 사유</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((row, index) => (
                    <tr key={`${status}-${index}`} className="border-t border-border">
                      <td className="px-2 py-2">{row.raw}</td>
                      <td className="px-2 py-2">{row.canonical}</td>
                      <td className="px-2 py-2">{row.count}</td>
                      <td className="px-2 py-2">{row.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ) : null}
      {result ? <p className="text-sm text-text">신규 {result.inserted}건, 건너뜀 {result.skipped}건</p> : null}
    </div>
  );
}
