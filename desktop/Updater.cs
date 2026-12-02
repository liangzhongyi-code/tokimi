using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class TokimiUpdater
{
    private static string Hash(string file)
    {
        using (SHA256 hash = SHA256.Create())
        using (FileStream input = File.OpenRead(file)) return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
    }
    private static string Field(Dictionary<string, object> plan, string name) { return Convert.ToString(plan[name]); }
    private static void PlainPath(string file)
    {
        string current = Path.GetFullPath(file);
        while (current != null)
        {
            if ((File.Exists(current) || Directory.Exists(current)) && (File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) throw new IOException("更新路徑不能包含重新導向連結。");
            current = Path.GetDirectoryName(current);
        }
    }
    private static void Save(string file, object data) { File.WriteAllText(file, new JavaScriptSerializer().Serialize(data), new UTF8Encoding(false)); }
    private static Process Start(string target, string arguments)
    {
        return Process.Start(new ProcessStartInfo(target, arguments) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(target) });
    }
    [STAThread]
    private static int Main(string[] args)
    {
        string stage = null, target = null, backup = null, replacement = null, result = null;
        bool replaced = false, acknowledged = false, committed = false;
        Process launched = null;
        try
        {
            if (args.Length != 1) throw new InvalidDataException("更新計畫不完整。");
            string planPath = Path.GetFullPath(args[0]);
            stage = Path.GetDirectoryName(planPath);
            PlainPath(planPath);
            if (new FileInfo(planPath).Length > 16384) throw new InvalidDataException("更新計畫過大。");
            Dictionary<string, object> plan = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(planPath));
            string source = Path.GetFullPath(Field(plan, "source"));
            target = Path.GetFullPath(Field(plan, "target"));
            result = Path.Combine(stage, "result.json");
            string receipt = Path.Combine(stage, "receipt.json");
            string oldHash = Field(plan, "oldHash"), newHash = Field(plan, "newHash"), version = Field(plan, "version");
            PlainPath(source); PlainPath(target);
            if (Path.GetDirectoryName(source) != stage || Path.GetExtension(source) != ".exe" || Path.GetExtension(target).ToLowerInvariant() != ".exe" || source == target) throw new InvalidDataException("更新檔案位置不正確。");
            if (Hash(source) != newHash || Hash(target) != oldHash) throw new InvalidDataException("更新前的檔案校驗失敗。");
            if (FileVersionInfo.GetVersionInfo(source).FileVersion != version + ".0" || Version.Parse(version) <= Version.Parse(FileVersionInfo.GetVersionInfo(target).FileVersion)) throw new InvalidDataException("更新檔版本不正確。");
            int parentId = Convert.ToInt32(plan["parentPid"]);
            long parentStart = Int64.Parse(Field(plan, "parentStart"));
            using (Process parent = Process.GetProcessById(parentId))
            {
                if (parent.StartTime.ToUniversalTime().Ticks != parentStart || !String.Equals(parent.MainModule.FileName, target, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("更新程序與原程式不相符。");
                replacement = target + ".tokimi-new-" + Guid.NewGuid().ToString("N");
                backup = target + ".tokimi-backup-" + Guid.NewGuid().ToString("N");
                File.Copy(source, replacement, false);
                if (Hash(replacement) != newHash) throw new InvalidDataException("更新複本驗證失敗。");
                Save(Path.Combine(stage, "helper-ready.json"), new { ok = true });
                acknowledged = true;
                if (!parent.WaitForExit(60000)) throw new IOException("原程式未能結束，已保留原版。");
            }
            PlainPath(target);
            if (Hash(target) != oldHash) throw new IOException("原程式已被其他操作修改，已停止更新。");
            bool swapped = false;
            for (int attempt = 0; attempt < 50; attempt++)
            {
                try { File.Replace(replacement, target, backup); swapped = true; break; }
                catch (IOException) { if (attempt == 49) throw; Thread.Sleep(200); }
            }
            if (!swapped) throw new IOException("無法替換程式，已保留原版。");
            replaced = true;
            launched = Start(target, "--update-receipt \"" + receipt + "\"");
            Stopwatch wait = Stopwatch.StartNew();
            while (wait.ElapsedMilliseconds < 90000)
            {
                if (File.Exists(receipt))
                {
                    Dictionary<string, object> started = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(receipt));
                    if (Field(started, "version") == version && Convert.ToInt32(started["pid"]) == launched.Id && !launched.HasExited)
                    {
                        committed = true;
                        try { Save(result, new { ok = true, version = version }); } catch (Exception) { }
                        try { File.Delete(backup); File.Delete(source); } catch (Exception) { }
                        return 0;
                    }
                }
                if (launched.HasExited) break;
                Thread.Sleep(200);
            }
            throw new IOException("新版未能完成啟動，正在回復原版。");
        }
        catch (Exception error)
        {
            if (committed) return 0;
            string detail = error.Message;
            try
            {
                if (replaced)
                {
                    if (launched != null && !launched.HasExited) { launched.Kill(); launched.WaitForExit(5000); }
                    File.Replace(backup, target, replacement);
                    Start(target, "");
                    detail += " 已回復並啟動原版。";
                }
                else if (acknowledged && target != null) Start(target, "");
            }
            catch (Exception recovery) { detail += " 自動回復失敗：" + recovery.Message + "；原版備份：" + backup; }
            try { if (stage != null) Save(Path.Combine(stage, acknowledged ? "result.json" : "bridge-error.json"), new { ok = false, error = detail }); } catch (Exception) { }
            if (acknowledged) MessageBox.Show(detail, "Tokimi 更新", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 1;
        }
        finally
        {
            if (launched != null) launched.Dispose();
            try { if (replacement != null && File.Exists(replacement)) File.Delete(replacement); } catch (Exception) { }
        }
    }
}
