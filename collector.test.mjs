import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createCollector, describeSources, CCUSAGE_ARGS } from './collector.mjs';

const raw = JSON.stringify({ daily: [{ date: '2026-12-02', inputTokens: 100, outputTokens: 20, reasoningOutputTokens: 5, cacheReadTokens: 400, totalTokens: 520, models: {} }] });
const engine = async () => ({ command: 'test-native', args: [...CCUSAGE_ARGS], version: '20.1.2' });
const describe = async () => ({ engineVersion: '20.1.2', sources: [] });
const base = { projectRoot: '.', engine, describe, clock: () => new Date('2026-12-02T02:00:00Z'), hostName: () => 'fixture-device' };

test('本機讀取明確停用線上計價並使用 JSON，直接執行原生引擎', async () => {
  let invocation;
  const collect = createCollector({ ...base, runner: async (...args) => { invocation = args; return { stdout: raw, stderr: '' }; } });
  const result = await collect();
  assert.equal(invocation[0], 'test-native');
  for (const flag of ['--offline', '--no-cost', '--json']) assert.ok(invocation[1].includes(flag));
  assert.equal(invocation[2].windowsHide, true);
  assert.equal(invocation[2].cwd, '.');
  assert.deepEqual(invocation[1].slice(-2), ['--config', path.resolve('ccusage.gui.json')]);
  assert.equal(result.days[0].totalTokens, 520);
  assert.equal(result.provenance.engineVersion, '20.1.2');
});
test('同時請求共用掃描；一分鐘快取；手動重新讀取繞過快取', async () => {
  let calls = 0;
  const collect = createCollector({ ...base, runner: async () => { calls++; return { stdout: raw, stderr: '' }; } });
  const [a, b] = await Promise.all([collect(), collect()]);
  assert.equal(calls, 1);
  assert.deepEqual(a, b);
  await collect();
  assert.equal(calls, 1);
  await collect(true);
  assert.equal(calls, 2);
});
test('更新失敗保留舊資料，第一次失敗明確拒絕', async () => {
  let fail = false;
  const runner = async () => { if (fail) throw new Error('fixture'); return { stdout: raw, stderr: '' }; };
  const collect = createCollector({ ...base, runner });
  await collect();
  fail = true;
  const result = await collect(true);
  assert.equal(result.stale, true);
  assert.equal(result.days[0].totalTokens, 520);
  await assert.rejects(createCollector({ ...base, runner })(), /無法讀取/);
});
test('午夜跨日不沿用前一天快取', async () => {
  let now = new Date('2026-12-01T15:59:59Z');
  let calls = 0;
  const collect = createCollector({ ...base, clock: () => now, runner: async () => { calls++; return { stdout: raw, stderr: '' }; } });
  await collect();
  now = new Date('2026-12-01T16:00:01Z');
  assert.equal((await collect()).today, '2026-12-02');
  assert.equal(calls, 2);
});
test('多目錄來源與缺少標準子目錄時的直接目錄模式', async () => {
  const root = path.resolve('fixture-home');
  const result = await describeSources({ env: { CODEX_HOME: `${root},${root}` }, inspect: async p => p === root ? 'available' : 'missing' });
  assert.equal(result.sources.length, 3);
  assert.equal(result.sources[2].kind, 'direct-jsonl');
  assert.equal(result.sources[2].path, root);
  assert.equal(result.offline, true);
});
test('不將原始錯誤及可能含私密內容的 stderr 傳給介面', async () => {
  const collect = createCollector({ ...base, runner: async () => ({ stdout: raw, stderr: 'fixture-sensitive-content' }) });
  const result = await collect();
  assert.equal(result.warnings.length, 1);
  assert.ok(!JSON.stringify(result).includes('fixture-sensitive-content'));
});
