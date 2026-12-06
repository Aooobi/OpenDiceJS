/* OpenDiceJS.exe · 便携启动器（R3） · 2026-12-06
   作用：双击 -> 找 runtime\node.exe -> 隐藏启动 app\server\server.js --auto-port
        -> 等 .run/port + ping -> 用 Edge --app 打开 app\index.html?port=...
   同一份 exe：单机 / 房主 / 客机都从这里启动；服务端已包含在 app\server。
   参数：--server  只启动服务（保留控制台，适合专用主机）
        --no-browser 只启动服务（隐藏）
   编译：csc /target:winexe /out:OpenDiceJS.exe OpenDiceJS-Launcher.cs
   说明：单文件 exe 只是启动器；依赖同目录 runtime/app/content-packs。
*/
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Launcher
{
    static string Dir;
    static string AppDir;
    static string LogFile;

    [STAThread]
    static int Main(string[] args)
    {
        Dir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        AppDir = Path.Combine(Dir, "app");
        LogFile = Path.Combine(AppDir, "logs", "launcher.log");
        bool serverOnly = HasArg(args, "--server");
        bool noBrowser = serverOnly || HasArg(args, "--no-browser");

        try
        {
            if (!Directory.Exists(AppDir)) return Fail("app folder not found. Keep the zip folder together.", true);
            if (!File.Exists(Path.Combine(AppDir, "index.html"))) return Fail("app\\index.html not found.", true);

            int port = ReadPort();
            if (port > 0 && Ping(port))
            {
                Log("reuse server on " + port);
                if (!noBrowser) OpenGame(port);
                return 0;
            }

            string node = Path.Combine(Dir, "runtime", "node.exe");
            if (!File.Exists(node)) node = "node";
            string server = Path.Combine(AppDir, "server", "server.js");
            if (!File.Exists(server)) return Fail("app\\server\\server.js not found.", true);

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = node;
            psi.Arguments = Quote(server) + " --auto-port";
            psi.WorkingDirectory = AppDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = !serverOnly;
            psi.RedirectStandardOutput = !serverOnly;
            psi.RedirectStandardError = !serverOnly;

            Process p = new Process();
            p.StartInfo = psi;
            if (!serverOnly)
            {
                p.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) Log("node: " + e.Data); };
                p.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) Log("node-err: " + e.Data); };
            }
            p.Start();
            if (!serverOnly) { p.BeginOutputReadLine(); p.BeginErrorReadLine(); }

            if (serverOnly)
            {
                Console.WriteLine("OpenDiceJS server: " + server);
                return 0;
            }

            for (int i = 0; i < 80; i++)
            {
                Thread.Sleep(250);
                port = ReadPort();
                if (port > 0 && Ping(port)) { Log("server ready on " + port); OpenGame(port); return 0; }
            }
            return Fail("server did not start in 20s. See app\\logs\\launcher.log and app\\logs\\server-*.jsonl.", true);
        }
        catch (Exception e)
        {
            Log("EX: " + e);
            return Fail(e.Message, true);
        }
    }

    static bool HasArg(string[] args, string name)
    {
        foreach (string a in args) if (string.Equals(a, name, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }
    static string Quote(string s) { return "\"" + s.Replace("\"", "\\\"") + "\""; }

    static int ReadPort()
    {
        try
        {
            string f = Path.Combine(AppDir, ".run", "port");
            if (!File.Exists(f)) return 0;
            int p;
            if (int.TryParse(File.ReadAllText(f).Trim(), out p)) return p;
        }
        catch (Exception) { }
        return 0;
    }

    static bool Ping(int port)
    {
        try
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/app/$ping");
            req.Timeout = 900;
            req.ReadWriteTimeout = 900;
            using (HttpWebResponse r = (HttpWebResponse)req.GetResponse())
                return (int)r.StatusCode == 200;
        }
        catch (Exception) { return false; }
    }

    static void OpenGame(int port)
    {
        string url = new Uri(Path.Combine(AppDir, "index.html")).AbsoluteUri + "?port=" + port;
        string edge = FindEdge();
        try
        {
            if (edge != null)
            {
                Process.Start(edge, "--app=" + Quote(url));
                Log("open edge app " + url);
            }
            else
            {
                Process.Start(url);
                Log("open default browser " + url);
            }
        }
        catch (Exception e)
        {
            Log("open failed: " + e.Message);
            try { Process.Start(url); } catch (Exception) { }
        }
    }

    static string FindEdge()
    {
        string[] roots = new string[] {
            Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
            Environment.GetEnvironmentVariable("ProgramFiles"),
            Environment.GetEnvironmentVariable("LocalAppData")
        };
        foreach (string r in roots)
        {
            if (String.IsNullOrEmpty(r)) continue;
            string p = Path.Combine(r, "Microsoft", "Edge", "Application", "msedge.exe");
            if (File.Exists(p)) return p;
        }
        return null;
    }

    static void Log(string msg)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(LogFile));
            File.AppendAllText(LogFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + msg + "\r\n", Encoding.UTF8);
        }
        catch (Exception) { }
    }

    static int Fail(string msg, bool box)
    {
        Log("FAIL " + msg);
        if (box)
        {
            try { MessageBox.Show(msg, "OpenDiceJS", MessageBoxButtons.OK, MessageBoxIcon.Error); } catch (Exception) { }
        }
        return 1;
    }
}
