import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateNoteDay } from '../lib/attendance/note19.js';
import { collectSignalsForWorkDate } from '../lib/attendance/signals.js';
import { computeAttendanceForWorkDate } from '../lib/attendance/compute.js';

const workDate = '2026-12-29';
const previous = '2026-12-28';
const next = '2026-12-30';
const at = (time, date = workDate) => new Date(date+'T'+time+':00+09:00').toISOString();
const row = (hm, date, type = 'equipment_check', props = {}) => ({at: at(hm,date),type,...props});
const check = (hm, date) => row(hm,date,'production',{eventType:'check_in'});
const estimate = (signals, opts={}) => estimateNoteDay({workDate,signals,...opts});

test('조기 출근 한 건은 당일 확인 대상으로 남고 전날 야간에 중복되지 않는다', () => {
  for (const early of [row('07:00'), check('07:37'), row('07:59')]) {
    const one = estimate([early]);
    assert.equal(one.shift,'day');
    assert.equal(one.judgment,'unconfirmed');
    assert.equal(one.estimatedClockIn,at('08:00'));
    assert.equal(one.estimatedClockOut,null);
    assert.equal(one.signalKinds.rawCount,1);
    assert.match(one.flags.join(' '), /1건/);
    assert.equal(estimate([early],{workDate:previous}).signalKinds.rawCount,0);
  }
});

test('전날 20시 퇴근과 다음날 조기 출근, 양쪽 경계의 기록을 한 번만 센다', () => {
  const signals = [row('08:00'),row('20:00'),row('07:48',next),row('17:54',next)];
  const first=estimate(signals);
  const second=estimate(signals,{workDate:next});
  assert.equal(first.judgment,'present');
  assert.equal(first.estimatedClockOut,at('20:00'));
  assert.equal(first.judgmentRationale.minutes,660);
  assert.equal(second.firstSignalAt,at('07:48',next));
  assert.equal(second.judgmentRationale.minutes,525);
  assert.equal(first.signalKinds.rawCount+second.signalKinds.rawCount,4);
});

test('야간 자정 이후만 있는 기록을 전날에 붙이고 연속 종품 기록을 보존한다', () => {
  const signals=[row('00:30',next),row('03:41',next),row('07:50',next,'frequent')];
  const result=estimate(signals);
  assert.equal(result.shift,'night');
  assert.equal(result.judgment,'present');
  assert.equal(result.judgmentRationale.lastKind,'자주검사 종품');
  assert.equal(result.estimatedClockOut,at('07:50',next));
  assert.equal(result.judgmentRationale.breakMinutes,30);
  assert.equal(estimate(signals,{workDate:next}).signalKinds.rawCount,0);
});

test('야간 조기 출근과 야간 단독 체크의 시각만 정규 시작으로 제한한다', () => {
  const initial = estimate([check('19:35')]);
  assert.equal(initial.shift,'night');
  assert.equal(initial.estimatedClockIn,at('20:00'));
  assert.equal(initial.estimatedClockOut,null);
  const done = estimate([check('19:35'),row('23:16'),row('03:04',next),row('08:00',next)]);
  assert.equal(done.shift,'night');
  assert.equal(done.judgmentRationale.minutes,660);
  assert.equal(done.signalKinds.rawCount,4);
  assert.equal(done.judgmentRationale.nightSignalCount,4);
});

test('지정 근무조가 혼재 기록과 최근 근무조에 우선하고 자동은 실제 시간 패턴을 따른다', () => {
  const signals=[row('08:20'),row('12:00'),row('17:54'),check('19:57'),row('03:15',next)];
  const day=estimate(signals,{defaultShift:'day',recentShifts:['night']});
  const night=estimate(signals,{defaultShift:'night',recentShifts:['day']});
  assert.equal(day.shift,'day');
  assert.equal(day.judgment,'present');
  assert.equal(day.estimatedClockOut,at('17:54'));
  assert.equal(night.shift,'night');
  assert.match(night.flags.join(' '), /혼재/);
  assert.equal(night.signalKinds.rawCount,2);
  assert.equal(night.judgmentRationale.firstKind,'출근 체크');
  assert.equal(estimate(signals,{defaultShift:'auto'}).shift,'night');
  assert.equal(estimate([],{recentShifts:['night']}).shift,'night');
});

test('출근 체크 우선, 두 시간 경계, 공용 기기 검수와 집계 근거가 일치한다', () => {
  const signals=[row('07:53'),check('08:13'),row('10:12')];
  assert.equal(estimate(signals).judgment,'unconfirmed');
  signals.push(row('10:13'));
  const result=estimate(signals,{alerts:[Date.parse(at('08:15'))]});
  assert.equal(result.estimatedClockIn,at('08:13'));
  assert.equal(result.judgment,'present');
  assert.match(result.flags.join(' '), /공용 기기/);
  assert.equal(result.signalKinds.rawCount,4);
  assert.equal(result.signalKinds.mergedCount,3);
  assert.equal(result.signalKinds.mergedCount,result.judgmentRationale.signalMergedCount);
  assert.equal(result.signalKinds.clockInAt,result.estimatedClockIn);
  assert.equal(result.signalKinds.clockOutAt,result.estimatedClockOut);
});

