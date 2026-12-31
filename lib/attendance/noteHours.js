export const reasons=['첫 기록 누락','마지막 기록 누락','야간 귀속','공용 기기 전환','퇴근 후 기록','근무조 정정','현장 확인','기타'];
export function duration(row) {
  const start=Date.parse(row?.estimated_clock_in), end=Date.parse(row?.estimated_clock_out);
  if (!Number.isFinite(start+end) || end<start) return null;
  const raw=(end-start)/60000;
  if (row.judgment_rationale?.version!=='note19') return {minutes:Math.round(raw),breakMinutes:0,legacy:true};
  const meal=Date.parse(row.work_date+'T12:00:00+09:00')+(row.shift==='night'?12:0)*3600000;
  const overlap=Math.max(0,Math.min(end,meal+3600000)-Math.max(start,meal))/60000;
  return {minutes:Math.max(0,Math.floor((raw-overlap+1e-8)/15)*15),breakMinutes:Math.round(overlap)};
}
export function estimateLabel(row) {
  const time=duration(row);
  return time?Math.floor(time.minutes/60)+'시간 '+time.minutes%60+'분'+(time.legacy?' (기존)':''):'—';
}
