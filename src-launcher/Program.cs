using System;
using System.Diagnostics;
using System.IO;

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

ProcessStartInfo nodePsi = new ProcessStartInfo
{
    FileName = "node.exe",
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
    Process.Start(new ProcessStartInfo
    {
        FileName = "cmd.exe",
        Arguments = "/c start http://localhost:38888",
        CreateNoWindow = true
    });
}
