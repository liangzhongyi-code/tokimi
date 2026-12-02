import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { compareVersions, parseRelease, createUpdater, RELEASES_URL } from './updater.mjs';
import { startUpdates } from './update-ui.mjs';

const bytes = Buffer.from('verified test EXE bytes');
const digest = createHash('sha256').update(bytes).digest('hex');
function release(version = '1.5.0') {
  const name = `Tokimi-v${version}-win-x64.exe`;
  return { tag_name: `v${version}`, draft: false, prerelease: false, assets: [
    { name, state: 'uploaded', size: bytes.length, digest: `sha256:${digest}`, browser_download_url: `${RELEASES_URL}/download/v${version}/${name}` },
    { name: `${name}.sha256`, state: 'uploaded', size: 98, browser_download_url: `${RELEASES_URL}/download/v${version}/${name}.sha256` },
  ] };
}
function mockFetch({ metadata = release(), checksum, body = bytes, redirect, status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal);
    if (status !== 200) return new Response('', { status });
    if (url.includes('api.github.com')) { await delay(5); return Response.json(metadata); }
    if (url.endsWith('.sha256')) return new Response(checksum ?? `${digest}  ${metadata.assets[0].name}\n`);
    if (redirect) return new Response(null, { status: 302, headers: { Location: redirect } });
    return new Response(body);
  };
  return { calls, fetchImpl };
}
async function terminal(updater) {
  for (let i = 0; i < 200; i++) {
    const status = await updater.getStatus();
    if (['error', 'restarting'].includes(status.status)) return status;
    await delay(10);
  }
  throw new Error('更新未能完成');
}
async function fixture(t, options = {}) {
  const stagingDir = await mkdtemp(path.join(os.tmpdir(), 'tokimi-update-'));
  t.after(() => rm(stagingDir, { recursive: true, force: true }));
  const mock = mockFetch(options);
  return { stagingDir, ...mock, updater: createUpdater({ currentVersion: '1.4.0', stagingDir, autoInstall: true, fetchImpl: mock.fetchImpl }) };
}

