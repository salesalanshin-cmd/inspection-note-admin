import { addIsoDays } from '../inspectionStats.js';

const identity = (...values) => JSON.stringify(values);
const rounded = n => Number.isFinite(n) ? Math.round(n * 100) / 100 : null;

export function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return rounded((sorted[middle] + sorted[sorted.length - 1 - middle]) / 2);
}

function cohorts(summary, key, r14) {
  const { day, items, tonnage } = summary;
  if (key === 'activity' || key === 'ai' || (r14 && ['checks','self'].includes(key))) return [identity(key)];
  if (!day.process || day.process === '미분류') return [];
  if (r14 && day.process.includes('/')) return [];
  if (key !== 'production') return [identity(key, day.process)];
  if (r14 && day.process === '주조') return [identity(key,day.process)];
  const result = [];
  if (items) result.push(identity(key, day.process, 'part', items));
  if (tonnage) result.push(identity(key, day.process, 'tonnage', tonnage));
  if (r14) result.push(identity(key, day.process));
  return result;
}

// Cohorts accumulate one value per worker per eligible workday. Ranking the
// daily averages, rather than all observations, preserves a one-person vote.
function record(groups, summary, r14, daily = false) {
  const { day } = summary;
  for (const metric of day.metrics) {
    if (daily && metric.key !== 'production') continue;
    if (!Number.isFinite(metric.value) || metric.incomplete) continue;
    for (const key of cohorts(summary, metric.key, r14)) {
      if (!groups.has(key)) groups.set(key, new Map());
      const group = groups.get(key);
      if (!group.has(day.name)) group.set(day.name, { name: day.name, display: day.displayName, total: 0, days: 0 });
      const member = group.get(day.name);
      member.total += daily ? rounded(metric.value) : metric.value;
      member.days++;
    }
  }
}

function order(group, lowerFirst) {
  const sign = lowerFirst ? 1 : -1;
  const list = Array.from(group.values(), m => ({ ...m, value: m.total / m.days }));
  list.sort((a, b) => sign * (a.value - b.value) || a.name.localeCompare(b.name, 'ko'));
  const ranked = new Map();
  const top3 = [];
  let prior = null;
  let rank = 0;
  for (const [index, member] of list.entries()) {
    if (prior !== member.value) rank = index + 1;
    prior = member.value;
    if (index < 3 && list.length >= 3) top3.push({ name: member.display, rank });
    ranked.set(member.name, { rank, average: rounded(member.value), days: member.days });
  }
  return { ranked, top3 };
}

export function monthRanker(byDate, start, holidays, admin, r14 = false) {
  const holidaySet = new Set(holidays || []);
  const groups = new Map();
  const lastOutput = new Map();
  let cursor = start.slice(0, 7) + '-01';
  function advance(date) {
    if (!holidays) return;
    while (cursor <= date) {
      if (cursor.endsWith('-01')) {
        groups.clear();
        lastOutput.clear();
      }
      const weekday = new Date(cursor + 'T00:00:00Z').getUTCDay();
      if (weekday > 0 && weekday < 6 && !holidaySet.has(cursor)) {
        for (const summary of byDate.get(cursor) || []) {
          if (!summary.present || !summary.eligible) continue;
          record(groups, summary, r14);
          const output = summary.day.metrics[0];
          if (Number.isFinite(output.value) && !output.incomplete) lastOutput.set(summary.day.name, summary);
        }
      }
      cursor = addIsoDays(cursor, 1);
    }
  }
  // The caller walks dates in order, including across a month boundary.
  return date => {
    advance(date);
    const cache = new Map();
    // Only today's verified output participates in today's ranking. Keep the
    // period average independent so a missing shift never borrows a past rank.
    const daily = new Map();
    if (r14) for (const summary of byDate.get(date) || []) {
      if (summary.eligible) record(daily,summary,true,true);
    }
    return (entry, previous) => {
      const { day, eligible } = entry;
      const usual = previous.filter(row => row && row.day.process === day.process && day.process !== '미분류');
      return day.metrics.map((metric, i) => {
        const item = {
          ...metric, value: rounded(metric.value), median: median(usual.map(row => {
            const previous = row.day.metrics[i];
            return previous.incomplete || previous.unit !== metric.unit ? null : previous.value;
          })),
          percent: null, average: null, sampleSize: 0, top3: [],
        };
        if (!eligible || metric.incomplete) return item;
        if (r14 && metric.key === 'production') {
          const keys = cohorts(entry, metric.key, true);
          const monthly = groups.get(keys.at(-1))?.get(day.name);
          if (monthly) {
            item.average = rounded(monthly.total / monthly.days);
            item.workDays = monthly.days;
          }
          if (!Number.isFinite(item.value)) return item;
          const key = keys.find(k=>daily.get(k)?.size >= 3) || keys.at(-1);
          if (!daily.has(key)) return item;
          if (!cache.has(key)) cache.set(key,order(daily.get(key),false));
          const {ranked,top3} = cache.get(key);
          const member = ranked.get(day.name);
          if (!member) return item;
          item.sampleSize = ranked.size;
          if (ranked.size >= 2) {
            item.rank = member.rank;
            item.percent = Math.max(1,Math.round(member.rank * 100 / ranked.size));
            item.top3 = top3;
          }
          return item;
        }
        if (!holidays) return item;
        // A weekend or holiday must not change the production peer group.
        // Use the last attended output of this month, never a later date.
        const source = metric.key === 'production' && lastOutput.has(day.name)
          ? lastOutput.get(day.name) : entry;
        const keys = cohorts(source, metric.key, r14);
        const [exact, tonnage] = keys;
        // Use the same tonnage when there is no other worker for the item.
        // Two people on exactly the same part are still a cohort of just two.
        const key = r14
          ? keys.find(k => groups.get(k)?.size >= 3 && groups.get(k).has(day.name)) || keys.at(-1)
          : tonnage && (groups.get(exact)?.size || 0) < 2 ? tonnage : exact;
        if (!groups.has(key)) return item;
        if (!cache.has(key)) cache.set(key, order(groups.get(key), metric.key === 'defects' && day.process === '주조'));
        const { ranked, top3 } = cache.get(key);
        const member = ranked.get(day.name);
        item.sampleSize = ranked.size;
        if (!member) return item;
        item.average = member.average;
        item.workDays = member.days;
        if (ranked.size < 3) return item;
        item.percent = Math.max(1, Math.round(member.rank * 100 / ranked.size));
        item.top3 = top3;
        if (admin) item.rank = member.rank;
        return item;
      });
    };
  };
}
