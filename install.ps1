param([switch]$CreateShortcut)
$ErrorActionPreference = 'Stop'
$taskNode = (Get-Command node.exe -ErrorAction Stop).Source
if ([int]((& $taskNode --version) -replace '^v(\d+).*$', '$1') -lt 22) { throw '需要 Node.js 22 或更新版本。' }
$taskNpm = (Get-Command npm.cmd -ErrorAction Stop).Source
Push-Location $PSScriptRoot
try {
    & $taskNpm ci --no-audit --no-fund --fetch-timeout=20000 --fetch-retries=1
    if ($LASTEXITCODE -ne 0) { throw '專案依賴安裝失敗，請確認 npm 網路連線並保留 optional dependencies。' }
    if ($CreateShortcut) {
        $taskDesktop = [Environment]::GetFolderPath('Desktop')
        $taskShell = New-Object -ComObject WScript.Shell
        $taskLink = $taskShell.CreateShortcut((Join-Path $taskDesktop 'Tokimi.lnk'))
        $taskLink.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
        $taskLink.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'launch.ps1') + '"'
        $taskLink.WorkingDirectory = $PSScriptRoot
        $taskLink.Description = '查看這台電腦的 Codex Token 用量'
        $taskLink.WindowStyle = 7
        $taskLink.IconLocation = "$env:SystemRoot\System32\shell32.dll,17"
        $taskLink.Save()
    }
    Write-Output '安裝完成。雙擊 start.cmd，或執行 npm start。'
} finally { Pop-Location }
