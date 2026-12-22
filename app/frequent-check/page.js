'use client';

import { notifyAction } from '../../lib/actionFeedback';

import { Fragment, useMemo, useState } from 'react';
import { useReports } from '../../lib/useReports';
import { filterDefectGallery } from '../../lib/defectFilters';
import {
  buildFrequentInspectionCompliance,
  buildFrequentInspectionComplianceForDates,
  buildWorkerDisplayNameMap,
  complianceStagesForDots,
  countNonCompliantStages,
  getExcludedWorkerNames,
  groupComplianceByShift,
  inspectionTime,
  inspectionWorkDate,
  sortComplianceByShift,
  tagInspectionStage,
} from '../../lib/analytics';
import { DEFAULT_PROCESS_FILTER, SHIFT_STAGES, defectLabel } from '../../lib/constants';
import { sortRows, toggleSortKey } from '../../lib/tableSort';
import {
  exportToExcel,
  formatDateRangeForFilename,
  formatExportDateTime,
  resolveFileName,
} from '../../lib/exportExcel';
import {
  countDaysInRange,
  eachDateInRange,
  formatISODate,
  getRecentDaysRange,
  isDateRangeValid,
  startOfLocalDay as startOfDay,
} from '../../lib/dateRange';
import { loadAttendanceDailyMap, useAttendanceDailyMap } from '../../lib/attendance/useAttendanceDailyMap';
import { useGalleryBatchSelect } from '../../lib/useGalleryBatchSelect';
import {
  buildImageDownloadFilename,
  downloadImagesAsZip,
} from '../../lib/downloadImages';
import PageHeader from '../../components/PageHeader';
import ListTruncationNotice from '../../components/ListTruncationNotice';
import PageTableShell from '../../components/PageTableShell';
import SortableTh from '../../components/SortableTh';
import FilterToolbar from '../../components/FilterToolbar';
import DateRangePicker from '../../components/DateRangePicker';
import TrafficLightDots from '../../components/TrafficLightDots';
import MobileSortSelect, { parseSortValue } from '../../components/MobileSortSelect';
import MobileListCard, { MobileCardField } from '../../components/MobileListCard';
import WorkerHistoryModal from '../../components/WorkerHistoryModal';
import ProcessFilterSelect from '../../components/ProcessFilterSelect';
import SignedImage from '../../components/SignedImage';
import GalleryFloatingBar from '../../components/GalleryFloatingBar';
import InspectionHistoryDetailModal from '../../components/InspectionHistoryDetailModal';
import InspectionBadges from '../../components/InspectionBadges';

const exportBtnClass =
  'rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 shrink-0';

const actionBtnClass =
  'min-h-[44px] rounded-xl border border-border px-3 py-2 text-sm text-muted transition-colors hover:bg-surface2 hover:text-text disabled:opacity-50 md:min-h-0';

const desktopSortClass =
  'hidden min-h-[44px] shrink-0 rounded-xl border border-border bg-surface px-3 text-sm text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 md:block md:min-h-0';

const selectClass =
  'min-h-[44px] rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 md:min-h-0';

const MAX_EXPORT_DAYS = 90;

const FREQUENT_SORT_OPTIONS = [
  { value: 'nonCompliant:desc', label: '미준수 단계 많은순' },
  { value: 'worker_name:asc', label: '작업자명순' },
  { value: 'overall:asc', label: '종합판정 (정상 우선)' },
  { value: 'shift:asc', label: '시프트순' },
];

const GALLERY_SORT_OPTIONS = [
  { value: 'created_at:desc', label: '최신순' },
  { value: 'created_at:asc', label: '오래된순' },
  { value: 'worker_name:asc', label: '작업자명순' },
];

const dayNavBtnClass =
  'min-h-[44px] rounded-xl border border-border px-3 py-2 text-sm text-muted transition-colors hover:bg-surface2 hover:text-text md:min-h-0';

