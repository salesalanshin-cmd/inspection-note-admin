'use client';

import { notifyAction } from '../lib/actionFeedback';

import { useEffect, useRef, useState } from 'react';
import { photoItemLocked, savePhotoItem } from '../lib/photoItems';
import { DEFECT_CODE_LABELS, defectLabel } from '../lib/constants';
import { getDefectCodeDefinition } from '../lib/defectCodeDefinitions';
import { getDisplayName } from '../lib/analytics';
import { requestClassifyPhoto } from '../lib/classifyClient';
import { cloneMarkingData } from '../lib/markingData';
import {
  buildImageDownloadFilename,
  downloadRecordImage,
} from '../lib/downloadImages';
import { syncDefectNotificationQueue } from '../lib/defectNotificationQueue';
import {
  insertAiCorrectionLog,
  resolveWasAiAccepted,
} from '../lib/aiCorrectionLog';
import { lookupWorkerProcess, resolveProcessHint } from '../lib/processHint';
import AiClassifyStatus from './AiClassifyStatus';
import AiMismatchDialog from './AiMismatchDialog';
import AiSuggestionBanner from './AiSuggestionBanner';
import DefectAiReferences, { DefectAiNotice } from './DefectAiReferences';
import EditableMarkerOverlay from './EditableMarkerOverlay';
import ImageZoom from './ImageZoom';
import ModalShell, { ModalFooterActions } from './ModalShell';

const DEFECT_CODE_ENTRIES = Object.entries(DEFECT_CODE_LABELS);
const DEFAULT_DEFECT_CODE = DEFECT_CODE_ENTRIES[0]?.[0] ?? '';

const inputClass =
  'w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none';

function resolveInitialCode(report) {
  if (report.defect_code && DEFECT_CODE_LABELS[report.defect_code]) {
    return report.defect_code;
  }
  return DEFAULT_DEFECT_CODE;
}

/** AI/외부 응답 코드를 DEFECT_CODE_LABELS 키로 정규화 */
function normalizeDefectCode(raw) {
  if (raw == null || raw === '') return null;
  const trimmed = String(raw).trim();
  if (DEFECT_CODE_LABELS[trimmed]) return trimmed;
  const upper = trimmed.toUpperCase();
  if (DEFECT_CODE_LABELS[upper]) return upper;
  return (
    Object.keys(DEFECT_CODE_LABELS).find((k) => k.toLowerCase() === trimmed.toLowerCase()) ||
    null
  );
}

