'use client';

import { useEffect, useState } from 'react';
import { addKstDays, formatKstISODate } from '../kst';
import { fetchAttendanceDaily } from './clientApi';
import { indexAttendanceByWorker } from './resolveRecordShift';

const EMPTY = new Map();

// 전날 야간 근무자가 당일 아침에 찍은 사진까지 같은 근무일에 묶는다.
export async function loadAttendanceDailyMap(start, end, { workerName, inspection = false } = {}) {
  const from = formatKstISODate(addKstDays(`${start}T12:00:00+09:00`, -1));
  // 마지막 근무일의 다음 날 08시 전후 사진은 양일의 근태를 함께 보고 귀속한다.
  const to = inspection ? formatKstISODate(addKstDays(end, 1)) : end;
  const fields = 'id,worker_name,work_date,shift,judgment,reviewed,first_signal_at,last_signal_at';
  const { rows, truncated } = await fetchAttendanceDaily({
    from, to, workerName,
    columns: inspection ? fields : fields + ',signal_kinds,company_id',
  });
  if (truncated) throw new Error('근태 조회 범위를 줄여 주세요.');
  return indexAttendanceByWorker(rows);
}

export function useAttendanceDailyMap(start, end, { enabled = true, workerName, inspection = false } = {}) {
  const [map, setMap] = useState(EMPTY);

  useEffect(() => {
    if (!enabled || !start || !end || start > end) {
      setMap(EMPTY);
      return undefined;
    }
    let cancelled = false;
    loadAttendanceDailyMap(start, end, { workerName, inspection })
      .then(result => { if (!cancelled) setMap(result); })
      .catch(() => { if (!cancelled) setMap(EMPTY); });
    return () => {
      cancelled = true;
    };
  }, [start, end, enabled, workerName, inspection]);

  return map;
}
