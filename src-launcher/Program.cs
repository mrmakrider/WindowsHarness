using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;

const string HealthUrl = "http://127.0.0.1:38888/healthz";
const string AppUrl = "http://localhost:38888";

if (IsServerAlreadyRunning(HealthUrl))
{
    OpenBrowser(AppUrl);
    return;
}

string appDir = AppDomain.CurrentDomain.BaseDirectory;
string rootDir = appDir;
while (!File.Exists(Path.Combine(rootDir, "package.json")) && Directory.GetParent(rootDir) != null)
{
    rootDir = Directory.GetParent(rootDir)!.FullName;
}

string serverScript = Path.Combine(rootDir, "server", "index.js");
if (!File.Exists(serverScript))
{
    serverScript = Path.Combine(appDir, "server", "index.js");
}

// Prefer a bundled Node runtime (self-contained install), then a node.exe that
// sits next to the launcher, then fall back to the system PATH.
string? nodeExe = ResolveBundledNode(appDir, rootDir);
if (nodeExe == null)
{
    Console.Error.WriteLine("Windows Harness: could not find a Node runtime. Install Node.js 20+ or bundle one.");
    Environment.Exit(1);
    return;
}

ProcessStartInfo nodePsi = new ProcessStartInfo
{
    FileName = nodeExe,
    Arguments = $"\"{serverScript}\" --launch",
    WorkingDirectory = rootDir,
    CreateNoWindow = true,
    UseShellExecute = false
};

try
{
    Process.Start(nodePsi);
}
catch
{
    OpenBrowser(AppUrl);
}

static bool IsServerAlreadyRunning(string healthUrl)
{
    try
    {
        using HttpClient client = new HttpClient { Timeout = TimeSpan.FromMilliseconds(800) };
        using HttpResponseMessage res = client.GetAsync(healthUrl).GetAwaiter().GetResult();
        return res.IsSuccessStatusCode;
    }
    catch
    {
        return false;
    }
}

static void OpenBrowser(string url)
{
    Process.Start(new ProcessStartInfo
    {
        FileName = "cmd.exe",
        Arguments = $"/c start {url}",
        CreateNoWindow = true,
        UseShellExecute = false
    });
}

static string? ResolveBundledNode(string appDir, string rootDir)
{
    // 1. runtime/node.exe inside the installed app directory (portable layout).
    string[] candidates =
    {
        Path.Combine(appDir, "runtime", "node.exe"),
        Path.Combine(appDir, "node.exe"),
        // 2. When the launcher lives in a sub-folder of the repo (dev build),
        //    look for a runtime folder at the repo root too.
        Path.Combine(rootDir, "runtime", "node.exe"),
        Path.Combine(rootDir, "node.exe"),
    };
    foreach (string c in candidates)
    {
        if (File.Exists(c)) return c;
    }
    // 3. System PATH fallback.
    try
    {
        ProcessStartInfo psi = new ProcessStartInfo("where.exe", "node")
        {
            RedirectStandardOutput = true,
            UseShellExecute = false,
            CreateNoWindow = true
        };
        using Process p = Process.Start(psi)!;
        string first = p.StandardOutput.ReadLine() ?? "";
        if (first.Length > 0 && File.Exists(first)) return first;
    }
    catch { }
    return null;
}
