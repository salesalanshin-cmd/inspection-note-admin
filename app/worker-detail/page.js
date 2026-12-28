'use client';

import { notifyAction } from '../../lib/actionFeedback';

import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useReports } from '../../lib/useReports';
import {
  buildFrequentInspectionComplianceForDates,
  buildWorkerDisplayNameMap,
  collectAllWorkerNames,
  formatClockMinutesAsHm,
  getDisplayName,
  getManualWorkerShift,
  getRemovedWorkerNames,
  getWorkDateForRecord,
  getWorkerClockPattern,
  groupWorkerRecordsByDate,
  inspectionTime,
  isDocumentDutyEnabled,
  recordsForWorkerInWorkRange,
  resolveWorkerShiftInfo,
  tagInspectionStage,
} from '../../lib/analytics';
import { getKstDateParts, getKstHours, getKstMinutes, getKstSeconds } from '../../lib/kst';
import { resolveRecordShift } from '../../lib/attendance/resolveRecordShift';
import { useAttendanceDailyMap } from '../../lib/attendance/useAttendanceDailyMap';
import { PROCESS_FILTER_ALL, SHIFT_STAGES, defectLabel, docLabel, fivesLabel } from '../../lib/constants';
import {
  eachDateInRange,
  getRecentDaysRange,
  isDateRangeValid,
  isWeekend,
} from '../../lib/dateRange';
import PageHeader from '../../components/PageHeader';
import ListTruncationNotice from '../../components/ListTruncationNotice';
import FilterToolbar from '../../components/FilterToolbar';
import DateRangePicker from '../../components/DateRangePicker';
import SignedImage from '../../components/SignedImage';
import StatCard from '../../components/StatCard';

const daybookEnabled = process.env.NEXT_PUBLIC_COMPANY_CODE === 'dkmetal';
const DayDetail = lazy(()=>import('../daybook/Detail'));

function DailyRecords({ name, displayName, range }) {
  const [date,setDate] = useState(range.end);
  const [selected,setSelected] = useState(null);
  const params = new URLSearchParams({ view:'logistics', date:range.end, name });
  const fits = Date.parse(range.end)-Date.parse(range.start)<31*86400000;
  if (fits) params.set('start',range.start);
  return <>
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4">
      <div>
        <h2 className="font-bold">시간순 기록</h2>
        <p className="mt-1 text-xs text-muted">생산·검사·비가동과 물류 이동을 함께 확인합니다.</p>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {name && <>
          <input aria-label="시간순 기록 날짜" type="date" value={date} min={range.start} max={range.end}
            onChange={event=>setDate(event.target.value)} className={inputClass+' min-h-10 min-w-0 max-w-full'}/>
          <button type="button" disabled={!date || date<range.start || date>range.end}
            className="min-h-10 rounded-xl bg-accent px-4 text-sm font-semibold text-white disabled:opacity-50"
            onClick={()=>setSelected({name,displayName,date})}>하루 기록 보기</button>
        </>}
        <Link href={'/daybook?'+params} className="inline-flex min-h-10 items-center rounded-xl border border-border px-3 text-sm font-semibold text-accent hover:bg-accentSoft">
          {name?'':'전원 '}{fits?'':'종료일 '}물류 이동 조회
        </Link>
      </div>
    </section>
    {selected && <Suspense fallback={<p role="status" className="text-sm text-muted">하루 기록을 불러오고 있습니다…</p>}>
      <DayDetail selected={selected} onClose={()=>setSelected(null)} onSaved={()=>{}}/>
    </Suspense>}
  </>;
}

const selectClass =
  'bg-surface border border-border text-sm text-text px-4 py-2 rounded-xl focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20';

const inputClass =
  'rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none';

const TYPE_TAG_CLASS = {
  frequent: 'bg-accentSoft text-accent',
  defect: 'bg-dangerSoft text-danger',
  fives: 'bg-goodSoft text-good',
  document: 'bg-warnSoft text-warn',
};

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatMd(isoDate) {
  if (!isoDate) return '';
  const [, m, d] = isoDate.split('-');
  return `${Number(m)}/${Number(d)}`;
}

