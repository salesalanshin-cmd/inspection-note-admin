'use client';

import { Fragment, memo, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, EyeOff } from 'lucide-react';
import { attendanceCardPath } from '../lib/attendance/card';
import { formatKstISODate } from '../lib/kst';
import { getWorkerListStatus } from '../lib/analytics';
import { isWorkerSetupIncomplete, workerShiftChoices, hasExplicitAutoShift } from '../lib/workerBulk';
import {
  NATIONALITY_LANG_HINTS, WORKER_LANGS, WORKER_ROLES,
  normalizeWorkerLang, normalizeWorkerRole, workerLangLabel,
} from '../lib/constants';
import WorkerEquipmentAccessFields from './WorkerEquipmentAccessFields';
import { UpdateBadge } from './WorkerUpdates';
import { trackUpdates } from '../lib/inspection/deviceUpdates';

const field = 'block h-9 min-w-0 w-full rounded-md border border-border bg-surface px-2 text-sm text-text placeholder:text-muted/70 hover:border-accent/50 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-60';
const cell = 'min-w-0 md:py-2 md:px-2';
const pair = 'flex flex-col gap-1.5';
const statusColor = { good: 'text-good', muted: 'text-muted', warn: 'text-warn', danger: 'text-danger' };
const duties = [
  ['handles_frequent_check', '자주검사'], ['handles_fives', '3정5S'],
  ['handles_documents', '문서스캔'], ['handles_defects', '불량관리'],
];

function CellText({ name, label, value, column, disabled, list, save, placeholder }) {
  const [draft, setDraft] = useState(null);
  const [pending, setPending] = useState(false);
  const original = value ?? '';
  async function commit() {
    if (draft == null || pending) return;
    const next = draft.trim();
    if (next !== original) {
      setPending(true);
      await save({ [column]: next || (['organization', 'process'].includes(column) ? null : '') });
      setPending(false);
    }
    setDraft(null);
  }
  return (
    <label className="block min-w-0">
      <span className="text-xs text-muted md:hidden">{label}</span>
      <input className={field} type={column === 'phone_number' ? 'tel' : 'text'}
        aria-label={name + ' ' + label} title={label + (original ? ' · ' + original : '')}
        autoComplete="off" value={draft ?? original} placeholder={placeholder || label}
        list={list} disabled={disabled} readOnly={pending} aria-busy={pending}
        onChange={event => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            setDraft(null);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }} />
    </label>
  );
}

