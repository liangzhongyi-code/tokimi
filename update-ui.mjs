export function startUpdates() {
  const get = id => document.getElementById(id);
  let current, polling, requestPending = false, restarting = false, reconnects = 0;
  function draw(state) {
    if (current && current !== state.currentVersion) { location.reload(); return; }
    current = state.currentVersion;
    get('app-version').textContent = `v${current}`;
    const busy = ['checking', 'downloading', 'restarting'].includes(state.status);
    const available = state.available && ['available', 'error'].includes(state.status);
    get('update-check').disabled = busy || requestPending;
    get('update-check').textContent = state.status === 'checking' ? '檢查中…' : '檢查更新';
    get('update-install').hidden = !(state.canInstall && available) && !['downloading', 'restarting'].includes(state.status);
    get('update-install').disabled = busy || requestPending;
    get('update-install').textContent = state.status === 'restarting' ? '正在重新啟動…' : state.status === 'downloading' ? '下載中…' : '下載並重新啟動';
    get('update-release').href = state.releaseUrl;
    const messages = {
      idle: '可按「檢查更新」查詢 GitHub 最新版本。',
      checking: '正在向 GitHub 檢查最新版本…',
      available: `新版 v${state.latestVersion} 已發布。${state.canInstall ? '更新時會短暫關閉視窗，完成後自動重啟。' : '請從發布頁下載新版 EXE。'}`,
      latest: '目前已是最新版本。',
      downloading: `正在下載 v${state.latestVersion} · ${Math.floor((state.downloaded || 0) / state.total * 100)}% · 完成後驗證並重啟`,
      restarting: '下載驗證完成，正在替換程式並重新啟動…',
      error: `${state.error || '更新失敗。'} 目前的用量功能仍可使用。`,
    };
    get('update-status').textContent = messages[state.status] || '';
    get('update-progress').hidden = state.status !== 'downloading';
    get('update-progress').value = state.total ? (state.downloaded || 0) / state.total * 100 : 0;
    restarting = state.status === 'restarting';
    clearTimeout(polling);
    if (busy) polling = setTimeout(refresh, 800);
  }
  async function refresh() {
    try {
      const response = await fetch('/api/update/status', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('無法讀取更新狀態。');
      draw(await response.json());
      reconnects = 0;
    } catch {
      if (restarting && reconnects++ < 120) {
        get('update-status').textContent = '程式正在重新啟動，等待重新連線…';
        polling = setTimeout(refresh, 1000);
      } else {
        get('update-status').textContent = '無法連線至更新服務，可按「檢查更新」重試。';
        get('update-check').disabled = false;
      }
    }
  }
  async function command(action) {
    if (requestPending) return;
    requestPending = true;
    let succeeded = false;
    get('update-check').disabled = true;
    get('update-install').disabled = true;
    get('update-status').textContent = action === 'check' ? '正在檢查更新…' : '正在準備下載更新…';
    try {
      const response = await fetch(`/api/update/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tokimi-Update': '1' }, body: '{}', signal: AbortSignal.timeout(25000) });
      const state = await response.json();
      if (!response.ok) throw new Error(state.error || '更新失敗。');
      requestPending = false;
      succeeded = true;
      draw(state);
    } catch (error) {
      get('update-status').textContent = `${error.message || '連線失敗。'} 請重試。`;
    } finally {
      requestPending = false;
      if (!succeeded && !restarting) { get('update-check').disabled = false; get('update-install').disabled = false; }
    }
  }
  get('update-check').addEventListener('click', () => command('check'));
  get('update-install').addEventListener('click', () => command('install'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
  return () => clearTimeout(polling);
}
