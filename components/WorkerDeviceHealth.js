'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { belowMinimum, validPolicy, workerDeviceRows } from '../lib/inspection/deviceHealth';
import { deviceUpdate, matchesUpdate } from '../lib/inspection/deviceUpdates';
import { UpdateBadge } from './WorkerUpdates';
import WorkerMesErrors from './WorkerMesErrors';

const api = '/api/workers/devices';
const button = 'rounded border border-border px-2 py-1 text-sm hover:bg-surface2 disabled:opacity-50';
const td = 'border-b border-border px-2 py-2 align-top';
const calendar = new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'2-digit',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const stamp = value => value ? calendar.format(new Date(value)) : '없음';
const os = {ios:'iOS',android:'Android'};
const permission = {granted:'허용',denied:'거부',undetermined:'미결정',unknown:'확인 불가'};
const eventName = {detected:'스캔 감지',success:'성공',failure:'실패',permission:'권한',lookup:'조회'};
const reason = {qr:'QR',barcode:'바코드',manual:'수동',permission_denied:'권한 거부',not_found:'조회 결과 없음',invalid:'유효하지 않음',network:'네트워크',timeout:'시간 초과',server:'서버 오류',unknown:'원인 미확인'};

async function call(path = '', body, signal) {
  const response = await fetch(api+path,{cache:'no-store',signal,...(body ? {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  } : {})});
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error || '기기 요청에 실패했습니다.');
  return data;
}

function Minimum({platform, current, releases, save, busy}) {
  const initial = current?.min_version || '', initialTarget = current?.install_version || '';
  const [value,setValue] = useState(initial);
  const [target,setTarget] = useState(initialTarget);
  const records = releases.filter(r => r.platform===platform);
  const valid = records.filter(r => r.eligible);
  const chosen = valid.find(r => r.native_version===target);
  const payload = {action:'policy',platform,minVersion:value || null,installVersion:value ? target : null};
  const enabled = validPolicy(payload) && (!value || chosen) &&
    (value!==initial || (value && target!==initialTarget));
  useEffect(() => {setValue(initial);setTarget(initialTarget);},[initial,initialTarget]);
  return <form className="flex flex-wrap items-center gap-2" onSubmit={e => {
    e.preventDefault();
    if (enabled && !busy) save(payload);
  }}>
    <label className="flex items-center gap-2"><b>{os[platform]}</b> 최소 버전
      <input className="w-24 rounded border border-border bg-surface px-2 py-1" value={value} placeholder="미설정"
        pattern="[0-9]{1,6}([.][0-9]{1,6}){0,3}" maxLength={27}
        disabled={!valid.length && !initial} onChange={e => setValue(e.target.value.trim())}/></label>
    {valid.length ? <label>설치 대상 <select className={button} value={chosen ? target : ''} onChange={e => setTarget(e.target.value)}>
      <option value="">선택</option>{valid.map(r => <option key={r.native_version}>{r.native_version}</option>)}
    </select></label> : <span className="text-muted">검증된 설치 경로 없음 · 차단 해제</span>}
    {chosen && <a className="underline" href={chosen.install_url} target="_blank" rel="noreferrer">설치 경로 · {stamp(chosen.valid_until)}까지</a>}
    {records.filter(r => !r.eligible).map(r => <span key={r.native_version} className="text-muted">
      {r.native_version} ({r.native_build}) · 현장 설치 미검증</span>)}
    <button className={button} disabled={busy || !enabled}>저장</button>
  </form>;
}

export function useWorkerDevices(track) {
  const [open,setOpen] = useState(false);
  const [errorDevice,setErrorDevice] = useState(null);
  const [state,setState] = useState(null);
  const [tick,setTick] = useState(0);
  const [loading,setLoading] = useState(track);
  const [error,setError] = useState('');
  const active = track || open;
  useEffect(() => {
    if (!active) return;
    const c = new AbortController();
    setError('');setLoading(true);
    call('',null,c.signal).then(s => {if (!c.signal.aborted) setState(s);})
      .catch(e => {if (!c.signal.aborted) setError(e.message);})
      .finally(() => {if (!c.signal.aborted) setLoading(false);});
    return () => c.abort();
  },[active,tick]);
  return { track, open, setOpen, state, loading, error, tick, errorDevice, setErrorDevice, refresh: () => setTick(n => n+1) };
}

