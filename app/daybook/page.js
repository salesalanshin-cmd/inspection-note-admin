'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, RefreshCw, Search } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import { addKstDays, formatKstISODate } from '../../lib/kst';
import { toggleSortKey } from '../../lib/tableSort';
import Review from './Review';
import { LogisticsLookup, movementCount } from './Logistics';
import Detail from './Detail';
import { button, dayLabel, duration, field, formatValue, labels, Notice, primary, productionValue, shotLine, shiftName, time, useDaybook, wall } from './ui';

const PAGE_SIZE = 60;
const columns = [
  ['displayName', '작업자'], ['date', '근무일'], ['process', '공정'], ['shift', '교대'],
  ...Object.entries(labels), ['minutes', '근무'], ['downtimeMinutes', '비가동/부수작업'], ['utilizationPct','가동률'],
];
const metricIndex = new Map(Object.keys(labels).map((key, index) => [key, index]));
const collator = new Intl.Collator('ko', { numeric: true });

function value(row, key) {
  if (metricIndex.has(key)) return row.metrics[metricIndex.get(key)].value;
  return row[key];
}

function ordered(rows, { key, dir }) {
  return [...rows].sort((a, b) => {
    const x = value(a, key);
    const y = value(b, key);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    const order = typeof x === 'number' ? x - y : collator.compare(x, y);
    return dir === 'asc' ? order : -order;
  });
}

function recorded(day) {
  return day.clockIn || day.clockOut || day.downtimeMinutes > 0 || day.logistics?.day?.count>0 || day.logisticsEvents?.length>0 || day.metrics.some(m => m.value != null);
}

async function exportRows(rows, query, warnings) {
  const { exportWorkbook } = await import('../../lib/exportExcel');
  const sheets = [
    { name: '작업자별 일일 기록', rows: rows.map(r => ({
      근무일: r.date, 작업자: r.displayName, '작업자 ID': r.name, 공정: r.process, 교대: shiftName(r.shift),
      '출근 (한국시간)': wall(r.clockIn).replace('T', ' '), '퇴근 (한국시간)': wall(r.clockOut).replace('T', ' '),
      근태: r.clockIn || r.clockOut ? (r.estimated ? '추정' : '확인') : '',
      '근무 (분)': r.minutes, '비가동/부수작업 (분)': r.downtimeIncomplete && !r.downtimeMinutes ? null : r.downtimeMinutes, '비가동 수신': r.downtimeIncomplete?'일부 미확인':'', '가동률 (%)':r.utilizationPct,'비가동/부수작업 (%)':r.downtimePct,'중복 검토':r.pendingCount, 설비: r.equipment.join(', '),
      '다른 공정 실적':r.metrics[0].processOutputs?.filter(x=>x.process!==r.process).map(x=>x.process+' '+formatValue(x.value,x.unit)).join(' / '),
      '생산 실적 (개)': r.metrics[0].pieces, 'MES 샷':r.metrics[0].plcShots,
      '주조 달성률 (%)':r.metrics[0].unit==='%'?r.metrics[0].value:null,
      '호기별 기준':r.metrics[0].segments?.map(shotLine).join(' · '),
      ...Object.fromEntries(r.metrics.slice(1).map(m => [labels[m.key] + ' (' + m.unit + ')', m.value])),
      '불량 사진 건수':r.metrics[1].count,'불량 검출률 (%)':r.metrics[1].rate,'생산조건 실시':r.metrics[2].condition,
      설비점검: r.metrics[2].value == null ? '' : r.dots.equipment ? '실시' : '미실시',
      '3정5S': r.metrics[4].value == null ? '' : r.dots.fives ? '실시' : '미실시',
      '물류 이동 (건)':r.logistics?.day?.count, '물류 이동 LOT (개)':r.logistics?.day?.lots,
      '물류 자료': r.logistics?.incomplete ? '일부 기록 미확인' : '',
    })) },
    { name: '세부 지표', rows: rows.flatMap(r => r.metrics.map(m => ({
      근무일: r.date, 작업자: r.displayName, '작업자 ID': r.name, 공정: r.process, 항목: labels[m.key], 측정값: m.value,
      단위: m.unit, 내용: m.detail, '최근 4주 같은 요일 중앙값': m.median, '월초부터 일평균':m.average, '비교 인원':m.sampleSize,'순위':m.rank,'상위 (%)': m.percent,
      '출근일 수':m.workDays,
    }))) },
  ];
  if (warnings?.length) sheets.push({ name: '조회 주의사항', rows: warnings.map(s => ({ 주의사항: s })) });
  exportWorkbook(sheets, '작업자별_일일기록_' + query.start + '_' + query.end + '.xlsx');
}

