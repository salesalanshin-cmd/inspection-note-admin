'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Search, Upload, UserPlus } from 'lucide-react';
import { useWorkerList } from '../../hooks/useWorkerList';
import { notifyAction } from '../../lib/actionFeedback';
import { formatKstISODate } from '../../lib/kst';
import { hasResignedNote } from '../../lib/analytics';
import { WORKER_PROCESSES } from '../../lib/constants';
import {
  isWorkerSetupIncomplete, matchesOrganizationFilter, nationalityOptions,
  organizationOptions, shiftLabel, workerShiftChoices, hasExplicitAutoShift, ORGANIZATION_UNSET,
} from '../../lib/workerBulk';
import { makeWorkerExport } from '../../lib/workerExcel';
import PageHeader from '../../components/PageHeader';
import ListTruncationNotice from '../../components/ListTruncationNotice';
import WorkerDeviceHealth, { useWorkerDevices } from '../../components/WorkerDeviceHealth';
import WorkerUpdates from '../../components/WorkerUpdates';
import { matchesUpdate, trackUpdates, workerUpdates } from '../../lib/inspection/deviceUpdates';
import WorkerGrid from '../../components/WorkerGrid';
import WorkerRegistrationModal from '../../components/WorkerRegistrationModal';
import WorkerUploadModal, { downloadWorkerFile } from '../../components/WorkerUploadModal';
import { useWorkerMesSync } from '../../hooks/useWorkerMesSync';
import { useWorkerWrites } from '../../hooks/useWorkerWrites';

const inputClass = 'min-h-10 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none';
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium text-text hover:bg-surface2 disabled:opacity-50';
const filterButton = active => button + (active ? ' border-accent bg-accentSoft text-accent' : '');

