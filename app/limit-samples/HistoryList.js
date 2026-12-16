import { useState } from 'react';
import { CheckCircle2, Printer } from 'lucide-react';
import { Photo, secondary } from './shared';
import {
  Change, RecordDialog, control, label, panel, photoUrl, sourceLabel, timestamp, useCatalogSave,
} from './catalog';
import TrainingSheet from './TrainingSheet';

const channels = { training: '교육', mes: 'MES 전달' };

function FeedbackDialog({ event, channel, onClose, onSaved }) {
  const { error, setError, saving, save } = useCatalogSave(onSaved);
  const title = channels[channel];
  function submit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const manager = form.get('manager').trim();
    const comment = form.get('comment').trim();
    if (!manager || !comment) return setError('담당자와 처리 내용을 입력하세요.');
    save('PATCH', { id: event.id, channel, manager, comment }, title + ' 완료 이력을 저장했습니다.');
  }
  return (
    <RecordDialog title={title + ' 기록'} onClose={onClose} onSubmit={submit} saving={saving}
      error={error} action={title + ' 완료 저장'}>
      <div className="space-y-4">
        <div className="space-y-2 rounded-xl bg-surface2 p-3 text-sm">
          <p className="font-bold">{event.item_id || '품번 미지정'} · {timestamp(event.created_at)}</p>
          <Change event={event} />
          <p className="whitespace-pre-line">{event.reason}</p>
        </div>
        <p className="text-sm text-muted">
          {channel === 'training'
            ? '실제 교육이 끝난 후 교육 대상과 전달한 내용을 기록하세요. 작업자에게 자동 알림을 보내지 않습니다.'
            : '실제 전달 후 수신 부서와 조치 내용을 기록하세요. 이 버튼으로 자료를 전송하거나 MES 수량을 변경하지 않습니다.'}
        </p>
        <label className={label}>
          <span>{title} 담당자</span>
          <input name="manager" required className={control} autoComplete="off" maxLength={60} placeholder="담당자 이름 입력" />
        </label>
        <label className={label}>
          <span>{title} 내용</span>
          <textarea name="comment" className={control + ' py-2'} required rows={4} maxLength={500} />
        </label>
      </div>
    </RecordDialog>
  );
}

function Action({ event, channel, onClick }) {
  const when = event[channel + '_at'];
  const name = channels[channel];
  return when ? (
    <div className="min-w-0 space-y-1 rounded-xl bg-goodSoft p-3 text-sm">
      <p className="flex items-center gap-1 font-bold text-good">
        <CheckCircle2 size={16} aria-hidden="true" />{name} 완료
      </p>
      <p className="text-xs text-muted">{event[channel + '_manager']} · {timestamp(when)}</p>
      <p className="whitespace-pre-line">{event[channel + '_comment']}</p>
    </div>
  ) : (
    <button className={secondary + ' w-full'} type="button" onClick={onClick}>
      {channel === 'training' ? '교육 완료 기록' : 'MES 전달 기록'}
    </button>
  );
}

export default function HistoryList({ rows, onSaved }) {
  const [selected, setSelected] = useState(null);
  const close = () => setSelected(null);
  return (
    <>
      <ul className="space-y-3">
        {rows.map((event) => (
          <li className={panel + ' grid items-start gap-4 p-4 sm:grid-cols-[9rem_minmax(0,1fr)] xl:grid-cols-[10rem_minmax(0,1fr)_17rem]'} key={event.id}>
            <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-surface2">
              {event.available ? <Photo src={photoUrl(event, true)} alt="판정 사진" />
                : <p className="grid h-full place-items-center px-2 text-center text-xs text-muted">원본 사진 조회 불가</p>}
            </div>
            <div className="space-y-2 text-sm">
              <p className="text-xs text-muted">
                {[timestamp(event.created_at), sourceLabel[event.source_type], '이력 ' + event.version + '회',
                  '관리자 ' + event.manager].join(' · ')}
              </p>
              <h3 className="text-lg font-bold">
                {event.item_id || '품번 미지정'} {event.product_name !== event.item_id && event.product_name}
              </h3>
              <p className="text-sm text-muted">
                {[event.lot_no && 'LOT ' + event.lot_no, event.process !== '없음' && event.process,
                  event.worker_name && '작업자 ' + event.worker_name].filter(Boolean).join(' · ')}
              </p>
              <Change event={event} />
              <p className="whitespace-pre-line">{event.reason}</p>
            </div>
            {event.deleted || event.action === 'delete' || event.action === 'crop' ? (
              <p className="text-sm text-muted sm:col-span-2 xl:col-span-1">
                {event.action === 'crop' ? '사진 원본은 그대로 유지됩니다.' : '견본과 AI 비교에서 제외했습니다. 원본은 보존됩니다.'}
              </p>
            ) : <div className="grid gap-2 sm:col-span-2 sm:grid-cols-3 xl:col-span-1 xl:grid-cols-1">
              <button className={secondary} type="button" onClick={() => setSelected({ event, channel: 'print' })}>
                <Printer size={16} aria-hidden="true" />교육 자료
              </button>
              {event.available && <a href={'/notices?training='+encodeURIComponent(event.id)}
                target="_blank" rel="noopener noreferrer" className={secondary}>앱 교육 공지 작성</a>}
              {Object.keys(channels).map((channel) => (
                <Action key={channel} event={event} channel={channel}
                  onClick={() => setSelected({ event, channel })} />
              ))}
            </div>}
          </li>
        ))}
      </ul>
      {selected && (selected.channel === 'print'
        ? <TrainingSheet event={selected.event} onClose={close} />
        : <FeedbackDialog {...selected} onClose={close} onSaved={(msg) => { close(); onSaved(msg); }} />)}
    </>
  );
}
