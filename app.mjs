import { summarize, selectDays, chartDays, modelLabel, taipeiDate } from './usage-core.mjs';
import { usageCsv } from './export.mjs';
import { startUpdates } from './update-ui.mjs';

const $ = id => document.getElementById(id);
const full = n => new Intl.NumberFormat('zh-TW').format(n || 0);
const compact = n => new Intl.NumberFormat('zh-TW', { notation: 'compact', maximumFractionDigits: 2 }).format(n || 0);
const pct = n => new Intl.NumberFormat('zh-TW', { style: 'percent', maximumFractionDigits: 1 }).format(n);
const escape = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ranges = { today: '今天', '7d': '近 7 天', '30d': '近 30 天', all: '全部紀錄' };
const colors = ['#6bdfc7', '#9bb9ee', '#c7afdf', '#ddbd91', '#a3b8c8'];
let data = null;
let range = '7d';
let model = '';
let includeCache = true;
let shown = 10;
let busy = false;
let selected = [];

function setMetric(id, count) {
  $(id).textContent = compact(count);
  $(id).title = `${full(count)} tokens`;
}
function notice(message) {
  $('notice').textContent = message || '';
  $('notice').hidden = !message;
}
async function load(force = false) {
  if (busy) return;
  busy = true;
  $('refresh').disabled = true;
  $('refresh').querySelector('span').textContent = '讀取中…';
  $('updated').textContent = '正在讀取本機紀錄…';
  try {
    const response = await fetch(`/api/usage${force ? '?refresh=1' : ''}`, { signal: AbortSignal.timeout(125000) });
    const next = await response.json();
    if (!response.ok) throw new Error(next.error || '無法讀取用量。');
    data = next;
    const names = [...new Set(data.days.flatMap(d => Object.keys(d.models)))].sort();
    $('model').innerHTML = '<option value="">全部模型</option>' + names.map(name => `<option value="${escape(name)}">${escape(modelLabel(name))}</option>`).join('');
    if (!names.includes(model)) model = '';
    $('model').value = model;
    $('loading').hidden = true;
    $('dashboard').hidden = false;
    const time = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(data.updatedAt));
    $('updated').textContent = `${data.stale ? '上次成功讀取' : '讀取時間'} ${time}`;
    $('source').textContent = `ccusage · ${data.hostName} · 本機紀錄`;
    renderProvenance(data.provenance);
    notice(data.stale ? `更新失敗，目前顯示 ${time} 的資料。${data.error || ''}` : data.warnings?.join(' '));
    render();
  } catch (error) {
    const message = error.name === 'TimeoutError' ? '讀取逾時，請再按一次「重新讀取」。' : (error.message || '讀取失敗，請重試。');
    notice(data ? `更新失敗，目前保留上次資料。${message}` : message);
    $('updated').textContent = data ? '更新失敗 · 顯示上次資料' : '讀取失敗';
    if (!data) {
      $('loading').hidden = true;
      $('dashboard').hidden = true;
    }
  } finally {
    busy = false;
    $('refresh').disabled = false;
    $('refresh').querySelector('span').textContent = '重新讀取';
  }
}

function renderProvenance(info) {
  if (!info) return;
  $('engine-version').textContent = `ccusage ${info.engineVersion}`;
  const labels = { sessions: '使用中紀錄', archived_sessions: '封存紀錄', 'direct-jsonl': '直接讀取紀錄目錄' };
  const states = { available: '目錄存在', missing: '目錄不存在', unreadable: '無法存取', 'not-directory': '不是目錄' };
  $('source-paths').innerHTML = info.sources.map(source => `<div class="source-path"><span>${escape(labels[source.kind] || source.kind)}<span class="path-status">${escape(states[source.status] || source.status)}</span></span><code>${escape(source.path)}</code></div>`).join('');
}