function DayTable({ rows, sort, onSort, onOpen }) {
  return <div className="max-h-[65vh] overflow-auto">
    <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
      <caption className="sr-only">근무일별 작업자 지표와 비가동/부수작업 시간</caption>
      <thead className="sticky top-0 z-20 bg-surface2 text-xs text-muted">
        <tr>{columns.map(([key, title], i) => {
          const active = key === sort.key;
          const Icon = sort.dir === 'asc' ? ArrowUp : ArrowDown;
          return <th key={key} scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
            className={'border-b border-border ' + (i === 0 ? 'sticky left-0 z-10 bg-surface2 pl-2 text-left' : i < 4 ? 'text-left' : '')}>
            <button type="button" className="inline-flex min-h-11 items-center gap-1 px-2 font-semibold hover:text-accent"
              onClick={() => onSort(key)}>{title}{active && <Icon size={14} aria-hidden />}</button>
          </th>;
        })}<th scope="col" className="px-3">물류 이동</th><th className="px-3"><span className="sr-only">상세</span></th></tr>
      </thead>
      <tbody className="divide-y divide-border">
        {rows.map(day => <tr key={day.date + '/' + day.name}
          className="group cursor-pointer hover:bg-accentSoft focus-within:bg-accentSoft" onClick={() => onOpen(day)}>
          <th scope="row" className="sticky left-0 z-10 max-w-[16rem] truncate bg-surface pl-4 pr-3 text-left group-hover:bg-accentSoft group-focus-within:bg-accentSoft">
            <button type="button" title={dayLabel(day)} aria-label={dayLabel(day) + ' ' + day.date + ' 상세'}
              className="min-h-11 font-semibold text-accent hover:underline">{day.displayName || day.name}{day.pendingCount>0&&<span className="ml-2 text-xs text-warn">검토 {day.pendingCount}</span>}</button>
          </th>
          <td className="px-2 py-2.5 text-left">{day.date}</td>
          <td className="px-2 text-left">{day.process}</td>
          <td className="px-2 text-left text-muted">{shiftName(day.shift)}</td>
          {day.metrics.map(m => <td key={m.key} className={'px-2 ' + (m.value == null ? 'text-slate-400' : 'font-medium')}
            title={m.detail}>{m.key==='defects'&&(m.count>0||m.value!=null)?m.count+'건 · ':''}{m.key==='production' ? productionValue(m) : formatValue(m.value, m.unit)}
            {m.processOutputs?.filter(x=>x.process!==day.process).map(x=>
              <div key={x.process} className="text-xs text-muted">{x.process} {productionValue(x)}</div>)}
            {m.plcShots!=null && <div className="text-xs text-muted">{formatValue(m.plcShots,' 샷')}</div>}
            {m.rank!=null&&<div className="text-xs text-accent">{m.rank}위 / {m.sampleSize}명</div>}
          </td>)}
          <td className="px-2" title={time(day.clockIn, day.date) + ' – ' + time(day.clockOut, day.date)}>{duration(day.minutes)}</td>
          <td className={'px-2 ' + (day.downtimeMinutes ? 'font-semibold text-danger' : 'text-muted')}>{day.downtimeIncomplete ? (day.downtimeMinutes ? duration(day.downtimeMinutes)+' · 일부 확인' : '수신 미확인') : duration(day.downtimeMinutes)}</td>
          <td className="px-2">{formatValue(day.utilizationPct,'%')}</td>
          <td className="px-3">{movementCount(day.logistics?.day)}
            {day.logistics?.incomplete && <div className="text-xs text-warn">일부 기록 미확인</div>}
          </td>
          <td className="pr-3 text-muted"><ChevronRight size={16} aria-hidden /></td>
        </tr>)}
      </tbody>
    </table>
  </div>;
}

