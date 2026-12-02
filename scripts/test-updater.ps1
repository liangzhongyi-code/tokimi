param([string]$Helper)
$ErrorActionPreference = 'Stop'
$taskRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if (-not $Helper) { $Helper = Join-Path $taskRoot '.build\Tokimi.Updater.exe' }
$taskTestRoot = Join-Path $taskRoot ('.build\更新 測試-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskTestRoot -Force | Out-Null
$taskCompiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$taskSource = @'
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Web.Script.Serialization;
[assembly: AssemblyVersion("@VERSION@.0")]
[assembly: AssemblyFileVersion("@VERSION@.0")]
internal static class App {
  private static int Main(string[] args) {
    if (args.Length == 2 && args[0] == "--wait") {
      for (int i = 0; i < 1200; i++) {
        if (File.Exists(Path.Combine(args[1], "helper-ready.json"))) return 0;
        Thread.Sleep(100);
      }
      return 2;
    }
    string record;
    if (args.Length == 2 && args[0] == "--update-receipt") {
      if (@FAIL@) return 42;
      record = args[1];
    } else record = Environment.GetEnvironmentVariable("TOKIMI_UPDATER_TEST_MARKER");
    string temp = record + ".tmp";
    File.WriteAllText(temp, new JavaScriptSerializer().Serialize(new { version = "@VERSION@", pid = Process.GetCurrentProcess().Id }));
    File.Move(temp, record);
    Thread.Sleep(300000);
    return 0;
  }
}
'@
function New-TaskStub([string]$taskName, [string]$taskVersion, [bool]$taskFails) {
    $taskStubFile = Join-Path $taskTestRoot ($taskName + '.cs')
    $taskStubExe = Join-Path $taskTestRoot ($taskName + '.exe')
    $taskStubText = $taskSource.Replace('@VERSION@', $taskVersion).Replace('@FAIL@', $taskFails.ToString().ToLowerInvariant())
    [System.IO.File]::WriteAllText($taskStubFile, $taskStubText, [System.Text.UTF8Encoding]::new($true))
    & $taskCompiler /nologo /warn:0 /target:winexe /platform:x64 /reference:System.Web.Extensions.dll ('/out:' + $taskStubExe) $taskStubFile | Out-Host
    if ($LASTEXITCODE -ne 0) { throw '更新測試程式編譯失敗。' }
    return $taskStubExe
}
function Wait-TaskFile([string]$taskFile) {
    for ($taskAttempt = 0; $taskAttempt -lt 180; $taskAttempt++) {
        if (Test-Path -LiteralPath $taskFile) {
            try { return Get-Content -LiteralPath $taskFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch { }
        }
        Start-Sleep -Milliseconds 100
    }
    throw ('等待更新測試結果逾時：' + $taskFile)
}
$taskOldStub = New-TaskStub 'old' '1.4.0' $false
$taskNewStub = New-TaskStub 'new' '1.5.0' $false
$taskBadStub = New-TaskStub 'bad' '1.5.0' $true
$taskOriginalMarker = $env:TOKIMI_UPDATER_TEST_MARKER
try {
    foreach ($taskScenario in @('Success','HashMismatch','VersionMismatch','LockedTarget','StartupRollback')) {
        $taskStage = Join-Path $taskTestRoot $taskScenario
        New-Item -ItemType Directory -Path $taskStage -Force | Out-Null
        $taskTarget = Join-Path $taskStage 'Tokimi 舊版.exe'
        $taskSourceExe = Join-Path $taskStage 'candidate.exe'
        Copy-Item -LiteralPath $taskOldStub -Destination $taskTarget
        $taskCandidate = if ($taskScenario -eq 'StartupRollback') { $taskBadStub } elseif ($taskScenario -eq 'VersionMismatch') { $taskOldStub } else { $taskNewStub }
        Copy-Item -LiteralPath $taskCandidate -Destination $taskSourceExe
        $taskOldHash = (Get-FileHash -LiteralPath $taskTarget -Algorithm SHA256).Hash.ToLowerInvariant()
        $taskNewHash = (Get-FileHash -LiteralPath $taskSourceExe -Algorithm SHA256).Hash.ToLowerInvariant()
        $env:TOKIMI_UPDATER_TEST_MARKER = Join-Path $taskStage 'recovered.json'
        $taskParent = Start-Process -FilePath $taskTarget -ArgumentList @('--wait', ('"' + $taskStage + '"')) -WindowStyle Hidden -PassThru
        $taskWorker = $null
        $taskLock = $null
        try {
            $taskPlan = @{
                source = $taskSourceExe; target = $taskTarget; oldHash = $taskOldHash
                newHash = $(if ($taskScenario -eq 'HashMismatch') { '0' * 64 } else { $taskNewHash })
                version = '1.5.0'; parentPid = $taskParent.Id
                parentStart = $taskParent.StartTime.ToUniversalTime().Ticks.ToString()
            }
            $taskPlanPath = Join-Path $taskStage 'plan.json'
            [System.IO.File]::WriteAllText($taskPlanPath, ($taskPlan | ConvertTo-Json), [System.Text.UTF8Encoding]::new($false))
            if ($taskScenario -eq 'LockedTarget') { $taskLock = [System.IO.File]::Open($taskTarget, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::Read) }
            $taskWorker = Start-Process -FilePath $Helper -ArgumentList ('"' + $taskPlanPath + '"') -WindowStyle Hidden -PassThru
            if ($taskScenario -in @('HashMismatch','VersionMismatch')) {
                $taskResult = Wait-TaskFile (Join-Path $taskStage 'bridge-error.json')
                if ($taskResult.ok -ne $false -or $taskParent.HasExited) { throw '無效更新檔未能在原版退出前被拒絕。' }
            } else {
                $taskResult = Wait-TaskFile (Join-Path $taskStage 'result.json')
                if ($taskScenario -eq 'Success') {
                    if (-not $taskResult.ok) { throw $taskResult.error }
                    $taskReceipt = Wait-TaskFile (Join-Path $taskStage 'receipt.json')
                    if ($taskReceipt.version -ne '1.5.0') { throw '新版啟動版本不正確。' }
                } else {
                    if ($taskResult.ok -ne $false) { throw '失敗情境未回報失敗。' }
                    $taskRecovered = Wait-TaskFile $env:TOKIMI_UPDATER_TEST_MARKER
                    if ($taskRecovered.version -ne '1.4.0') { throw '原版未能回復啟動。' }
                }
            }
            $taskExpectedHash = if ($taskScenario -eq 'Success') { $taskNewHash } else { $taskOldHash }
            if ((Get-FileHash -LiteralPath $taskTarget -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskExpectedHash) { throw '替換或回復後的 EXE 不符預期。' }
            Write-Output ($taskScenario + ': passed')
        } finally {
            if ($taskLock) { $taskLock.Dispose() }
            foreach ($taskSignal in @('receipt.json','recovered.json')) {
                $taskSignalPath = Join-Path $taskStage $taskSignal
                if (Test-Path -LiteralPath $taskSignalPath) {
                    $taskStarted = Get-Content -LiteralPath $taskSignalPath -Raw -Encoding UTF8 | ConvertFrom-Json
                    $taskOwned = Get-Process -Id $taskStarted.pid -ErrorAction SilentlyContinue
                    if ($taskOwned -and $taskOwned.Path -eq $taskTarget) { Stop-Process -Id $taskOwned.Id -Force }
                }
            }
            foreach ($taskProcess in @($taskParent,$taskWorker)) {
                if ($taskProcess) { if (-not $taskProcess.HasExited) { $taskProcess.Kill(); $taskProcess.WaitForExit(5000) | Out-Null }; $taskProcess.Dispose() }
            }
        }
    }
} finally { $env:TOKIMI_UPDATER_TEST_MARKER = $taskOriginalMarker }
