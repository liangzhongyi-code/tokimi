import { readFile, writeFile, mkdir, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  'package.json', 'package-lock.json', 'ccusage.gui.json', '.gitignore', '.gitattributes',
  'README.md', 'LICENSE', 'LICENSE.ccusage', 'THIRD_PARTY_NOTICES.md',
  'server.mjs', 'collector.mjs', 'usage-core.mjs', 'export.mjs', 'updater.mjs', 'update-ui.mjs', 'updater.test.mjs',
  'index.html', 'app.mjs', 'app.css', 'favicon.svg',
  'launch.ps1', 'install.ps1', 'stop.ps1', 'install.cmd', 'start.cmd', 'stop.cmd',
  'core.test.mjs', 'collector.test.mjs', 'export.test.mjs', 'desktop-bridge.test.mjs',
  'docs/資料來源與計算方式.md', 'docs/發布說明.md', 'docs/自動更新.md', 'scripts/package-source.mjs',
  'scripts/build-windows.ps1', 'scripts/test-windows.ps1', 'scripts/test-window-ui.ps1', 'scripts/test-window-restore.ps1', 'scripts/test-updater.ps1', 'desktop/Tokimi.cs', 'desktop/DashboardWindow.cs', 'desktop/Updater.cs', 'desktop/app.manifest', 'desktop/runtime.json', 'desktop/webview2.json',
  'licenses/LICENSE.node', 'licenses/node-v26.14.0-SHASUMS256.txt', 'licenses/LICENSE.webview2', 'licenses/NOTICE.webview2',
];
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const chunks = [], central = [];
let offset = 0;
const canonicalRoot = await realpath(root);
for (const filename of files) {
  const absolute = path.join(root, filename);
  const info = await lstat(absolute);
  const resolved = await realpath(absolute);
  const relative = path.relative(canonicalRoot, resolved);
  if (!info.isFile() || info.isSymbolicLink() || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`不能打包此來源檔：${filename}`);
  const data = await readFile(absolute);
  const name = Buffer.from(`tokimi/${filename}`, 'utf8');
  const checksum = crc32(data);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6);
  header.writeUInt16LE(0x0021, 12);
  header.writeUInt32LE(checksum, 14);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(name.length, 26);
  chunks.push(header, name, data);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(20, 4);
  entry.writeUInt16LE(20, 6);
  entry.writeUInt16LE(0x0800, 8);
  entry.writeUInt16LE(0x0021, 14);
  entry.writeUInt32LE(checksum, 16);
  entry.writeUInt32LE(data.length, 20);
  entry.writeUInt32LE(data.length, 24);
  entry.writeUInt16LE(name.length, 28);
  entry.writeUInt32LE(offset, 42);
  central.push(entry, name);
  offset += header.length + name.length + data.length;
}
const directory = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(directory.length, 12);
end.writeUInt32LE(offset, 16);
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const output = path.join(root, 'dist', `Tokimi-v${manifest.version}-source.zip`);
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, Buffer.concat([...chunks, directory, end]));
console.log(`已建立 ${output}（${files.length} 個來源檔；不含 node_modules、本機紀錄或日誌）`);
