param([string]$NodeExe)
$ErrorActionPreference = 'Stop'
$taskRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Push-Location $taskRoot
try {
$taskPackage = Get-Content -LiteralPath (Join-Path $taskRoot 'package.json') -Raw | ConvertFrom-Json
$taskRuntime = Get-Content -LiteralPath (Join-Path $taskRoot 'desktop\runtime.json') -Raw | ConvertFrom-Json
if ($taskPackage.version -notmatch '^\d+\.\d+\.\d+$') { throw '版本號格式不正確。' }
$taskBuild = Join-Path $taskRoot '.build'
$taskDist = Join-Path $taskRoot 'dist'
New-Item -ItemType Directory -Path $taskBuild, $taskDist -Force | Out-Null
if (-not $NodeExe) {
    $NodeExe = Join-Path $taskBuild ("node-v{0}-win-x64.exe" -f $taskRuntime.nodeVersion)
    if (-not (Test-Path -LiteralPath $NodeExe)) { Invoke-WebRequest -Uri ("https://nodejs.org/dist/v{0}/win-x64/node.exe" -f $taskRuntime.nodeVersion) -OutFile $NodeExe }
}
$NodeExe = [System.IO.Path]::GetFullPath($NodeExe)
if ((Get-FileHash -LiteralPath $NodeExe -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskRuntime.nodeSha256) { throw 'Node.js 執行檔不符合固定版本的官方 SHA-256。' }
if ((& $NodeExe --version).Trim() -ne ('v' + $taskRuntime.nodeVersion)) { throw 'Node.js 版本不符。' }
if ((& $NodeExe -p 'process.arch').Trim() -ne 'x64') { throw '目前只提供 Windows x64 發行包。' }
$taskCsc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $taskCsc)) { throw '找不到 Windows .NET Framework C# 編譯器。' }
$taskFramework = Split-Path -Parent $taskCsc
$taskCcRoot = (& $NodeExe -e "console.log(require.resolve('ccusage/package.json'))").Trim()
if ($LASTEXITCODE -ne 0) { throw '請先在專案目錄執行 npm ci。' }
$taskCcRoot = Split-Path -Parent $taskCcRoot
$taskNative = (& $NodeExe --input-type=module -e "import {resolveEngine} from './collector.mjs'; console.log((await resolveEngine(process.cwd())).command);").Trim()
if ($LASTEXITCODE -ne 0) { throw '無法解析專案內統計引擎。' }
$taskNativeRoot = Split-Path -Parent (Split-Path -Parent $taskNative)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$taskWebConfig = Get-Content -LiteralPath (Join-Path $taskRoot 'desktop\webview2.json') -Raw | ConvertFrom-Json
$taskWebPackage = Join-Path $taskBuild ("microsoft.web.webview2.{0}.nupkg" -f $taskWebConfig.version)
if (-not (Test-Path -LiteralPath $taskWebPackage)) { Invoke-WebRequest -Uri ("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{0}/microsoft.web.webview2.{0}.nupkg" -f $taskWebConfig.version) -OutFile $taskWebPackage }
if ((Get-FileHash -LiteralPath $taskWebPackage -Algorithm SHA512).Hash.ToLowerInvariant() -ne $taskWebConfig.sha512Hex) { throw 'WebView2 SDK 完整性校驗失敗。' }
$taskWebFolder = Join-Path $taskBuild ('webview2-' + $taskWebConfig.version)
New-Item -ItemType Directory -Path $taskWebFolder -Force | Out-Null
$taskWebArchive = [System.IO.Compression.ZipFile]::OpenRead($taskWebPackage)
try {
    $taskSdkFiles = [ordered]@{
        'lib/net462/Microsoft.Web.WebView2.Core.dll'='Microsoft.Web.WebView2.Core.dll'
        'lib/net462/Microsoft.Web.WebView2.WinForms.dll'='Microsoft.Web.WebView2.WinForms.dll'
        'runtimes/win-x64/native/WebView2Loader.dll'='WebView2Loader.dll'
        'LICENSE.txt'='LICENSE.webview2'
        'NOTICE.txt'='NOTICE.webview2'
    }
    foreach ($taskEntryName in $taskSdkFiles.Keys) {
        $taskEntry = $taskWebArchive.GetEntry($taskEntryName)
        if (-not $taskEntry) { throw "WebView2 SDK 缺少檔案：$taskEntryName" }
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($taskEntry, (Join-Path $taskWebFolder $taskSdkFiles[$taskEntryName]), $true)
    }
} finally { $taskWebArchive.Dispose() }
foreach ($taskNotice in @('LICENSE.webview2','NOTICE.webview2')) { Copy-Item -LiteralPath (Join-Path $taskWebFolder $taskNotice) -Destination (Join-Path $taskRoot ('licenses\' + $taskNotice)) -Force }
$taskWindowDll = Join-Path $taskBuild 'Tokimi.Window.dll'
$taskWindowReferences = @('System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll') | ForEach-Object { '/reference:' + (Join-Path $taskFramework $_) }
$taskWindowReferences += '/reference:' + (Join-Path $taskWebFolder 'Microsoft.Web.WebView2.Core.dll')
$taskWindowReferences += '/reference:' + (Join-Path $taskWebFolder 'Microsoft.Web.WebView2.WinForms.dll')
& $taskCsc /nologo /target:library /platform:x64 /optimize+ /codepage:65001 ('/out:' + $taskWindowDll) @taskWindowReferences (Join-Path $taskRoot 'desktop\DashboardWindow.cs')
if ($LASTEXITCODE -ne 0) { throw 'Tokimi 獨立視窗編譯失敗。' }
$taskUpdaterExe = Join-Path $taskBuild 'Tokimi.Updater.exe'
$taskUpdaterReferences = @('System.dll','System.Core.dll','System.Windows.Forms.dll','System.Web.Extensions.dll') | ForEach-Object { '/reference:' + (Join-Path $taskFramework $_) }
& $taskCsc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 ('/out:' + $taskUpdaterExe) ('/win32manifest:' + (Join-Path $taskRoot 'desktop\app.manifest')) @taskUpdaterReferences (Join-Path $taskRoot 'desktop\Updater.cs')
if ($LASTEXITCODE -ne 0) { throw 'Tokimi 更新器編譯失敗。' }
$taskInputs = [ordered]@{}
foreach ($taskFile in @('package.json','ccusage.gui.json','server.mjs','collector.mjs','usage-core.mjs','export.mjs','updater.mjs','update-ui.mjs','index.html','app.mjs','app.css','favicon.svg')) { $taskInputs[$taskFile] = Join-Path $taskRoot $taskFile }
$taskInputs['node.exe'] = $NodeExe
foreach ($taskFile in @('package.json','src/cli.js','LICENSE')) { $taskInputs['node_modules/ccusage/' + $taskFile] = Join-Path $taskCcRoot $taskFile }
foreach ($taskFile in @('package.json','bin/ccusage.exe','LICENSE')) { $taskInputs['node_modules/@ccusage/ccusage-win32-x64/' + $taskFile] = Join-Path $taskNativeRoot $taskFile }
$taskInputs['licenses/LICENSE.project'] = Join-Path $taskRoot 'LICENSE'
$taskInputs['licenses/LICENSE.ccusage'] = Join-Path $taskRoot 'LICENSE.ccusage'
$taskInputs['licenses/LICENSE.node'] = Join-Path $taskRoot 'licenses\LICENSE.node'
$taskInputs['licenses/THIRD_PARTY_NOTICES.md'] = Join-Path $taskRoot 'THIRD_PARTY_NOTICES.md'
$taskInputs['desktoplib/Tokimi.Window.dll'] = $taskWindowDll
$taskInputs['desktoplib/Tokimi.Updater.exe'] = $taskUpdaterExe
foreach ($taskLibrary in @('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll')) { $taskInputs['desktoplib/' + $taskLibrary] = Join-Path $taskWebFolder $taskLibrary }
foreach ($taskNotice in @('LICENSE.webview2','NOTICE.webview2')) { $taskInputs['licenses/' + $taskNotice] = Join-Path $taskWebFolder $taskNotice }
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$taskPayload = Join-Path $taskBuild 'payload.zip'
$taskManifest = Join-Path $taskBuild 'payload.manifest'
$taskStream = [System.IO.File]::Open($taskPayload, [System.IO.FileMode]::Create)
$taskArchive = [System.IO.Compression.ZipArchive]::new($taskStream, [System.IO.Compression.ZipArchiveMode]::Create, $false)
$taskLines = [System.Collections.Generic.List[string]]::new()
try {
    foreach ($taskName in $taskInputs.Keys) {
        $taskSource = $taskInputs[$taskName]
        if (-not (Test-Path -LiteralPath $taskSource -PathType Leaf)) { throw "缺少發行檔案：$taskName" }
        $taskHash = (Get-FileHash -LiteralPath $taskSource -Algorithm SHA256).Hash.ToLowerInvariant()
        $taskLines.Add($taskHash + '  ' + $taskName)
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($taskArchive, $taskSource, $taskName, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $taskArchive.Dispose(); $taskStream.Dispose() }
[System.IO.File]::WriteAllLines($taskManifest, $taskLines, [System.Text.UTF8Encoding]::new($false))
$taskPayloadHash = (Get-FileHash -LiteralPath $taskPayload -Algorithm SHA256).Hash.ToLowerInvariant()
$taskMetadata = Join-Path $taskBuild 'BuildInfo.cs'
$taskVersion = $taskPackage.version
$taskMetadataText = @"
using System.Reflection;
[assembly: AssemblyTitle("Tokimi")]
[assembly: AssemblyProduct("Tokimi")]
[assembly: AssemblyDescription("Codex local token usage dashboard")]
[assembly: AssemblyVersion("$taskVersion.0")]
[assembly: AssemblyFileVersion("$taskVersion.0")]
internal static class BuildInfo { internal const string Version = "$taskVersion"; internal const string PayloadHash = "$taskPayloadHash"; }
"@
[System.IO.File]::WriteAllText($taskMetadata, $taskMetadataText, [System.Text.UTF8Encoding]::new($true))
Add-Type -AssemblyName System.Drawing
$taskBitmap = [System.Drawing.Bitmap]::new(64, 64)
$taskGraphics = [System.Drawing.Graphics]::FromImage($taskBitmap)
$taskGraphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$taskGraphics.Clear([System.Drawing.Color]::FromArgb(255, 18, 38, 40))
$taskPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 107, 223, 199), 5)
$taskPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$taskPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$taskGraphics.DrawLine($taskPen, 15, 25, 15, 39)
$taskGraphics.DrawLine($taskPen, 26, 16, 26, 48)
$taskGraphics.DrawLine($taskPen, 38, 22, 38, 42)
$taskGraphics.DrawLine($taskPen, 49, 28, 49, 36)
$taskIcon = [System.Drawing.Icon]::FromHandle($taskBitmap.GetHicon())
$taskIconFile = Join-Path $taskBuild 'Tokimi.ico'
$taskIconStream = [System.IO.File]::Create($taskIconFile)
try { $taskIcon.Save($taskIconStream) } finally { $taskIconStream.Dispose(); $taskIcon.Dispose(); $taskPen.Dispose(); $taskGraphics.Dispose(); $taskBitmap.Dispose() }
$taskExe = Join-Path $taskDist ("Tokimi-v{0}-win-x64.exe" -f $taskVersion)
$taskReferences = @('System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','System.IO.Compression.dll','System.IO.Compression.FileSystem.dll','System.Web.Extensions.dll') | ForEach-Object { '/reference:' + (Join-Path $taskFramework $_) }
& $taskCsc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 ('/out:' + $taskExe) ('/win32icon:' + $taskIconFile) ('/win32manifest:' + (Join-Path $taskRoot 'desktop\app.manifest')) ('/resource:' + $taskPayload + ',Tokimi.Payload.zip') ('/resource:' + $taskManifest + ',Tokimi.Payload.manifest') @taskReferences (Join-Path $taskRoot 'desktop\Tokimi.cs') $taskMetadata
if ($LASTEXITCODE -ne 0) { throw 'Tokimi EXE 編譯失敗。' }
$taskChecksum = (Get-FileHash -LiteralPath $taskExe -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + [System.IO.Path]::GetFileName($taskExe)
[System.IO.File]::WriteAllText($taskExe + '.sha256', $taskChecksum + "`n", [System.Text.UTF8Encoding]::new($false))
Write-Output ("已建立 {0}（{1:N1} MB）" -f $taskExe, ((Get-Item -LiteralPath $taskExe).Length / 1MB))
} finally { Pop-Location }
