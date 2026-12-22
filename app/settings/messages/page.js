'use client';

import { notifyAction } from '../../../lib/actionFeedback';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, ChevronDown, ChevronUp, Loader2, RefreshCw } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { getCompanyId } from '../../../lib/company';
import {
  buildTodayRealtimePerformance,
  getDisplayName,
  getWorkDateForRecord,
  getWorkRangeBounds,
} from '../../../lib/analytics';
import { getRecentDaysRange, formatISODate, startOfLocalDay as startOfDay } from '../../../lib/dateRange';
import { DEFAULT_PROCESS_FILTER } from '../../../lib/constants';
import { useAttendanceDailyMap } from '../../../lib/attendance/useAttendanceDailyMap';
import { useReports } from '../../../lib/useReports';
import PageHeader from '../../../components/PageHeader';
import ListTruncationNotice from '../../../components/ListTruncationNotice';
import DateRangePicker from '../../../components/DateRangePicker';
import NotifyReviewModal from '../../../components/NotifyReviewModal';
import ProcessFilterSelect from '../../../components/ProcessFilterSelect';
import AttendanceMailRecipients from '../../../components/AttendanceMailRecipients';

const PREVIEW_LIMIT = 4;

const dayNavBtnClass =
  'min-h-[44px] rounded-xl border border-border px-3 py-2 text-sm text-muted transition-colors hover:bg-surface2 hover:text-text disabled:opacity-40 md:min-h-0';

const TEMPLATE_LABELS = {
  frequent_check: '자주검사',
  fives: '3정5S',
  document: '문서스캔',
  combined: '복합',
  daily_summary: '종합',
  correction: '정정',
};

const AUTO_SETTING_DEFS = [
  {
    key: 'frequent_check_auto_send',
    title: '초/중/종 자주검사 자동발송',
    description:
      '시간대가 지났는데 자주검사 미실시인 담당자에게 알림톡을 자동 발송합니다. (15분마다 크론)',
    ready: true,
  },
  {
    key: 'fives_auto_send',
    title: '3정5S 자동발송',
    description:
      '토글은 저장되지만 실제 자동화 로직은 아직 없습니다. 준비 중입니다.',
    ready: false,
  },
  {
    key: 'defect_auto_send',
    title: '불량기록 자동발송',
    description:
      '토글은 저장되지만 실제 자동화 로직은 아직 없습니다. 준비 중입니다.',
    ready: false,
  },
  {
    key: 'document_auto_send',
    title: '문서스캔 자동발송',
    description:
      '토글은 저장되지만 실제 자동화 로직은 아직 없습니다. 준비 중입니다.',
    ready: false,
  },
  {
    key: 'attendance_fives_nudge',
    title: '근태 · 3정5S 미기록 독촉',
    description:
      '매일 오전 10시(KST) 3정5S 기록이 없는 활성 작업자에게 알림톡을 보냅니다. 기본 OFF.',
    ready: true,
  },
];

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function logTimestamp(row) {
  return row.sent_at || row.created_at;
}

/** 미실시 항목 개수 많은 순 → 가나다순 (daily-performance 미준수 정렬과 동일 취지) */
function sortByMissCountThenName(rows) {
  return [...rows].sort((a, b) => {
    const missA = a.issueLabels?.length ?? 0;
    const missB = b.issueLabels?.length ?? 0;
    if (missA !== missB) return missB - missA;
    return a.worker_name.localeCompare(b.worker_name, 'ko');
  });
}

function workDayBounds(now = new Date()) {
  const workDateStr = getWorkDateForRecord(now);
  const { start, end } = getWorkRangeBounds(workDateStr);
  return { start, end, workDateStr };
}

function formatNavDate(date) {
  return date.toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });
}

function formatSectionDateTitle(date) {
  return date.toLocaleDateString('ko-KR', {
    month: 'long',
    day: 'numeric',
  });
}