function complianceToExportRows(dateStr, rows, displayMap) {
  return rows.map((row) => {
    const exportRow = {
      날짜: dateStr,
      작업자: displayMap.get(row.worker_name) || row.worker_name,
      시프트: shiftLabel(row.shift),
    };
    for (const stage of SHIFT_STAGES) {
      exportRow[`${stage} 상태`] = stageStatusText(row[stage]);
      exportRow[`${stage} 시각`] = row[stage].at ? formatExportDateTime(row[stage].at) : '';
    }
    exportRow['종합판정'] = overallStatusText(row);
    return exportRow;
  });
}

function shiftLabel(shift) {
  if (shift === 'night') return '야간';
  if (shift === 'unknown') return '미정';
  return '주간';
}

function stageStatusText(stageResult) {
  if (stageResult.skipped) return '데이터없음';
  if (stageResult.done) return '완료';
  return '미실시';
}

function overallStatusText(row) {
  if (row.noData) return '데이터없음';
  if (row.allOk) return '정상';
  return '미준수';
}

function formatWorkDate(date) {
  return date.toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });
}

function ShiftBadge({ shift, shiftSource }) {
  if (shift === 'unknown') {
    return (
      <span className="inline-block rounded-full bg-warnSoft px-2.5 py-0.5 text-xs font-medium text-warn">
        미정
      </span>
    );
  }

  const isDay = shift === 'day';
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${
          isDay ? 'bg-accentSoft text-accent' : 'bg-surface2 text-text'
        }`}
      >
        {isDay ? '주간' : '야간'}
      </span>
      {shiftSource === 'attendance' ? <span className="text-xs text-muted">근태</span> : null}
      {shiftSource === 'manual' ? (
        <span className="text-xs text-muted" title="작업자 관리에서 고정 설정됨">
          🔒
        </span>
      ) : null}
    </span>
  );
}

function OverallBadge({ row }) {
  if (row.noData) {
    return (
      <span className="inline-block rounded-full bg-surface2 px-2.5 py-0.5 text-xs font-medium text-muted">
        데이터 없음
      </span>
    );
  }
  return (
    <span
      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${
        row.allOk ? 'bg-goodSoft text-good' : 'bg-dangerSoft text-danger'
      }`}
    >
      {row.allOk ? '정상' : '미준수'}
    </span>
  );
}

function getComplianceSortValue(row, key) {
  switch (key) {
    case 'worker_name':
      return row.worker_name;
    case 'shift':
      if (row.shift === 'day') return 0;
      if (row.shift === 'night') return 1;
      return 2;
    case 'nonCompliant':
      return countNonCompliantStages(row);
    case 'overall':
      if (row.noData) return 2;
      return row.allOk ? 0 : 1;
    default:
      return row.worker_name;
  }
}

function getGallerySortValue(record, key) {
  switch (key) {
    case 'worker_name':
      return record.worker_name || '';
    case 'created_at':
      return Date.parse(inspectionTime(record)) || 0;
    default:
      return Date.parse(inspectionTime(record)) || 0;
  }
}

/**
 * 자주검사 사진 = good_reports ∪ defect_reports
 * (현황 판정·WorkerHistoryModal과 동일 소스. 별도 테이블 없음)
 */
function buildInspectionPhotoRows(defects, goods) {
  return [
    ...(defects || []).map((r) => ({
      ...r,
      recordType: 'defect',
      listKey: `defect-${r.id}`,
    })),
    ...(goods || []).map((r) => ({
      ...r,
      recordType: 'good',
      listKey: `good-${r.id}`,
    })),
  ];
}

