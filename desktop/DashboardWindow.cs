using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Tokimi.Desktop
{
    public sealed class DashboardWindow : Form
    {
        private readonly WebView2 view;
        private readonly string url;
        private readonly string profile;
        private readonly TaskCompletionSource<bool> ready = new TaskCompletionSource<bool>();
        private bool started;
        private bool changingVisibility;
        private string testDownload;
        private readonly TaskCompletionSource<bool> downloaded = new TaskCompletionSource<bool>();

        public DashboardWindow(string url, string profile, string sdkFolder)
        {
            CoreWebView2Environment.SetLoaderDllFolderPath(sdkFolder);
            CoreWebView2Environment.GetAvailableBrowserVersionString();
            this.url = url;
            this.profile = profile;
            Text = "Tokimi · Codex 本機用量";
            Size = new Size(1180, 860);
            MinimumSize = new Size(420, 560);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(12, 16, 21);
            view = new WebView2();
            view.Dock = DockStyle.Fill;
            view.DefaultBackgroundColor = BackColor;
            Controls.Add(view);
            Resize += delegate
            {
                if (!changingVisibility && !RecreatingHandle && WindowState == FormWindowState.Minimized) HideToTray();
            };
            FormClosing += delegate(object sender, FormClosingEventArgs e)
            {
                if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; HideToTray(); }
            };
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try { int dark = 1; DwmSetWindowAttribute(Handle, 20, ref dark, 4); }
            catch (DllNotFoundException) { }
            catch (EntryPointNotFoundException) { }
        }
        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            if (started) return;
            started = true;
            BeginInvoke((Action)(async delegate { await InitializeAsync(); }));
        }
        private async Task InitializeAsync()
        {
            try
            {
                CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, profile, null);
                await view.EnsureCoreWebView2Async(environment);
                view.CoreWebView2.Settings.AreDevToolsEnabled = false;
                view.CoreWebView2.Settings.IsStatusBarEnabled = false;
                view.CoreWebView2.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e)
                {
                    e.Handled = true;
                    OpenExternal(e.Uri);
                };
                view.CoreWebView2.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
                {
                    Uri target;
                    Uri local = new Uri(url);
                    if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out target) || target.Scheme != local.Scheme || target.Authority != local.Authority)
                    { e.Cancel = true; OpenExternal(e.Uri); }
                };
                view.CoreWebView2.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
                {
                    if (e.IsSuccess) ready.TrySetResult(true);
                    else ready.TrySetException(new InvalidOperationException("Tokimi 介面載入失敗。"));
                };
                view.CoreWebView2.DownloadStarting += delegate(object sender, CoreWebView2DownloadStartingEventArgs e)
                {
                    if (testDownload == null) return;
                    e.ResultFilePath = testDownload;
                    e.Handled = true;
                    CoreWebView2DownloadOperation operation = e.DownloadOperation;
                    operation.StateChanged += delegate
                    {
                        if (operation.State == CoreWebView2DownloadState.Completed) downloaded.TrySetResult(true);
                        else if (operation.State == CoreWebView2DownloadState.Interrupted) downloaded.TrySetException(new InvalidOperationException("內嵌下載測試失敗。"));
                    };
                };
                view.CoreWebView2.Navigate(url);
            }
            catch (Exception error)
            {
                ready.TrySetException(error);
                Label failure = new Label();
                failure.Dock = DockStyle.Fill;
                failure.TextAlign = ContentAlignment.MiddleCenter;
                failure.ForeColor = Color.Gainsboro;
                failure.Text = "無法建立內嵌介面。可從系統匣選擇「用瀏覽器開啟」。";
                Controls.Add(failure);
                failure.BringToFront();
            }
        }
        private static void OpenExternal(string address)
        {
            Uri target;
            if (Uri.TryCreate(address, UriKind.Absolute, out target) && (target.Scheme == "https" || target.Scheme == "http"))
                Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true });
        }
        private void HideToTray()
        {
            if (changingVisibility) return;
            changingVisibility = true;
            try { Hide(); }
            finally { changingVisibility = false; }
        }
        public void RestoreWindow()
        {
            changingVisibility = true;
            try
            {
                Show();
                if (IsIconic(Handle)) ShowWindow(Handle, 9);
                bool onScreen = false;
                foreach (Screen screen in Screen.AllScreens) if (screen.WorkingArea.IntersectsWith(Bounds)) { onScreen = true; break; }
                if (!onScreen)
                {
                    WindowState = FormWindowState.Normal;
                    Rectangle area = Screen.PrimaryScreen.WorkingArea;
                    Location = new Point(area.Left + Math.Max(0, (area.Width - Width) / 2), area.Top + Math.Max(0, (area.Height - Height) / 2));
                }
                Activate();
                BringToFront();
            }
            finally { changingVisibility = false; }
        }
        public async Task<Dictionary<string, object>> RunSelfTestAsync(string downloadPath)
        {
            if (await Task.WhenAny(ready.Task, Task.Delay(20000)) != ready.Task) throw new InvalidOperationException("WebView2 初始化逾時。");
            await ready.Task;
            bool dataVisible = false;
            for (int i = 0; i < 100; i++)
            {
                if (await view.ExecuteScriptAsync("document.querySelector('#dashboard')?.hidden === false") == "true") { dataVisible = true; break; }
                await Task.Delay(100);
            }
            if (!dataVisible) throw new InvalidOperationException("內嵌用量資料未完成顯示。");
            WindowState = FormWindowState.Minimized;
            await Task.Delay(200);
            if (Visible || IsDisposed) throw new InvalidOperationException("最小化未隱藏到系統匣。");
            File.WriteAllText(downloadPath + ".restore-request", "ready");
            for (int i = 0; i < 100 && !Visible; i++) await Task.Delay(100);
            if (!Visible || !ShowInTaskbar) throw new InvalidOperationException("無法從系統匣還原視窗。");
            Close();
            await Task.Delay(200);
            if (Visible || IsDisposed) throw new InvalidOperationException("關閉按鈕未保留背景視窗。");
            RestoreWindow();
            testDownload = downloadPath;
            await view.ExecuteScriptAsync("(()=>{const b=new Blob(['date,input\\r\\n2026-12-02,1'],{type:'text/csv'});const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='tokimi-test.csv';document.body.append(a);a.click();a.remove();})()");
            if (await Task.WhenAny(downloaded.Task, Task.Delay(10000)) != downloaded.Task) throw new InvalidOperationException("內嵌 CSV 下載逾時。");
            await downloaded.Task;
            if (!File.Exists(downloadPath) || !File.ReadAllText(downloadPath).Contains("2026-12-02,1")) throw new InvalidOperationException("內嵌 CSV 內容不正確。");
            return new Dictionary<string, object> { { "nativeWindow", "passed" }, { "dataVisible", "passed" }, { "minimizeToTray", "passed" }, { "secondLaunchRestore", "passed" }, { "closeToTray", "passed" }, { "embeddedCsvDownload", "passed" } };
        }
        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
        [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
    }
}
