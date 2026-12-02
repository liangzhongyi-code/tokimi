import test from 'node:test';
import assert from 'node:assert/strict';
import { usageCsv } from './export.mjs';
const row = { date: '2026-12-02', inputTokens: 10, outputTokens: 5, reasoningOutputTokens: 3, cacheReadTokens: 20, cacheCreationTokens: 0, totalTokens: 35 };
test('CSV 保留 UTF-8 BOM、欄位順序、原始總量與模型篩選範圍', () => {
  const csv = usageCsv([row], 'gpt-6.1-sol');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('其中推理（已包含在輸出）'));
  assert.ok(csv.endsWith('2026-12-02,gpt-6.1-sol,10,5,3,20,0,35'));
  assert.equal(csv.split('\r\n').length, 2);
});
test('CSV 逸出含逗號／引號的名稱並防止公式注入', () => {
  assert.ok(usageCsv([row], 'model,"name"').includes('"model,""name"""'));
  assert.ok(usageCsv([row], '=SUM(1)').includes(",'=SUM(1),"));
});
