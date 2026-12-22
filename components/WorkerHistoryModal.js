'use client';

import { notifyAction } from '../lib/actionFeedback';

import { useMemo, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { defectLabel } from '../lib/constants';
import { useAttendanceDailyMap } from '../lib/attendance/useAttendanceDailyMap';
import { formatISODate } from '../lib/dateRange';
import { getDisplayName, groupWorkerRecordsByDate, inspectionTime, tagInspectionStage } from '../lib/analytics';
import {
  buildImageDownloadFilename,
  downloadRecordImage,
} from '../lib/downloadImages';
import DefectMarkerOverlay from './DefectMarkerOverlay';
import ModalShell from './ModalShell';
import SignedImage from './SignedImage';
import ImageZoom from './ImageZoom';
import InspectionBadges from './InspectionBadges';
import PhotoItemEditor from './PhotoItemEditor';

function formatDateListLabel(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  const monthDay = d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
  return `${monthDay} 근무일`;
}

function enrichRecord(record, workerDirectory, allWorkerRecords, attendanceRows) {
  const recordType = record.recordType === 'good' ? 'good' : 'defect';
  const { stage, shift } = tagInspectionStage(
    record,
    workerDirectory,
    allWorkerRecords,
    attendanceRows
  );
  return {
    ...record,
    recordType,
    stage,
    shift,
    listKey: `${recordType}-${record.id}`,
  };
}

export default function WorkerHistoryModal({
  workerName,
  defects,
  goods,
  workerDirectory,
  onItemSaved,
  onClose,
}) {
  const [selectedDate, setSelectedDate] = useState(null);
  const [previewRecord, setPreviewRecord] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(null);

  const workerRecords = useMemo(
    () => [
      ...defects.filter(r => r.worker_name === workerName).map(r => ({ ...r, recordType: 'defect' })),
      ...goods.filter(r => r.worker_name === workerName).map(r => ({ ...r, recordType: 'good' })),
    ],
    [defects, goods, workerName]
  );

  // 전체 이력은 모달을 열 때 선택된 작업자 한 명만 조회한다.
  const range = useMemo(() => {
    let start = '';
    let end = '';
    for (const row of workerRecords) {
      const at = inspectionTime(row);
      if (!at) continue;
      const date = formatISODate(at);
      if (!start || date < start) start = date;
      if (date > end) end = date;
    }
    return { start, end };
  }, [workerRecords]);
  const attendanceByWorker = useAttendanceDailyMap(range.start, range.end, { workerName, inspection: true });
  const attendanceRows = attendanceByWorker.get(workerName);

  const dateGroups = useMemo(
    () => groupWorkerRecordsByDate(workerRecords, workerName, attendanceRows),
    [workerRecords, workerName, attendanceRows]
  );

  const dayRecords = useMemo(() => {
    if (!selectedDate) return [];
    const rows = dateGroups.find(g => g.date === selectedDate)?.records || [];
    return rows.map(r => enrichRecord(r, workerDirectory, rows, attendanceRows));
  }, [dateGroups, selectedDate, workerDirectory, attendanceRows]);

  const previewItem = previewRecord && dayRecords.find(row => row.listKey === previewRecord.listKey);
  const isDefectPreview = previewItem?.recordType === 'defect';

  function handleBack() {
    if (previewRecord) {
      setPreviewRecord(null);
      setDownloadError(null);
      return;
    }
    setSelectedDate(null);
  }

  async function handleDownloadPreview() {
    if (!previewItem?.image_url) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadRecordImage({
        imageUrl: previewItem.image_url,
        filename: buildImageDownloadFilename(
          getDisplayName(workerName, workerDirectory),
          inspectionTime(previewItem)
        ),
        ...(isDefectPreview ? { bucket: 'defect-images' } : {}),
      });
    } catch (err) {
      setDownloadError(err.message || '이미지 다운로드에 실패했습니다.');
    } finally {
      setDownloading(false);
    }
  }

  const showBack = Boolean(selectedDate || previewRecord);
  const displayName = getDisplayName(workerName, workerDirectory);
  const title = `${displayName}님의 자주검사 이력`;

  return (
    <ModalShell
      title={title}
      onClose={onClose}
      ariaLabel={title}
      maxWidthClass="md:max-w-2xl"
      maxHeightClass="md:max-h-[80vh]"
    >
      <div className="flex min-h-0 flex-1 flex-col">
        {showBack ? (
          <div className="shrink-0 border-b border-border px-4 py-2 md:px-5">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex min-h-[40px] items-center gap-1.5 text-sm text-muted transition-colors hover:text-text"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2} />
              {previewRecord ? '사진 목록으로' : '날짜 목록으로'}
            </button>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-5">
          {!selectedDate && !previewRecord ? (
            <ul className="space-y-2">
              {dateGroups.map((group) => (
                <li key={group.date}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDate(group.date);
                      notifyAction('날짜별 검사 이력을 조회했습니다.');
                    }}
                    className="flex w-full items-center justify-between rounded-xl border border-border bg-surface px-4 py-3 text-left text-sm transition-colors hover:bg-surface2"
                  >
                    <span className="font-medium text-text">
                      {formatDateListLabel(group.date)} - {group.count}건
                    </span>
                    <span className="text-xs text-muted">보기</span>
                  </button>
                </li>
              ))}
              {dateGroups.length === 0 ? (
                <li className="py-12 text-center text-xs text-muted">촬영 기록이 없습니다</li>
              ) : null}
            </ul>
          ) : null}

          {selectedDate && !previewRecord ? (
            <>
              <p className="mb-3 text-xs text-muted">
                {formatDateListLabel(selectedDate)} · {dayRecords.length}건
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {dayRecords.map((r) => (
                  <button
                    key={r.listKey}
                    type="button"
                    onClick={() => {
                      setPreviewRecord(r);
                      notifyAction('검사 상세 기록을 조회했습니다.');
                    }}
                    className="group overflow-hidden rounded-xl border border-border bg-surface text-left transition-colors hover:border-accent/40"
                  >
                    <div className="inspection-photo">
                      <InspectionBadges record={r} className="m-1.5 self-start" />
                      {r.image_url ? (
                        <SignedImage
                          url={r.image_url}
                          alt={r.recordType === 'defect' ? defectLabel(r) : '양품'}
                          sizes="(max-width: 768px) 50vw, 200px"
                          bucket={r.recordType === 'defect' ? 'defect-images' : undefined}
                        />
                      ) : (
                        <div className="absolute inset-0 flex items-center justify-center text-[10px] text-muted">
                          이미지 없음
                        </div>
                      )}
                    </div>
                    <div className="p-2 text-[10px] text-muted md:text-xs">
                      <div className="truncate font-semibold text-accent" title={r.item_id || undefined}>
                        품번 {r.item_id || '미등록'}
                      </div>
                      {inspectionTime(r) ? new Date(inspectionTime(r)).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul' }) : ''}
                    </div>
                  </button>
                ))}
                {dayRecords.length === 0 ? (
                  <div className="col-span-full py-8 text-center text-xs text-muted">
                    이 날짜의 기록이 없습니다
                  </div>
                ) : null}
              </div>
            </>
          ) : null}

          {previewItem ? (
            <div className="space-y-3">
              <InspectionBadges record={previewItem} />
              <PhotoItemEditor record={previewItem} onItemSaved={onItemSaved} />
              <div
                className="relative mx-auto w-full overflow-hidden bg-surface2 md:rounded-xl"
                style={{
                  aspectRatio:
                    previewItem.image_width > 0 && previewItem.image_height > 0
                      ? previewItem.image_width / previewItem.image_height
                      : 4 / 3,
                }}
              >
                {previewItem.image_url ? (
                  <ImageZoom
                    url={previewItem.image_url}
                    alt={isDefectPreview ? defectLabel(previewItem) : '양품'}
                    fit="contain"
                    sizes="(max-width: 768px) 100vw, 640px"
                    bucket={isDefectPreview ? 'defect-images' : undefined}
                  >
                    {isDefectPreview ? (
                      <DefectMarkerOverlay
                        markingData={previewItem.marking_data}
                        imageWidth={previewItem.image_width}
                        imageHeight={previewItem.image_height}
                      />
                    ) : null}
                  </ImageZoom>
                ) : (
                  <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">
                    이미지 없음
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted">
                  {inspectionTime(previewItem)
                    ? new Date(inspectionTime(previewItem)).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })
                    : ''}
                </p>
                {previewItem.image_url ? (
                  <button
                    type="button"
                    onClick={handleDownloadPreview}
                    disabled={downloading}
                    className="min-h-[44px] rounded-xl border border-border px-3 py-2 text-sm text-muted transition-colors hover:bg-surface2 hover:text-text disabled:opacity-50 md:min-h-0"
                  >
                    {downloading ? '다운로드 중...' : '이미지 다운로드'}
                  </button>
                ) : null}
              </div>
              {downloadError ? (
                <div className="rounded-xl bg-dangerSoft px-3 py-2 text-xs text-danger">
                  {downloadError}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </ModalShell>
  );
}