function render() {
  if (!data) return;
  selected = selectDays(data.days, range, model, data.today);
  const summary = summarize(selected);
  setMetric('total', summary.totalTokens);
  setMetric('input', summary.inputTokens);
  setMetric('output', summary.outputTokens);
  $('range-caption').textContent = ranges[range];
  $('reasoning').textContent = `其中推理 ${compact(summary.reasoningOutputTokens)}，已包含`;
  $('reasoning').title = `其中推理 ${full(summary.reasoningOutputTokens)} tokens，已包含在輸出內。`;
  $('cache-ratio').textContent = summary.cacheRatio === null ? '—' : pct(summary.cacheRatio);
  $('cache-detail').textContent = `快取讀取 ${compact(summary.cacheReadTokens)} tokens`;
  $('cache-detail').title = `快取讀取 ${full(summary.cacheReadTokens)} tokens；占比的分母是新增輸入＋快取建立＋快取讀取。`;
  for (const b of $('ranges').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.range === range));
  $('chart-all').setAttribute('aria-pressed', String(includeCache));
  $('chart-active').setAttribute('aria-pressed', String(!includeCache));
  $('cache-legend').hidden = !includeCache;
  renderTrend(selected);
  renderModels(summary);
  renderTable();
  $('export').disabled = selected.length === 0;
}

function renderTrend(days) {
  const series = chartDays(days, range, data.today);
  $('chart-period').textContent = `${ranges[range]} · 台北時間 · tokens／日`;
  if (!series.length) {
    $('chart').innerHTML = '<div class="empty-chart">這段期間沒有本機用量紀錄</div>';
    return;
  }
  const w = Math.max(280, $('chart').clientWidth - 24), h = 225, left = 62, right = 12, top = 16, bottom = 42;
  const plotW = w - left - right, plotH = h - top - bottom;
  const amount = d => includeCache ? d.totalTokens : d.inputTokens + d.outputTokens;
  const max = Math.max(1, ...series.map(amount));
  const ceiling = max * 1.12;
  const slot = plotW / series.length;
  const bw = Math.max(.5, Math.min(34, slot * .58));
  let svg = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${escape(ranges[range])}每日${includeCache ? '含快取總處理量' : '新增輸入與模型輸出'}趨勢，單位為 tokens；無紀錄日期不代表沒有使用。"><text class="axis-title" x="${left}" y="9">tokens</text>`;
  for (let i = 0; i <= 3; i++) {
    const val = ceiling * i / 3;
    const y = top + plotH - plotH * i / 3;
    svg += `<line class="grid-line" x1="${left}" y1="${y}" x2="${w - right}" y2="${y}"/><text x="${left - 9}" y="${y + 3}" text-anchor="end">${escape(compact(val))}</text>`;
  }
  const labelEvery = Math.max(1, Math.ceil(series.length / (w < 420 ? 4 : 7)));
  series.forEach((day, i) => {
    const center = left + slot * (i + .5);
    let y = top + plotH;
    const segments = [[day.inputTokens, '#9bb9ee'], [day.outputTokens, '#6bdfc7']];
    if (includeCache) segments.push([day.cacheReadTokens + day.cacheCreationTokens, '#465c75']);
    for (const [value, fill] of segments) {
      const height = value / ceiling * plotH;
      y -= height;
      svg += `<rect x="${center - bw / 2}" y="${y}" width="${bw}" height="${height}" rx="1.3" fill="${fill}"/>`;
    }
    const missing = day.missing || day.hasModel === false;
    if (missing) svg += `<circle cx="${center}" cy="${top + plotH}" r="1.8" fill="#a5afbd"/>`;
    const tip = missing ? `${day.date}：本機無${model ? '此模型的' : ''}紀錄` : `${day.date}\n新增輸入：${full(day.inputTokens)}\n模型輸出：${full(day.outputTokens)}（其中推理 ${full(day.reasoningOutputTokens)}）\n快取讀取：${full(day.cacheReadTokens)}\n快取建立：${full(day.cacheCreationTokens)}\n${includeCache ? '總處理量' : '輸入＋輸出'}：${full(amount(day))} tokens`;
    svg += `<rect class="bar-hit" x="${center - slot / 2}" y="${top}" width="${slot}" height="${plotH + 4}"><title>${escape(tip)}</title></rect>`;
    if (i % labelEvery === 0 || i === series.length - 1 && series.length > 1 && (series.length - 1) % labelEvery > labelEvery / 2) svg += `<text x="${center}" y="${h - 20}" text-anchor="middle">${day.date.slice(5).replace('-', '/')}</text>`;
  });
  svg += `<text class="axis-title" x="${w - right}" y="${h - 3}" text-anchor="end">日期（台北時間）</text></svg>`;
  $('chart').innerHTML = svg;
}

