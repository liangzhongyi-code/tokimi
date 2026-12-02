param([string]$Exe)
$ErrorActionPreference = 'Stop'
$taskRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskVersion = (Get-Content -LiteralPath (Join-Path $taskRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if (-not $Exe) { $Exe = Join-Path $taskRoot ("dist\Tokimi-v{0}-win-x64.exe" -f $taskVersion) }
$taskTestRoot = Join-Path $taskRoot ('.build\window-ui-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskTestRoot -Force | Out-Null
$taskOldPath = $env:Path
$taskOldHome = $env:CODEX_HOME
$taskOldData = $env:TOKIMI_DATA_DIR
$taskPrimary = $null
$taskSecondary = $null
try {
    $env:Path = "$env:SystemRoot\System32;$env:SystemRoot"
    $env:CODEX_HOME = Join-Path $taskTestRoot 'empty-codex'
    $env:TOKIMI_DATA_DIR = Join-Path $taskTestRoot 'app-data'
    New-Item -ItemType Directory -Path $env:CODEX_HOME -Force | Out-Null
    $taskReport = Join-Path $taskTestRoot 'result.json'
    $taskPrimary = Start-Process -FilePath $Exe -ArgumentList @('--ui-self-test','--report',('"{0}"' -f $taskReport)) -WindowStyle Hidden -PassThru
    $taskResult = $null
    for ($taskAttempt = 0; $taskAttempt -lt 500; $taskAttempt++) {
        if (-not $taskSecondary -and (Test-Path -LiteralPath (Join-Path $env:TOKIMI_DATA_DIR 'ui-test.csv.restore-request'))) {
            $taskSecondary = Start-Process -FilePath $Exe -WindowStyle Hidden -PassThru
        }
        if (Test-Path -LiteralPath $taskReport) {
            try { $taskResult = Get-Content -LiteralPath $taskReport -Raw -Encoding UTF8 | ConvertFrom-Json } catch { Start-Sleep -Milliseconds 100; continue }
            break
        }
        if ($taskPrimary.HasExited) { throw '視窗測試未回傳結果即結束。' }
        Start-Sleep -Milliseconds 100
    }
    if (-not $taskResult -or -not $taskResult.ok) { throw ("獨立視窗驗證失敗：" + $taskResult.error) }
    if (-not $taskPrimary.WaitForExit(10000) -or $taskPrimary.ExitCode -ne 0) { throw '獨立視窗退出失敗。' }
    if (-not $taskSecondary -or -not $taskSecondary.WaitForExit(5000) -or $taskSecondary.ExitCode -ne 0) { throw '第二次啟動未正常還原既有視窗。' }
    if (Get-Process -Id $taskResult.pid -ErrorAction SilentlyContinue) { throw '視窗退出後背景服務仍存在。' }
    $taskResult.ui | ConvertTo-Json
} finally {
    foreach ($taskProcess in @($taskPrimary,$taskSecondary)) { if ($taskProcess) { if (-not $taskProcess.HasExited) { Stop-Process -Id $taskProcess.Id -ErrorAction SilentlyContinue }; $taskProcess.Dispose() } }
    $env:Path = $taskOldPath
    $env:CODEX_HOME = $taskOldHome
    $env:TOKIMI_DATA_DIR = $taskOldData
    $taskResolvedTest = [System.IO.Path]::GetFullPath($taskTestRoot)
    if (-not $taskResolvedTest.StartsWith((Join-Path $taskRoot '.build') + '\', [System.StringComparison]::OrdinalIgnoreCase)) { throw '視窗測試清理路徑不正確。' }
    for ($taskAttempt = 0; $taskAttempt -lt 50; $taskAttempt++) {
        try { Remove-Item -LiteralPath $taskResolvedTest -Recurse -Force -ErrorAction Stop; break }
        catch { if ($taskAttempt -eq 49) { throw }; Start-Sleep -Milliseconds 100 }
    }
}