test('版本比較採數字排序，拒絕預覽版、前導零與無效格式', () => {
  assert.equal(compareVersions('v1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.4.0', 'v1.4.0'), 0);
  assert.equal(parseRelease(release('1.3.0'), '1.4.0').available, false);
  for (const v of ['1.4.0-beta', '01.4.0', '../1.4.0', '1.4']) assert.throws(() => compareVersions(v, '1.4.0'));
});
test('發布來源、精確檔名、正式版本與雜湊都必須有效', () => {
  const good = release();
  assert.equal(parseRelease(good, '1.4.0').available, true);
  const bad = [
    { ...good, draft: true }, { ...good, prerelease: true }, { ...good, assets: [] },
    { ...good, assets: [...good.assets, good.assets[0]] },
    { ...good, assets: [{ ...good.assets[0], digest: null }, good.assets[1]] },
    { ...good, assets: [{ ...good.assets[0], browser_download_url: 'https://evil.example/update.exe' }, good.assets[1]] },
    { ...good, assets: [{ ...good.assets[0], size: 300 * 1024 * 1024 }, good.assets[1]] },
  ];
  for (const value of bad) assert.throws(() => parseRelease(value, '1.4.0'));
});
test('重複查詢與安裝共用工作，驗證成功才送出固定更新橋接檔', async t => {
  const { updater, calls, stagingDir } = await fixture(t);
  await Promise.all([updater.check(), updater.check()]);
  assert.equal(calls.length, 1);
  await Promise.all([updater.install(), updater.install()]);
  assert.equal((await terminal(updater)).status, 'restarting');
  assert.equal(calls.filter(x => x.endsWith('.exe')).length, 1);
  const ready = JSON.parse(await readFile(path.join(stagingDir, 'ready.json')));
  assert.equal(ready.sha256, digest);
  assert.equal(ready.version, '1.5.0');
  assert.equal(path.dirname(ready.file), stagingDir);
  assert.deepEqual(await readFile(ready.file), bytes);
});
test('校驗檔不符時不下載 EXE，也不送出更新要求', async t => {
  const { updater, calls, stagingDir } = await fixture(t, { checksum: `${'0'.repeat(64)}  Tokimi-v1.5.0-win-x64.exe\n` });
  await updater.check(); await updater.install();
  assert.match((await terminal(updater)).error, /不一致/);
  assert.equal(calls.filter(x => x.endsWith('.exe')).length, 0);
  assert.deepEqual(await readdir(stagingDir), []);
});
test('下載截斷、超長或雜湊損壞時移除檔案並保留原版', async t => {
  for (const body of [bytes.subarray(1), Buffer.concat([bytes, bytes]), Buffer.alloc(bytes.length)]) {
    const { updater, stagingDir } = await fixture(t, { body });
    await updater.check(); await updater.install();
    assert.equal((await terminal(updater)).status, 'error');
    assert.deepEqual(await readdir(stagingDir), []);
  }
});
test('拒絕 HTTPS 降級、其他站台與重新導向循環', async t => {
  for (const redirect of ['http://github.com/test', 'https://evil.example/test', 'https://github.com/loop']) {
    const { updater, stagingDir } = await fixture(t, { redirect });
    await updater.check(); await updater.install();
    assert.equal((await terminal(updater)).status, 'error');
    assert.deepEqual(await readdir(stagingDir), []);
  }
});
test('限流、離線與不完整發布只影響更新狀態', async t => {
  const { updater } = await fixture(t, { status: 403 });
  assert.match((await updater.check()).error, /限制/);
  const offline = createUpdater({ currentVersion: '1.4.0', fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal((await offline.check()).status, 'error');
  const invalid = await fixture(t, { metadata: release('1.5.0-beta') });
  assert.equal((await invalid.updater.check()).status, 'error');
});
test('原始碼模式不支援替換 EXE；相同版本不會降級安裝', async t => {
  const source = createUpdater({ currentVersion: '1.4.0', fetchImpl: mockFetch().fetchImpl });
  await source.check();
  await assert.rejects(source.install(), /Windows EXE/);
  const { updater } = await fixture(t, { metadata: release('1.4.0') });
  assert.equal((await updater.check()).status, 'latest');
  await assert.rejects(updater.install(), /先檢查/);
});
test('原生更新器準備失敗會回到可重試狀態', async t => {
  const { updater, stagingDir } = await fixture(t);
  await updater.check(); await updater.install(); await terminal(updater);
  await writeFile(path.join(stagingDir, 'bridge-error.json'), JSON.stringify({ error: '目錄不可寫入' }));
  assert.match((await updater.getStatus()).error, /目錄不可寫入/);
  await updater.install();
  assert.equal((await terminal(updater)).status, 'restarting');
});
test('介面顯示新版並鎖定下載按鈕，原始碼模式僅顯示發布連結', async t => {
  const originalDocument = globalThis.document, originalFetch = globalThis.fetch;
  const elements = new Map();
  for (const id of ['app-version', 'update-status', 'update-check', 'update-install', 'update-release', 'update-progress']) elements.set(id, { hidden: false, disabled: false, addEventListener(type, fn) { this[type] = fn; } });
  globalThis.document = { hidden: false, getElementById: id => elements.get(id), addEventListener() {} };
  t.after(() => { globalThis.document = originalDocument; globalThis.fetch = originalFetch; });
  let state = { currentVersion: '1.4.0', latestVersion: '1.5.0', available: true, status: 'available', canInstall: true, releaseUrl: RELEASES_URL };
  globalThis.fetch = async (url, options) => {
    if (url.endsWith('/install')) {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['X-Tokimi-Update'], '1');
      state = { ...state, status: 'downloading', downloaded: 5, total: 10 };
    }
    return Response.json(state);
  };
  const stop = startUpdates();
  t.after(stop);
  await delay(10);
  assert.match(elements.get('update-status').textContent, /1.5.0/);
  assert.equal(elements.get('update-install').hidden, false);
  await elements.get('update-install').click();
  assert.equal(elements.get('update-install').disabled, true);
  assert.equal(elements.get('update-check').disabled, true);
  assert.equal(elements.get('update-progress').value, 50);
  stop();
  state = { ...state, canInstall: false, status: 'available' };
  const stopSource = startUpdates();
  t.after(stopSource);
  await delay(10);
  assert.equal(elements.get('update-install').hidden, true);
  assert.match(elements.get('update-status').textContent, /發布頁/);
});