export default function DefectEditModal({
  report,
  workerDirectory,
  productNameOptions = [],
  onClose,
  onSaved,
  onItemSaved,
}) {
  const [code, setCode] = useState(() => resolveInitialCode(report));
  const [productName, setProductName] = useState(() =>
    report.product_name ? String(report.product_name) : ''
  );
  const savedItemId = String(report.item_id ?? '').trim();
  const itemLocked = photoItemLocked(report);
  const currentItem = useRef(savedItemId);
  const [itemEdit, setItemEdit] = useState(null);
  const itemId = itemEdit?.value ?? savedItemId;
  const staleItem = !!itemEdit && itemEdit.original !== savedItemId;
  const trimmedItemId = itemId.trim();
  const itemIdChanged = trimmedItemId !== savedItemId;
  const saveItemFirst = Boolean(savedItemId) && itemIdChanged;
  const invalidItemId = staleItem || trimmedItemId.length > 80 || /\p{Cc}/u.test(trimmedItemId);
  const [markers, setMarkers] = useState(() => cloneMarkingData(report.marking_data));
  const originalMarkers = useRef(cloneMarkingData(report.marking_data));
  const [saving, setSaving] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState(null);
  const [aiSuggestion, setAiSuggestion] = useState(null);
  const [pendingAi, setPendingAi] = useState(null);
  const [correctionReason, setCorrectionReason] = useState(null);
  const [aiCompletedAt, setAiCompletedAt] = useState(null);
  const imageContainerRef = useRef(null);
  // 저장 시 stale closure 방지용 — 항상 최신 code/markers 참조
  const codeRef = useRef(code);
  const productNameRef = useRef(productName);
  const markersRef = useRef(markers);
  const aiSuggestionRef = useRef(aiSuggestion);
  const correctionReasonRef = useRef(correctionReason);
  const aiCompletedAtRef = useRef(null);
  codeRef.current = code;
  productNameRef.current = productName;
  markersRef.current = markers;
  aiSuggestionRef.current = aiSuggestion;
  correctionReasonRef.current = correctionReason;

  const productDatalistId = `defect-product-names-${report.id}`;

  const aspectRatio =
    report.image_width > 0 && report.image_height > 0
      ? report.image_width / report.image_height
      : 4 / 3;

  function clearAiResult() {
    setPendingAi(null);
    setCorrectionReason(null);
    setAiSuggestion(null);
    setAiCompletedAt(null);
    aiCompletedAtRef.current = null;
  }

  useEffect(() => {
    if (currentItem.current !== savedItemId) {
      currentItem.current = savedItemId;
      clearAiResult();
    }
  }, [savedItemId]);

  function updateMarkers(next) {
    if (classifying || saving) return;
    clearAiResult();
    setMarkers(next);
  }

  async function handleAiClassify() {
    if (invalidItemId || saveItemFirst) return;
    if (!report.image_url) {
      setError('분석할 이미지가 없습니다.');
      return;
    }

    setClassifying(true);
    setError(null);
    clearAiResult();
    try {
      const processHint = resolveProcessHint({
        defectStage: report.defect_stage,
        workerProcess: lookupWorkerProcess(workerDirectory, report.worker_name),
      });
      const result = await requestClassifyPhoto(report.image_url, 'defect', {
        reportId: report.id,
        itemId: trimmedItemId,
        markingData: markersRef.current,
        productName: productNameRef.current,
        processHint,
      });
      if (currentItem.current !== savedItemId) {
        setError('다른 화면에서 품번을 변경했습니다. 최신 품번으로 다시 판정해 주세요.');
        return;
      }
      const normalized = normalizeDefectCode(result.code);
      const completedAt = new Date();
      const suggestion = {
        code: normalized,
        confidence: result.confidence,
        reason: result.reason,
        location: result.location,
        comparison: result.comparison,
        references: result.references,
        needsReview: result.needsReview === true,
        processHint: result.processHint || processHint,
        productName: String(productNameRef.current || '').trim() || undefined,
        similarCorrections: Array.isArray(result.similarCorrections)
          ? result.similarCorrections
          : [],
      };
      setAiSuggestion(suggestion);
      notifyAction('사진 분석을 완료했습니다.');
      aiCompletedAtRef.current = completedAt;
      setAiCompletedAt(completedAt);

      // labels에 없는 코드면 드롭다운에 넣을 수 없음 — 배너만 표시
      if (!normalized) return;

      // 현재 폼 값과 같으면 바로 안내만 (팝업 없음)
      if (normalized === codeRef.current) return;

      // 다르면 덮어쓰지 않고 확인 팝업
      setPendingAi(suggestion);
    } catch (err) {
      notifyAction('사진을 분석하지 못했습니다.', 'error');
      setError(err.message);
    } finally {
      setClassifying(false);
    }
  }

  function applyAiSuggestion() {
    if (!pendingAi?.code) {
      setPendingAi(null);
      return;
    }
    setCode(pendingAi.code);
    setCorrectionReason(null);
    setPendingAi(null);
  }

  function keepExistingValue(reason) {
    setCorrectionReason(reason);
    setPendingAi(null);
  }

  async function handleDownloadImage() {
    if (!report.image_url) {
      setError('다운로드할 이미지가 없습니다.');
      return;
    }

    setDownloading(true);
    setError(null);
    try {
      const w = report.worker_name;
      await downloadRecordImage({
        imageUrl: report.image_url,
        filename: buildImageDownloadFilename(
          w ? getDisplayName(w, workerDirectory) : w,
          report.created_at
        ),
        bucket: 'defect-images',
      });
    } catch (err) {
      setError(err.message || '이미지 다운로드에 실패했습니다.');
    } finally {
      setDownloading(false);
    }
  }

  async function handleSave() {
    setError(null);
    if (invalidItemId) return;

    const nextCode = codeRef.current;
    const nextMarkers = markersRef.current;
    const nextAi = aiSuggestionRef.current;
    const nextProductName = String(productNameRef.current || '').trim() || null;

    if (!nextCode || !DEFECT_CODE_LABELS[nextCode]) {
      setError('유효한 불량 유형을 선택해 주세요.');
      return;
    }

    setSaving(true);
    // Updating just the part must not rewrite the original verdict, marks, or
    // notification queue (including older records with retired defect codes).
    if (report.image_url && itemIdChanged && !nextAi &&
        nextCode === resolveInitialCode(report) && nextProductName === (report.product_name?.trim() || null) &&
        JSON.stringify(nextMarkers) === JSON.stringify(originalMarkers.current)) {
      const row = await savePhotoItem(report, 'defect', trimmedItemId, trimmedItemId ? null : { item_id: null });
      onItemSaved(row);
      notifyAction(!trimmedItemId && row.item_id ? '품명에 연결된 품번을 적용했습니다.' : '사진의 품번을 저장했습니다.');
      onClose();
      return;
    }

    const payload = {
      defect_code: nextCode,
      product_name: nextProductName,
      ...(itemIdChanged ? { item_id: trimmedItemId || null } : {}),
      marking_data: Array.isArray(nextMarkers) ? nextMarkers : [],
      ai_suggested_code: nextAi?.code,
      ai_confidence: nextAi?.confidence,
      ai_reason: nextAi?.reason,
    };
    const data = await savePhotoItem(report, 'defect', trimmedItemId, payload);
    onItemSaved({ ...report, ...data });

    try {
      await syncDefectNotificationQueue({
        defectReportId: report.id,
        workerName: report.worker_name || null,
        markers: nextMarkers,
        reportDefectCode: nextCode,
        reportDefectType: DEFECT_CODE_LABELS[nextCode],
      });
    } catch (queueErr) {
      notifyAction('기록은 저장했지만 알림 대기열 갱신에 실패했습니다.', 'warning');
      setSaving(false);
      setError(
        queueErr.message?.includes('defect_notification_queue') || queueErr.code === '42P01'
          ? `${queueErr.message || '알림 대기열 저장 실패'} — migration 012 적용이 필요합니다.`
          : queueErr.message || '알림 대기열 동기화에 실패했습니다.'
      );
      return;
    }

    // 이번 세션에서 AI 판정을 실행한 경우만 이력에 AI 필드 기록
    const sessionAi = nextAi;
    const wasAiAccepted = resolveWasAiAccepted(!!sessionAi, sessionAi?.code, nextCode);
    const logError = await insertAiCorrectionLog({
      sourceTable: 'defect_reports',
      sourceId: report.id,
      codeSet: 'defect',
      aiSuggestedCode: sessionAi ? sessionAi.code ?? null : null,
      aiConfidence: sessionAi ? sessionAi.confidence ?? null : null,
      aiReason: sessionAi ? sessionAi.reason ?? null : null,
      finalCode: nextCode,
      finalNote: null,
      wasAiAccepted,
      workerName: report.worker_name || null,
      correctionReason: wasAiAccepted === false ? correctionReasonRef.current : null,
      productName: nextProductName,
      itemId: data.item_id,
      aiRunAt: sessionAi ? aiCompletedAtRef.current : null,
    });

    setSaving(false);
    if (logError) {
      notifyAction('불량 기록은 수정했지만 판정 이력을 저장하지 못했습니다.', 'warning');
    } else {
      notifyAction('불량 기록을 수정했습니다.');
    }
    onSaved?.(data);
    onClose?.();
  }

  const footerButtons = (
    <ModalFooterActions
      onCancel={onClose}
      onConfirm={async () => {
        try {
          await handleSave();
        } catch (err) {
          setSaving(false);
          setError(err?.message || '저장 결과를 확인해 주세요.');
          notifyAction('저장 결과를 확인해 주세요.', 'error');
        }
      }}
      cancelLabel="취소"
      confirmLabel={saving ? '저장 중...' : '저장'}
      confirmDisabled={saving || classifying || !!pendingAi || invalidItemId}
    />
  );

  const titleLabel = DEFECT_CODE_LABELS[code] || defectLabel(report);
  const selectedDefinition = getDefectCodeDefinition(code);

  return (
    <ModalShell
      title={titleLabel}
      eyebrow="불량 기록 수정"
      onClose={onClose}
      ariaLabel="불량 기록 수정"
      footer={<div className="md:hidden">{footerButtons}</div>}
    >
      <div className="flex flex-col md:max-h-[calc(92vh-7rem)] md:flex-row md:overflow-hidden">
        <div className="border-b border-border p-4 md:flex-1 md:border-b-0 md:border-r md:p-5 md:overflow-y-auto">
          <div
            ref={imageContainerRef}
            className="relative mx-auto w-full overflow-hidden bg-surface2 md:max-h-[60vh] md:rounded-xl"
            style={{ aspectRatio }}
          >
            {report.image_url ? (
              <ImageZoom
                url={report.image_url}
                alt={titleLabel}
                fit="contain"
                sizes="(max-width: 768px) 100vw, 800px"
                bucket="defect-images"
              >
                <EditableMarkerOverlay
                  markers={markers}
                  imageWidth={report.image_width}
                  imageHeight={report.image_height}
                  containerRef={imageContainerRef}
                  onChange={updateMarkers}
                />
              </ImageZoom>
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">
                이미지 없음
              </div>
            )}
          </div>

          {markers.length > 0 && (
            <div className="mt-3 flex items-center justify-between gap-2">
              <p className="text-xs text-muted">
                마킹을 드래그해 위치를, 모서리 핸들로 크기를 조정할 수 있습니다.
              </p>
              <button
                type="button"
                disabled={classifying || saving}
                onClick={() => updateMarkers(cloneMarkingData(originalMarkers.current))}
                className="shrink-0 rounded-xl border border-border px-3 py-1.5 text-xs text-muted transition-colors hover:bg-surface2 hover:text-text"
              >
                위치 초기화
              </button>
            </div>
          )}

          <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <div>
              <div className="text-xs text-muted">작업자</div>
              <div className="font-medium text-text">
                {report.worker_name
                  ? getDisplayName(report.worker_name, workerDirectory)
                  : '작업자 미상'}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted">마킹 수</div>
              <div className="font-medium text-text">{markers.length}개</div>
            </div>
          </div>
        </div>

        <div className="flex w-full flex-col p-4 md:w-80 md:shrink-0 md:overflow-y-auto md:p-5">
          <div className="flex-1 space-y-4">
            <div>
              <label htmlFor="defect-item-id" className="mb-1.5 block text-xs text-muted">품번{itemLocked && ' · MES 지정'}</label>
              <input
                id="defect-item-id"
                type="text"
                value={itemId}
                onChange={(e) => {
                  if (e.target.value.trim() !== trimmedItemId) clearAiResult();
                  setItemEdit(e.target.value === savedItemId ? null : { original: itemEdit?.original ?? savedItemId, value: e.target.value });
                }}
                maxLength={80}
                disabled={itemLocked || classifying || saving}
                aria-invalid={invalidItemId}
                aria-describedby={invalidItemId || saveItemFirst ? 'defect-item-hint' : undefined}
                placeholder="품번 입력 (선택)"
                autoComplete="off"
                className={inputClass}
              />
              {staleItem ? (
                <p id="defect-item-hint" className="mt-1.5 text-xs text-danger">
                  다른 화면에서 품번을 변경했습니다.{' '}
                  <button type="button" className="underline" onClick={() => { setItemEdit(null); clearAiResult(); }}>
                    {savedItemId || '미등록'} 불러오기
                  </button>
                </p>
              ) : invalidItemId ? (
                <p id="defect-item-hint" className="mt-1.5 text-xs text-danger">
                  품번은 제어 문자 없이 80자 이내로 입력해 주세요.
                </p>
              ) : saveItemFirst ? (
                <p id="defect-item-hint" className="mt-1.5 text-xs text-warn">
                  기존 품번을 변경했습니다. 저장 후 기록을 다시 열어 AI 판정을 실행해 주세요.
                </p>
              ) : !itemLocked && (
                <p className="mt-1.5 text-xs text-muted">같은 사진의 자주검사와 한도견본에도 반영됩니다.</p>
              )}
            </div>

            <div>
              <label htmlFor={productDatalistId} className="mb-1.5 block text-xs text-muted">
                제품명
              </label>
              <input
                id={productDatalistId}
                type="text"
                value={productName}
                onChange={(e) => {
                  if (e.target.value.trim() !== productName.trim()) clearAiResult();
                  setProductName(e.target.value);
                }}
                disabled={classifying || saving}
                list={`${productDatalistId}-list`}
                placeholder="제품명 입력 (선택)"
                autoComplete="off"
                className={inputClass}
              />
              <datalist id={`${productDatalistId}-list`}>
                {productNameOptions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>

            <div className="space-y-2">
              <DefectAiNotice id="defect-ai-notice" />
              <button
                type="button"
                onClick={handleAiClassify}
                aria-describedby="defect-ai-notice"
                disabled={classifying || saving || !report.image_url || invalidItemId || saveItemFirst}
                className="min-h-[44px] w-full rounded-xl border border-accent/30 bg-accentSoft px-4 py-2 text-sm font-medium text-accent transition-opacity hover:opacity-90 disabled:opacity-50 md:min-h-0"
              >
                {classifying ? 'AI 분석 중...' : 'AI 자동판정'}
              </button>
              <AiClassifyStatus classifying={classifying} completedAt={aiCompletedAt} />
            </div>

            <button
              type="button"
              onClick={handleDownloadImage}
              disabled={downloading || saving || !report.image_url}
              className="min-h-[44px] w-full rounded-xl border border-border px-4 py-2 text-sm text-muted transition-colors hover:bg-surface2 hover:text-text disabled:opacity-50 md:min-h-0"
            >
              {downloading ? '다운로드 중...' : '이미지 다운로드'}
            </button>

            {pendingAi ? (
              <AiMismatchDialog
                key={`defect-${pendingAi.code}-${aiCompletedAt?.getTime?.() || 0}`}
                codeSet="defect"
                currentCode={code}
                pendingAi={pendingAi}
                onApply={applyAiSuggestion}
                onKeep={keepExistingValue}
              />
            ) : null}

            {!pendingAi && aiSuggestion ? (
              <AiSuggestionBanner
                code={aiSuggestion.code}
                confidence={aiSuggestion.confidence}
                reason={aiSuggestion.reason}
                codeSet="defect"
                needsReview={aiSuggestion.needsReview}
                productName={productName}
                similarCorrections={aiSuggestion.similarCorrections}
              />
            ) : null}

            <DefectAiReferences result={aiSuggestion} />

            <div>
              <label className="mb-1.5 block text-xs text-muted">불량 유형</label>
              <select value={code} onChange={(e) => setCode(e.target.value)} className={inputClass}>
                {DEFECT_CODE_ENTRIES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {value} - {label}
                  </option>
                ))}
              </select>
              {selectedDefinition?.definition ? (
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                  {selectedDefinition.definition}
                </p>
              ) : null}
            </div>

            {error && (
              <div className="rounded-xl bg-dangerSoft px-3 py-2 text-xs text-danger">{error}</div>
            )}
          </div>

          <div className="mt-6 hidden justify-end gap-2 md:flex">{footerButtons}</div>
        </div>
      </div>
    </ModalShell>
  );
}
