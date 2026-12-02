$ErrorActionPreference = 'Stop'
$taskServer = Join-Path $PSScriptRoot 'server.mjs'
$taskPort = if ($env:CCUSAGE_GUI_PORT) { [int]$env:CCUSAGE_GUI_PORT } else { 18521 }
$taskListeners = Get-NetTCPConnection -LocalPort $taskPort -State Listen -ErrorAction SilentlyContinue
foreach ($taskListener in $taskListeners) {
    $taskProcess = Get-CimInstance Win32_Process -Filter ("ProcessId = {0}" -f $taskListener.OwningProcess)
    if ($taskProcess.Name -eq 'node.exe' -and $taskProcess.CommandLine -and $taskProcess.CommandLine.Contains($taskServer)) {
        Stop-Process -Id $taskListener.OwningProcess -ErrorAction Stop
        Write-Output 'Tokimi服務已停止。'
    }
}
