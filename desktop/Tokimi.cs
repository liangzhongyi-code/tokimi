using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class TokimiProgram
{
    internal const string Product = "Tokimi";
    private static string reportPath;
    private static bool selfTest;
    private static bool uiSelfTest;
    private static bool background;
    private static string restoreEventName;
    private static string basePath;
    private static string updateReceipt;

    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        selfTest = Array.IndexOf(args, "--self-test") >= 0;
        uiSelfTest = Array.IndexOf(args, "--ui-self-test") >= 0;
        selfTest = selfTest || uiSelfTest;
        background = Array.IndexOf(args, "--background") >= 0;
        int reportIndex = Array.IndexOf(args, "--report");
        if (reportIndex >= 0 && reportIndex + 1 < args.Length) reportPath = Path.GetFullPath(args[reportIndex + 1]);
        string configured = Environment.GetEnvironmentVariable("TOKIMI_DATA_DIR");
        basePath = Path.GetFullPath(String.IsNullOrWhiteSpace(configured) ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Product) : configured);
        int receiptIndex = Array.IndexOf(args, "--update-receipt");
        if (receiptIndex >= 0 && receiptIndex + 1 < args.Length)
        {
            string candidate = Path.GetFullPath(args[receiptIndex + 1]);
            if (candidate.StartsWith(Path.Combine(basePath, "updates") + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) && Path.GetFileName(candidate) == "receipt.json" && IsPlainPath(basePath, candidate)) updateReceipt = candidate;
        }
        string mutexName = "Local\\Tokimi.Desktop." + HashText(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)).Substring(0, 16);
        restoreEventName = mutexName + ".Restore";
        bool created;
        using (Mutex mutex = new Mutex(true, mutexName, out created))
        {
            try
            {
                if (!created)
                {
                    if (selfTest)
                    {
                        string existing = FindExisting(20000);
                        if (existing == null) throw new InvalidOperationException("另一個 Tokimi 正在啟動，請稍後再試。");
                        WriteReport(new { ok = true, existingInstance = true, url = existing });
                    }
                    else if (!background) SignalRestore();
                    return 0;
                }
                string runtime = PrepareRuntime();
                using (OwnedServer server = StartServer(runtime))
                {
                    if (selfTest && !uiSelfTest)
                    {
                        Dictionary<string, object> usage = ReadJson(server.Url + "/api/usage", 120000, 32 * 1024 * 1024);
                        if (!usage.ContainsKey("days")) throw new InvalidOperationException("統計回應不完整。");
                        WriteReport(new { ok = true, version = BuildInfo.Version, url = server.Url, pid = server.Process.Id, runtime = runtime, dataRead = true });
                        int hold;
                        if (Int32.TryParse(Environment.GetEnvironmentVariable("TOKIMI_SELF_TEST_HOLD_MS"), out hold) && hold > 0 && hold <= 60000) Thread.Sleep(hold);
                    }
                    else
                    {
                        using (TrayContext context = new TrayContext(server, runtime))
                        {
                            if (updateReceipt != null)
                            {
                                string temporaryReceipt = updateReceipt + ".tmp";
                                File.WriteAllText(temporaryReceipt, new JavaScriptSerializer().Serialize(new { version = BuildInfo.Version, pid = Process.GetCurrentProcess().Id }), new UTF8Encoding(false));
                                File.Move(temporaryReceipt, updateReceipt);
                            }
                            Application.Run(context);
                            if (uiSelfTest && !context.TestPassed) return 1;
                        }
                    }
                }
                return 0;
            }
            catch (Exception error)
            {
                if (selfTest) WriteReport(new { ok = false, error = error.Message });
                else MessageBox.Show(error.Message, Product, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            finally { if (created) mutex.ReleaseMutex(); }
        }
    }

    private static void WriteReport(object value)
    {
        if (reportPath != null) File.WriteAllText(reportPath, new JavaScriptSerializer().Serialize(value), new UTF8Encoding(false));
    }
    private static void SignalRestore()
    {
        Stopwatch elapsed = Stopwatch.StartNew();
        while (elapsed.ElapsedMilliseconds < 20000)
        {
            try { using (EventWaitHandle signal = EventWaitHandle.OpenExisting(restoreEventName)) { signal.Set(); return; } }
            catch (WaitHandleCannotBeOpenedException) { Thread.Sleep(100); }
        }
        throw new InvalidOperationException("另一個 Tokimi 正在啟動，請稍後再試。");
    }
    private static Form CreateDashboard(string root, string url)
    {
        string libraries = Path.Combine(root, "desktoplib");
        HashSet<string> allowed = new HashSet<string>(StringComparer.Ordinal) { "Microsoft.Web.WebView2.Core", "Microsoft.Web.WebView2.WinForms" };
        AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e)
        {
            string name = new AssemblyName(e.Name).Name;
            return allowed.Contains(name) ? Assembly.LoadFrom(Path.Combine(libraries, name + ".dll")) : null;
        };
        Assembly windowAssembly = Assembly.LoadFrom(Path.Combine(libraries, "Tokimi.Window.dll"));
        Type windowType = windowAssembly.GetType("Tokimi.Desktop.DashboardWindow", true);
        Form window = (Form)Activator.CreateInstance(windowType, url, Path.Combine(basePath, "WebView2"), libraries);
        window.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        return window;
    }

    private static string HashText(string text)
    {
        using (SHA256 sha = SHA256.Create()) return Hex(sha.ComputeHash(Encoding.UTF8.GetBytes(text)));
    }
    private static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant(); }
    private static string HashFile(string filename)
    {
        using (SHA256 sha = SHA256.Create())
        using (FileStream file = File.OpenRead(filename)) return Hex(sha.ComputeHash(file));
    }
    private static Stream Resource(string name)
    {
        Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        if (stream == null) throw new InvalidOperationException("內附檔案不完整，請重新下載 Tokimi。");
        return stream;
    }
    private static Dictionary<string, string> ReadManifest()
    {
        Dictionary<string, string> items = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        using (StreamReader reader = new StreamReader(Resource("Tokimi.Payload.manifest"), Encoding.UTF8))
        {
            string line;
            while ((line = reader.ReadLine()) != null)
            {
                if (line.Length < 67) throw new InvalidDataException("內附驗證清單不完整。");
                items.Add(line.Substring(66), line.Substring(0, 64));
            }
        }
        return items;
    }
    private static string SafeChild(string root, string relative)
    {
        if (Path.IsPathRooted(relative) || relative.IndexOf(':') >= 0) throw new InvalidDataException("內附檔案路徑不正確。");
        string full = Path.GetFullPath(Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar)));
        if (!full.StartsWith(Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("內附檔案超出應用程式目錄。");
        return full;
    }
    private static bool IsPlainPath(string root, string file)
    {
        string current = file;
        while (current.StartsWith(root, StringComparison.OrdinalIgnoreCase))
        {
            if ((File.Exists(current) || Directory.Exists(current)) && (File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) return false;
            if (String.Equals(current, root, StringComparison.OrdinalIgnoreCase)) break;
            current = Path.GetDirectoryName(current);
            if (current == null) return false;
        }
        return true;
    }
    private static bool ValidRuntime(string root, Dictionary<string, string> manifest)
    {
        if (!Directory.Exists(root) || !IsPlainPath(basePath, root)) return false;
        foreach (KeyValuePair<string, string> item in manifest)
        {
            string file = SafeChild(root, item.Key);
            if (!File.Exists(file) || !IsPlainPath(basePath, file) || HashFile(file) != item.Value) return false;
        }
        return true;
    }
    private static string PrepareRuntime()
    {
        Directory.CreateDirectory(basePath);
        if (!IsPlainPath(basePath, basePath)) throw new InvalidOperationException("Tokimi 的資料目錄不能是重新導向的連結。");
        string versions = Path.Combine(basePath, "versions");
        Directory.CreateDirectory(versions);
        if (!IsPlainPath(basePath, versions)) throw new InvalidOperationException("Tokimi 的版本目錄不能是重新導向的連結。");
        string destination = Path.Combine(versions, BuildInfo.Version + "-" + BuildInfo.PayloadHash.Substring(0, 16));
        Dictionary<string, string> manifest = ReadManifest();
        if (ValidRuntime(destination, manifest)) return destination;
        string stage = Path.Combine(versions, ".extract-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        using (Stream payload = Resource("Tokimi.Payload.zip"))
        using (ZipArchive archive = new ZipArchive(payload, ZipArchiveMode.Read))
        {
            foreach (ZipArchiveEntry entry in archive.Entries)
            {
                if (!manifest.ContainsKey(entry.FullName)) throw new InvalidDataException("內附套件含未列入驗證的檔案。");
                string target = SafeChild(stage, entry.FullName);
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                using (Stream input = entry.Open())
                using (FileStream output = new FileStream(target, FileMode.CreateNew, FileAccess.Write)) input.CopyTo(output);
            }
        }
        if (!ValidRuntime(stage, manifest)) throw new InvalidDataException("內附檔案驗證失敗，請重新下載 Tokimi。");
        if (Directory.Exists(destination)) Directory.Move(destination, SafeChild(versions, Path.GetFileName(destination) + ".invalid-" + Guid.NewGuid().ToString("N")));
        Directory.Move(stage, destination);
        return destination;
    }

    internal static Dictionary<string, object> ReadJson(string url, int timeout, int limit)
    {
        HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
        request.Proxy = null;
        request.Timeout = timeout;
        request.ReadWriteTimeout = timeout;
        request.AllowAutoRedirect = false;
        using (WebResponse response = request.GetResponse())
        using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
        {
            char[] buffer = new char[4096];
            StringBuilder text = new StringBuilder();
            int n;
            while ((n = reader.Read(buffer, 0, buffer.Length)) > 0)
            {
                text.Append(buffer, 0, n);
                if (text.Length > limit) throw new InvalidDataException("本機回應超過限制。");
            }
            JavaScriptSerializer serializer = new JavaScriptSerializer();
            serializer.MaxJsonLength = limit;
            return serializer.Deserialize<Dictionary<string, object>>(text.ToString());
        }
    }
    private static string FindExisting(int timeout)
    {
        Stopwatch elapsed = Stopwatch.StartNew();
        do
        {
            for (int port = 18521; port <= 18530; port++)
            {
                try
                {
                    string url = "http://127.0.0.1:" + port;
                    Dictionary<string, object> health = ReadJson(url + "/api/health", 250, 8192);
                    object app, desktop, root;
                    if (health.TryGetValue("app", out app) && (string)app == "ccusage-local-gui" && health.TryGetValue("desktop", out desktop) && desktop is bool && (bool)desktop && health.TryGetValue("projectRoot", out root) && ((string)root).StartsWith(Path.Combine(basePath, "versions") + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) return url;
                }
                catch (Exception) { }
            }
            Thread.Sleep(150);
        } while (elapsed.ElapsedMilliseconds < timeout);
        return null;
    }
    private static OwnedServer StartServer(string root)
    {
        for (int port = 18521; port <= 18530; port++)
        {
            TcpListener listener = new TcpListener(IPAddress.Loopback, port);
            try { listener.Start(); }
            catch (SocketException) { continue; }
            finally { listener.Stop(); }
            OwnedServer owned = new OwnedServer(root, port);
            try
            {
                owned.Start();
                Stopwatch elapsed = Stopwatch.StartNew();
                while (elapsed.ElapsedMilliseconds < 12000)
                {
                    if (owned.Process.HasExited) break;
                    try
                    {
                        Dictionary<string, object> health = ReadJson(owned.Url + "/api/health", 500, 8192);
                        object actualRoot, actualPid;
                        if (health != null && health.TryGetValue("projectRoot", out actualRoot) && health.TryGetValue("pid", out actualPid) && (string)actualRoot == root && Convert.ToInt32(actualPid) == owned.Process.Id) return owned;
                        break;
                    }
                    catch (WebException) { }
                    catch (Exception) { break; }
                    Thread.Sleep(100);
                }
            }
            catch { owned.Dispose(); throw; }
            owned.Dispose();
        }
        throw new InvalidOperationException("無法啟動本機服務，請確認連接埠 18521 至 18530 可使用。");
    }
    internal static void OpenBrowser(string url) { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }

    internal sealed class OwnedServer : IDisposable
    {
        internal Process Process;
        internal readonly string Url;
        internal string UpdateDirectory { get; private set; }
        private readonly string root;
        private readonly int port;
        private IntPtr job;
        internal OwnedServer(string root, int port) { this.root = root; this.port = port; Url = "http://127.0.0.1:" + port; }
        internal void Start()
        {
            job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new InvalidOperationException("無法建立背景服務管理器。");
            JobExtended limits = new JobExtended();
            limits.Basic.LimitFlags = 0x2000;
            int size = Marshal.SizeOf(typeof(JobExtended));
            IntPtr memory = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(limits, memory, false);
                if (!SetInformationJobObject(job, 9, memory, (uint)size)) throw new InvalidOperationException("無法設定背景服務的結束清理。");
            }
            finally { Marshal.FreeHGlobal(memory); }
            ProcessStartInfo start = new ProcessStartInfo(Path.Combine(root, "node.exe"), "\"" + Path.Combine(root, "server.mjs") + "\"");
            start.WorkingDirectory = root;
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.RedirectStandardOutput = true;
            start.RedirectStandardError = true;
            start.RedirectStandardInput = true;
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            start.EnvironmentVariables["CCUSAGE_GUI_PORT"] = port.ToString();
            start.EnvironmentVariables["TOKIMI_DESKTOP"] = "1";
            start.EnvironmentVariables.Remove("TOKIMI_UPDATE_DIR");
            if (!selfTest)
            {
                UpdateDirectory = Path.Combine(basePath, "updates", Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(UpdateDirectory);
                if (!IsPlainPath(basePath, UpdateDirectory)) throw new IOException("更新暫存目錄不能包含重新導向連結。");
                start.EnvironmentVariables["TOKIMI_UPDATE_DIR"] = UpdateDirectory;
            }
            Process = new Process();
            Process.StartInfo = start;
            Process.OutputDataReceived += delegate { };
            Process.ErrorDataReceived += delegate { };
            Process.Start();
            if (!AssignProcessToJobObject(job, Process.Handle))
            {
                Process.Kill();
                throw new InvalidOperationException("無法管理背景程序，Tokimi 已停止啟動。");
            }
            Process.BeginOutputReadLine();
            Process.BeginErrorReadLine();
            Process.StandardInput.WriteLine("TOKIMI_JOB_READY");
            Process.StandardInput.Flush();
        }
        public void Dispose()
        {
            if (job != IntPtr.Zero) { CloseHandle(job); job = IntPtr.Zero; }
            if (Process != null)
            {
                try { if (!Process.HasExited) Process.WaitForExit(3000); }
                catch (InvalidOperationException) { }
                Process.Dispose();
                Process = null;
            }
        }
    }
    private sealed class TrayContext : ApplicationContext
    {
        private readonly NotifyIcon tray;
        private readonly System.Windows.Forms.Timer timer;
        private readonly System.Windows.Forms.Timer restoreTimer;
        private readonly System.Windows.Forms.Timer updateTimer;
        private readonly EventWaitHandle restoreSignal;
        private readonly OwnedServer server;
        private Form dashboard;
        private bool disposed;
        private bool updating;
        private readonly string root;
        internal bool TestPassed { get; private set; }
        internal TrayContext(OwnedServer server, string root)
        {
            this.server = server;
            this.root = root;
            restoreSignal = new EventWaitHandle(false, EventResetMode.AutoReset, restoreEventName);
            try { dashboard = CreateDashboard(root, server.Url); }
            catch (Exception error)
            {
                if (uiSelfTest) throw new InvalidOperationException("無法建立 WebView2 視窗：" + (error.InnerException ?? error).Message);
                if (updateReceipt == null) MessageBox.Show("未能建立內嵌視窗，將改用瀏覽器。可安裝 Microsoft WebView2 Runtime 後重新開啟 Tokimi。", Product, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("開啟 Tokimi", null, delegate { ShowDashboard(); });
            menu.Items.Add("縮到系統匣", null, delegate { if (dashboard != null) { dashboard.Hide(); dashboard.ShowInTaskbar = false; } });
            menu.Items.Add("用瀏覽器開啟", null, delegate { OpenBrowser(server.Url); });
            menu.Items.Add("查看授權", null, delegate { Process.Start(new ProcessStartInfo(Path.Combine(root, "licenses")) { UseShellExecute = true }); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("結束 Tokimi", null, delegate { ExitThread(); });
            tray = new NotifyIcon();
            tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            tray.Text = "Tokimi · Codex 本機用量";
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += delegate { ShowDashboard(); };
            tray.Visible = true;
            timer = new System.Windows.Forms.Timer();
            timer.Interval = 3000;
            timer.Tick += delegate
            {
                if (server.Process.HasExited)
                {
                    timer.Stop();
                    MessageBox.Show("本機服務已停止。請重新開啟 Tokimi。", Product, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    ExitThread();
                }
            };
            timer.Start();
            restoreTimer = new System.Windows.Forms.Timer();
            restoreTimer.Interval = 200;
            restoreTimer.Tick += delegate { if (restoreSignal.WaitOne(0)) ShowDashboard(); };
            restoreTimer.Start();
            updateTimer = new System.Windows.Forms.Timer();
            updateTimer.Interval = 300;
            updateTimer.Tick += async delegate { if (!updating && server.UpdateDirectory != null && File.Exists(Path.Combine(server.UpdateDirectory, "ready.json"))) await ApplyUpdateAsync(); };
            updateTimer.Start();
            if (uiSelfTest && dashboard != null)
            {
                dashboard.Shown += async delegate
                {
                    try
                    {
                        object operation = dashboard.GetType().GetMethod("RunSelfTestAsync").Invoke(dashboard, new object[] { Path.Combine(basePath, "ui-test.csv") });
                        Dictionary<string, object> checks = await (System.Threading.Tasks.Task<Dictionary<string, object>>)operation;
                        TestPassed = true;
                        WriteReport(new { ok = true, version = BuildInfo.Version, ui = checks, pid = server.Process.Id });
                    }
                    catch (Exception error) { WriteReport(new { ok = false, error = (error.InnerException ?? error).Message }); }
                    finally { ExitThread(); }
                };
                dashboard.Show();
            }
            else if (!background) ShowDashboard();
            else tray.ShowBalloonTip(4000, Product, "Tokimi 已在背景執行。雙擊右下角圖示即可開啟介面。", ToolTipIcon.Info);
        }
        private void ShowDashboard()
        {
            if (dashboard == null) OpenBrowser(server.Url);
            else dashboard.GetType().GetMethod("RestoreWindow").Invoke(dashboard, null);
        }
        private async Task ApplyUpdateAsync()
        {
            updating = true;
            string stage = server.UpdateDirectory;
            try
            {
                string requestPath = Path.Combine(stage, "ready.json");
                if (new FileInfo(requestPath).Length > 4096 || !IsPlainPath(basePath, requestPath)) throw new InvalidDataException("更新要求不正確。");
                Dictionary<string, object> request = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(requestPath));
                string source = Path.GetFullPath(Convert.ToString(request["file"]));
                string version = Convert.ToString(request["version"]);
                string checksum = Convert.ToString(request["sha256"]);
                if (Path.GetDirectoryName(source) != stage || Path.GetExtension(source) != ".exe" || !IsPlainPath(basePath, source) || new FileInfo(source).Length > 256 * 1024 * 1024 || HashFile(source) != checksum || Version.Parse(version) <= Version.Parse(BuildInfo.Version) || FileVersionInfo.GetVersionInfo(source).FileVersion != version + ".0") throw new InvalidDataException("更新檔版本或完整性驗證失敗。");
                string planPath = Path.Combine(stage, "plan.json");
                string target = Application.ExecutablePath;
                File.WriteAllText(planPath, new JavaScriptSerializer().Serialize(new { source = source, target = target, oldHash = HashFile(target), newHash = checksum, version = version, parentPid = Process.GetCurrentProcess().Id, parentStart = Process.GetCurrentProcess().StartTime.ToUniversalTime().Ticks.ToString() }), new UTF8Encoding(false));
                string helper = Path.Combine(root, "desktoplib", "Tokimi.Updater.exe");
                if (!IsPlainPath(basePath, helper) || HashFile(helper) != ReadManifest()["desktoplib/Tokimi.Updater.exe"]) throw new InvalidDataException("更新器驗證失敗。");
                foreach (string oldSignal in new string[] { "helper-ready.json", "receipt.json", "result.json" }) File.Delete(Path.Combine(stage, oldSignal));
                using (Process worker = Process.Start(new ProcessStartInfo(helper, "\"" + planPath + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = stage }))
                {
                    for (int i = 0; i < 100; i++)
                    {
                        if (worker.HasExited) throw new IOException("更新器無法準備替換，請確認 EXE 所在目錄可寫入，或從 Release 手動下載。");
                        if (File.Exists(Path.Combine(stage, "helper-ready.json"))) { ExitThread(); return; }
                        await Task.Delay(100);
                    }
                    if (!worker.HasExited) { worker.Kill(); worker.WaitForExit(5000); }
                    throw new IOException("更新器準備逾時，原版仍正常執行。請重試。");
                }
            }
            catch (Exception error)
            {
                try
                {
                    File.WriteAllText(Path.Combine(stage, "bridge-error.json"), new JavaScriptSerializer().Serialize(new { error = error.Message }), new UTF8Encoding(false));
                    File.Delete(Path.Combine(stage, "ready.json"));
                    updating = false;
                }
                catch (Exception) { updateTimer.Stop(); MessageBox.Show("更新無法繼續，原版仍可使用。請重新開啟程式後重試。", Product, MessageBoxButtons.OK, MessageBoxIcon.Information); }
            }
        }
        protected override void Dispose(bool disposing)
        {
            if (disposing && !disposed) { disposed = true; timer.Dispose(); restoreTimer.Dispose(); updateTimer.Dispose(); restoreSignal.Dispose(); if (dashboard != null) dashboard.Dispose(); tray.Visible = false; tray.ContextMenuStrip.Dispose(); tray.Dispose(); }
            base.Dispose(disposing);
        }
    }

    [StructLayout(LayoutKind.Sequential)] private struct JobBasic
    {
        internal long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        internal uint LimitFlags;
        internal UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        internal uint ActiveProcessLimit;
        internal UIntPtr Affinity;
        internal uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] private struct IoCounters
    { internal ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
    [StructLayout(LayoutKind.Sequential)] private struct JobExtended
    {
        internal JobBasic Basic;
        internal IoCounters Io;
        internal UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetInformationJobObject(IntPtr job, int informationClass, IntPtr information, uint length);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CloseHandle(IntPtr handle);
}
