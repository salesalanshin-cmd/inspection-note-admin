'use client';

import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMeasurement, readingPoints, readingStatus } from '../../lib/inspection/readingReport';
import { inspectionTime } from '../../lib/inspection/rounds';

function PointDetails({ active, payload }) {
  const photo = payload?.[0]?.payload?.photo;
  if (!active || !photo) return null;
  const { header, reading } = photo;
  return <div className="rounded-xl border border-border bg-surface p-3 text-sm shadow-card">
    <p className="font-bold">LOT {header.lot_no || '미입력'} · {header.part_no || '품번 미입력'}</p>
    <p className="text-muted">{inspectionTime(photo.captured_at)} · {header.equipment_code} · {header.round_no}회차</p>
    <p className="text-accent">{formatMeasurement(reading?.value, reading?.unit)} · {readingStatus(reading)}</p>
  </div>;
}

export default function ReadingTrend({ report, onOpen }) {
  const [series, setSeries] = useState('');
  const choice = report.choices.find(c => c.key === series) || report.choices[0];
  const points = useMemo(() => readingPoints(report.rows, choice), [report, choice]);

  if (!choice) return <p className="rounded-xl border border-border bg-surface p-4 text-sm text-muted">
    그래프에 표시할 수치가 없습니다. 아래 표에서 사진과 판독 상태를 확인하세요.
  </p>;

  function tick(index) {
    const photo = points[index]?.photo;
    if (!photo) return '';
    return inspectionTime(photo.captured_at).slice(5, 10) + ' · ' + (photo.header.lot_no || photo.header.equipment_code);
  }

  return <section className="min-w-0 rounded-2xl border border-border bg-surface p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">LOT별 수치 추이 <span className="text-sm font-normal text-muted">촬영 순서 · {choice.count}건</span></h2>
      <label className="flex max-w-full items-center gap-2 text-sm text-muted">
        <span className="shrink-0">항목·단위</span>
        <select className="min-w-0 rounded-xl border border-border bg-surface px-3 py-2 font-semibold text-text" value={choice.key} onChange={e => setSeries(e.target.value)}>
          {report.choices.map(c => <option key={c.key} value={c.key}>{c.item.process} · {c.item.item_no}. {c.item.title} ({c.unit || '단위 미기록'})</option>)}
        </select>
      </label>
    </div>
    <div className="mt-2 h-52 min-w-0" aria-label={choice.item.title + ' 촬영 순서별 추이'}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 12, right: 18, bottom: 2, left: 0 }} onClick={e => {
          const photo = e?.activePayload?.[0]?.payload?.photo;
          if (photo) onOpen(photo.id);
        }}>
          <CartesianGrid vertical={false} stroke="#D6DEE8" strokeDasharray="4 4"/>
          <XAxis dataKey="index" tickFormatter={tick} minTickGap={24} tickLine={false} fontSize={12} stroke="#506178"/>
          <YAxis domain={['auto', 'auto']} tickLine={false} axisLine={false} fontSize={12} stroke="#506178"/>
          <Tooltip content={<PointDetails />} filterNull={false} />
          <Line name={choice.item.title} dataKey="value" type="linear" stroke="#2456C4" strokeWidth={2}
            isAnimationActive={false} connectNulls={false} dot={points.length < 100 ? { r: 3, fill: '#fff' } : false}
            activeDot={{ r: 5, cursor: 'zoom-in' }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  </section>;
}