test('정규 종료 30분 경계에서 종품·작업일보만 실제 시각, 외딴 늦은 사진은 제외한다', () => {
  const start=[row('08:00'),row('19:13')];
  for (const last of [row('20:09',workDate,'frequent'),row('20:30',workDate,'document',{worklog:true})]) {
    assert.equal(estimate([...start,last]).estimatedClockOut,last.at);
  }
  assert.equal(estimate([...start,row('20:30')]).estimatedClockOut,at('20:00'));
  const late=estimate([...start,row('20:31')]);
  assert.equal(late.estimatedClockOut,at('19:13'));
  assert.equal(late.signalKinds.rawCount,2);
  const short=estimate([row('08:04'),row('16:53'),row('17:31')],{dayPolicy:{work_end_time:'17:00'}});
  assert.equal(short.estimatedClockOut,at('16:53'));
  assert.equal(short.signalKinds.rawCount,2);
});

// 읽기만 가능한 가상 조회기. 저장 방식을 호출하면 테스트에서 즉시 실패한다.
function client(tables) {
  return {from(table) {
    let data=tables[table] || [];
    const value=(row,col)=>col.split('.').reduce((item,key)=>item?.[key],row);
    function where(col,test) { data=data.filter(r=>test(value(r,col))); return q; }
    const q={
      select:()=>q, order:()=>q,
      eq:(col,v)=>where(col,x=>x===v),neq:(col,v)=>where(col,x=>x!==v),
      not:(col,_,v)=>where(col,x=>x!==v),is:(col,v)=>where(col,x=>x===v),
      gte:(col,v)=>where(col,x=>x>=v),lt:(col,v)=>where(col,x=>x<v),lte:(col,v)=>where(col,x=>x<=v),
      or:()=>where('is_deleted',x=>!x),
      range:(a,b)=>{data=data.slice(a,b+1);return q;},
      then:(resolve,reject)=>Promise.resolve({data,error:null}).then(resolve,reject),
    };
    return q;
  }};
}

test('지연 사진은 촬영일에만 집계하고 구형 사진만 등록시각을 사용한다', async () => {
  const base={worker_name:'A',company_id:'company'};
  const db=client({
    good_reports:[
      {...base,id:1,captured_at:at('08:13'),created_at:at('20:41',next)},
      {...base,id:2,captured_at:at('07:00',previous),created_at:at('08:00')},
      {...base,id:3,captured_at:null,created_at:at('09:13')},
      {...base,id:4,captured_at:at('21:00'),created_at:at('21:00'),is_deleted:true},
    ],
    defect_reports:[{...base,id:5,captured_at:at('17:54'),created_at:at('12:00',next)}],
  });
  const result=await collectSignalsForWorkDate(db,'company',workDate,[base],true);
  assert.deepEqual(result.get('A').map(s=>s.at),[at('08:13'),at('09:13'),at('17:54')]);
});

test('재계산 미리보기에서 취소 사진을 무시하고 검수된 관리자 값은 보존한다', async t => {
  const old=process.env.NEXT_PUBLIC_COMPANY_CODE;
  process.env.NEXT_PUBLIC_COMPANY_CODE='dkmetal';
  t.after(()=>{if(old===undefined) delete process.env.NEXT_PUBLIC_COMPANY_CODE;else process.env.NEXT_PUBLIC_COMPANY_CODE=old;});
  const a={worker_name:'A',company_id:'company',process:'주조'};
  const b={...a,worker_name:'B'};
  const headers={...a,kind:'equipment_check',round_status:'confirmed'};
  const db=client({
    worker_directory:[a,b],attendance_daily:[{...b,work_date:workDate,reviewed:true,estimated_clock_out:at('17:49'),judgment:'present'}],
    note_shift_review:[{...a,id:1,observed_at:at('08:03')}],
    inspection_photos:[
      {...a,id:1,worker_name:null,inspection_headers:headers,status:'active',captured_at:at('08:00')},
      {...a,id:2,inspection_headers:{...headers,round_status:'cancelled'},status:'active',captured_at:at('19:03')},
    ],
    fives_reports:[{...a,id:1,created_at:at('17:54')}],
  });
  const [one,two]=await computeAttendanceForWorkDate(db,'company',workDate,{preview:true,overwriteReviewed:true});
  assert.equal(one.judgment_rationale.minutes,525);
  assert.equal(one.signal_kinds.rawCount,2);
  assert.equal(one.judgment_rationale.lastKind,'3정5S');
  assert.match(one.flags.join(' '), /공용 기기/);
  assert.equal(two.estimated_clock_out,at('17:49'));
  assert.equal(two.reviewed,true);
});

test('지정 주간조가 근무 시작 1시간 전에 찍은 사진도 출근 근거로 사용한다',()=>{
  const record=estimate([row('06:47'),row('09:51'),row('17:54')],{defaultShift:'day'});
  assert.equal(record.firstSignalAt,at('06:47'));
  assert.equal(record.estimatedClockIn,at('08:00'));
  assert.equal(record.judgmentRationale.minutes,525);
});

test('지정 주간조가 야간에만 기록한 경우 원본 근거는 남기고 출근 판정은 보류한다',()=>{
  const r=estimate([row('21:12'),row('23:28')],{defaultShift:'day'});
  assert.equal(r.firstSignalAt,at('21:12'));
  assert.equal(r.judgment,'unconfirmed');
  assert.equal(r.estimatedClockIn,null);
  assert.equal(r.judgmentRationale.nightSignalCount,2);
  assert.equal(r.judgmentRationale.daySignalCount,0);
  assert.match(r.flags[0],/지정 근무조 밖/);
});
