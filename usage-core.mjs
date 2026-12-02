export const FIELDS = ['inputTokens', 'outputTokens', 'reasoningOutputTokens', 'cacheCreationTokens', 'cacheReadTokens', 'totalTokens'];
export function taipeiDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
export function shiftDate(day, amount) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + amount);
  return d.toISOString().slice(0, 10);
}
export function cleanCounts(source = {}) {
  return Object.fromEntries(FIELDS.map(k => [k, Number.isFinite(source[k]) && source[k] >= 0 ? source[k] : 0]));
}
export function normalize(raw) {
  if (!raw || !Array.isArray(raw.daily)) throw new Error('ccusage 未回傳每日用量資料。');
  return raw.daily.map(day => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date)) throw new Error('ccusage 回傳的日期格式不正確。');
    const models = Object.fromEntries(Object.entries(day.models || {}).map(([name, m]) => [name, { ...cleanCounts(m), isFallback: m.isFallback === true }]));
    return { date: day.date, ...cleanCounts(day), models };
  }).sort((a, b) => a.date.localeCompare(b.date));
}
export function selectDays(days, range, model = '', today = taipeiDate()) {
  const from = range === 'today' ? today : range === '7d' ? shiftDate(today, -6) : range === '30d' ? shiftDate(today, -29) : null;
  return days.filter(d => d.date <= today && (!from || d.date >= from) && (!model || Boolean(d.models[model]))).map(d => {
    if (!model) return d;
    const m = d.models[model];
    return { date: d.date, ...cleanCounts(m), models: m ? { [model]: m } : {}, hasModel: Boolean(m) };
  });
}
export function summarize(days) {
  const result = { ...cleanCounts(), models: Object.create(null), recordedDays: days.length };
  for (const day of days) {
    for (const k of FIELDS) result[k] += day[k] || 0;
    for (const [name, values] of Object.entries(day.models || {})) {
      const current = result.models[name] ||= { ...cleanCounts(), isFallback: false };
      for (const k of FIELDS) current[k] += values[k] || 0;
      current.isFallback ||= values.isFallback === true;
    }
  }
  const input = result.inputTokens + result.cacheCreationTokens + result.cacheReadTokens;
  result.cacheRatio = input ? result.cacheReadTokens / input : null;
  return result;
}
export function chartDays(days, range, today = taipeiDate()) {
  if (!days.length) return [];
  const first = range === 'today' ? today : range === '7d' ? shiftDate(today, -6) : range === '30d' ? shiftDate(today, -29) : days[0].date;
  const lookup = new Map(days.map(d => [d.date, d]));
  const out = [];
  for (let date = first; date <= today && out.length < 5000; date = shiftDate(date, 1)) {
    out.push(lookup.get(date) || { date, ...cleanCounts(), models: {}, missing: true });
  }
  return out;
}
export function modelLabel(name) {
  return name.replace(/^gpt-/, 'GPT-').replace(/-astra$/, ' Astra').replace(/-sol$/, ' Sol').replace(/-luna$/, ' Luna');
}