function CellSelect({ name, label, value, options, disabled, save, column }) {
  const [pending, setPending] = useState(null);
  return (
    <label className="block min-w-0">
      <span className="text-xs text-muted md:hidden">{label}</span>
      <select className={field} aria-label={name + ' ' + label} title={label}
        value={pending ?? value ?? ''} disabled={disabled || pending !== null}
        onChange={async event => {
          const next = event.target.value;
          setPending(next);
          await save({ [column]: next || null });
          setPending(null);
        }}>
        {options.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
    </label>
  );
}

const shifts = [{ value: '', label: hasExplicitAutoShift() ? '미지정' : '자동 판단' }, ...workerShiftChoices()];
const koreanLabel = '국적과 관계없이 한글 표시';
const labels = ['작업자 / 표시 이름', ...(trackUpdates ? ['앱 업데이트 (KST)'] : []), '역할 / 근무조', '조직 / 공정', '국적 / 사용 언어', koreanLabel, '담당 설비 / 업무', '연락처 / 메모', '집계 / 관리'];
const widths = ['w-[12rem]', ...(trackUpdates ? ['w-[10rem]'] : []), 'w-[7.5rem]', 'w-[9rem]', 'w-[9rem]', 'w-[7rem]', 'w-[16rem]', 'w-[12rem]', 'w-[7rem]'];

const WorkerRow = memo(function WorkerRow({
  name, row, saving, disabled, selected, toggle, onSave, options, month, update,
}) {
  const [expanded, setExpanded] = useState(false);
  const status = row ? getWorkerListStatus(row) : { tone: 'muted', label: '미등록' };
  const suggested = NATIONALITY_LANG_HINTS[row?.nationality];
  const lang = normalizeWorkerLang(row?.lang);
  const save = patch => onSave(name, patch);
  const common = { name, disabled, save };
  const equipment = row?.default_equipment_id;
  const choices = equipment && !options.equipmentChoices.some(item => String(item.value) === String(equipment))
    ? [...options.equipmentChoices, { value: equipment, label: '기존 설비 (목록 외)' }] : options.equipmentChoices;

  function hide() {
    const message = row?.removed
      ? name + ' 작업자를 다시 목록에 표시할까요?'
      : name + ' 작업자를 숨길까요? MES 개인 코드는 미사용으로 전환되고 검사 이력은 유지됩니다.';
    if (window.confirm(message)) void save({ removed: !row?.removed });
  }

  return (
    <Fragment>
      <tr className={'grid grid-cols-2 gap-3 border-b border-border p-4 align-top md:table-row ' +
        (selected ? 'bg-accentSoft' : 'bg-surface hover:bg-surface2/40')}>
        <td className={'col-span-2 md:sticky md:left-0 md:z-10 md:border-r md:border-border md:px-3 md:py-2 ' + (selected ? 'bg-accentSoft' : 'bg-surface')}>
          <div className={pair}>
            <div className="flex min-h-9 items-center gap-2">
              <input type="checkbox" className="h-4 w-4 shrink-0 accent-accent" checked={selected}
                disabled={disabled} aria-label={name + ' 선택'} onChange={() => toggle(name)} />
              <Link title={name + ' 근태 기록 카드'} className="truncate font-semibold hover:text-accent hover:underline"
                href={attendanceCardPath(name, month)} prefetch={false}>{name}</Link>
              <Link className="ml-auto shrink-0 text-xs text-accent hover:underline" prefetch={false}
                href={'/worker-detail?name=' + encodeURIComponent(name)}>상세</Link>
            </div>
            <CellText {...common} column="display_name" value={row?.display_name} label="표시 이름" placeholder="원본 이름 사용" />
          </div>
        </td>
        {trackUpdates && <td className={cell + ' col-span-2'}>
          <UpdateBadge update={update} />
        </td>}
        <td className={cell}><div className={pair}>
          <CellSelect {...common} column="role" label="역할" value={normalizeWorkerRole(row?.role)} options={WORKER_ROLES} />
          <CellSelect {...common} column="default_shift" label="근무조" value={row?.default_shift} options={shifts} />
        </div></td>
        <td className={cell}><div className={pair}>
          <CellText {...common} column="organization" value={row?.organization} label="조직" list="grid-organization" />
          <CellText {...common} column="process" value={row?.process} label="담당 공정" list="grid-process" />
        </div></td>
        <td className={cell}><div className={pair}>
          <CellText {...common} column="nationality" value={row?.nationality} label="국적" list="grid-nationality" />
          <CellSelect {...common} column="lang" label="사용 언어" value={lang} options={WORKER_LANGS} />
          {!row?.force_korean && lang === 'ko' && suggested && <span className="text-xs text-warn">{workerLangLabel(suggested)} 권장</span>}
        </div></td>
        <td className={cell + ' col-span-2 max-md:order-1 md:align-middle'}>
          <label className="flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium hover:bg-accentSoft md:justify-center">
            <input type="checkbox" title={koreanLabel} aria-label={name + ' ' + koreanLabel}
              aria-describedby="worker-korean-help" checked={row?.force_korean === true}
              className="h-5 w-5 shrink-0 accent-accent disabled:opacity-60" disabled={disabled || saving}
              onChange={event => save({ force_korean: event.target.checked })} />
            <span className="md:hidden">{koreanLabel}</span>
          </label>
        </td>
        <td className={cell + ' col-span-2 max-md:order-1'}><div className={pair}>
          <CellSelect {...common} disabled={disabled || !!options.equipmentError} column="default_equipment_id"
            label="담당 설비" value={equipment} options={choices} />
          <div className="flex min-h-9 flex-wrap items-center gap-1">
            {duties.map(([key, label]) => {
              const active = row?.[key] ?? (key === 'handles_defects' ? row?.defect_enabled : null) ?? true;
              return <button type="button" key={key} aria-label={name + ' ' + label} aria-pressed={active}
                disabled={saving || disabled} onClick={() => save({ [key]: !active })}
                className={'min-h-8 grow rounded-md border px-1 text-xs disabled:opacity-60 ' +
                  (active ? 'border-accent/25 bg-accentSoft font-medium text-accent' : 'border-border bg-surface text-muted line-through')}>
                {label}
              </button>;
            })}
          </div>
        </div></td>
        <td className={cell}><div className={pair}>
          <CellText {...common} column="phone_number" value={row?.phone_number} label="연락처" />
          <CellText {...common} column="note" value={row?.note} label="메모" />
        </div></td>
        <td className={cell + ' col-span-2 max-md:order-2'}>
          <div className="flex flex-wrap items-center gap-2 md:flex-col md:items-start md:gap-0.5">
            <label className="flex min-h-7 items-center gap-1.5 text-xs">
              <input type="checkbox" aria-label={name + ' 제외'} className="h-4 w-4 accent-accent"
                disabled={disabled || saving} checked={!!row?.excluded}
                onChange={event => save({ excluded: event.target.checked })} />
              집계 제외
            </label>
            <span className={'text-xs ' + statusColor[status.tone]}>{saving ? '저장 중…' : status.label}
              {!saving && row && isWorkerSetupIncomplete(row) ? ' · 미설정' : ''}
            </span>
            <button type="button" aria-expanded={expanded} aria-label={name + ' 설비 접근 및 숨김'}
              onClick={() => setExpanded(!expanded)} className="flex min-h-7 items-center gap-1 text-xs text-accent">
              추가 설정 <ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
            </button>
          </div>
        </td>
      </tr>
      {expanded && <tr className="block border-b border-border bg-surface2/50 md:table-row">
        <td colSpan={labels.length} className="block p-3 md:table-cell">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 grow bg-surface">
              <WorkerEquipmentAccessFields value={row || {}} equipment={options.equipmentList}
                disabled={saving || disabled || !!options.equipmentError} onChange={save} />
            </div>
            <button type="button" disabled={saving || disabled} onClick={hide}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-surface p-3 text-sm text-danger disabled:opacity-50">
              <EyeOff size={16} /> {row?.removed ? '숨김 해제' : '목록에서 숨김'}
            </button>
          </div>
        </td>
      </tr>}
    </Fragment>
  );
});

export default function WorkerGrid({ names, directoryMap, saving, disabled, selected, toggle, allSelected, toggleAll, onSave, options, emptyLabel, updates }) {
  const month = formatKstISODate(new Date()).slice(0, 7);
  return (
    <div className="overflow-auto rounded-xl border border-border bg-surface shadow-card md:max-h-[max(55vh,25rem)]">
      {[['grid-nationality', options.nationalityChoices], ['grid-process', options.processChoices], ['grid-organization', options.organizationChoices]].map(([id, choices]) =>
        <datalist key={id} id={id}>{choices.map(value => <option key={value} value={value} />)}</datalist>)}
      <table className={'block w-full text-left text-sm md:table md:table-fixed ' + (trackUpdates ? 'md:min-w-[89.5rem]' : 'md:min-w-[79.5rem]')}>
        <thead className="sticky top-0 z-20 hidden bg-surface2 text-xs text-muted md:table-header-group">
          <tr>{labels.map((label, index) =>
            <th key={label} className={widths[index] + ' border-b border-border px-2 py-3 font-medium ' +
              (index === 0 ? 'sticky left-0 z-10 bg-surface2 pl-3' : label === koreanLabel ? 'break-keep text-center' : '')}>
              {index === 0 && <input type="checkbox" checked={allSelected} disabled={disabled || !names.length}
                onChange={toggleAll} aria-label="현재 목록 전체 선택" className="mr-2 h-4 w-4 align-middle accent-accent" />}
              {label}
            </th>)}</tr>
        </thead>
        <tbody className="block md:table-row-group">
          {names.map(name => <WorkerRow key={name} name={name} row={directoryMap.get(name)}
            saving={saving.has(name)} disabled={disabled} selected={selected.has(name)}
            toggle={toggle} onSave={onSave} options={options} month={month} update={updates?.get(name)} />)}
          {!names.length && <tr><td colSpan={labels.length} className="p-12 text-center text-sm text-muted">{emptyLabel}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
