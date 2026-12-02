import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

test('桌面服務收到 Job 就緒握手前不監聽連接埠', async () => {
  const reservation = net.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const child = spawn(process.execPath, ['server.mjs'], { cwd: import.meta.dirname, env: { ...process.env, TOKIMI_DESKTOP: '1', CCUSAGE_GUI_PORT: String(port) }, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  const closed = new Promise(resolve => child.once('exit', resolve));
  const url = `http://127.0.0.1:${port}/api/health`;
  try {
    await delay(350);
    await assert.rejects(fetch(url, { signal: AbortSignal.timeout(500) }));
    child.stdin.write('TOKIMI_JOB_READY\n');
    let health;
    for (let i = 0; i < 50; i++) {
      try { health = await (await fetch(url, { signal: AbortSignal.timeout(500) })).json(); break; }
      catch { await delay(100); }
    }
    assert.equal(health?.pid, child.pid);
    assert.equal(health?.desktop, true);
    const origin = `http://127.0.0.1:${port}`;
    for (const headers of [
      { Origin: 'https://evil.example', 'Content-Type': 'application/json', 'X-Tokimi-Update': '1' },
      { Origin: origin, 'Content-Type': 'text/plain' },
      { 'Content-Type': 'application/json', 'X-Tokimi-Update': '1' },
    ]) assert.equal((await fetch(`${origin}/api/update/install`, { method: 'POST', headers, body: '{}' })).status, 403);
    assert.equal((await fetch(`${origin}/api/update/install`)).status, 404);
    const status = await (await fetch(`${origin}/api/update/status`)).json();
    assert.equal(status.canInstall, false);
    const blocked = await fetch(`${origin}/api/update/install`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Tokimi-Update': '1' }, body: '{}' });
    assert.equal(blocked.status, 409);
  } finally {
    child.kill();
    await closed;
  }
});