function formatDateTimeSeconds(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const { year, month, day } = getKstDateParts(d);
  return `${year}-${pad(month + 1)}-${pad(day)} ${pad(getKstHours(d))}:${pad(getKstMinutes(d))}:${pad(getKstSeconds(d))}`;
}

function weekdayLabel(isoDate) {
  const d = new Date(`${isoDate}T00:00:00`);
  return d.toLocaleDateString('ko-KR', { weekday: 'short' });
}

function shiftLabel(shift) {
  if (shift === 'night') return '야간';
  if (shift === 'unknown') return '미정';
  return '주간';
}

function shiftSourceLabel(source) {
  if (source === 'attendance') return '근태';
  return source === 'manual' ? '수동지정' : '자동판단';
}

function pct(done, expected) {
  if (!expected) return null;
  return Math.round((done / expected) * 100);
}

function workDateReason(createdAt, workDate) {
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return '';
  const md = formatMd(workDate);
  if (getWorkDateForRecord(createdAt) !== workDate) return `근태를 반영해 ${md} 근무일에 귀속됨`;
  const hh = pad(getKstHours(d));
  const mm = pad(getKstMinutes(d));
  const ss = pad(getKstSeconds(d));
  if (getKstHours(d) < 8) {
    return `KST 08:00 기준 근무일 ${md}에 귀속됨 (${hh}:${mm}:${ss}는 08:00 이전이므로 전날)`;
  }
  return `KST 08:00 기준 근무일 ${md}에 귀속됨`;
}

function collectActiveWorkerNames(defects, goods, fives, docs, workerDirectory) {
  const names = new Set(collectAllWorkerNames(defects, goods, fives, workerDirectory));
  for (const row of docs || []) {
    if (row.worker_name) names.add(row.worker_name);
  }
  const removed = getRemovedWorkerNames(workerDirectory);
  return [...names]
    .filter((name) => !removed.has(name))
    .sort((a, b) => a.localeCompare(b, 'ko'));
}

function resolveNameFromQuery(raw, names, displayMap) {
  if (!raw) return '';
  if (names.includes(raw)) return raw;
  const byDisplay = names.find((name) => (displayMap.get(name) || name) === raw);
  return byDisplay || raw;
}

function extraLabel(item) {
  if (item.kind === 'frequent') return item.record.product_name || '양품';
  if (item.kind === 'defect') return defectLabel(item.record);
  if (item.kind === 'fives') return fivesLabel(item.record);
  if (item.kind === 'document') return docLabel(item.record);
  return '';
}