function ToggleSwitch({ checked, onChange, disabled, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-accent' : 'bg-border'
      }`}
    >
      <span
        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export default function MessagesSettingsPage() {
  const {
    workerDirectory,
    defects,
    goods,
    fives,
    docs,
    loading: reportsLoading,
    error: reportsError,
    truncated: reportsTruncated,
    refetch: refetchReports,
  } = useReports();
  const [logs, setLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [logsError, setLogsError] = useState(null);
  const [dateRange, setDateRange] = useState(() => getRecentDaysRange(7));
  const [statusFilter, setStatusFilter] = useState('all');
  const [workerQuery, setWorkerQuery] = useState('');
  const [settings, setSettings] = useState({});
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [togglingKey, setTogglingKey] = useState(null);
  const [resendingId, setResendingId] = useState(null);
  const [now, setNow] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(() => {
    const work = getWorkDateForRecord(new Date());
    return startOfDay(new Date(`${work}T00:00:00`));
  });
  const [processFilter, setProcessFilter] = useState(DEFAULT_PROCESS_FILTER);
  const [selectedWarning, setSelectedWarning] = useState(() => new Set());
  const [reviewOpen, setReviewOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [okExpanded, setOkExpanded] = useState(false);
  const [warningExpanded, setWarningExpanded] = useState(false);

  const loadLogs = useCallback(async () => {
    setLoadingLogs(true);
    setLogsError(null);
    try {
      const companyId = await getCompanyId();
      const { data, error } = await supabase
        .from('notification_send_log')
        .select('*')
        .eq('company_id', companyId)
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) {
        setLogsError(error.message);
        setLogs([]);
        return false;
      } else {
        setLogs(data || []);
        return true;
      }
    } catch (err) {
      setLogsError(err?.message || '로그를 불러오지 못했습니다.');
      setLogs([]);
      return false;
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    try {
      const companyId = await getCompanyId();
      const { data, error } = await supabase
        .from('automation_settings')
        .select('*')
        .eq('company_id', companyId);
      if (!error && data) {
        const map = {};
        for (const row of data) {
          map[row.key] = row;
        }
        setSettings(map);
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[automation_settings] load', err);
    }
    setSettingsLoading(false);
  }, []);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    setNow(new Date());
    try {
      const outcomes = await Promise.all([loadLogs(), refetchReports()]);
      if (outcomes.every(Boolean)) notifyAction('메시지 현황을 조회했습니다.');
      else notifyAction('메시지 현황을 모두 조회하지 못했습니다.', 'error');
    } catch {
      notifyAction('메시지 현황 조회에 실패했습니다.', 'error');
    } finally {
      setRefreshing(false);
    }
  }, [loadLogs, refetchReports]);

  useEffect(() => {
    loadLogs();
    loadSettings();
  }, [loadLogs, loadSettings]);

  const todayWorkDateStr = useMemo(() => getWorkDateForRecord(now), [now]);
  const selectedWorkDateStr = useMemo(
    () => formatISODate(selectedDate),
    [selectedDate]
  );
  const isSelectedToday = selectedWorkDateStr === todayWorkDateStr;
  const attendanceByWorker = useAttendanceDailyMap(selectedWorkDateStr, selectedWorkDateStr, {
    enabled: !reportsLoading, inspection: true,
  });

  const statusRows = useMemo(
    () =>
      buildTodayRealtimePerformance(
        defects,
        goods,
        fives,
        docs,
        workerDirectory,
        now,
        selectedDate,
        processFilter,
        attendanceByWorker
      ),
    [defects, goods, fives, docs, workerDirectory, now, selectedDate, processFilter, attendanceByWorker]
  );

  const okRows = useMemo(
    () =>
      sortByMissCountThenName(
        statusRows.filter((r) => r.overallStatus === 'ok')
      ),
    [statusRows]
  );
  const warningRows = useMemo(
    () =>
      sortByMissCountThenName(
        statusRows.filter((r) => r.overallStatus === 'warning')
      ),
    [statusRows]
  );

  const visibleOkRows = okExpanded ? okRows : okRows.slice(0, PREVIEW_LIMIT);
  const visibleWarningRows = warningExpanded
    ? warningRows
    : warningRows.slice(0, PREVIEW_LIMIT);

  const warningNameSet = useMemo(
    () => new Set(warningRows.map((r) => r.worker_name)),
    [warningRows]
  );

  useEffect(() => {
    setSelectedWarning((prev) => {
      const next = new Set();
      for (const name of prev) {
        if (warningNameSet.has(name)) next.add(name);
      }
      return next;
    });
  }, [warningNameSet]);

  const selectedWarningRows = useMemo(
    () => warningRows.filter((r) => selectedWarning.has(r.worker_name)),
    [warningRows, selectedWarning]
  );

  const todaySummary = useMemo(() => {
    const { start, end } = workDayBounds(now);
    const todayLogs = logs.filter((row) => {
      const ts = logTimestamp(row);
      if (!ts) return false;
      const t = new Date(ts);
      return t >= start && t < end;
    });
    const sent = todayLogs.filter((r) => r.status === 'sent').length;
    const failed = todayLogs.filter((r) => r.status === 'failed').length;
    const recent = [...todayLogs]
      .sort((a, b) => new Date(logTimestamp(b)) - new Date(logTimestamp(a)))
      .slice(0, 10);
    return { total: todayLogs.length, sent, failed, recent };
  }, [logs, now]);

  const filteredLogs = useMemo(() => {
    const q = workerQuery.trim().toLowerCase();
    return logs.filter((row) => {
      const ts = logTimestamp(row);
      if (ts && dateRange.start && dateRange.end) {
        const key = formatISODate(ts);
        if (key < dateRange.start || key > dateRange.end) return false;
      }
      if (statusFilter === 'sent' && row.status !== 'sent') return false;
      if (statusFilter === 'failed' && row.status !== 'failed') return false;
      if (q) {
        const name = (row.worker_name || '').toLowerCase();
        const display = getDisplayName(row.worker_name, workerDirectory).toLowerCase();
        if (!name.includes(q) && !display.includes(q)) return false;
      }
      return true;
    });
  }, [logs, dateRange, statusFilter, workerQuery, workerDirectory]);

  function toggleWarning(name) {
    setSelectedWarning((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function selectAllWarning() {
    setSelectedWarning(new Set(warningRows.map((r) => r.worker_name)));
  }

  function clearWarningSelection() {
    setSelectedWarning(new Set());
  }

  function shiftDay(delta) {
    setSelectedDate((prev) => {
      const next = new Date(prev);
      next.setDate(next.getDate() + delta);
      return startOfDay(next);
    });
    setSelectedWarning(new Set());
    setOkExpanded(false);
    setWarningExpanded(false);
  }

  function goToToday() {
    const work = getWorkDateForRecord(new Date());
    setSelectedDate(startOfDay(new Date(`${work}T00:00:00`)));
    setSelectedWarning(new Set());
    setOkExpanded(false);
    setWarningExpanded(false);
    setNow(new Date());
  }

  async function handleToggle(key, nextEnabled) {
    if (togglingKey) return;
    setTogglingKey(key);
    const prev = settings[key];
    setSettings((s) => ({
      ...s,
      [key]: {
        ...(s[key] || { key }),
        enabled: nextEnabled,
        updated_at: new Date().toISOString(),
      },
    }));

    try {
      const companyId = await getCompanyId();
      const nowIso = new Date().toISOString();
      const { error } = await supabase.from('automation_settings').upsert(
        {
          company_id: companyId,
          key,
          enabled: nextEnabled,
          updated_at: nowIso,
        },
        { onConflict: 'company_id,key' }
      );

      if (error) {
        notifyAction('자동 발송 설정을 저장하지 못했습니다.', 'error');
        setSettings((s) => ({ ...s, [key]: prev }));
      } else {
        notifyAction(`자동 발송을 ${nextEnabled ? '켰습니다' : '껐습니다'}.`);
      }
    } catch {
      notifyAction('자동 발송 설정을 저장하지 못했습니다.', 'error');
      setSettings((s) => ({ ...s, [key]: prev }));
    }
    setTogglingKey(null);
  }

  async function handleResend(row) {
    if (resendingId || row.status !== 'failed') return;
    const ok = window.confirm(
      `${getDisplayName(row.worker_name, workerDirectory)}님에게 다시 알림톡을 발송할까요?`
    );
    if (!ok) return;

    setResendingId(row.id);
    try {
      const phone =
        row.phone_number ||
        workerDirectory.find((w) => w.worker_name === row.worker_name)?.phone_number ||
        '';
      const templateType = row.template_type || 'frequent_check';
      const displayName = getDisplayName(row.worker_name, workerDirectory);
      const variables =
        templateType === 'frequent_check'
          ? { 작업자명: displayName, 미실시항목: '초/중/종' }
          : { 작업자명: displayName };

      const res = await fetch('/api/send-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targets: [
            {
              workerName: row.worker_name,
              phoneNumber: phone,
              templateType,
              variables,
            },
          ],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notifyAction('알림톡을 재발송하지 못했습니다.', 'error');
      } else {
        const result = data.results?.[0];
        if (result?.success) notifyAction('알림톡을 재발송했습니다.');
        else notifyAction('알림톡 재발송 결과를 확인해 주세요.', 'error');
        await loadLogs();
      }
    } catch (err) {
      notifyAction('알림톡 재발송 결과를 확인해 주세요.', 'error');
    } finally {
      setResendingId(null);
    }
  }

  const isBusy = loadingLogs || refreshing || reportsLoading;
  const canGoNext = selectedWorkDateStr < todayWorkDateStr;
  const statusSectionTitle = isSelectedToday
    ? '오늘 실시간 현황'
    : `${formatSectionDateTitle(selectedDate)} 현황`;
  const okTitle = isSelectedToday ? '오늘 양호' : '양호';
  const warningTitle = isSelectedToday ? '오늘 미흡' : '미흡';

  return (
    <div className="flex h-full flex-col overflow-auto">
      <PageHeader
        eyebrow="SETTINGS"
        title="메시지 관리"
        description="알림톡 발송 현황과 AI 자동발송 설정을 관리합니다. 자동발송은 기본 꺼짐 상태입니다."
      />

      <div className="space-y-8 px-4 py-6 md:px-8">
        {reportsTruncated ? <ListTruncationNotice show /> : null}
        {/* 날짜별 양호/미흡 현황 */}
        <section>
          <div className="mb-3 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-text">{statusSectionTitle}</h2>
                <p className="mt-0.5 text-xs text-muted">
                  근무일 {selectedWorkDateStr}
                  {isSelectedToday
                    ? ' · 시간 지난 미실시만 미흡으로 집계'
                    : ' · 확정된 완료/미실시 기준 (예정·진행중 완화 없음)'}
                </p>
              </div>
              <button
                type="button"
                onClick={refreshAll}
                disabled={isBusy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-xs text-muted transition-colors hover:bg-surface2 hover:text-text disabled:opacity-50"
              >
                {isBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                새로고침
              </button>
            </div>

            <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <div className="flex w-full items-center gap-2 md:w-auto">
                <button
                  type="button"
                  onClick={() => shiftDay(-1)}
                  className={`${dayNavBtnClass} flex-1 md:flex-none`}
                  aria-label="이전 날"
                >
                  ◀ 이전날
                </button>
                <span className="min-w-0 flex-1 text-center text-sm font-medium text-text md:min-w-[11rem]">
                  {formatNavDate(selectedDate)}
                  {isSelectedToday ? (
                    <span className="ml-1 text-xs font-normal text-muted">(오늘)</span>
                  ) : null}
                </span>
                <button
                  type="button"
                  onClick={() => shiftDay(1)}
                  disabled={!canGoNext}
                  className={`${dayNavBtnClass} flex-1 md:flex-none`}
                  aria-label="다음 날"
                >
                  다음날 ▶
                </button>
              </div>
              {!isSelectedToday ? (
                <button
                  type="button"
                  onClick={goToToday}
                  className="self-center text-xs font-medium text-accent transition-opacity hover:opacity-80"
                >
                  오늘로 이동
                </button>
              ) : null}
              <ProcessFilterSelect
                value={processFilter}
                onChange={(next) => {
                  setProcessFilter(next);
                  setSelectedWarning(new Set());
                }}
                className="w-full justify-center sm:w-auto"
              />
            </div>
          </div>

          {reportsError ? (
            <p className="text-sm text-danger">실적 데이터 오류: {reportsError}</p>
          ) : reportsLoading && statusRows.length === 0 ? (
            <p className="text-sm text-muted">현황 불러오는 중…</p>
          ) : (
            <div className="space-y-3">
              <div className="rounded-xl border border-border bg-surface p-4">
                <h3 className="text-xs font-semibold text-good">
                  {okTitle} ({okRows.length}명)
                </h3>
                {okRows.length === 0 ? (
                  <p className="mt-2 text-sm text-muted">해당 작업자가 없습니다.</p>
                ) : (
                  <>
                    <div className="mt-2 flex gap-2 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible">
                      {visibleOkRows.map((row) => (
                        <span
                          key={row.worker_name}
                          className="inline-flex shrink-0 items-center rounded-full bg-goodSoft px-2.5 py-1 text-xs font-medium text-good"
                        >
                          {getDisplayName(row.worker_name, workerDirectory)}
                        </span>
                      ))}
                    </div>
                    {okRows.length > PREVIEW_LIMIT ? (
                      <button
                        type="button"
                        onClick={() => setOkExpanded((v) => !v)}
                        className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-text"
                      >
                        {okExpanded ? (
                          <>
                            접기
                            <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                          </>
                        ) : (
                          <>
                            펼치기 (전체 {okRows.length}명)
                            <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                          </>
                        )}
                      </button>
                    ) : null}
                  </>
                )}
              </div>

              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-danger">
                    {warningTitle} ({warningRows.length}명)
                  </h3>
                  {warningRows.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={selectAllWarning}
                        className="text-xs text-muted transition-colors hover:text-text"
                      >
                        전체선택
                      </button>
                      <button
                        type="button"
                        onClick={clearWarningSelection}
                        disabled={selectedWarning.size === 0}
                        className="text-xs text-muted transition-colors hover:text-text disabled:opacity-40"
                      >
                        선택해제
                      </button>
                    </div>
                  ) : null}
                </div>

                {warningRows.length === 0 ? (
                  <p className="mt-2 text-sm font-medium text-good">전원 양호합니다.</p>
                ) : (
                  <>
                    <ul className="mt-3 space-y-2">
                      {visibleWarningRows.map((row) => {
                        const checked = selectedWarning.has(row.worker_name);
                        const display = getDisplayName(row.worker_name, workerDirectory);
                        const issueText = row.issueLabels.join(', ');
                        return (
                          <li key={row.worker_name}>
                            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-surface2/40 px-3 py-2.5 transition-colors hover:border-danger/30">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleWarning(row.worker_name)}
                                className="mt-0.5 h-4 w-4 shrink-0 rounded border-border text-accent focus:ring-accent/30"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                  <span className="inline-flex items-center rounded-full bg-dangerSoft px-2.5 py-0.5 text-xs font-medium text-danger">
                                    {display}
                                  </span>
                                  <span className="text-xs text-muted">
                                    {issueText}
                                  </span>
                                </span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>

                    {warningRows.length > PREVIEW_LIMIT ? (
                      <button
                        type="button"
                        onClick={() => setWarningExpanded((v) => !v)}
                        className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-text"
                      >
                        {warningExpanded ? (
                          <>
                            접기
                            <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} />
                          </>
                        ) : (
                          <>
                            펼치기 (전체 {warningRows.length}명)
                            <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
                          </>
                        )}
                      </button>
                    ) : null}

                    {selectedWarning.size > 0 ? (
                      <button
                        type="button"
                        onClick={() => setReviewOpen(true)}
                        className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90 md:w-auto md:min-h-0"
                      >
                        <Bell className="h-4 w-4" strokeWidth={2} />
                        선택 {selectedWarning.size}명 알림 발송 검토
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          )}
        </section>

        {/* 오늘 발송 현황 — 실제 발송 기록(선택 근무일과 무관, 항상 오늘 근무일 기준) */}
        <section>
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-text">오늘 발송 현황</h2>
              <p className="mt-0.5 text-xs text-muted">
                실제 알림톡 발송 기록 · 근무일 {todayWorkDateStr} (위 날짜 선택과 별개)
              </p>
            </div>
            <button
              type="button"
              onClick={refreshAll}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-xs text-muted transition-colors hover:bg-surface2 hover:text-text disabled:opacity-50"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              새로고침
            </button>
          </div>
          <div className="rounded-xl border border-border bg-surface p-4">
            <p className="text-lg font-semibold text-text">
              오늘 발송 {todaySummary.total}건
              <span className="ml-2 text-sm font-medium text-muted">
                (성공 {todaySummary.sent} / 실패 {todaySummary.failed})
              </span>
            </p>
            {todaySummary.recent.length === 0 ? (
              <p className="mt-3 text-sm text-muted">오늘 발송 기록이 없습니다.</p>
            ) : (
              <ul className="mt-3 divide-y divide-border">
                {todaySummary.recent.map((row) => (
                  <li
                    key={row.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"
                  >
                    <span className="font-medium text-text">
                      {getDisplayName(row.worker_name, workerDirectory)}
                    </span>
                    <span className="text-xs text-muted">{formatDateTime(logTimestamp(row))}</span>
                    <span className="rounded-full bg-surface2 px-2 py-0.5 text-xs text-muted">
                      {TEMPLATE_LABELS[row.template_type] || row.template_type || '—'}
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        row.status === 'sent' ? 'text-good' : 'text-danger'
                      }`}
                    >
                      {row.status === 'sent' ? '성공' : '실패'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* AI 자동발송 토글 */}
        <section>
          <h2 className="mb-1 text-sm font-semibold text-text">AI 자동발송</h2>
          <p className="mb-3 text-xs text-muted">
            토글이 꺼진 상태가 기본값입니다. 켤 때만 실제 카카오톡이 발송될 수 있습니다.
          </p>
          {settingsLoading ? (
            <p className="text-sm text-muted">설정 불러오는 중…</p>
          ) : (
            <div className="space-y-3">
              {AUTO_SETTING_DEFS.map((def) => {
                const enabled = Boolean(settings[def.key]?.enabled);
                return (
                  <div
                    key={def.key}
                    className="flex items-start justify-between gap-4 rounded-xl border border-border bg-surface p-4"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-text">{def.title}</span>
                        {!def.ready ? (
                          <span className="rounded-full bg-warnSoft px-2 py-0.5 text-xs font-medium text-warn">
                            준비 중
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-muted">
                        {def.description}
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={enabled}
                      disabled={togglingKey === def.key}
                      label={def.title}
                      onChange={(next) => handleToggle(def.key, next)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <AttendanceMailRecipients />

        {/* 발송 이력 */}
        <section>
          <h2 className="mb-3 text-sm font-semibold text-text">발송 이력</h2>
          <div className="mb-4 flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
            <DateRangePicker value={dateRange} onChange={setDateRange} />
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              >
                <option value="all">전체 상태</option>
                <option value="sent">성공만</option>
                <option value="failed">실패만</option>
              </select>
              <input
                type="search"
                value={workerQuery}
                onChange={(e) => setWorkerQuery(e.target.value)}
                placeholder="작업자 검색"
                className="rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </div>
          </div>

          {logsError ? (
            <p className="text-sm text-danger">{logsError}</p>
          ) : loadingLogs ? (
            <p className="text-sm text-muted">이력 불러오는 중…</p>
          ) : (
            <>
              <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-surface2 text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">작업자</th>
                      <th className="px-3 py-2 font-medium">템플릿</th>
                      <th className="px-3 py-2 font-medium">전화번호</th>
                      <th className="px-3 py-2 font-medium">상태</th>
                      <th className="px-3 py-2 font-medium">실패사유</th>
                      <th className="px-3 py-2 font-medium">발송시각</th>
                      <th className="px-3 py-2 font-medium"> </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLogs.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-6 text-center text-muted">
                          조건에 맞는 이력이 없습니다.
                        </td>
                      </tr>
                    ) : (
                      filteredLogs.map((row) => (
                        <tr key={row.id} className="border-t border-border">
                          <td className="px-3 py-2 font-medium text-text">
                            {getDisplayName(row.worker_name, workerDirectory)}
                          </td>
                          <td className="px-3 py-2 text-muted">
                            {TEMPLATE_LABELS[row.template_type] || row.template_type || '—'}
                          </td>
                          <td className="px-3 py-2 text-muted">{row.phone_number || '—'}</td>
                          <td className="px-3 py-2">
                            <span
                              className={`text-xs font-medium ${
                                row.status === 'sent' ? 'text-good' : 'text-danger'
                              }`}
                            >
                              {row.status === 'sent' ? '성공' : '실패'}
                            </span>
                          </td>
                          <td className="max-w-[14rem] break-words px-3 py-2 text-xs text-muted">
                            {row.status === 'failed' ? row.error_message || '—' : '—'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-xs text-muted">
                            {formatDateTime(logTimestamp(row))}
                          </td>
                          <td className="px-3 py-2">
                            {row.status === 'failed' ? (
                              <button
                                type="button"
                                onClick={() => handleResend(row)}
                                disabled={resendingId === row.id}
                                className="rounded-xl border border-border px-2.5 py-1 text-xs font-medium text-text transition-colors hover:bg-surface2 disabled:opacity-50"
                              >
                                {resendingId === row.id ? '발송 중…' : '재발송'}
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="space-y-3 md:hidden">
                {filteredLogs.length === 0 ? (
                  <p className="text-sm text-muted">조건에 맞는 이력이 없습니다.</p>
                ) : (
                  filteredLogs.map((row) => (
                    <div
                      key={row.id}
                      className="rounded-xl border border-border bg-surface p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-text">
                          {getDisplayName(row.worker_name, workerDirectory)}
                        </span>
                        <span
                          className={`text-xs font-medium ${
                            row.status === 'sent' ? 'text-good' : 'text-danger'
                          }`}
                        >
                          {row.status === 'sent' ? '성공' : '실패'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted">
                        {TEMPLATE_LABELS[row.template_type] || row.template_type || '—'} ·{' '}
                        {row.phone_number || '연락처 없음'}
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        {formatDateTime(logTimestamp(row))}
                      </p>
                      {row.status === 'failed' && row.error_message ? (
                        <p className="mt-1 break-words text-xs text-danger">
                          {row.error_message}
                        </p>
                      ) : null}
                      {row.status === 'failed' ? (
                        <button
                          type="button"
                          onClick={() => handleResend(row)}
                          disabled={resendingId === row.id}
                          className="mt-3 rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-text disabled:opacity-50"
                        >
                          {resendingId === row.id ? '발송 중…' : '재발송'}
                        </button>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {reviewOpen ? (
        <NotifyReviewModal
          rows={selectedWarningRows}
          workerDirectory={workerDirectory}
          date={selectedWorkDateStr}
          onClose={() => {
            // 닫을 때 선택 초기화 + 오늘 발송 현황·실적 목록 갱신
            setReviewOpen(false);
            setSelectedWarning(new Set());
            setNow(new Date());
            loadLogs();
            refetchReports();
          }}
          onSendComplete={() => {
            // 발송 직후 로그는 백그라운드 갱신 (선택은 모달이 스냅샷하므로 유지)
            setNow(new Date());
            loadLogs();
          }}
        />
      ) : null}
    </div>
  );
}