function renderModels(summary) {
  const entries = Object.entries(summary.models).sort((a, b) => b[1].totalTokens - a[1].totalTokens);
  $('model-count').textContent = `${entries.length} 個模型`;
  $('fallback-note').hidden = !entries.some(([, value]) => value.isFallback);
  if (!entries.length || !summary.totalTokens) {
    $('model-chart').innerHTML = '<div class="empty-chart">這段期間沒有可顯示的模型紀錄</div>';
    return;
  }
  const denominator = summary.totalTokens;
  $('model-chart').innerHTML = `<div class="model-total"><strong>${escape(compact(denominator))}</strong><span>tokens</span></div><div class="distribution" aria-hidden="true">${entries.map(([, m], i) => `<span data-share="${m.totalTokens / denominator}" data-color="${colors[i % colors.length]}"></span>`).join('')}</div><div class="model-list">${entries.map(([name, m], i) => `<div class="model-row"><span class="model-name"><i class="model-dot" data-color="${colors[i % colors.length]}"></i>${escape(modelLabel(name))}</span><span class="model-percent">${escape(pct(m.totalTokens / denominator))}</span><span class="model-detail" title="${escape(full(m.totalTokens))} tokens">${escape(compact(m.totalTokens))} tokens${m.isFallback ? '<span class="fallback-tag" title="ccusage 依模型別名或其他資料估算對應名稱；不保證是實際後端模型。">估算對應</span>' : ''}</span></div>`).join('')}</div>`;
  for (const el of $('model-chart').querySelectorAll('[data-color]')) el.style.backgroundColor = el.dataset.color;
  for (const el of $('model-chart').querySelectorAll('[data-share]')) el.style.flexGrow = el.dataset.share;
}

function renderTable() {
  const rows = [...selected].reverse();
  $('daily-body').innerHTML = rows.length ? rows.slice(0, shown).map((day, i) => {
    const detail = Object.entries(day.models).sort((a, b) => b[1].totalTokens - a[1].totalTokens).map(([name, counts]) => `<div class="day-model"><strong>${escape(modelLabel(name))} ${counts.isFallback ? '<span class="fallback-tag">估算對應</span>' : ''}</strong><p>總量 ${escape(full(counts.totalTokens))} tokens</p><p>輸入 ${escape(full(counts.inputTokens))} · 輸出 ${escape(full(counts.outputTokens))}</p></div>`).join('');
    return `<tr><td><button class="date-button" data-row="${i}" aria-expanded="false" aria-controls="day-${i}"><span class="date-arrow" aria-hidden="true">›</span>${day.date.replaceAll('-', '/')}</button></td><td>${full(day.inputTokens)}</td><td>${full(day.outputTokens)}</td><td>${full(day.reasoningOutputTokens)}</td><td>${full(day.cacheReadTokens)}</td><td>${full(day.cacheCreationTokens)}</td><td class="total-cell">${full(day.totalTokens)}</td></tr><tr class="detail-row" id="day-${i}" hidden><td colspan="7"><div class="day-models">${detail || '<span>當天沒有此模型的本機紀錄。</span>'}</div></td></tr>`;
  }).join('') : '<tr><td class="table-empty" colspan="7">這段期間沒有本機用量紀錄</td></tr>';
  $('table-count').textContent = `${Math.min(shown, rows.length)} / ${rows.length} 個有紀錄日期 · 新到舊`;
  $('more').hidden = rows.length <= shown;
}

$('ranges').addEventListener('click', e => {
  const button = e.target.closest('[data-range]');
  if (!button) return;
  range = button.dataset.range;
  shown = 10;
  render();
});
$('model').addEventListener('change', e => { model = e.target.value; shown = 10; render(); });
$('chart-all').addEventListener('click', () => { includeCache = true; render(); });
$('chart-active').addEventListener('click', () => { includeCache = false; render(); });
$('more').addEventListener('click', () => { shown += 20; renderTable(); });
$('refresh').addEventListener('click', () => load(true));
$('daily-body').addEventListener('click', e => {
  const button = e.target.closest('[data-row]');
  if (!button) return;
  const detail = $(`day-${button.dataset.row}`);
  detail.hidden = !detail.hidden;
  button.setAttribute('aria-expanded', String(!detail.hidden));
});
$('export').addEventListener('click', () => {
  const text = usageCsv(selected, model);
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `Codex本機用量-${ranges[range]}-${taipeiDate()}.csv`;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
setInterval(() => { if ($('auto').checked && !document.hidden) load(true); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && $('auto').checked) load(); });
new ResizeObserver(() => { if (data) renderTrend(selected); }).observe($('chart'));
load();
startUpdates();