export default function FrequentCheckPage() {
  const { loading, error, truncated, defects, goods, fives, workerDirectory, onItemSaved } = useReports({ syncPhotoItems: true });

  // ——— 현황 ———
  const [date, setDate] = useState(() => startOfDay(new Date()));
  const [processFilter, setProcessFilter] = useState(DEFAULT_PROCESS_FILTER);
  const [exporting, setExporting] = useState(false);
  const [exportDateRange, setExportDateRange] = useState(() => getRecentDaysRange(7));
  const [sortKey, setSortKey] = useState('nonCompliant');
  const [sortDir, setSortDir] = useState('desc');
  const [modalWorker, setModalWorker] = useState(null);

  // ——— 사진 갤러리 ———
  const [galleryDateRange, setGalleryDateRange] = useState(() => getRecentDaysRange(7));
  const [galleryWorker, setGalleryWorker] = useState('all');
  const [productQuery, setProductQuery] = useState('');
  const [gallerySortKey, setGallerySortKey] = useState('created_at');
  const [gallerySortDir, setGallerySortDir] = useState('desc');
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [downloadLoading, setDownloadLoading] = useState(false);
  const { selectedIds, selectedCount, toggle, selectAll, clearAll, isSelected } =
    useGalleryBatchSelect((item) => item.listKey);

  const attendanceDay = formatISODate(date);
  const galleryAttendance = useAttendanceDailyMap(galleryDateRange.start, galleryDateRange.end, {
    enabled: !loading && isDateRangeValid(galleryDateRange), inspection: true,
  });
  const inGallery = isDateRangeValid(galleryDateRange) && galleryDateRange.start <= attendanceDay && attendanceDay <= galleryDateRange.end;
  const dayAttendance = useAttendanceDailyMap(attendanceDay, attendanceDay, {
    enabled: !loading && !inGallery, inspection: true,
  });
  const attendanceByWorker = inGallery ? galleryAttendance : dayAttendance;

  const excludedNames = useMemo(
    () => getExcludedWorkerNames(workerDirectory),
    [workerDirectory]
  );

  const displayMap = useMemo(
    () => buildWorkerDisplayNameMap(workerDirectory),
    [workerDirectory]
  );

  const compliance = useMemo(
    () =>
      buildFrequentInspectionCompliance(
        defects,
        goods,
        fives,
        date,
        excludedNames,
        workerDirectory,
        processFilter,
        attendanceByWorker
      ),
    [defects, goods, fives, date, excludedNames, workerDirectory, processFilter, attendanceByWorker]
  );

  const groupedCompliance = useMemo(() => {
    const groups = groupComplianceByShift(compliance);
    return groups.map((group) => ({
      ...group,
      rows: sortRows(group.rows, sortKey, sortDir, getComplianceSortValue),
    }));
  }, [compliance, sortKey, sortDir]);

  const exportDayCount = countDaysInRange(exportDateRange);
  const exportRangeValid = isDateRangeValid(exportDateRange);
  const exportRangeTooLong = exportRangeValid && exportDayCount > MAX_EXPORT_DAYS;
  const canExport = exportRangeValid && !exportRangeTooLong && !exporting;

  const photoRows = useMemo(
    () => buildInspectionPhotoRows(defects, goods),
    [defects, goods]
  );

  const dateFilteredPhotos = useMemo(
    () => photoRows.filter(row => {
      const at = inspectionTime(row);
      if (!at || !isDateRangeValid(galleryDateRange)) return false;
      const day = formatISODate(at);
      return day >= galleryDateRange.start && day <= galleryDateRange.end;
    }),
    [photoRows, galleryDateRange]
  );

  const galleryWorkers = useMemo(
    () =>
      Array.from(new Set(dateFilteredPhotos.map((r) => r.worker_name).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, 'ko')
      ),
    [dateFilteredPhotos]
  );

  const galleryFiltered = useMemo(() => {
    const filtered = filterDefectGallery(dateFilteredPhotos, { worker: galleryWorker, productQuery });
    // 필터로 가려진 같은 근무일의 다른 사진도 근무조 판단에 포함한다.
    const keyFor = r => `${r.worker_name}|${inspectionWorkDate(r, galleryAttendance.get(r.worker_name))}`;
    const byWorkerDay = new Map(filtered.map(r => [keyFor(r), []]));
    for (const r of photoRows) {
      if (r.worker_name && !r.is_deleted) byWorkerDay.get(keyFor(r))?.push(r);
    }
    const enriched = filtered.map((r) => {
      const { stage, shift } = tagInspectionStage(
        r,
        workerDirectory,
        byWorkerDay.get(keyFor(r)) || [r],
        galleryAttendance.get(r.worker_name)
      );
      return { ...r, stage, shift };
    });
    return sortRows(enriched, gallerySortKey, gallerySortDir, getGallerySortValue);
  }, [
    dateFilteredPhotos,
    galleryWorker,
    productQuery,
    photoRows,
    workerDirectory,
    galleryAttendance,
    gallerySortKey,
    gallerySortDir,
  ]);

  const canExportGallery =
    isDateRangeValid(galleryDateRange) && galleryFiltered.length > 0;
  const currentPhoto = selectedPhoto && (
    galleryFiltered.find(row => row.listKey === selectedPhoto.listKey)
    || photoRows.find(row => row.listKey === selectedPhoto.listKey)
  );

  const selectedGalleryRecords = useMemo(
    () => galleryFiltered.filter((r) => selectedIds.has(r.listKey)),
    [galleryFiltered, selectedIds]
  );

  async function handleExportExcel() {
    if (!canExport) return;
    setExporting(true);
    try {
      const dates = eachDateInRange(exportDateRange);
      const attendance = await loadAttendanceDailyMap(exportDateRange.start, exportDateRange.end, { inspection: true });
      const byDate = buildFrequentInspectionComplianceForDates(
        defects,
        goods,
        fives,
        dates.map(day => new Date(`${day}T12:00:00+09:00`)),
        excludedNames,
        workerDirectory,
        processFilter,
        attendance
      );
      const rows = byDate.flatMap((items, index) =>
        complianceToExportRows(dates[index], sortComplianceByShift(items), displayMap)
      );
      exportToExcel(
        rows,
        `자주검사현황_${formatDateRangeForFilename(exportDateRange.start, exportDateRange.end)}.xlsx`
      );
    } catch {
      notifyAction('근태와 자주검사 현황을 확인하지 못해 엑셀을 만들지 못했습니다.', 'error');
    } finally {
      setExporting(false);
    }
  }

  function handleExportGalleryExcel() {
    const rows = galleryFiltered.map((r) => ({
      촬영일시: formatExportDateTime(inspectionTime(r)),
      작업자: displayMap.get(r.worker_name) || r.worker_name || '',
      구분: r.recordType === 'good' ? '양품' : '불량',
      품번: r.item_id || '',
      불량유형: r.recordType === 'defect' ? defectLabel(r) : '',
      검사단계: r.stage || '',
      시프트: shiftLabel(r.shift),
      파일명: resolveFileName(r),
    }));
    exportToExcel(
      rows,
      `자주검사사진_${formatDateRangeForFilename(galleryDateRange.start, galleryDateRange.end)}.xlsx`
    );
  }

  function handleSort(column) {
    const next = toggleSortKey(sortKey, sortDir, column);
    setSortKey(next.key);
    setSortDir(next.dir);
  }

  function handleMobileSort(combined) {
    const { key, dir } = parseSortValue(combined);
    setSortKey(key);
    setSortDir(dir);
  }

  function handleGallerySort(combined) {
    const { key, dir } = parseSortValue(combined);
    setGallerySortKey(key);
    setGallerySortDir(dir);
  }

  function openPhoto(record) {
    setSelectedPhoto(record);
    notifyAction('검사 상세 기록을 조회했습니다.');
  }

  function openWorkerHistory(name) {
    setModalWorker(name);
    notifyAction('작업자 검사 이력을 조회했습니다.');
  }

  function shiftDay(delta) {
    notifyAction('자주검사 이력을 조회했습니다.');
    setDate((prev) => {
      const next = new Date(prev);
      next.setDate(next.getDate() + delta);
      return startOfDay(next);
    });
  }

  async function handleDownloadSelected() {
    const items = selectedGalleryRecords
      .filter((r) => r.image_url)
      .map((r) => ({
        imageUrl: r.image_url,
        filename: buildImageDownloadFilename(
          r.worker_name ? displayMap.get(r.worker_name) || r.worker_name : r.worker_name,
          inspectionTime(r)
        ),
        ...(r.recordType === 'defect' ? { bucket: 'defect-images' } : {}),
      }));
    if (!items.length) return;
    setDownloadLoading(true);
    try {
      await downloadImagesAsZip(
        items,
        `자주검사_${formatDateRangeForFilename(galleryDateRange.start, galleryDateRange.end)}.zip`
      );
    } catch (err) {
      notifyAction(err.message || '다운로드에 실패했습니다.', 'error');
    } finally {
      setDownloadLoading(false);
    }
  }

  if (loading) return <div className="p-8 text-muted text-sm">기록을 불러오는 중...</div>;
  if (error) return <div className="p-8 text-danger text-sm">오류: {error}</div>;

  const clickableRowClass =
    'cursor-pointer transition-colors hover:bg-surface2/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30';

  return (
    <div>
      <PageHeader
        eyebrow="FREQUENT CHECK"
        title="자주검사"
        description={`초·중·종 준수 현황 · 사진 ${galleryFiltered.length}건`}
      />

      <div className="space-y-6 px-4 pb-8 pt-0 md:px-8">
        {truncated ? <ListTruncationNotice show /> : null}
        {/* 상단: 현황 표 (3정5S의 ClockInOutSection 위치) */}
        <PageTableShell
          variant="flow"
          stickyToolbar={false}
          toolbar={
            <FilterToolbar
              primary={
                <div className="flex w-full items-center gap-2 md:w-auto">
                  <button
                    type="button"
                    onClick={() => shiftDay(-1)}
                    className={`${dayNavBtnClass} flex-1 md:flex-none`}
                    aria-label="이전 날"
                  >
                    ◀ 이전날
                  </button>
                  <span className="min-w-0 flex-1 text-center text-sm font-medium text-text md:min-w-[10rem]">
                    {formatWorkDate(date)}
                  </span>
                  <button
                    type="button"
                    onClick={() => shiftDay(1)}
                    className={`${dayNavBtnClass} flex-1 md:flex-none`}
                    aria-label="다음 날"
                  >
                    다음날 ▶
                  </button>
                </div>
              }
              aside={
                <>
                  <p className="text-xs text-muted md:text-right">
                    근무조는 해당 날짜의 근태와 촬영 기록을 기준으로 판단합니다. 🔒는 작업자 관리에서 지정한 근무조입니다.
                  </p>
                  {exportRangeTooLong ? (
                    <p className="text-xs text-warn md:text-right">
                      현황 엑셀은 최대 {MAX_EXPORT_DAYS}일까지 선택할 수 있습니다. (현재{' '}
                      {exportDayCount}일)
                    </p>
                  ) : null}
                </>
              }
            >
              <ProcessFilterSelect value={processFilter} onChange={setProcessFilter} />
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={!canExport}
                className={exportBtnClass}
              >
                {exporting ? '엑셀 준비 중…' : '현황 엑셀'}
              </button>
              <DateRangePicker value={exportDateRange} onChange={setExportDateRange} />
            </FilterToolbar>
          }
          table={
            <>
              <MobileSortSelect
                value={`${sortKey}:${sortDir}`}
                options={FREQUENT_SORT_OPTIONS}
                onChange={handleMobileSort}
              />
              <div className="md:hidden">
                {groupedCompliance.map((group) => (
                  <Fragment key={group.shift}>
                    <div className="mb-2 mt-1 px-1 text-xs font-medium text-muted">
                      {group.label} ({group.rows.length}명)
                    </div>
                    {group.rows.map((row) => (
                      <MobileListCard
                        key={row.worker_name}
                        header={displayMap.get(row.worker_name) || row.worker_name}
                        badge={<OverallBadge row={row} />}
                        className={clickableRowClass}
                        onClick={() => openWorkerHistory(row.worker_name)}
                      >
                        <MobileCardField label="시프트">
                          <ShiftBadge shift={row.shift} shiftSource={row.shiftSource} />
                        </MobileCardField>
                        <MobileCardField label="자주검사" className="col-span-2">
                          <TrafficLightDots stages={complianceStagesForDots(row)} />
                        </MobileCardField>
                      </MobileListCard>
                    ))}
                  </Fragment>
                ))}
                {compliance.length === 0 ? (
                  <div className="py-12 text-center text-xs text-muted">
                    기록된 작업자가 없습니다
                  </div>
                ) : null}
              </div>
              <table className="hidden w-full text-sm md:table">
                <thead>
                  <tr className="sticky top-0 z-[1] border-b border-border bg-surface2 text-left text-xs font-medium text-muted">
                    <SortableTh
                      column="worker_name"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={handleSort}
                    >
                      작업자
                    </SortableTh>
                    <SortableTh
                      column="shift"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={handleSort}
                    >
                      시프트
                    </SortableTh>
                    <SortableTh
                      column="nonCompliant"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={handleSort}
                    >
                      자주검사
                    </SortableTh>
                    <SortableTh
                      column="overall"
                      sortKey={sortKey}
                      sortDir={sortDir}
                      onSort={handleSort}
                    >
                      종합판정
                    </SortableTh>
                  </tr>
                </thead>
                <tbody>
                  {groupedCompliance.map((group) => (
                    <Fragment key={group.shift}>
                      <tr className="border-b border-border bg-surface2/60">
                        <td colSpan={4} className="px-4 pb-1 pt-4 text-xs font-medium text-muted">
                          {group.label} ({group.rows.length}명)
                        </td>
                      </tr>
                      {group.rows.map((row) => (
                        <tr
                          key={row.worker_name}
                          className={`border-b border-border last:border-0 ${clickableRowClass}`}
                          onClick={() => openWorkerHistory(row.worker_name)}
                        >
                          <td className="px-4 py-3 font-medium text-text">
                            {displayMap.get(row.worker_name) || row.worker_name}
                          </td>
                          <td className="px-4 py-3">
                            <ShiftBadge shift={row.shift} shiftSource={row.shiftSource} />
                          </td>
                          <td className="px-4 py-3">
                            <TrafficLightDots stages={complianceStagesForDots(row)} />
                          </td>
                          <td className="px-4 py-3">
                            <OverallBadge row={row} />
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                  {compliance.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-12 text-center text-xs text-muted">
                        기록된 작업자가 없습니다
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </>
          }
        />

        {/* 하단: 사진 갤러리 (3정5S와 동일 — pt-2 + flow shell) */}
        <div className="pt-2">
          <PageTableShell
            variant="flow"
            stickyToolbar={false}
            toolbar={
              <FilterToolbar
                primary={
                  <DateRangePicker value={galleryDateRange} onChange={setGalleryDateRange} />
                }
              >
                <select
                  className={selectClass}
                  value={galleryWorker}
                  onChange={(e) => setGalleryWorker(e.target.value)}
                  aria-label="작업자 필터"
                >
                  <option value="all">전체 작업자</option>
                  {galleryWorkers.map((name) => (
                    <option key={name} value={name}>
                      {displayMap.get(name) || name}
                    </option>
                  ))}
                </select>
                <input type="search" className={selectClass + ' min-w-0'} aria-label="제품명 또는 품번"
                  placeholder="제품명 또는 품번" value={productQuery} onChange={e => setProductQuery(e.target.value)} />
                <select
                  className={desktopSortClass}
                  value={`${gallerySortKey}:${gallerySortDir}`}
                  onChange={(e) => handleGallerySort(e.target.value)}
                  aria-label="정렬 기준"
                >
                  {GALLERY_SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportGalleryExcel}
                  disabled={!canExportGallery}
                  className={exportBtnClass}
                >
                  엑셀 다운로드
                </button>
                <button
                  type="button"
                  onClick={() => selectAll(galleryFiltered)}
                  disabled={galleryFiltered.length === 0}
                  className={actionBtnClass}
                >
                  전체 선택
                </button>
                <button
                  type="button"
                  onClick={clearAll}
                  disabled={selectedCount === 0}
                  className={actionBtnClass}
                >
                  선택 해제
                </button>
              </FilterToolbar>
            }
            table={
              <>
                <MobileSortSelect
                  value={`${gallerySortKey}:${gallerySortDir}`}
                  options={GALLERY_SORT_OPTIONS}
                  onChange={handleGallerySort}
                />
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5">
                  {galleryFiltered.map((r) => {
                    const displayName =
                      (r.worker_name && (displayMap.get(r.worker_name) || r.worker_name)) ||
                      '작업자';
                    return (
                      <div
                        key={r.listKey}
                        className="group overflow-hidden rounded-xl bg-surface shadow-card"
                      >
                        <div
                          className="inspection-photo cursor-pointer"
                          onClick={() => openPhoto(r)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openPhoto(r);
                            }
                          }}
                          aria-label={`${displayName} 자주검사 사진`}
                        >
                          <label
                            className="absolute left-2 top-2 z-30 flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center rounded-lg border border-border bg-surface/90"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected(r.listKey)}
                              onChange={() => toggle(r.listKey)}
                              className="h-3.5 w-3.5 accent-accent"
                              aria-label={`${displayName} 선택`}
                            />
                          </label>
                          {r.image_url ? (
                            <SignedImage
                              url={r.image_url}
                              alt={displayName}
                              {...(r.recordType === 'defect' ? { bucket: 'defect-images' } : {})}
                            />
                          ) : (
                            <div className="absolute inset-0 flex items-center justify-center text-xs text-muted">
                              이미지 없음
                            </div>
                          )}
                          <InspectionBadges record={r} className="mx-2 mb-2 mt-12 self-end" />
                        </div>
                        <div className="p-2.5 text-xs md:text-xs">
                          <div className="font-medium text-text">{displayName}</div>
                          <div className="mt-1 truncate font-semibold text-accent" title={r.item_id || undefined}>
                            품번 {r.item_id || '미등록'}
                          </div>
                          <div className="mt-0.5 text-muted">
                            {inspectionTime(r) ? new Date(inspectionTime(r)).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : ''}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {galleryFiltered.length === 0 ? (
                    <div className="col-span-full py-12 text-center text-xs text-muted">
                      조건에 맞는 기록이 없습니다
                    </div>
                  ) : null}
                </div>
              </>
            }
          />
        </div>
      </div>

      {modalWorker ? (
        <WorkerHistoryModal
          onItemSaved={onItemSaved}
          workerName={modalWorker}
          defects={defects}
          goods={goods}
          workerDirectory={workerDirectory}
          onClose={() => setModalWorker(null)}
        />
      ) : null}

      {currentPhoto ? (
        <InspectionHistoryDetailModal
          key={selectedPhoto.listKey}
          record={{ ...selectedPhoto, ...currentPhoto }}
          onItemSaved={onItemSaved}
          workerDirectory={workerDirectory}
          onClose={() => setSelectedPhoto(null)}
        />
      ) : null}

      {selectedCount > 0 ? (
        <GalleryFloatingBar count={selectedCount}>
          <button
            type="button"
            onClick={handleDownloadSelected}
            disabled={downloadLoading}
            className={actionBtnClass}
          >
            {downloadLoading ? '다운로드 중...' : `선택 ${selectedCount}개 다운로드`}
          </button>
        </GalleryFloatingBar>
      ) : null}
    </div>
  );
}
