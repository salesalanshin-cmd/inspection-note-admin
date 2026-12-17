import { normalizeWorkerNameKey, buildNewWorkerRow } from './workerBulk.js';
import { hasResignedNote } from './analytics.js';

export function changesMesWorker(existing, patch) {
  return !existing || ['display_name', 'process', 'role', 'removed', 'excluded'].some(
    field => Object.hasOwn(patch, field) && patch[field] !== existing[field]
  );
}

export function createWorkerChanges(name, patch) {
  const { worker_name, company_id, ...defaults } = buildNewWorkerRow({ name });
  return { ...defaults, removed: false, ...patch };
}

// A normalized name is useful for detecting conflicts, but is never enough to
// overwrite an existing person's data. Updates use the exact original key.
export function planWorkerUpload(rows, directory, reportNames = []) {
  const historicalNames = new Set(reportNames);
  const workers = new Map();
  for (const worker of directory) {
    const key = normalizeWorkerNameKey(worker.worker_name);
    if (!workers.has(key)) workers.set(key, []);
    workers.get(key).push(worker);
  }
  const counts = new Map();
  for (const row of rows) {
    const key = normalizeWorkerNameKey(row.name);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return rows.map(({ rowNumber, name, patch, error }) => {
    const key = normalizeWorkerNameKey(name);
    const matches = workers.get(key) || [];
    const existing = matches[0];
    const invalid = message => ({ rowNumber, name, status: 'error', message });
    if (error) return invalid(error);
    if (!key || name.length > 100) return invalid('작업자명은 1~100자로 입력하세요.');
    if (counts.get(key) > 1) return invalid('파일에 같은 이름이 두 번 이상 있습니다.');
    if (matches.length > 1 || (existing && existing.worker_name !== name)) {
      return invalid('띄어쓰기나 대소문자가 비슷한 이름이 있습니다. 원본 이름을 확인하세요.');
    }
    if (!existing) {
      if (historicalNames.has(name) && !Object.keys(patch).length) {
        return { rowNumber, name, status: 'unchanged', message: '검사 기록에만 있는 이름입니다. 등록하려면 다른 칸도 입력하세요.' };
      }
      if (hasResignedNote(patch.note)) return invalid('신규 작업자의 메모에서 퇴사 문구를 확인하세요.');
      return { rowNumber, name, patch, status: 'new' };
    }
    const changes = Object.fromEntries(Object.entries(patch).filter(([field, value]) =>
      value !== existing[field] && !(field === 'default_equipment_id' && String(value) === String(existing[field]))
    ));
    if (!Object.keys(changes).length) return { rowNumber, name, status: 'unchanged', message: '변경 없음' };
    if (existing.removed || existing.excluded || hasResignedNote(existing.note) || hasResignedNote(changes.note)) {
      return invalid('숨김·제외·퇴사 관련 변경은 작업자 목록에서 직접 처리하세요.');
    }
    return { rowNumber, name, existing, patch: changes, status: 'update' };
  });
}

// Do not infer success from HTTP alone. An ambiguous failure stops the batch,
// and previously acknowledged rows must still be shown and synced.
export async function saveWorkerBatch(rows, write, progress) {
  const saved = [];
  const syncNames = [];
  for (const row of rows) {
    try {
      const updated = await write(row.name, row.existing, row.patch);
      saved.push(updated);
      if (changesMesWorker(row.existing, row.patch)) syncNames.push(row.name);
      progress?.(saved.length);
    } catch (error) {
      return { saved, syncNames, failed: row, error: error.message || '저장 결과를 확인할 수 없습니다.' };
    }
  }
  return { saved, syncNames };
}

export function queueWorkerWrite(pending, name, write) {
  const previous = pending.get(name) || Promise.resolve();
  const task = previous.then(write).finally(() => {
    if (pending.get(name) === task) pending.delete(name);
  });
  pending.set(name, task);
  return task;
}
