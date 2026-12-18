'use client';

import { useRef, useState } from 'react';
import { notifyAction } from '../lib/actionFeedback';
import { photoItemLocked, savePhotoItem } from '../lib/photoItems';

export default function PhotoItemEditor({ record, onItemSaved }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const saved = String(record.item_id ?? '').trim();
  const value = draft?.value ?? saved;
  const itemId = value.trim();
  const stale = draft && draft.original !== saved;
  const locked = photoItemLocked(record);
  if (locked || !record.image_url || !onItemSaved) {
    return <p className="break-all text-sm font-semibold">품번 {saved || '미등록'}{locked && ' · MES 지정'}</p>;
  }

  async function submit(event) {
    event.preventDefault();
    if (busy.current || stale || !itemId || itemId === saved) return;
    if (itemId.length > 80 || /\p{Cc}/u.test(itemId)) return setError('품번은 제어 문자 없이 80자 이내로 입력하세요.');
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const result = await savePhotoItem(record, record.recordType, itemId);
      onItemSaved(record.recordType, result);
      setDraft(null);
      notifyAction('사진의 품번을 저장했습니다.');
    } catch (err) {
      setError(err instanceof TypeError ? '응답을 받지 못했습니다. 새로고침 후 품번을 확인하세요.' : err.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-1.5 text-sm">
      <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 font-medium">
          <span className="shrink-0">품번</span>
          <input type="text" autoComplete="off" value={value} maxLength={80} placeholder="품번 입력"
            className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 text-text focus:border-accent"
            onChange={e => {
              setDraft(e.target.value === saved ? null : { original: draft?.original ?? saved, value: e.target.value });
              setError('');
            }} disabled={saving} />
        </label>
        <button type="submit" disabled={saving || stale || !itemId || itemId === saved}
          className="min-h-11 shrink-0 rounded-xl bg-accent px-3 font-semibold text-white disabled:opacity-50">
          {saving ? '저장 중…' : '품번 저장'}
        </button>
      </div>
      {stale ? <p role="alert" className="text-warn">다른 화면에서 품번을 변경했습니다.{' '}
        <button type="button" className="font-semibold underline" onClick={() => { setDraft(null); setError(''); }}>
          {saved || '미등록'} 불러오기
        </button></p> : <p className="text-xs text-muted">같은 사진의 {record.recordType === 'defect' && '불량기록과 '}한도견본에도 반영됩니다.</p>}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </form>
  );
}
