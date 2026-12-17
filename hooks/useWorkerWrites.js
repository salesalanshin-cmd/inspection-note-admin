'use client';

import { useMemo, useRef, useState } from 'react';
import { notifyAction } from '../lib/actionFeedback';
import { changesMesWorker, createWorkerChanges, queueWorkerWrite, saveWorkerBatch } from '../lib/workerChanges';

async function writeWorker(name, existing, patch, mesReady) {
  if (changesMesWorker(existing, patch) && !mesReady) {
    throw new Error('MES 연동 대기 목록을 먼저 새로고침한 뒤 저장하세요.');
  }
  const changes = existing ? patch : createWorkerChanges(name, patch);
  const response = await fetch('/api/workers/manage', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: existing ? 'update' : 'create', name, changes }),
  });
  const result = await response.json();
  if (!response.ok || result.data?.worker_name !== name) {
    throw new Error(result.error || '저장 결과를 확인할 수 없습니다. 목록을 새로고침하세요.');
  }
  return { ...existing, ...changes, worker_name: name };
}

export function useWorkerWrites(initialRows, mes) {
  const pending = useRef(new Map());
  const confirmed = useRef(new Map());
  const batchLock = useRef(false);
  const [savedRows, setSavedRows] = useState(new Map());
  const [saving, setSaving] = useState(new Set());
  const [bulkSaving, setBulkSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const directoryMap = useMemo(() => {
    const map = new Map(initialRows.filter(row => row.worker_name).map(row => [row.worker_name, row]));
    savedRows.forEach((row, name) => map.set(name, row));
    return map;
  }, [initialRows, savedRows]);
  const workerDirectory = useMemo(() => [...directoryMap.values()], [directoryMap]);

  function publish(rows) {
    if (!rows.length) return;
    for (const row of rows) confirmed.current.set(row.worker_name, row);
    setSavedRows(new Map(confirmed.current));
  }

  async function save(name, existing, patch) {
    if (batchLock.current) throw new Error('일괄 저장이 끝난 뒤 다시 시도하세요.');
    setFormError('');
    const task = queueWorkerWrite(pending.current, name, async () => {
      // The previous cell may have created a directory row for a report-only name.
      const current = confirmed.current.get(name) || existing;
      const row = await writeWorker(name, current, patch, mes.ready);
      publish([row]);
      if (changesMesWorker(current, patch)) void mes.sync([name]);
    });
    setSaving(new Set(pending.current.keys()));
    try {
      await task;
    } finally {
      setSaving(new Set(pending.current.keys()));
    }
  }

  async function upsertWorker(name, patch) {
    try {
      await save(name, directoryMap.get(name), patch);
      notifyAction(name + ' 작업자 정보를 저장했습니다.');
      return true;
    } catch (err) {
      setFormError(name + ' · ' + (err.message || '저장에 실패했습니다.'));
      notifyAction(name + ' 작업자 정보를 저장하지 못했습니다.', 'error');
      return false;
    }
  }

  async function saveBatch(rows, progress) {
    if (batchLock.current || pending.current.size) throw new Error('진행 중인 저장이 끝난 뒤 다시 시도하세요.');
    batchLock.current = true;
    setBulkSaving(true);
    setFormError('');
    try {
      const result = await saveWorkerBatch(rows, (name, existing, patch) =>
        writeWorker(name, existing, patch, mes.ready), progress);
      publish(result.saved);
      if (result.syncNames.length) void mes.sync(result.syncNames);
      return result;
    } finally {
      setBulkSaving(false);
      batchLock.current = false;
    }
  }

  return { workerDirectory, directoryMap, saving, bulkSaving, save, upsertWorker, saveBatch, formError, setFormError };
}