export default function WorkerManagementPage() {
  const mes = useWorkerMesSync();
  const { loading, error, truncated, reportNames, initialRows, equipmentList, equipmentError } = useWorkerList();
  const { directoryMap, workerDirectory, saving, bulkSaving, save, upsertWorker, saveBatch, formError, setFormError } = useWorkerWrites(initialRows, mes);
  const [modal, setModal] = useState(null);
  const [search, setSearch] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [showAllWorkers, setShowAllWorkers] = useState(false);
  const [filterUnassigned, setFilterUnassigned] = useState(false);
  const [filterUnset, setFilterUnset] = useState(false);
  const [filterOrganization, setFilterOrganization] = useState('');
  const health = useWorkerDevices(trackUpdates);
  const [platform, setPlatform] = useState('');
  const [updateFilter, setUpdateFilter] = useState('');
  const [selectedNames, setSelectedNames] = useState(() => new Set());
  const [bulkEquipmentId, setBulkEquipmentId] = useState('');
  const [bulkShiftChoice, setBulkShiftChoice] = useState('');
  const [bulkOrganization, setBulkOrganization] = useState('');
  const [bulkOrganizationText, setBulkOrganizationText] = useState('');
  const busy = saving.size > 0 || bulkSaving;

  useEffect(() => {
    const name = new URLSearchParams(window.location.search).get('addName');
    if (name) setModal({ type: 'new', name });
  }, []);

  const everyNames = useMemo(
    () => [...new Set([...reportNames, ...directoryMap.keys()])].sort((a, b) => a.localeCompare(b, 'ko')),
    [reportNames, directoryMap]
  );
  const baseTableNames = useMemo(() => everyNames.filter(name => {
    const row = directoryMap.get(name);
    return showAllWorkers || (!row?.removed && !hasResignedNote(row?.note));
  }).sort((a, b) => Number(!!directoryMap.get(a)?.excluded) - Number(!!directoryMap.get(b)?.excluded)),
  [everyNames, showAllWorkers, directoryMap]);

  const unassignedCount = baseTableNames.filter(name => !directoryMap.get(name)?.default_equipment_id).length;
  const unsetCount = baseTableNames.filter(name => isWorkerSetupIncomplete(directoryMap.get(name))).length;
  const matchingNames = useMemo(() => {
    const term = search.trim().toLowerCase();
    return baseTableNames.filter(name => {
      const row = directoryMap.get(name);
      if (filterUnassigned && row?.default_equipment_id) return false;
      if (filterUnset && !isWorkerSetupIncomplete(row)) return false;
      if (!matchesOrganizationFilter(row?.organization, filterOrganization)) return false;
      return !term || [name, row?.display_name, row?.organization, row?.process].some(
        value => value?.toLowerCase().includes(term)
      );
    });
  }, [baseTableNames, directoryMap, search, filterUnassigned, filterUnset, filterOrganization]);
  const updates = useMemo(() => trackUpdates && health.state
    ? workerUpdates(matchingNames, health.state, platform) : null, [matchingNames, health.state, platform]);
  const tableNames = useMemo(() => {
    if (!updates) return matchingNames;
    return matchingNames.filter(name => updates.rows.has(name) && matchesUpdate(updates.rows.get(name).status, updateFilter));
  }, [matchingNames, updates, updateFilter]);
  const organizationChoices = useMemo(() => organizationOptions(workerDirectory), [workerDirectory]);
  const options = useMemo(() => ({
    equipmentList, equipmentError, organizationChoices, reportNames,
    processChoices: [...new Set([...WORKER_PROCESSES, ...workerDirectory.map(row => row.process?.trim()).filter(Boolean)])],
    nationalityChoices: nationalityOptions(workerDirectory),
    equipmentChoices: [{ value: '', label: '설비 미지정' }, ...equipmentList.map(eq => ({
      value: eq.id, label: eq.name + (eq.line ? ' (' + eq.line + ')' : ''),
    }))],
  }), [workerDirectory, equipmentList, equipmentError, organizationChoices, reportNames]);

  const selected = tableNames.filter(name => selectedNames.has(name));
  const allVisibleSelected = !!tableNames.length && selected.length === tableNames.length;
  const toggleSelect = useCallback(name => {
    setSelectedNames(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  function toggleSelectAllVisible() {
    setSelectedNames(new Set(allVisibleSelected ? [] : tableNames));
  }

  async function applyBulk(patch, label) {
    if (!selected.length || busy) return;
    if (!window.confirm(selected.length + '명의 ' + label + ' 변경을 적용할까요?')) return;
    try {
      const rows = selected.map(name => ({ name, existing: directoryMap.get(name), patch }));
      const result = await saveBatch(rows);
      setSelectedNames(new Set());
      if (result.failed) {
        setFormError(result.failed.name + ' 작업자에서 중단했습니다. ' + result.error);
        notifyAction(result.saved.length + '/' + rows.length + '명 저장', 'warning');
        return;
      }
      setBulkShiftChoice('');
      setBulkEquipmentId('');
      setBulkOrganization('');
      setBulkOrganizationText('');
      notifyAction('작업자 ' + rows.length + '명의 정보를 변경했습니다.');
    } catch (err) { setFormError(err.message); }
  }

  function handleBulkShift() {
    const next = bulkShiftChoice === 'unset' ? null : bulkShiftChoice;
    return applyBulk({ default_shift: next }, '근무조(' + shiftLabel(next) + ')');
  }
  function handleBulkAssign() {
    const equipment = equipmentList.find(eq => String(eq.id) === bulkEquipmentId);
    return applyBulk({ default_equipment_id: equipment?.id ?? null }, '담당 설비(' + (equipment?.name || '미지정') + ')');
  }
  function handleBulkOrganization() {
    const organization = bulkOrganizationText.trim() || (bulkOrganization === ORGANIZATION_UNSET ? null : bulkOrganization);
    return applyBulk({ organization }, '조직(' + (organization || '미설정') + ')');
  }

  async function download() {
    setDownloading(true);
    try {
      const rows = tableNames.map(name => directoryMap.get(name) || { worker_name: name });
      const bytes = await makeWorkerExport(rows, options);
      downloadWorkerFile(bytes, '작업자_목록_' + formatKstISODate(new Date()) + '.xlsx');
      notifyAction('현재 목록 ' + rows.length + '명을 내보냈습니다.');
    } catch (err) { setFormError(err.message || '엑셀 파일을 만들지 못했습니다.'); }
    finally { setDownloading(false); }
  }

  if (loading) return <div className="p-8 text-muted text-sm">데이터 불러오는 중...</div>;
  if (error) return <div className="p-8 text-danger text-sm">오류 · {error}</div>;

  return (
    <div>
      <PageHeader eyebrow="SETTINGS" title="작업자 관리"
        description="목록에서 바로 수정하세요. 입력 후 Enter를 누르거나 다른 칸으로 이동하면 저장됩니다."
        actions={<>
          <button type="button" className={button} onClick={download}
            title={'현재 조회된 ' + tableNames.length + '명 다운로드'} disabled={!tableNames.length || busy || downloading}>
            <Download size={16} />{downloading ? '준비 중…' : '엑셀 다운로드'}
          </button>
          <button type="button" className={button} disabled={busy} onClick={() => setModal({ type: 'upload' })}>
            <Upload size={16} />엑셀 업로드
          </button>
          <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
            disabled={busy} onClick={() => setModal({ type: 'new' })}>
            <UserPlus size={16} />작업자 신규 등록
          </button>
        </>} />
      <div className="space-y-4 p-4 md:px-8 md:py-5">
        {(mes.error || mes.count > 0) && (
          <section aria-live="polite" className="space-y-2 rounded-xl border border-warn/30 bg-warnSoft px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">MES 작업자 연동{mes.count ? ` 대기 ${mes.count}건` : ''}</h2>
              <button type="button" className="underline" onClick={() => mes.refresh(true)}>상태 새로고침</button>
            </div>
            {mes.error && <p>{mes.error}</p>}
            {mes.pending.map(row => (
              <div key={row.change_id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{row.worker_name} · {row.environment === 'production' ? '운용' : '개발'}</span>
                <button type="button" className="underline" onClick={() => mes.sync([row.worker_name], row.environment)}>MES 연동 재시도</button>
              </div>
            ))}
          </section>
        )}
        {truncated ? <ListTruncationNotice show /> : null}
        {equipmentError && <p role="alert" className="text-sm text-danger">설비 목록을 불러오지 못했습니다. {equipmentError}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 grow sm:max-w-xs">
            <Search size={17} className="absolute left-3 top-3 text-muted" />
            <input type="search" value={search} onChange={event => setSearch(event.target.value)} aria-label="작업자 검색"
              className={inputClass + ' w-full pl-9'} placeholder="이름, 표시 이름, 조직, 공정 검색" />
          </label>
          <select aria-label="조직 필터" className={inputClass + ' max-w-full'} value={filterOrganization}
            onChange={event => setFilterOrganization(event.target.value)}>
            <option value="">전체 조직</option>
            {organizationChoices.map(value => <option key={value}>{value}</option>)}
            <option value={ORGANIZATION_UNSET}>조직 미설정</option>
          </select>
          <button type="button" className={filterButton(filterUnassigned)} aria-pressed={filterUnassigned}
            onClick={() => setFilterUnassigned(!filterUnassigned)}>설비 미지정 · {unassignedCount}</button>
          <button type="button" className={filterButton(filterUnset)} aria-pressed={filterUnset}
            onClick={() => setFilterUnset(!filterUnset)}>
            {hasExplicitAutoShift() ? '국적 또는 근무조 빈칸' : '국적·근무조 미설정'} · {unsetCount}
          </button>
          <label className="inline-flex min-h-10 items-center gap-2 px-1 text-sm">
            <input type="checkbox" checked={showAllWorkers} className="h-4 w-4 accent-accent"
              onChange={event => setShowAllWorkers(event.target.checked)} />퇴사·숨김 포함
          </label>
        </div>
        {trackUpdates && <WorkerUpdates health={health} platform={platform} setPlatform={setPlatform}
          filter={updateFilter} setFilter={setUpdateFilter} counts={updates?.counts} />}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <div className="flex items-center gap-3">
            <span className="shrink-0 text-sm font-semibold text-text">작업자 {tableNames.length}명</span>
            <button type="button" className="shrink-0 text-accent md:hidden" onClick={toggleSelectAllVisible}>
              {allVisibleSelected ? '선택 해제' : '전체 선택'}
            </button>
            {!!unassignedCount && <span className="hidden lg:inline">설비를 지정하면 불량 기록에 자동 연결됩니다.</span>}
          </div>
          <span role="status">{busy ? '변경 사항 저장 중…' : '파란색은 담당 업무입니다. 입력 중 Esc를 누르면 취소됩니다.'}</span>
        </div>

        {!!selected.length && (
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface2/40 px-4 py-3">
            <div className="text-xs text-muted">선택 {selected.length}명</div>
            <label className="block text-xs text-muted">
              담당 설비
              <select
                value={bulkEquipmentId}
                disabled={busy || !!equipmentError}
                onChange={(e) => setBulkEquipmentId(e.target.value)}
                className={`${inputClass} mt-1.5 block min-w-[10rem]`}
              >
              <option value="">미지정으로</option>
              {equipmentList.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.name}
                  {eq.line ? ` (${eq.line})` : ''}
                </option>
              ))}
            </select>
            </label>
            <button
              type="button"
              onClick={handleBulkAssign}
              disabled={busy || !!equipmentError}
              className="min-h-[44px] rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 md:min-h-0"
            >
              {bulkSaving ? '적용 중...' : '설비 적용'}
            </button>
            <label className="block text-xs text-muted">
              기본 교대 변경
              <select
                value={bulkShiftChoice}
                disabled={busy}
                onChange={(e) => setBulkShiftChoice(e.target.value)}
                className={`${inputClass} mt-1.5 block min-w-[8rem]`}
              >
                <option value="">교대 선택</option>
                {workerShiftChoices().map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
                <option value="unset">미지정</option>
              </select>
            </label>
            <button
              type="button"
              onClick={handleBulkShift}
              disabled={busy || !bulkShiftChoice}
              className="min-h-[44px] rounded-xl border border-accent bg-surface px-4 py-2 text-sm font-medium text-accent transition-opacity hover:opacity-90 disabled:opacity-50 md:min-h-0"
            >
              교대 변경
            </button>
            <label className="block text-xs text-muted">
              조직 변경
              <input
                type="text"
                list="worker-organization-bulk"
                value={bulkOrganizationText}
                disabled={busy}
                placeholder="직접 입력"
                onChange={(e) => setBulkOrganizationText(e.target.value)}
                className={`${inputClass} mt-1.5 block min-w-[8rem]`}
              />
              <datalist id="worker-organization-bulk">
                {organizationChoices.map((value) => (
                  <option key={value} value={value} />
                ))}
              </datalist>
            </label>
            <label className="block text-xs text-muted">
              또는 선택
              <select
                value={bulkOrganization}
                disabled={busy}
                onChange={(e) => setBulkOrganization(e.target.value)}
                className={`${inputClass} mt-1.5 block min-w-[8rem]`}
              >
                <option value="">조직 선택</option>
                {organizationChoices.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
                <option value={ORGANIZATION_UNSET}>미설정</option>
              </select>
            </label>
            <button
              type="button"
              onClick={handleBulkOrganization}
              disabled={
                busy ||
                (!bulkOrganization && !bulkOrganizationText.trim())
              }
              className="min-h-[44px] rounded-xl border border-accent bg-surface px-4 py-2 text-sm font-medium text-accent transition-opacity hover:opacity-90 disabled:opacity-50 md:min-h-0"
            >
              조직 변경
            </button>
            <button type="button" onClick={() => setSelectedNames(new Set())} disabled={busy} className={button}>
              선택 해제
            </button>
          </div>
        )}
        {formError && <div className="rounded-xl bg-dangerSoft px-3 py-2 text-sm text-danger" role="alert">{formError}</div>}
        <p id="worker-korean-help" className="text-xs leading-relaxed text-muted">
          <strong className="font-semibold text-text">국적과 관계없이 한글 표시</strong>
          {' · '}체크한 계정으로 로그인하면 작업자를 바꿔도 앱이 한글로 표시됩니다. 해제하면 기존 언어 설정을 따릅니다.
        </p>
        <WorkerGrid names={tableNames} directoryMap={directoryMap} saving={saving} disabled={bulkSaving} updates={updates?.rows}
          selected={selectedNames} toggle={toggleSelect} allSelected={allVisibleSelected} toggleAll={toggleSelectAllVisible}
          onSave={upsertWorker} options={options} emptyLabel={everyNames.length ? '조건에 맞는 작업자가 없습니다.' : '등록된 작업자가 없습니다.'} />
        <p className="text-xs leading-relaxed text-muted">
          원본 이름은 검사 이력과 연결됩니다. 이름을 다르게 표시하려면 표시 이름을 수정하세요.
          메모에 ‘퇴사’가 있으면 기본 목록에서 숨겨집니다. 집계 제외 또는 목록 숨김 시 디케이메탈 MES 개인 코드가 미사용으로 전환되며 기존 검사 이력은 유지됩니다.
        </p>
        <WorkerDeviceHealth names={everyNames} health={health} />
      </div>
      {modal?.type === 'new' && <WorkerRegistrationModal initialName={modal.name} directory={workerDirectory}
        options={options} onSave={save} onClose={() => setModal(null)} />}
      {modal?.type === 'upload' && <WorkerUploadModal directory={workerDirectory}
        options={options} onSave={saveBatch} onClose={() => setModal(null)} />}
    </div>
  );
}
