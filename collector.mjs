import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalize, taipeiDate } from './usage-core.mjs';

export const CCUSAGE_VERSION = '20.1.2';
export const CCUSAGE_ARGS = Object.freeze(['codex', 'daily', '--timezone', 'Asia/Taipei', '--offline', '--no-cost', '--json']);
const execute = promisify(execFile);

export async function resolveEngine(projectRoot) {
  const require = createRequire(pathToFileURL(path.join(projectRoot, 'package.json')));
  try {
    const manifest = require('ccusage/package.json');
    if (manifest.version !== CCUSAGE_VERSION) throw new Error('version-mismatch');
    const { resolveCliRuntime, ensureNativeBinaryExecutable } = await import(pathToFileURL(require.resolve('ccusage/src/cli.js')).href);
    const runtime = resolveCliRuntime({ argv: [...CCUSAGE_ARGS] });
    if ('errorMessage' in runtime || ensureNativeBinaryExecutable({ binaryPath: runtime.command })) throw new Error('native-runtime');
    return { ...runtime, version: manifest.version };
  } catch {
    throw new Error(`找不到專案內的 ccusage ${CCUSAGE_VERSION}。請先在專案目錄執行 npm ci，且不要省略 optional dependencies。`);
  }
}

async function directoryState(location) {
  try { return (await stat(location)).isDirectory() ? 'available' : 'not-directory'; }
  catch (error) { return error.code === 'ENOENT' ? 'missing' : 'unreadable'; }
}

export async function describeSources({ env = process.env, home = os.homedir(), inspect = directoryState } = {}) {
  const roots = env.CODEX_HOME?.split(',').map(s => s.trim()).filter(Boolean) || [];
  if (!roots.length) roots.push(path.join(home, '.codex'));
  const sources = [];
  for (const entry of [...new Set(roots)]) {
    const root = path.resolve(entry);
    const active = path.join(root, 'sessions');
    const archived = path.join(root, 'archived_sessions');
    const [activeStatus, archiveStatus] = await Promise.all([inspect(active), inspect(archived)]);
    sources.push({ path: active, kind: 'sessions', status: activeStatus });
    sources.push({ path: archived, kind: 'archived_sessions', status: archiveStatus });
    if (activeStatus === 'missing' && archiveStatus === 'missing') sources.push({ path: root, kind: 'direct-jsonl', status: await inspect(root) });
  }
  return { engine: 'ccusage', engineVersion: CCUSAGE_VERSION, formats: ['.jsonl', '.jsonl.zst'], timezone: 'Asia/Taipei', offline: true, sources };
}

export function createCollector({ projectRoot, env = process.env, home = os.homedir(), runner = execute, engine = resolveEngine, clock = () => new Date(), describe = describeSources, hostName = () => os.hostname() }) {
  let cached = null;
  let pending = null;
  return async function collect(force = false) {
    if (pending) return pending;
    const now = clock();
    if (!force && cached && now - Date.parse(cached.updatedAt) < 60000 && cached.today === taipeiDate(now)) return cached;
    pending = (async () => {
      try {
        const runtime = await engine(projectRoot);
        const args = [...runtime.args, '--config', path.resolve(projectRoot, 'ccusage.gui.json')];
        let result;
        try {
          result = await runner(runtime.command, args, { cwd: projectRoot, timeout: 120000, maxBuffer: 32 * 1024 * 1024, windowsHide: true, env: { ...env, NO_COLOR: '1' } });
        } catch (error) {
          if (error.killed) throw new Error('讀取本機紀錄超過兩分鐘，請稍後重試。');
          throw new Error('ccusage 無法讀取本機紀錄。請在專案目錄執行 npm exec -- ccusage codex daily --offline 檢查。');
        }
        let raw;
        try { raw = JSON.parse(result.stdout); }
        catch { throw new Error('ccusage 回傳的資料無法解析。'); }
        const days = normalize(raw);
        const provenance = await describe({ env, home });
        const completed = clock();
        cached = {
          app: 'ccusage-local-gui', version: '1.3.0', hostName: hostName(), timezone: 'Asia/Taipei',
          today: taipeiDate(completed), updatedAt: completed.toISOString(), days, provenance,
          warnings: result.stderr?.trim() ? ['ccusage 回報了讀取提示；部分紀錄可能不完整。'] : [],
        };
        return cached;
      } catch (error) {
        if (cached) return { ...cached, stale: true, error: error.message };
        throw error;
      }
    })();
    try { return await pending; }
    finally { pending = null; }
  };
}
