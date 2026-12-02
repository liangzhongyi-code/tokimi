import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, summarize, selectDays, chartDays, taipeiDate } from './usage-core.mjs';

test('推理屬於輸出，總量不重複加總；輸入快取比例排除輸出', () => {
  const days = normalize({ daily: [{ date: '2026-12-01', inputTokens: 100, outputTokens: 50, reasoningOutputTokens: 20, cacheReadTokens: 900, totalTokens: 1050, models: { 'gpt-6.1-sol': { inputTokens: 100, outputTokens: 50, reasoningOutputTokens: 20, cacheReadTokens: 900, totalTokens: 1050 } } }] });
  const sums = summarize(days);
  assert.equal(sums.totalTokens, 1050);
  assert.equal(sums.reasoningOutputTokens, 20);
  assert.equal(sums.cacheRatio, .9);
});
test('台北午夜正確切換日期，近7天含今天', () => {
  assert.equal(taipeiDate(new Date('2026-11-30T16:00:00Z')), '2026-12-01');
  const days = normalize({ daily: ['2026-11-24', '2026-11-25', '2026-12-01', '2026-12-02'].map(date => ({ date })) });
  assert.deepEqual(selectDays(days, '7d', '', '2026-12-01').map(d => d.date), ['2026-11-25', '2026-12-01']);
});
test('模型篩選保留估算提示，缺少的模型不變成其他模型用量', () => {
  const days = normalize({ daily: [{ date: '2026-12-01', totalTokens: 200, models: { 'gpt-5.6-luna': { totalTokens: 50, isFallback: true }, 'gpt-6.1-sol': { totalTokens: 150 } } }] });
  const result = summarize(selectDays(days, 'all', 'gpt-5.6-luna', '2026-12-01'));
  assert.equal(result.totalTokens, 50);
  assert.equal(result.models['gpt-5.6-luna'].isFallback, true);
  assert.equal(summarize(selectDays(days, 'all', 'missing', '2026-12-01')).totalTokens, 0);
  assert.equal(selectDays(days, 'all', 'missing', '2026-12-01').length, 0);
});
test('缺日標示為本機無紀錄，空資料不偽造紀錄', () => {
  const days = normalize({ daily: [{ date: '2026-12-01', totalTokens: 1 }] });
  const chart = chartDays(days, '7d', '2026-12-01');
  assert.equal(chart.length, 7);
  assert.equal(chart[0].missing, true);
  assert.equal(chart[6].missing, undefined);
  assert.deepEqual(chartDays([], '7d', '2026-12-01'), []);
  assert.equal(summarize([]).cacheRatio, null);
});
test('不接受非每日資料；負數與非數字不污染統計', () => {
  assert.throws(() => normalize({ totals: {} }));
  assert.throws(() => normalize({ daily: [{ date: 'not-a-date' }] }));
  const day = normalize({ daily: [{ date: '2026-12-01', inputTokens: -1, outputTokens: '50' }] })[0];
  assert.equal(day.inputTokens, 0);
  assert.equal(day.outputTokens, 0);
});
test('匯入紀錄的特殊模型名稱不污染 Object 原型', () => {
  const models = Object.fromEntries([['__proto__', { totalTokens: 1 }], ['constructor', { totalTokens: 2 }]]);
  const result = summarize(normalize({ daily: [{ date: '2026-12-02', models, totalTokens: 3 }] }));
  assert.equal(Object.getPrototypeOf(result.models), null);
  assert.equal(result.models.__proto__.totalTokens, 1);
  assert.equal(result.models.constructor.totalTokens, 2);
  assert.equal(Object.prototype.totalTokens, undefined);
});
