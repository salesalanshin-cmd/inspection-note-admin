import { buildSignalKindsPayload, mergeSignals } from './signalUtils.js';
import { photoStageAt } from '../analytics.js';
import { wallTimeOnWorkDate } from './shift.js';
import { duration } from './noteHours.js';

const names={fives:'3정5S',frequent:'자주검사',defect:'불량',document:'문서 촬영',
  production:'실적',lot_move:'LOT 이동',equipment_check:'설비점검',production_condition:'생산조건'};
const clock=s=>['check_in','clock_in','attendance_in','출근'].includes(String(s.eventType||s.type||'').trim().toLowerCase());
const name=s=>!s?null:clock(s)?'출근 체크':s.worklog?'작업일보':s.final?'자주검사 종품':names[s.type] || s.type;
const hour=3600000;
export function estimateNoteDay(options) {
  const {workDate,signals=[],alerts=[]}=options;
  const defaultShift=['day','night'].includes(options.defaultShift)?options.defaultShift:null;
  const anchor=Date.parse(workDate+'T08:00:00+09:00');
  const all=signals.map(s=>({...s,t:Date.parse(s.at)})).filter(s=>Number.isFinite(s.t)).sort((a,b)=>a.t-b.t);
  const window=(lo,hi)=>all.filter(s=>s.t>=anchor+lo*hour && s.t<anchor+hi*hour);
  // 앞뒤 날짜에서 같은 경계를 사용한다. 07시대 조기 출근 한 건으로
  // 전날 야간조가 생기지 않게 하고, 야간 연속 기록은 시작일에 남긴다.
  function boundary(offset, next) {
    const at=anchor+offset*hour;
    const check=all.find(s=>s.t>=at-hour && s.t<=at+hour/2 && clock(s));
    if (defaultShift) return defaultShift===next?at-2*hour:(check?.t??at+hour/2+1);
    const prior=window(offset-11.5,offset-1);
    const head=window(offset-13,offset-11.5);
    // 전날 20:00 퇴근만으로 오늘 07시대 기록을 야간으로 넘기지 않는다.
    const started=head.some(clock) || (head.length && (next==='night' || all.some(s=>s.t===at)));
    if (!prior.length && !started) return at-hour;
    if (check) return check.t;
    const nearEnd=prior.at(-1)?.t>=at-2*hour || window(offset-1,offset).length>0;
    return nearEnd?at+hour/2+1:at+1;
  }
  const from=boundary(0,'day'), change=boundary(12,'night'), until=boundary(24,'day');
  const day=all.filter(s=>s.t>=from && s.t<change);
  const night=all.filter(s=>s.t>=change && s.t<until);
  const span=list=>list.length?list.at(-1).t-list[0].t:0;
  const recent=options.recentShifts?.[0];
  function inferShift() {
    if (!day.length && !night.length) return (recent?.shift||recent)==='night'?'night':'day';
    if (night.some(clock)!==day.some(clock)) return night.some(clock)?'night':'day';
    if ((span(night)>=2*hour)!==(span(day)>=2*hour)) return span(night)>=2*hour?'night':'day';
    if (night.length!==day.length) return night.length>day.length?'night':'day';
    return span(night)>span(day)?'night':'day';
  }
  const shift=defaultShift || inferShift();
  const late=shift==='night';
  const offset=late?12:0;
  const start=anchor+offset*hour, end=start+12*hour;
  const policy=late?options.nightPolicy:options.dayPolicy;
  const hm=policy?.work_end_time || (late?'08:00':'20:00');
  const regularEnd=+wallTimeOnWorkDate(workDate,hm,late && parseInt(hm,10)<20?1:0);
  const threshold=policy?.ot_threshold_time || (late?'06:00':'18:00');
  const thresholdAt=+wallTimeOnWorkDate(workDate,threshold,late && parseInt(threshold,10)<20?1:0);
  let records=late?night:day;
  // Surface out-of-shift evidence without inventing a schedule or assigning pay.
  const outside=!!defaultShift && !records.length && (late?day:night).length>0;
  if (outside) records=late?day:night;
  const ignored=all.filter(s=>s.t>end+hour/2 && s.t<end+hour);
  const removed=records.filter(s=>s.t>regularEnd+hour/2);
  const dropped=!outside && removed.length===1 && records.length>1;
  if (dropped) records=records.filter(s=>s!==removed[0]);
  const first=records.find(clock) || records[0];
  const last=records.at(-1);
  if (last?.type==='frequent') last.final=photoStageAt(new Date(anchor+4*hour),shift,last.t)==='종품';
  const flags=outside?['지정 근무조 밖 기록 · 확인 필요']:[];
  if (records.length===1) flags.push('기록 1건 · 확인 필요');
  else if (first && last.t-first.t<2*hour) flags.push('기록 간격 2시간 미만 · 확인 필요');
  if (alerts.some(t=>t>=start-2*hour && t<=end+hour/2)) flags.push('공용 기기 전환 · 확인 필요');
  if (day.length && night.length) flags.push('주야간 기록 혼재 · 확인 필요');
  const clockIn=first && !outside?Math.max(start,first.t):null;
  const clockOut=last?(last.final||last.worklog?last.t:Math.min(last.t,regularEnd)):null;
  const present=!outside && records.length>=2 && last.t-first.t>=2*hour && clockOut>clockIn;
  if (first && !present && !flags.length) flags.push('시간 범위 확인 필요');
  const iso=t=>t==null?null:new Date(t).toISOString();
  const input=iso(clockIn),output=present?iso(clockOut):null;
  // 조를 이미 판정했으므로 기존 근태 시간창으로 다시 자르지 않는다.
  const groups=mergeSignals(records,policy?.signal_merge_minutes??10);
  const signalKinds=buildSignalKindsPayload({...groups,rawSignals:records,clockInAt:input,clockOutAt:output});
  const rationale={version:'note19',rule:defaultShift?'지정 근무조':'기록 시각 기준',shift,flags,
    daySignalCount:late||outside?day.length:records.length,nightSignalCount:late&&!outside?records.length:night.length,
    signalMergedCount:groups.mergedCount,firstKind:name(first),lastKind:name(last),
    firstSignalAt:iso(first?.t),lastSignalAt:iso(last?.t),signalRawCount:records.length,
    clockInAt:input,clockOutAt:output,autoComment:outside?'작업자 관리에서 지정한 근무조를 확인하세요.':[first && first.t<start?'조기 기록은 근무 시작부터 계산':null,
      dropped||ignored.length===1?'종료 후 단독 기록 제외':null,last && clockOut<last.t?'정규 종료로 제한':null].filter(Boolean).join(' · ')};
  const time=duration({work_date:workDate,shift,estimated_clock_in:input,estimated_clock_out:output,judgment_rationale:rationale});
  return {signalKinds,shift,flags,judgment:present?'present':'unconfirmed',firstSignalAt:iso(first?.t),lastSignalAt:iso(last?.t),
    estimatedClockIn:input,estimatedClockOut:output,isOt:present && clockOut>=thresholdAt,clockOutConfirmed:present,
    confidence:!present||flags.length?'low':'medium',judgmentRationale:{...rationale,...time}};
}
