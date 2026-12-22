'use client';

import { useState } from 'react';
import Link from 'next/link';
import { defectLabel } from '../lib/constants';
import { getDisplayName, inspectionTime } from '../lib/analytics';
import {
  buildImageDownloadFilename,
  downloadRecordImage,
} from '../lib/downloadImages';
import DefectMarkerOverlay from './DefectMarkerOverlay';
import ModalShell from './ModalShell';
import ImageZoom from './ImageZoom';
import InspectionBadges from './InspectionBadges';
import PhotoItemEditor from './PhotoItemEditor';

export default function InspectionHistoryDetailModal({ record, workerDirectory, onClose, onItemSaved }) {
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(null);

  if (!record) return null;

  const isDefect = record.recordType === 'defect';
  const title = isDefect ? defectLabel(record) : '양품 기록';
  const aspectRatio =
    record.image_width > 0 && record.image_height > 0
      ? record.image_width / record.image_height
      : 4 / 3;

  async function handleDownloadImage() {
    if (!record.image_url) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadRecordImage({
        imageUrl: record.image_url,
        filename: buildImageDownloadFilename(
          record.worker_name
            ? getDisplayName(record.worker_name, workerDirectory)
            : record.worker_name,
          inspectionTime(record)
        ),
        ...(isDefect ? { bucket: 'defect-images' } : {}),
      });
    } catch (err) {
      setDownloadError(err.message || '이미지 다운로드에 실패했습니다.');
    } finally {
      setDownloading(false);
    }
  }

  const footerContent =
    record.image_url || isDefect ? (
      <div className="flex flex-wrap justify-end gap-2">
        {record.image_url ? (
          <button
            type="button"
            onClick={handleDownloadImage}
            disabled={downloading}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-border px-4 py-2 text-sm text-muted transition-colors hover:bg-surface2 hover:text-text disabled:opacity-50 md:min-h-0"
          >
            {downloading ? '다운로드 중...' : '이미지 다운로드'}
          </button>
        ) : null}
        {isDefect ? (
          <Link
            href="/defects"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 md:min-h-0"
          >
            불량기록에서 수정하기
          </Link>
        ) : null}
      </div>
    ) : null;

  return (
    <ModalShell
      title={title}
      eyebrow="자주검사 이력 상세"
      onClose={onClose}
      ariaLabel="자주검사 이력 상세"
      footer={footerContent}
    >
      <div className="space-y-4 p-4 md:p-5">
        <InspectionBadges record={record} />
        <PhotoItemEditor record={record} onItemSaved={onItemSaved} />

        <div
          className="relative mx-auto w-full overflow-hidden bg-surface2 md:rounded-xl"
          style={{ aspectRatio }}
        >
          {record.image_url ? (
            <ImageZoom
              url={record.image_url}
              alt={title}
              fit="contain"
              sizes="(max-width: 768px) 100vw, 900px"
              bucket={isDefect ? 'defect-images' : undefined}
            >
              {isDefect ? (
                <DefectMarkerOverlay
                  markingData={record.marking_data}
                  imageWidth={record.image_width}
                  imageHeight={record.image_height}
                />
              ) : null}
            </ImageZoom>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">
              이미지 없음
            </div>
          )}
        </div>

        {downloadError ? (
          <div className="rounded-xl bg-dangerSoft px-3 py-2 text-xs text-danger">{downloadError}</div>
        ) : null}

        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <div className="text-xs text-muted">작업자</div>
            <div className="font-medium text-text">
              {record.worker_name
                ? getDisplayName(record.worker_name, workerDirectory)
                : '작업자 미상'}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted">촬영시각</div>
            <div className="font-medium text-text">
              {inspectionTime(record) ? new Date(inspectionTime(record)).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) : '-'}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted">검사 단계</div>
            <div className="font-medium text-text">{record.stage}</div>
          </div>
          <div>
            <div className="text-xs text-muted">근무조</div>
            <div className="font-medium text-text">
              {record.shift === 'day' ? '주간' : record.shift === 'night' ? '야간' : '미정'}
            </div>
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