export default function DaybookPage() {
  const [form, setForm] = useState({ start: '', end: '', name: '' });
  const [query, setQuery] = useState(null);
  const [revision, setRevision] = useState(0);
  const [sort, setSort] = useState({ key: 'date', dir: 'desc' });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(null);
  const [activeOnly, setActiveOnly] = useState(false);
  const [movements, setMovements] = useState(false);
  const [message, setMessage] = useState('');
  const [exporting, setExporting] = useState(false);
  const [workers, setWorkers] = useState([]);
  const { busy, data, error } = useDaybook(query, revision);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const valid = d => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && formatKstISODate(d)===d;
    const date = search.get('date');
    const end = valid(date) ? date : formatKstISODate(new Date());
    const since = search.get('start');
    const logistics = search.get('view')==='logistics';
    const start = logistics && valid(since) && since<=end && Date.parse(end)-Date.parse(since)<31*86400000 ? since : end;
    const name = logistics ? search.get('name') || '' : '';
    setMovements(logistics);
    setForm({ start, end, name });
    setQuery({ view: 'range', start, end, ...(name && {name}) });
  }, []);
  useEffect(() => {
    if (data?.workers) setWorkers([...data.workers].sort((a,b) => collator.compare(dayLabel(a), dayLabel(b))));
  }, [data]);
  const dailyWorkers = useMemo(()=>workers.filter(w=>!w.logisticsOnly),[workers]);
  const rows = useMemo(() => ordered((data?.days || []).filter(r => !r.logisticsOnly && (!activeOnly || recorded(r))), sort), [data, sort, activeOnly]);
  const openDay = ({name,displayName,date}) => setSelected({name,displayName,date});
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  function search(next) {
    const { start, end, name } = next;
    if (!start || !end || end < start || (Date.parse(end) - Date.parse(start)) / 86400000 >= 31) {
      setMessage('시작일부터 종료일까지 1~31일로 선택해 주세요.');
      return;
    }
    setMessage('');
    setForm(next);
    setPage(0);
    setQuery({ view: 'range', start, end, ...(name && { name }) });
    setRevision(r => r + 1);
  }
  function preset(key) {
    const now = new Date();
    const end = formatKstISODate(addKstDays(now, key === '어제' ? -1 : 0));
    const start = key === '이번 달' ? end.slice(0, 7) + '-01' : end;
    search({ start, end, name: form.name });
  }
  async function download() {
    setExporting(true);
    setMessage('');
    try { await exportRows(rows, query, data?.warnings); }
    catch { setMessage('엑셀 파일을 만들지 못했습니다. 잠시 후 다시 시도해 주세요.'); }
    finally { setExporting(false); }
  }
  return <>
    <PageHeader eyebrow="일일 실적" title="작업자별 일일 기록"
      description="작업자의 하루를 시간순으로 보거나 목적지별로 물류 이동을 조회합니다."
      actions={!movements && <button type="button" className={button} onClick={download} disabled={!rows.length || exporting}>
        <Download size={16} />{exporting ? '엑셀 준비 중' : '엑셀 내보내기'}
      </button>} />
    <main className="space-y-4 p-4 sm:p-6 lg:p-8">
      <div role="group" aria-label="기록 종류" className="flex w-fit gap-1 rounded-xl border border-border bg-surface p-1 text-sm font-semibold">
        {['일일 기록','물류 이동'].map((text,i)=><button type="button" key={text} aria-pressed={movements===!!i}
          className={'min-h-10 rounded-lg px-4 '+(movements===!!i?'bg-accent text-white':'text-muted hover:bg-surface2')}
          onClick={()=>{
            if (!i && workers.some(w=>w.logisticsOnly && (w.name===form.name || w.name===query?.name)))
              search({start:query.start,end:query.end,name:''});
            setMovements(!!i);
          }}>{text}</button>)}
      </div>
      <form className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface p-4 shadow-card"
        onSubmit={e => { e.preventDefault(); search(form); }}>
        <label className="grid min-w-0 flex-1 gap-1 text-xs font-semibold text-muted sm:max-w-xs">
          작업자
          <select className={field} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}>
            <option value="">전체 작업자</option>
            {(movements?workers:dailyWorkers).map(w => <option key={w.name} value={w.name}>{dayLabel(w)}</option>)}
          </select>
        </label>
        <div className="grid w-full grid-cols-2 gap-2 sm:w-auto">
          {['start', 'end'].map((key, i) => <label key={key} className="grid min-w-0 gap-1 text-xs font-semibold text-muted">
            {i ? '종료일' : '시작일'}
            <input required type="date" className={field} value={form[key]}
              onChange={e => setForm({ ...form, [key]: e.target.value })} />
          </label>)}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {['어제', '오늘', '이번 달'].map(k => <button key={k} className="min-h-10 rounded-lg px-2 text-sm text-muted hover:bg-surface2"
            type="button" onClick={() => preset(k)}>{k}</button>)}
        </div>
        <button type="submit" className={primary} disabled={busy}><Search size={16} />조회</button>
      </form>
      <Notice error={message || error} warnings={data?.warnings} />
      {movements ? <LogisticsLookup query={query} days={data?.days}
        busy={busy} error={error} onOpen={openDay} refresh={()=>setRevision(n=>n+1)}/> : <>
      <Review queue={data?.reviewQueue} workers={dailyWorkers} refresh={()=>setRevision(n=>n+1)} />
      <p className="text-xs text-muted">생산은 당일 같은 공정의 2명 이상을 비교합니다. 주조는 MES 샷 달성률, 나머지 공정은 개수 기준입니다. 다른 지표는 월초부터 평일 출근일 평균을 비교하며, 3명 이상일 때 순위를 표시합니다.</p>
      <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-card" aria-busy={busy || false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-sm font-bold">
            {query?.start}{query && query.end !== query.start && ' – ' + query.end}
            {query?.name && ' · ' + query.name}
            {!busy && !error && <span className="ml-2 text-accent">{rows.length.toLocaleString('ko-KR')}건</span>}
          </h2>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" checked={activeOnly} onChange={e => { setActiveOnly(e.target.checked); setPage(0); }} />
              기록 있는 날만
            </label>
            <button type="button" className="p-1.5 text-muted hover:text-accent" aria-label="다시 불러오기"
              disabled={busy} onClick={() => setRevision(n => n + 1)}><RefreshCw size={16} /></button>
          </div>
        </div>
        {busy || !rows.length ? <div role="status" className="p-12 text-center text-sm text-muted">
          {busy ? '일일 기록을 불러오고 있습니다…' : error ? '조회에 실패했습니다.' : '조회 조건에 맞는 기록이 없습니다.'}
        </div> : <DayTable rows={rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE)} sort={sort}
          onSort={key => { setSort(toggleSortKey(sort.key, sort.dir, key)); setPage(0); }}
          onOpen={openDay} />}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-muted">
          <p>최대 31일 · MES 및 검사노트 기준 · 자료가 없거나 계산할 수 없는 값은 — 로 표시합니다.</p>
          {pages > 1 && <nav aria-label="일일 기록 페이지" className="flex items-center gap-3">
            <button className={button} aria-label="이전 페이지" disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={16} /></button>
            {current + 1} / {pages}
            <button className={button} aria-label="다음 페이지" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><ChevronRight size={16} /></button>
          </nav>}
        </footer>
      </section>
      </>}
    </main>
    {selected && <Detail selected={selected} onClose={() => setSelected(null)} onSaved={() => setRevision(r => r + 1)} />}
  </>;
}