export default function WorkerDeviceHealth({names, health}) {
  const { track, open, setOpen, state, tick, refresh, loading } = health;
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const [detailId,setDetailId] = useState(null);
  const [detail,setDetail] = useState(null);
  const [onlyPending,setOnlyPending] = useState(false);
  useEffect(() => {
    if (!open || !detailId) return;
    const c = new AbortController();
    setDetail(null);
    call('?id='+detailId,null,c.signal).then(s => {if (!c.signal.aborted) setDetail(s);})
      .catch(e => {if (!c.signal.aborted) setError(e.message);});
    return () => c.abort();
  },[open,detailId,tick]);
  async function save(body) {
    if (busy) return;
    setBusy(true);setMessage('');setError('');
    try {
      await call('',body);
      setMessage(body.action==='request'?'다음 접속 시 진단을 요청했습니다.':'최소 버전을 저장했습니다.');
      refresh();
    } catch(e) {setError(e.message+' 저장 여부는 새로고침으로 확인해주세요.');}
    finally {setBusy(false);}
  }
  const devices = state ? workerDeviceRows(names,state.devices).filter(d =>
    !onlyPending || matchesUpdate(deviceUpdate(d.id ? d : null, state).status, 'pending')) : [];
  return <section className="space-y-3 border-y border-border py-3 text-sm">
    <div className="flex items-center justify-between gap-2">
      <h2 className="font-semibold">작업자별 앱 · 기기 상태</h2>
      <div className="flex gap-2">
        {open && <button className={button} title="기기 상태 새로고침" aria-label="기기 상태 새로고침"
          disabled={busy || loading} onClick={() => {setMessage('');setError('');refresh();}}><RefreshCw size={16}/></button>}
        <button className={button} aria-expanded={open} onClick={() => setOpen(!open)}>{open?'접기':'기기 목록 열기'}</button>
      </div>
    </div>
    {open && <>
      {error && <p role="alert" className="text-danger">{error}</p>}
      {message && <p role="status">{message}</p>}
      {health.error && <p role="alert" className="text-danger">{health.error}</p>}
      {loading && <p role="status">기기 상태 조회 중…</p>}
      {state && <>
        {track && <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted">상단 작업자 필터와 별도로 이전 기기와 작업자 미선택 기기까지 표시합니다.</span>
          <label className="inline-flex min-h-9 items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-accent" checked={onlyPending} onChange={e => setOnlyPending(e.target.checked)} />
            미반영 기기만
          </label>
        </div>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[64rem] text-left text-sm">
            <thead className="bg-surface2"><tr>{['작업자','앱 버전 / 빌드',...(track ? ['업데이트 (KST)'] : []),'OS · 모델','마지막 접속 (KST)','마지막 성공 스캔 (KST)','설비 캐시 / 카메라','진단'].map(h =>
              <th key={h} className={td}>{h}</th>)}</tr></thead>
            <tbody>{devices.map(d => {
              const info=d.info || {}, old=belowMinimum(info.appVersion,state.policies[info.platform]);
              return <tr key={d.id || 'worker:'+d.worker_name} className={old?'bg-dangerSoft':''}>
                <td className={td}>{d.worker_name || '작업자 미선택'}</td>
                {!d.id ? <td colSpan={track ? 7 : 6} className={td+' text-muted'}>보고한 기기 없음</td> : <>
                  <td className={td+(old?' font-semibold text-danger':'')}>{info.appVersion || '미확인'} / {info.build || '-'}
                    {old && <div>최소 {state.policies[info.platform]} 미달</div>}</td>
                  {track && <td className={td}><UpdateBadge update={deviceUpdate(d,state)} detail /></td>}
                  <td className={td}>{os[info.platform]} {info.osVersion || '-'}<div>{info.model || '모델 미확인'}</div></td>
                  <td className={td}>{stamp(d.last_seen)}</td><td className={td}>{stamp(d.last_scan)}</td>
                  <td className={td}><details><summary className="cursor-pointer">{info.masterVersion === d.server_master ? '캐시 일치' : info.masterVersion ? '캐시 불일치' : '캐시 미보고'}</summary>
                    <div className="max-w-[16rem] break-all text-xs">기기 {info.masterVersion || '-'}<br/>접속 시 서버 {d.server_master}</div>
                  </details>카메라 {permission[info.cameraPermission] || '미보고'}</td>
                  <td className={td}><div className="flex flex-wrap gap-2"><button className={button} disabled={busy || d.requested}
                    title={d.requested?'요청 '+stamp(d.requested_at):'다음 접속 때 최근 진단 받기'}
                    onClick={() => save({action:'request',id:d.id})}>{d.requested?'수신 대기':'진단 요청'}</button>
                    {track && <button type="button" className={button+' text-accent'} aria-haspopup="dialog"
                      onClick={() => health.setErrorDevice(d.id)}>MES 통신 오류 이력</button>}
                    {d.received_at && <button className={button} onClick={() => {setDetail(null);setDetailId(detailId===d.id?null:d.id);}}>
                      {detailId===d.id?'닫기':'최근 진단'}</button>}</div>
                    {detailId===d.id && detail?.id===d.id && <div className="mt-2">
                      <b>수신 {stamp(detail.received_at)}</b>{!detail.events?.length && <div>최근 기록 없음</div>}
                      <ol>{detail.events?.map((e,i) => <li key={i}>{stamp(e.at)} · {e.source} · {eventName[e.event]} · {reason[e.code]} · v{e.appVersion || '?'}</li>)}</ol>
                    </div>}</td>
                </>}
              </tr>;
            })}</tbody>
          </table>
          {!devices.length && <div className="py-2">{onlyPending ? '미반영으로 확인된 기기가 없습니다.' : '작업자 또는 보고한 기기가 없습니다.'}</div>}
        </div>
        <details className="space-y-2"><summary className="cursor-pointer font-semibold">최소 네이티브 버전 관리</summary>
          {['ios','android'].map(p => <Minimum key={p} platform={p} current={state.configured[p]} releases={state.releases} save={save} busy={busy}/>)}
        </details>
      </>}
    </>}
    {track && health.errorDevice!=null && <WorkerMesErrors devices={state?.devices || []}
      initialDevice={health.errorDevice} onClose={() => health.setErrorDevice(null)} />}
  </section>;
}