function TypeTag({ kind, label }) {
  return (
    <span
      className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${TYPE_TAG_CLASS[kind] || 'bg-surface2 text-muted'}`}
    >
      {label}
    </span>
  );
}

function WorkerPicker({ names, displayMap, value, onChange }) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = !q
      ? names
      : names.filter((name) => {
          const display = (displayMap.get(name) || name).toLowerCase();
          return name.toLowerCase().includes(q) || display.includes(q);
        });
    if (value && !matched.includes(value)) return [value, ...matched];
    return matched;
  }, [names, displayMap, query, value]);

  return (
    <div className="flex min-w-[240px] flex-col gap-1.5">
      <label className="text-xs text-muted">작업자 검색/선택</label>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="이름·별칭 검색"
        className={inputClass}
      />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={selectClass}
      >
        <option value="">작업자 선택</option>
        {filtered.map((name) => {
          const display = displayMap.get(name) || name;
          return (
            <option key={name} value={name}>
              {display === name ? name : `${display} (${name})`}
            </option>
          );
        })}
      </select>
    </div>
  );
}

function TimelineThumb({ item }) {
  if (!item.record.image_url) {
    return (
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-surface2 text-[10px] text-muted">
        없음
      </div>
    );
  }

  return (
    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-surface2">
      <SignedImage
        url={item.record.image_url}
        alt={item.typeLabel}
        bucket={item.kind === 'defect' ? 'defect-images' : undefined}
        sizes="56px"
      />
    </div>
  );
}

function WorkerDetailContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { loading, error, truncated, defects, goods, fives, docs, workerDirectory } = useReports();
  const [dateRange, setDateRange] = useState(() => getRecentDaysRange(7));
  const [selectedName, setSelectedName] = useState(() => searchParams.get('name') || '');
  const attendanceByWorker = useAttendanceDailyMap(dateRange.start, dateRange.end, {
    enabled: !loading && !!selectedName && isDateRangeValid(dateRange),
    workerName: selectedName,
    inspection: true,
  });

  const displayMap = useMemo(
    () => buildWorkerDisplayNameMap(workerDirectory),
    [workerDirectory]
  );

  const workerNames = useMemo(
    () => collectActiveWorkerNames(defects, goods, fives, docs, workerDirectory),
    [defects, goods, fives, docs, workerDirectory]
  );

  useEffect(() => {
    const raw = searchParams.get('name') || '';
    setSelectedName(resolveNameFromQuery(raw, workerNames, displayMap));
  }, [searchParams, workerNames, displayMap]);

  function handleSelectWorker(name) {
    setSelectedName(name);
    if (name) notifyAction('작업자 상세 기록을 조회했습니다.');
    const params = new URLSearchParams(searchParams.toString());
    if (name) params.set('name', name);
    else params.delete('name');
    const qs = params.toString();
    router.replace(qs ? `/worker-detail?${qs}` : '/worker-detail');
  }

  const directoryRow = useMemo(
    () => (workerDirectory || []).find((row) => row.worker_name === selectedName) || null,
    [workerDirectory, selectedName]
  );

  const workerRecords = useMemo(() => {
    if (!selectedName) {
      return { defects: [], goods: [], fives: [], docs: [], all: [] };
    }
    const workerDefects = (defects || []).filter((r) => r.worker_name === selectedName);
    const workerGoods = (goods || []).filter((r) => r.worker_name === selectedName);
    const workerFives = (fives || []).filter((r) => r.worker_name === selectedName);
    const workerDocs = (docs || []).filter((r) => r.worker_name === selectedName);
    return {
      defects: workerDefects,
      goods: workerGoods,
      fives: workerFives,
      docs: workerDocs,
      all: [...workerDefects, ...workerGoods, ...workerFives, ...workerDocs],
    };
  }, [selectedName, defects, goods, fives, docs]);

  const inspectionDays = useMemo(() => {
    const photos = [
      ...workerRecords.goods.map(r => ({ ...r, recordType: 'good' })),
      ...workerRecords.defects.map(r => ({ ...r, recordType: 'defect' })),
    ];
    const groups = groupWorkerRecordsByDate(photos, selectedName, attendanceByWorker.get(selectedName));
    return new Map(groups.map(group => [group.date, group.records]));
  }, [workerRecords, selectedName, attendanceByWorker]);

  const timeline = useMemo(() => {
    if (!selectedName || !isDateRangeValid(dateRange)) return [];

    const items = [];
    const pushItem = (record, kind, typeLabel, photoDate) => {
      const createdAt = photoDate ? inspectionTime(record) : record.created_at;
      if (!createdAt) return;
      let workDate = photoDate || getWorkDateForRecord(createdAt);
      if (kind === 'document') {
        const resolved = resolveRecordShift({
          workerName: record.worker_name,
          timestamp: record.created_at,
          attendanceRows: attendanceByWorker.get(record.worker_name),
          defaultShift: getManualWorkerShift(workerDirectory, record.worker_name),
        });
        if (resolved.source === 'attendance' && resolved.workDate) {
          workDate = resolved.workDate;
        }
      }
      if (workDate < dateRange.start || workDate > dateRange.end) return;
      items.push({
        id: `${kind}-${record.id}`,
        kind,
        typeLabel,
        record,
        workDate,
        createdAt,
      });
    };

    for (const [day, photos] of inspectionDays) {
      if (day < dateRange.start || day > dateRange.end) continue;
      for (const record of photos) {
        const { stage } = tagInspectionStage(record, workerDirectory, photos, attendanceByWorker.get(selectedName));
        const shortStage = SHIFT_STAGES.includes(stage) ? stage.replace('품', '') : '';
        if (record.recordType === 'good') {
          pushItem(record, 'frequent', `자주검사-${shortStage || stage}`, day);
        } else {
          pushItem(record, 'defect', shortStage ? `불량기록-${shortStage}` : '불량기록', day);
        }
      }
    }
    for (const record of workerRecords.fives) {
      pushItem(record, 'fives', '3정5S');
    }
    for (const record of workerRecords.docs) {
      pushItem(record, 'document', '문서스캔');
    }

    const shiftCache = new Map();
    for (const item of items) {
      if (!shiftCache.has(item.workDate)) {
        shiftCache.set(
          item.workDate,
          resolveWorkerShiftInfo(
            selectedName,
            workerDirectory,
            inspectionDays.get(item.workDate) || workerRecords.all,
            new Date(`${item.workDate}T12:00:00+09:00`),
            attendanceByWorker.get(selectedName)
          )
        );
      }
      item.shiftInfo = shiftCache.get(item.workDate);
      item.reason = workDateReason(item.createdAt, item.workDate);
      item.extra = extraLabel(item);
    }

    items.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    return items;
  }, [selectedName, dateRange, workerRecords, workerDirectory, attendanceByWorker, inspectionDays]);

  const groupedTimeline = useMemo(() => {
    const groups = [];
    const byDate = new Map();
    for (const item of timeline) {
      if (!byDate.has(item.workDate)) {
        const group = { workDate: item.workDate, shiftInfo: item.shiftInfo, items: [] };
        byDate.set(item.workDate, group);
        groups.push(group);
      }
      byDate.get(item.workDate).items.push(item);
    }
    return groups.sort((a, b) => b.workDate.localeCompare(a.workDate));
  }, [timeline]);

  const summary = useMemo(() => {
    if (!selectedName || !isDateRangeValid(dateRange)) return null;

    const weekdayDates = eachDateInRange(dateRange).filter(
      (dateStr) => !isWeekend(new Date(`${dateStr}T12:00:00+09:00`))
    );

    const handlesFrequent = directoryRow?.handles_frequent_check ?? true;
    const handlesFives = directoryRow?.handles_fives ?? true;
    const handlesDocuments = isDocumentDutyEnabled(directoryRow);

    let frequentDone = 0;
    const frequentExpected = handlesFrequent ? weekdayDates.length * SHIFT_STAGES.length : 0;
    let fivesDone = 0;
    const fivesExpected = handlesFives ? weekdayDates.length : 0;
    let docsDone = 0;
    const docsExpected = handlesDocuments ? weekdayDates.length : 0;

    const shiftCounts = { day: 0, night: 0, unknown: 0 };
    const workDates = weekdayDates.map(day => new Date(`${day}T12:00:00+09:00`));
    const byDay = handlesFrequent ? buildFrequentInspectionComplianceForDates(
      workerRecords.defects,
      workerRecords.goods,
      workerRecords.fives,
      workDates,
      new Set(),
      workerDirectory,
      PROCESS_FILTER_ALL,
      attendanceByWorker
    ) : [];

    for (const [index, workDate] of workDates.entries()) {
      if (handlesFrequent) {
        const row = byDay[index].find(r => r.worker_name === selectedName);
        if (row && !row.noData) {
          for (const stage of SHIFT_STAGES) {
            if (row[stage]?.done === true) frequentDone += 1;
          }
        }
      }

      if (handlesFives && recordsForWorkerInWorkRange(fives, selectedName, workDate).length > 0) {
        fivesDone += 1;
      }
      if (handlesDocuments && recordsForWorkerInWorkRange(docs, selectedName, workDate).length > 0) {
        docsDone += 1;
      }
    }

    for (const { shiftInfo } of groupedTimeline) {
      shiftCounts[shiftInfo.shift] += 1;
    }

    const manualShift = getManualWorkerShift(workerDirectory, selectedName);
    const clockPattern = getWorkerClockPattern(
      fives,
      selectedName,
      new Date(`${dateRange.end}T00:00:00`),
      30,
      workerDirectory
    );

    const typeCounts = { frequent: 0, defect: 0, fives: 0, document: 0 };
    for (const item of timeline) typeCounts[item.kind] += 1;

    return {
      weekdayCount: weekdayDates.length,
      handlesFrequent,
      handlesFives,
      handlesDocuments,
      frequentDone,
      frequentExpected,
      fivesDone,
      fivesExpected,
      docsDone,
      docsExpected,
      shiftCounts,
      activityDayCount: groupedTimeline.length,
      manualShift,
      clockPattern,
      typeCounts,
    };
  }, [
    selectedName,
    dateRange,
    directoryRow,
    attendanceByWorker,
    groupedTimeline,
    fives,
    docs,
    workerDirectory,
    workerRecords,
    timeline,
  ]);

  if (loading) return <div className="p-8 text-sm text-muted">데이터 불러오는 중...</div>;
  if (error) return <div className="p-8 text-sm text-danger">오류: {error}</div>;

  const displayName = selectedName ? getDisplayName(selectedName, workerDirectory) : '';
  const clock = summary?.clockPattern;

  return (
    <div>
      <PageHeader
        eyebrow="SETTINGS"
        title="작업자 상세 조회"
        description="근무일 귀속·근무조 판정·출퇴근 기준시각을 기록 단위로 확인합니다. 집계 화면의 이상값을 추적할 때 사용하세요."
      />

      <div className="space-y-5 p-4 md:p-8">
        {truncated ? <ListTruncationNotice show /> : null}
        <FilterToolbar
          primary={
            <div className="flex flex-col gap-3 md:flex-row md:items-start">
              <WorkerPicker
                names={workerNames}
                displayMap={displayMap}
                value={selectedName}
                onChange={handleSelectWorker}
              />
              <div>
                <div className="mb-1.5 text-xs text-muted">기간 (근무일 기준)</div>
                <DateRangePicker value={dateRange} onChange={setDateRange} />
              </div>
            </div>
          }
        />

        {daybookEnabled && isDateRangeValid(dateRange) &&
          <DailyRecords key={dateRange.start+dateRange.end+selectedName} name={selectedName} displayName={displayName} range={dateRange}/>}
        {!selectedName ? (
          <div className="rounded-xl border border-border bg-surface px-4 py-12 text-center text-sm text-muted">
            작업자를 선택하면 해당 기간의 활동 타임라인이 표시됩니다.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-lg font-semibold text-text">{displayName}</h2>
              {displayName !== selectedName ? (
                <span className="text-xs text-muted">원본 {selectedName}</span>
              ) : null}
              <span className="text-xs text-muted">
                {dateRange.start} ~ {dateRange.end} · 기록 {timeline.length}건 · 활동 근무일{' '}
                {summary?.activityDayCount ?? 0}일
              </span>
            </div>

            {summary ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard
                  label="기본 근무조"
                  value={
                    summary.manualShift
                      ? `수동 ${shiftLabel(summary.manualShift)}`
                      : '일자별 판정'
                  }
                  sub={`활동 근무일 기준 주간 ${summary.shiftCounts.day} · 야간 ${summary.shiftCounts.night} · 미정 ${summary.shiftCounts.unknown}`}
                  tone={summary.manualShift ? 'accent' : 'default'}
                />
                <StatCard
                  label="출퇴근 패턴"
                  value={
                    !clock || clock.noData
                      ? '데이터없음'
                      : `${formatClockMinutesAsHm(clock.clockInMinutes)} / ${clock.shift === 'night' ? '익일 ' : ''}${formatClockMinutesAsHm(clock.clockOutMinutes)}`
                  }
                  sub={
                    !clock || clock.noData
                      ? '근무조가 미정이면 개인 기준시각을 학습하지 않습니다'
                      : `${shiftLabel(clock.shift)} · ${clock.isPersonalized ? '개인화' : '기본값'} · 3정5S 표본 ${clock.sampleSize}일 (종료일 기준 30일)`
                  }
                  tone={clock?.isPersonalized ? 'good' : 'muted'}
                />
                <StatCard
                  label="자주검사 완료율"
                  value={
                    summary.handlesFrequent
                      ? `${pct(summary.frequentDone, summary.frequentExpected) ?? 0}%`
                      : '해당없음'
                  }
                  sub={
                    summary.handlesFrequent
                      ? `평일 ${summary.weekdayCount}일 × 초·중·종 ${summary.frequentDone}/${summary.frequentExpected}`
                      : '자주검사 비담당'
                  }
                  tone={
                    !summary.handlesFrequent
                      ? 'muted'
                      : (pct(summary.frequentDone, summary.frequentExpected) ?? 0) >= 80
                        ? 'good'
                        : 'warn'
                  }
                />
                <StatCard
                  label="3정5S / 문서스캔"
                  value={
                    `${summary.handlesFives ? `${pct(summary.fivesDone, summary.fivesExpected) ?? 0}%` : '—'} / ${
                      summary.handlesDocuments ? `${pct(summary.docsDone, summary.docsExpected) ?? 0}%` : '—'
                    }`
                  }
                  sub={`3정5S ${summary.handlesFives ? `${summary.fivesDone}/${summary.fivesExpected}` : '비담당'} · 문서 ${summary.handlesDocuments ? `${summary.docsDone}/${summary.docsExpected}` : '비담당'} · 기록 자주${summary.typeCounts.frequent} 불량${summary.typeCounts.defect} 5S${summary.typeCounts.fives} 문서${summary.typeCounts.document}`}
                />
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2 text-xs text-muted">
              <span className={`rounded-full px-2 py-0.5 ${TYPE_TAG_CLASS.frequent}`}>자주검사</span>
              <span className={`rounded-full px-2 py-0.5 ${TYPE_TAG_CLASS.defect}`}>불량기록</span>
              <span className={`rounded-full px-2 py-0.5 ${TYPE_TAG_CLASS.fives}`}>3정5S</span>
              <span className={`rounded-full px-2 py-0.5 ${TYPE_TAG_CLASS.document}`}>문서스캔</span>
              <span>근무일 그룹은 최신일 위, 그룹 안은 시간순(오래된 기록부터)입니다.</span>
            </div>

            {groupedTimeline.length === 0 ? (
              <div className="rounded-xl border border-border bg-surface px-4 py-12 text-center text-sm text-muted">
                {daybookEnabled?'선택한 근무일에 사진·문서 기록이 없습니다.':'선택한 근무일에 기록이 없습니다.'}
              </div>
            ) : (
              <div className="space-y-4">
                {groupedTimeline.map((group) => (
                  <section key={group.workDate} className="overflow-hidden rounded-xl border border-border bg-surface">
                    <header className="flex flex-wrap items-center gap-2 border-b border-border bg-surface2 px-3 py-2">
                      <span className="text-sm font-semibold text-text">
                        {formatMd(group.workDate)} ({weekdayLabel(group.workDate)}) 근무일
                      </span>
                      <span className="text-xs text-muted">{group.workDate}</span>
                      <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-text">
                        {shiftLabel(group.shiftInfo?.shift)}
                         · {shiftSourceLabel(group.shiftInfo?.shiftSource)}
                      </span>
                      <span className="text-xs text-muted">{group.items.length}건</span>
                    </header>
                    <ul className="divide-y divide-border">
                      {group.items.map((item) => (
                        <li key={item.id} className="flex items-start gap-3 px-3 py-2.5">
                          <TimelineThumb item={item} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <TypeTag kind={item.kind} label={item.typeLabel} />
                              <span className="font-mono text-xs text-text">
                                {formatDateTimeSeconds(item.createdAt)}
                              </span>
                              {item.extra ? (
                                <span className="truncate text-xs text-muted">{item.extra}</span>
                              ) : null}
                            </div>
                            <div className="mt-1 text-xs leading-relaxed text-muted">
                              소속 근무일 {formatMd(item.workDate)} · 그날 근무조 {shiftLabel(item.shiftInfo?.shift)}
                              ({shiftSourceLabel(item.shiftInfo?.shiftSource)})
                              <span className="mx-1.5 text-border">·</span>
                              {item.reason}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function WorkerDetailPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted">데이터 불러오는 중...</div>}>
      <WorkerDetailContent />
    </Suspense>
  );
}
