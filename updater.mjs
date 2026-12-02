import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, writeFile, unlink, rename } from 'node:fs/promises';
import path from 'node:path';

export const RELEASES_URL = 'https://github.com/liangzhongyi-code/tokimi/releases';
const API = 'https://api.github.com/repos/liangzhongyi-code/tokimi/releases/latest';
const MAX_EXE = 256 * 1024 * 1024;
const redirectHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const versionPattern = /^(?:v)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function compareVersions(a, b) {
  const left = versionPattern.exec(a), right = versionPattern.exec(b);
  if (!left || !right) throw new Error('版本號格式不正確。');
  for (let i = 1; i <= 3; i++) {
    const x = BigInt(left[i]), y = BigInt(right[i]);
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

export function parseRelease(release, currentVersion) {
  if (!release || release.draft !== false || release.prerelease !== false || !versionPattern.test(release.tag_name)) throw new Error('最新發布版本的格式不受支援。');
  const version = release.tag_name.replace(/^v/, '');
  const name = `Tokimi-v${version}-win-x64.exe`;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const exe = assets.filter(a => a.name === name);
  const sum = assets.filter(a => a.name === `${name}.sha256`);
  if (exe.length !== 1 || sum.length !== 1) throw new Error('新版缺少完整的 Windows EXE 與校驗檔，請稍後重試。');
  for (const asset of [exe[0], sum[0]]) {
    const expected = `${RELEASES_URL}/download/${release.tag_name}/${asset.name}`;
    if (asset.browser_download_url !== expected || asset.state !== 'uploaded' || !Number.isSafeInteger(asset.size) || asset.size <= 0) throw new Error('發布附件的來源或大小不正確。');
  }
  if (exe[0].size > MAX_EXE || sum[0].size > 1024 || !/^sha256:[a-f0-9]{64}$/.test(exe[0].digest || '')) throw new Error('新版缺少有效的 SHA-256 驗證資訊。');
  return { version, available: compareVersions(version, currentVersion) > 0, releaseUrl: `${RELEASES_URL}/tag/${release.tag_name}`, exe: exe[0], checksum: sum[0] };
}

async function limitedText(response, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('更新回應超過大小限制。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createUpdater({ currentVersion, stagingDir, fetchImpl = fetch, autoInstall = false }) {
  let state = { currentVersion, status: 'idle', canInstall: autoInstall && !!stagingDir, releaseUrl: RELEASES_URL };
  let release, checking, installing;
  const message = error => error.name === 'TimeoutError' || error.name === 'AbortError' ? '更新連線逾時，請重試。' : (error.message || '更新失敗，請重試。');
  async function request(url, limitMs = 15000) {
    let address = url;
    const signal = AbortSignal.timeout(limitMs);
    for (let hop = 0; hop < 6; hop++) {
      const parsed = new URL(address);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || !(address === API || redirectHosts.has(parsed.hostname))) throw new Error('更新下載被重新導向到未允許的來源。');
      const response = await fetchImpl(address, { signal, redirect: 'manual', headers: { 'User-Agent': `Tokimi/${currentVersion}`, Accept: address === API ? 'application/vnd.github+json' : 'application/octet-stream' } });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        address = new URL(response.headers.get('location'), address).href;
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(response.status === 403 || response.status === 429 ? 'GitHub 暫時限制查詢次數，請稍後重試。' : `無法取得更新（HTTP ${response.status}）。`);
      }
      return response;
    }
    throw new Error('更新下載的重新導向次數過多。');
  }
  async function getStatus() {
    if (stagingDir && state.status === 'restarting') {
      try {
        const bridgeError = JSON.parse(await readFile(path.join(stagingDir, 'bridge-error.json'), 'utf8'));
        state = { ...state, status: 'error', error: String(bridgeError.error || '無法啟動更新器，請重試。') };
      } catch (e) { if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e; }
    }
    return { ...state };
  }
  async function check() {
    if (installing || state.status === 'restarting') return getStatus();
    if (checking) return checking;
    state = { ...state, status: 'checking', error: undefined };
    checking = (async () => {
      try {
        release = parseRelease(JSON.parse(await limitedText(await request(API), 1024 * 1024)), currentVersion);
        state = { ...state, status: release.available ? 'available' : 'latest', available: release.available, latestVersion: release.version, releaseUrl: release.releaseUrl, checkedAt: new Date().toISOString(), error: undefined };
      } catch (error) { state = { ...state, status: 'error', error: message(error) }; }
      finally { checking = null; }
      return getStatus();
    })();
    return checking;
  }
  async function install() {
    if (installing) return getStatus();
    await getStatus();
    if (state.status === 'restarting') return getStatus();
    if (!state.canInstall) throw new Error('一鍵更新需要使用 Windows EXE；原始碼模式請從 Release 下載。');
    if (checking) await checking;
    if (installing || state.status === 'restarting') return getStatus();
    if (!release?.available) throw new Error('請先檢查是否有新版本。');
    state = { ...state, status: 'downloading', downloaded: 0, total: release.exe.size, error: undefined };
    installing = (async () => {
      let file, filename;
      try {
        await mkdir(stagingDir, { recursive: true });
        for (const name of ['ready.json', 'bridge-error.json']) await unlink(path.join(stagingDir, name)).catch(e => { if (e.code !== 'ENOENT') throw e; });
        const checksumText = await limitedText(await request(release.checksum.browser_download_url), 1024);
        const checksum = new RegExp(`^([a-fA-F0-9]{64})  ${release.exe.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?\\n?$`).exec(checksumText);
        const expectedHash = release.exe.digest.slice(7);
        if (!checksum || checksum[1].toLowerCase() !== expectedHash) throw new Error('發布校驗檔與 GitHub SHA-256 不一致。');
        filename = path.join(stagingDir, `${randomUUID()}.exe`);
        file = await open(filename, 'wx');
        const response = await request(release.exe.browser_download_url, 180000);
        const hash = createHash('sha256');
        let size = 0;
        for await (const chunk of response.body) {
          size += chunk.length;
          if (size > release.exe.size || size > MAX_EXE) throw new Error('更新檔超過預期大小。');
          hash.update(chunk);
          await file.writeFile(chunk);
          state = { ...state, downloaded: size };
        }
        await file.sync();
        await file.close(); file = null;
        if (size !== release.exe.size || hash.digest('hex') !== expectedHash) throw new Error('更新檔 SHA-256 或大小不符，已停止更新。');
        const readyTemp = path.join(stagingDir, `${randomUUID()}.json`);
        await writeFile(readyTemp, JSON.stringify({ file: filename, sha256: expectedHash, version: release.version }), { flag: 'wx' });
        await rename(readyTemp, path.join(stagingDir, 'ready.json'));
        state = { ...state, status: 'restarting' };
      } catch (error) {
        state = { ...state, status: 'error', error: message(error) };
        if (file) await file.close().catch(() => {});
        if (filename) await unlink(filename).catch(() => {});
      } finally { installing = null; }
    })();
    return getStatus();
  }
  return { getStatus, check, install };
}
