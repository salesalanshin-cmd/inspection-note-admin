import test from 'node:test';
import assert from 'node:assert/strict';
import { changesMesWorker, createWorkerChanges, planWorkerUpload, queueWorkerWrite, saveWorkerBatch } from '../lib/workerChanges.js';

test('Korean UI preference is account-scoped and never resets the regular language or sends MES updates', () => {
  const current = { worker_name:'A', lang:'th', nationality:'태국', force_korean:true };
  assert.equal(changesMesWorker(current,{force_korean:false}), false);
  assert.equal(changesMesWorker({...current,force_korean:false},{force_korean:true}),false);
  assert.equal(createWorkerChanges('B',{lang:'vi',force_korean:true}).force_korean,true);
  const [update] = planWorkerUpload([{rowNumber:1,name:'A',patch:{lang:'vi'}}],[current]);
  assert.deepEqual(update.patch,{lang:'vi'});
  assert.deepEqual({...current,...update.patch},{...current,lang:'vi',force_korean:true});
});

const data = [
  { worker_name: '김가람', organization: 'A', lang: 'ko', handles_fives: true },
  { worker_name: '이보람', excluded: true },
  { worker_name: '최나래', removed: true },
  { worker_name: '정상우', note: '퇴사' },
];
const item = (name, patch = {}, rowNumber = 2) => ({ rowNumber, name, patch });

test('과거 검사 이력의 미등록 이름은 명단을 그대로 다시 올려도 신규 등록하지 않음', () => {
  const names = ['기록만'];
  assert.equal(planWorkerUpload([item('기록만')], data, names)[0].status, 'unchanged');
  assert.equal(planWorkerUpload([item('기록만', { organization: 'A' })], data, names)[0].status, 'new');
});

test('엑셀 미리보기는 채운 값 중 변경된 필드만 수정하고 기존 값과 신규 행을 구분', () => {
  const [update, fresh] = planWorkerUpload([
    item('김가람', { organization: 'A', handles_fives: false, lang: 'vi' }), item('새작업자', {}, 3),
  ], data);
  assert.equal(update.status, 'update');
  assert.deepEqual(update.patch, { handles_fives: false, lang: 'vi' });
  assert.equal(fresh.status, 'new');
  assert.equal(planWorkerUpload([item('김가람', { lang: 'ko' })], data)[0].status, 'unchanged');
  const patch = createWorkerChanges(fresh.name, { phone_number: '01001112222' });
  assert.equal(patch.phone_number, '01001112222');
  assert.equal(patch.removed, false);
  assert.equal(patch.handles_fives, true);
  assert.ok(!('company_id' in patch || 'worker_name' in patch));
});

test('모호한 작업자명, 파일 내 중복 및 상태 변경을 차단', () => {
  for (const name of ['김 가람', '이보람', '최나래', '정상우']) {
    assert.equal(planWorkerUpload([item(name, { lang: 'th' })], data)[0].status, 'error');
  }
  assert.ok(planWorkerUpload([item('ABC'), item('a b c')], data).every(row => row.status === 'error'));
  assert.equal(planWorkerUpload([item('Kim')], [{ worker_name: 'Kim' }, { worker_name: 'K IM' }])[0].status, 'error');
  for (const name of ['김가람', '신규']) {
    assert.equal(planWorkerUpload([item(name, { note: '퇴사' })], data)[0].status, 'error');
  }
  assert.equal(planWorkerUpload([{ ...item('신규'), error: '잘못된 값' }], data)[0].message, '잘못된 값');
});

test('연동 대상은 신규와 MES 관련 변경만 포함하고 불확실한 저장은 재시도하지 않음', async () => {
  assert.equal(changesMesWorker(data[0], { lang: 'vi', organization: 'B' }), false);
  assert.equal(changesMesWorker(data[0], { display_name: '테스트' }), true);
  const calls = [];
  const progress = [];
  const rows = planWorkerUpload([item('신규'), item('김가람', { lang: 'vi' }), item('오류'), item('나중')], data);
  const result = await saveWorkerBatch(rows, async name => {
    calls.push(name);
    if (name === '오류') throw new Error('연결 끊김');
    return { worker_name: name };
  }, value => progress.push(value));
  assert.deepEqual(calls, ['신규', '김가람', '오류']);
  assert.deepEqual(progress, [1, 2]);
  assert.equal(result.saved.length, 2);
  assert.equal(result.failed.name, '오류');
  assert.deepEqual(result.syncNames, ['신규']);
});

test('같은 작업자의 빠른 입력은 순서대로 저장하고 앞 작업 실패 시 후속 쓰기를 중단', async () => {
  const pending = new Map();
  const order = [];
  let finish;
  const first = queueWorkerWrite(pending, 'A', () => new Promise(resolve => { finish = () => { order.push(1); resolve(); }; }));
  const second = queueWorkerWrite(pending, 'A', () => order.push(2));
  await queueWorkerWrite(pending, 'B', () => order.push(0));
  assert.deepEqual(order, [0]);
  finish();
  await Promise.all([first, second]);
  assert.deepEqual(order, [0,1,2]);
  const results = await Promise.allSettled([
    queueWorkerWrite(pending, 'A', () => { throw new Error('저장 중단'); }),
    queueWorkerWrite(pending, 'A', () => order.push(3)),
  ]);
  assert.ok(results.every(result => result.status === 'rejected'));
  assert.deepEqual(order, [0,1,2]);
  assert.equal(pending.size, 0);
});
