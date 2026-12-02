param([string]$Exe)
$ErrorActionPreference = 'Stop'
$taskRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskVersion = (Get-Content -LiteralPath (Join-Path $taskRoot 'package.json') -Raw | ConvertFrom-Json).version
if (-not $Exe) { $Exe = Join-Path $taskRoot ("dist\Tokimi-v{0}-win-x64.exe" -f $taskVersion) }
$taskTestRoot = Join-Path $taskRoot ('.build\測試 空白路徑-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskTestRoot -Force | Out-Null
$taskTestExe = Join-Path $taskTestRoot 'Tokimi 測試.exe'
Copy-Item -LiteralPath $Exe -Destination $taskTestExe
$taskOriginalPath = $env:Path
$taskOriginalHome = $env:CODEX_HOME
$taskOriginalData = $env:TOKIMI_DATA_DIR
$taskOriginalHold = $env:TOKIMI_SELF_TEST_HOLD_MS
$taskProcesses = [System.Collections.Generic.List[System.Diagnostics.Process]]::new()
$taskListener = $null
function Wait-TaskReport([string]$taskFile, [System.Diagnostics.Process]$taskProcess) {
    for ($taskAttempt = 0; $taskAttempt -lt 200; $taskAttempt++) {
        if (Test-Path -LiteralPath $taskFile) {
            $taskResult = Get-Content -LiteralPath $taskFile -Raw -Encoding UTF8 | ConvertFrom-Json
            if (-not $taskResult.ok) { throw $taskResult.error }
            return $taskResult
        }
        if ($taskProcess.HasExited) { throw 'EXE 未產生驗證結果即結束。' }
        Start-Sleep -Milliseconds 100
    }
    throw 'EXE 驗證結果逾時。'
}
function Start-TaskTest([string]$taskReport) {
    $taskProcess = Start-Process -FilePath $taskTestExe -ArgumentList @('--self-test', '--report', ('"{0}"' -f $taskReport)) -WindowStyle Hidden -PassThru
    $taskProcesses.Add($taskProcess)
    return $taskProcess
}
try {
    $env:Path = "$env:SystemRoot\System32;$env:SystemRoot"
    $env:CODEX_HOME = Join-Path $taskTestRoot '空白 Codex 紀錄'
    $env:TOKIMI_DATA_DIR = Join-Path $taskTestRoot '本機 Cache'
    $env:TOKIMI_SELF_TEST_HOLD_MS = '30000'
    New-Item -ItemType Directory -Path $env:CODEX_HOME -Force | Out-Null
    for ($taskPort = 18521; $taskPort -le 18530; $taskPort++) {
        $taskCandidate = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $taskPort)
        try { $taskCandidate.Start(); $taskListener = $taskCandidate; break } catch { $taskCandidate.Stop() }
    }
    if (-not $taskListener) { throw '沒有可用的測試連接埠。' }
    $taskReport1 = Join-Path $taskTestRoot 'first.json'
    $taskFirst = Start-TaskTest $taskReport1
    $taskResult1 = Wait-TaskReport $taskReport1 $taskFirst
    if ($taskResult1.url -eq "http://127.0.0.1:$taskPort") { throw '未跳過測試占用的連接埠。' }
    $taskNodeFile = Join-Path $taskResult1.runtime 'node.exe'
    $taskNodeStamp = (Get-Item -LiteralPath $taskNodeFile).LastWriteTimeUtc
    $taskReport2 = Join-Path $taskTestRoot 'second.json'
    $taskSecond = Start-TaskTest $taskReport2
    $taskResult2 = Wait-TaskReport $taskReport2 $taskSecond
    $taskSecond.WaitForExit(5000) | Out-Null
    if (-not $taskResult2.existingInstance -or $taskResult2.url -ne $taskResult1.url -or $taskSecond.ExitCode -ne 0) { throw '重複啟動驗證失敗。' }
    Stop-Process -Id $taskFirst.Id -ErrorAction Stop
    $taskFirst.WaitForExit(5000) | Out-Null
    for ($taskAttempt = 0; $taskAttempt -lt 50; $taskAttempt++) {
        if (-not (Get-Process -Id $taskResult1.pid -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 100
    }
    if (Get-Process -Id $taskResult1.pid -ErrorAction SilentlyContinue) { throw '啟動器結束後，背景 Node 仍在執行。' }
    $env:TOKIMI_SELF_TEST_HOLD_MS = '0'
    $taskReport3 = Join-Path $taskTestRoot 'cached.json'
    $taskThird = Start-TaskTest $taskReport3
    $taskResult3 = Wait-TaskReport $taskReport3 $taskThird
    if (-not $taskThird.WaitForExit(5000) -or $taskThird.ExitCode -ne 0) { throw '快取版本啟動失敗。' }
    if ((Get-Item -LiteralPath $taskNodeFile).LastWriteTimeUtc -ne $taskNodeStamp) { throw '有效快取被不必要地重新解壓縮。' }
    [System.IO.File]::AppendAllText((Join-Path $taskResult3.runtime 'app.css'), "`n/* cache validation test */", [System.Text.Encoding]::UTF8)
    $taskReport4 = Join-Path $taskTestRoot 'repaired.json'
    $taskFourth = Start-TaskTest $taskReport4
    $taskResult4 = Wait-TaskReport $taskReport4 $taskFourth
    if (-not $taskFourth.WaitForExit(5000) -or $taskFourth.ExitCode -ne 0) { throw '損壞快取重建失敗。' }
    if ([System.IO.File]::ReadAllText((Join-Path $taskResult4.runtime 'app.css')).Contains('cache validation test')) { throw '損壞快取未被替換。' }
    [pscustomobject]@{NoSystemNode='passed';UnicodePath='passed';EmptyData='passed';OccupiedPort='passed';SingleInstance='passed';CrashCleanup='passed';CachedStart='passed';CacheRepair='passed'} | ConvertTo-Json
} finally {
    foreach ($taskProcess in $taskProcesses) { if (-not $taskProcess.HasExited) { Stop-Process -Id $taskProcess.Id -ErrorAction SilentlyContinue }; $taskProcess.Dispose() }
    if ($taskListener) { $taskListener.Stop() }
    $env:Path = $taskOriginalPath
    $env:CODEX_HOME = $taskOriginalHome
    $env:TOKIMI_DATA_DIR = $taskOriginalData
    $env:TOKIMI_SELF_TEST_HOLD_MS = $taskOriginalHold
    $taskResolvedRoot = [System.IO.Path]::GetFullPath($taskRoot)
    $taskResolvedTest = [System.IO.Path]::GetFullPath($taskTestRoot)
    if (-not $taskResolvedTest.StartsWith((Join-Path $taskResolvedRoot '.build') + '\', [System.StringComparison]::OrdinalIgnoreCase)) { throw '驗證清理目錄不正確。' }
    Remove-Item -LiteralPath $taskResolvedTest -Recurse -Force -ErrorAction Stop
}
