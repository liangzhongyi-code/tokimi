param([string]$WindowDll)
$ErrorActionPreference = 'Stop'
$taskRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskStage = Join-Path $taskRoot ('.build\restore-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskStage -Force | Out-Null
$taskWebVersion = (Get-Content -LiteralPath (Join-Path $taskRoot 'desktop\webview2.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$taskSdk = Join-Path $taskRoot ('.build\webview2-' + $taskWebVersion)
foreach ($taskDll in @('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll')) { Copy-Item -LiteralPath (Join-Path $taskSdk $taskDll) -Destination $taskStage }
if (-not $WindowDll) { $WindowDll = Join-Path $taskRoot '.build\Tokimi.Window.dll' }
Copy-Item -LiteralPath $WindowDll -Destination (Join-Path $taskStage 'Tokimi.Window.dll')
$taskSource = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;
using Tokimi.Desktop;
class Regression {
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
[DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
 [STAThread] static void Main(string[] args) {
  Application.EnableVisualStyles();
  var window = new DashboardWindow(args[0], Path.Combine(args[1], "profile"), args[1]);
  window.Opacity = 0;
  int destroyed = 0;
var trace = new List<string>();
window.Resize += delegate { trace.Add("resize state=" + window.WindowState + " iconic=" + IsIconic(window.Handle) + " zoomed=" + IsZoomed(window.Handle)); };
  window.HandleDestroyed += delegate { destroyed++; };
  window.Shown += async delegate {
   try {
    var ready = (TaskCompletionSource<bool>)typeof(DashboardWindow).GetField("ready", BindingFlags.NonPublic | BindingFlags.Instance).GetValue(window);
    if (await Task.WhenAny(ready.Task, Task.Delay(20000)) != ready.Task) throw new Exception("WebView2 ready timeout");
    await ready.Task;
    var browser = (WebView2)typeof(DashboardWindow).GetField("view", BindingFlags.NonPublic | BindingFlags.Instance).GetValue(window);
    for (int retry = 0; retry < 100; retry++) {
     if (await browser.ExecuteScriptAsync("document.querySelector('#dashboard')?.hidden === false") == "true") break;
     if (retry == 99) throw new Exception("Dashboard data not visible");
     await Task.Delay(100);
    }
    var original = window.Handle;
    for (int cycle = 0; cycle < 5; cycle++) {
     window.WindowState = cycle % 2 == 0 ? FormWindowState.Normal : FormWindowState.Maximized;
     await Task.Delay(50);
     var expectedState = window.WindowState; trace.Add("before minimize=" + window.WindowState);
     var expectedSize = window.Size;
     window.WindowState = FormWindowState.Minimized;
     await Task.Delay(100);
     if (window.Visible || IsWindowVisible(window.Handle)) throw new Exception("Minimize did not hide native window: managed=" + window.Visible + ", native=" + IsWindowVisible(window.Handle) + ", state=" + window.WindowState);
     window.RestoreWindow();
     await Task.Delay(100);
     if (!window.Visible || !IsWindowVisible(window.Handle) || IsIconic(window.Handle)) throw new Exception("Restore did not show native window");
     if (window.WindowState != expectedState || window.Size != expectedSize) throw new Exception("Restore changed window state or size: " + window.WindowState + " " + window.Size + " expected " + expectedState + " " + expectedSize);
     window.Close();
     await Task.Delay(100);
     window.RestoreWindow();
     await Task.Delay(100);
     if (!window.Visible || !IsWindowVisible(window.Handle) || IsIconic(window.Handle)) throw new Exception("Close/restore did not show native window");
     if (window.WindowState != expectedState || window.Size != expectedSize) throw new Exception("Close/restore changed window state or size");
     if (!SystemInformation.VirtualScreen.IntersectsWith(window.Bounds)) throw new Exception("Restored outside all screens");
     if (destroyed != 0 || window.Handle != original) throw new Exception("Main HWND recreated during hide/restore: " + destroyed);
     if (await browser.ExecuteScriptAsync("document.querySelector('#dashboard')?.hidden === false") != "true") throw new Exception("WebView lost dashboard after restore");
    }
    var finalSize = window.Size;
    window.Location = new Point(-32000,-32000);
    window.Close();
    window.RestoreWindow();
    await Task.Delay(100);
    if (!IsWindowVisible(window.Handle) || IsIconic(window.Handle) || !SystemInformation.VirtualScreen.IntersectsWith(window.Bounds) || window.Size != finalSize || destroyed != 0) throw new Exception("Offscreen restore failed or changed size/handle");
    File.WriteAllText(Path.Combine(args[1], "result.json"), new JavaScriptSerializer().Serialize(new {ok=true, cycles=5, offscreenRestore=true, handleDestroyed=destroyed}));
   } catch (Exception e) { File.WriteAllText(Path.Combine(args[1], "result.json"), new JavaScriptSerializer().Serialize(new {ok=false, error=e.ToString(), handleDestroyed=destroyed, trace=trace})); }
   finally { window.Dispose(); Application.ExitThread(); }
  };
  Application.Run(window);
 }
}
'@
$taskSourcePath = Join-Path $taskStage 'Regression.cs'
[System.IO.File]::WriteAllText($taskSourcePath,$taskSource,[System.Text.UTF8Encoding]::new($true))
$taskCompiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$taskRefs = @('System.dll','System.Core.dll','System.Drawing.dll','System.Windows.Forms.dll','System.Web.Extensions.dll') | ForEach-Object { '/reference:' + $_ }
$taskRefs += @('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','Tokimi.Window.dll') | ForEach-Object { '/reference:' + (Join-Path $taskStage $_) }
$taskExe = Join-Path $taskStage 'Regression.exe'
& $taskCompiler /nologo /target:winexe /platform:x64 ('/out:' + $taskExe) @taskRefs $taskSourcePath | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Regression compile failed' }
$taskPortReservation = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,0)
$taskPortReservation.Start(); $taskPort = $taskPortReservation.LocalEndpoint.Port; $taskPortReservation.Stop()
$taskOldCodex = $env:CODEX_HOME; $taskOldPort = $env:CCUSAGE_GUI_PORT; $taskOldDesktop = $env:TOKIMI_DESKTOP
$taskServer = $null; $taskWindow = $null
try {
 $env:CODEX_HOME = Join-Path $taskStage 'empty-codex'; $env:CCUSAGE_GUI_PORT = $taskPort.ToString(); $env:TOKIMI_DESKTOP = $null
 New-Item -ItemType Directory -Path $env:CODEX_HOME -Force | Out-Null
 $taskServer = Start-Process -FilePath (Join-Path $taskRoot '.build\node-v26.14.0-win-x64.exe') -ArgumentList ('"' + (Join-Path $taskRoot 'server.mjs') + '"') -WindowStyle Hidden -PassThru
 $taskArgs = @(('"http://127.0.0.1:' + $taskPort + '"'),('"' + $taskStage + '"'))
 $taskWindow = Start-Process -FilePath $taskExe -ArgumentList $taskArgs -WindowStyle Hidden -PassThru
 for ($taskAttempt = 0; $taskAttempt -lt 400; $taskAttempt++) {
  $taskResultPath = Join-Path $taskStage 'result.json'
  if (Test-Path -LiteralPath $taskResultPath) {
   $taskResult = Get-Content -LiteralPath $taskResultPath -Raw -Encoding UTF8 | ConvertFrom-Json
   $taskResult | ConvertTo-Json
   if (-not $taskResult.ok) { throw 'Restore regression failed' }
   break
  }
  if ($taskWindow.HasExited) { throw 'Regression window exited without result' }
  if ($taskAttempt -eq 399) { throw 'Regression timeout' }
  Start-Sleep -Milliseconds 100
 }
} finally {
 foreach ($taskOwned in @($taskWindow,$taskServer)) { if ($taskOwned) { if (-not $taskOwned.HasExited) { $taskOwned.Kill(); $taskOwned.WaitForExit(5000) | Out-Null }; $taskOwned.Dispose() } }
 $env:CODEX_HOME = $taskOldCodex; $env:CCUSAGE_GUI_PORT = $taskOldPort; $env:TOKIMI_DESKTOP = $taskOldDesktop
}
