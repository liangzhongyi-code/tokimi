param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$taskPort = 18521
if ($env:CCUSAGE_GUI_PORT) {
    if ($env:CCUSAGE_GUI_PORT -notmatch '^\d+$') { throw '無效的本機連接埠。' }
    $taskPort = [int]$env:CCUSAGE_GUI_PORT
    if ($taskPort -lt 1024 -or $taskPort -gt 65535) { throw '本機連接埠必須介於 1024 與 65535。' }
}
$taskUrl = "http://127.0.0.1:$taskPort"
$taskMutex = [System.Threading.Mutex]::new($false, "Local\TokimiSourceLaunch$taskPort")
$taskLockTaken = $false
function Test-TaskHealth($taskValue) {
    return $taskValue.app -eq 'ccusage-local-gui' -and [string]::Equals($taskValue.projectRoot, $PSScriptRoot, [System.StringComparison]::OrdinalIgnoreCase)
}
try {
    $taskLockTaken = $taskMutex.WaitOne(30000)
    if (-not $taskLockTaken) { throw '另一個啟動程序仍在執行，請稍後重試。' }
    $taskNode = (Get-Command node.exe -ErrorAction Stop).Source
    if ([int]((& $taskNode --version) -replace '^v(\d+).*$', '$1') -lt 22) { throw '需要 Node.js 22 或更新版本。' }
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'node_modules\ccusage\package.json'))) { throw '請先雙擊 install.cmd 安裝專案依賴，不需要全域安裝 ccusage。' }
    $taskReady = $false
    try {
        $taskHealth = Invoke-RestMethod -Uri "$taskUrl/api/health" -TimeoutSec 2
        $taskReady = Test-TaskHealth $taskHealth
        if (-not $taskReady) { throw '連接埠已被其他程式或另一份專案使用，請先關閉或改用 CCUSAGE_GUI_PORT。' }
    } catch {
        if ($_.Exception.Message -like '連接埠已被*') { throw }
    }
    if (-not $taskReady) {
        $taskRuntime = Join-Path $PSScriptRoot '.runtime'
        New-Item -ItemType Directory -Path $taskRuntime -Force | Out-Null
        $taskServer = Join-Path $PSScriptRoot 'server.mjs'
        $taskProcess = Start-Process -FilePath $taskNode -ArgumentList @(('"{0}"' -f $taskServer)) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $taskRuntime 'server.log') -RedirectStandardError (Join-Path $taskRuntime 'server-error.log')
        for ($taskAttempt = 0; $taskAttempt -lt 40; $taskAttempt++) {
            Start-Sleep -Milliseconds 250
            try {
                $taskHealth = Invoke-RestMethod -Uri "$taskUrl/api/health" -TimeoutSec 1
                if (Test-TaskHealth $taskHealth) { $taskReady = $true; break }
            } catch { }
            if ($taskProcess.HasExited) { throw '本機服務無法啟動，請查看 .runtime\server-error.log。' }
        }
        if (-not $taskReady) { throw '本機服務啟動逾時，請稍後重試。' }
    }
    if (-not $NoBrowser) { Start-Process $taskUrl }
    Write-Output $taskUrl
} catch {
    if (-not $NoBrowser) {
        Add-Type -AssemblyName PresentationFramework
        [System.Windows.MessageBox]::Show($_.Exception.Message, 'Tokimi', 'OK', 'Error') | Out-Null
    }
    throw
} finally {
    if ($taskLockTaken) { $taskMutex.ReleaseMutex() }
    $taskMutex.Dispose()
}
