// Codex Desktop (Windows) app-server shim launcher.
//
// Windows counterpart of the macOS bash wrapper `~/.codex/fast-shim/codex`.
// Codex Desktop spawns CODEX_CLI_PATH with child_process.spawn() *without a shell*, so the
// override must be a real PE executable (.cmd/.ps1 cannot be used). This launcher:
//   * resolves the real bundled codex.exe (the MSIX install path changes on every update);
//   * runs everything except the plain stdio `app-server` straight through to the real CLI;
//   * runs the plain stdio `app-server` through `node proxy.mjs <real> <args...>`;
//   * fails open (passthrough) when node or proxy.mjs is missing;
//   * keeps the child in a kill-on-close Job Object so Desktop's proc.kill() on the
//     launcher also tears down node/codex (Windows has no exec()).
// The original command-line tail is forwarded byte-for-byte, so quoting is never re-done.
//
// Env:
//   CODEX_FAST_SHIM_REAL       real codex.exe (default: auto-detect the Desktop-bundled one)
//   CODEX_FAST_SHIM_NODE       node.exe to run proxy.mjs (default: Desktop-bundled cua_node, then PATH)
//   CODEX_FAST_SHIM_DISABLE    set to 1 to bypass the proxy entirely
//   CODEX_NATIVE_IMAGE_DISABLE set to 1 to disable native image_gen relay overrides only (read by proxy.mjs)
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

internal static class CodexFastShim
{
    private static readonly string Dir = Path.GetDirectoryName(GetSelfPath());
    private static readonly string LogPath = Path.Combine(Dir, "shim.log");

    private static readonly HashSet<string> AppServerSubcommands = new HashSet<string>(StringComparer.Ordinal)
    {
        "daemon", "proxy", "generate-ts", "generate-json-schema", "help"
    };

    // Options (top level or app-server level) that consume exactly one following value.
    private static readonly HashSet<string> ValueOptions = new HashSet<string>(StringComparer.Ordinal)
    {
        "-c", "--config", "--enable", "--disable", "--listen", "--startup-client-info",
        "--cloud-skills-snapshot", "--code-mode-host", "-p", "--profile", "-m", "--model",
        "-C", "--cd"
    };

    private static int Main()
    {
        string rawCmd = Environment.CommandLine;
        string tail = StripProgramName(rawCmd);
        string[] args = SplitArgs(tail);

        string real = ResolveReal();
        if (real == null)
        {
            Log("fatal: could not locate the real codex.exe; set CODEX_FAST_SHIM_REAL");
            Console.Error.WriteLine("codex fast-shim: cannot locate the real codex.exe (set CODEX_FAST_SHIM_REAL)");
            return 127;
        }

        if (Environment.GetEnvironmentVariable("CODEX_FAST_SHIM_DISABLE") == "1")
            return Passthrough(real, tail, "disabled");

        if (!IsPlainStdioAppServer(args))
            return Passthrough(real, tail, "not-stdio-app-server");

        string proxy = Path.Combine(Dir, "proxy.mjs");
        string node = ResolveNode(real);
        if (node == null || !File.Exists(proxy))
            return Passthrough(real, tail, node == null ? "fail-open:no-node" : "fail-open:no-proxy");

        string cmd = Quote(node) + " " + Quote(proxy) + " " + Quote(real) + (tail.Length > 0 ? " " + tail : "");
        Log("proxy node=" + node + " real=" + real + " argCount=" + args.Length);
        return Run(node, cmd);
    }

    // ---------------------------------------------------------------- argument analysis

    // Mirrors the macOS wrapper: only `codex [global -c ...] app-server [opts]` on stdio is proxied.
    // Unlike the bash version, extra positional values after app-server (Windows Desktop passes
    // `--plugin-mcp-launch-cwd <name> <tool> <dir>` / `--mcp-launch-cwd ...`) do not disable the proxy;
    // only real app-server subcommands (daemon/proxy/generate-*/help) do.
    private static bool IsPlainStdioAppServer(string[] a)
    {
        int i = 0;
        int appServerAt = -1;
        while (i < a.Length)
        {
            string s = a[i];
            if (ValueOptions.Contains(s)) { i += 2; continue; }
            if (s.StartsWith("-")) { i += 1; continue; }
            if (s == "app-server") appServerAt = i;
            break;
        }
        if (appServerAt < 0) return false;

        for (i = appServerAt + 1; i < a.Length; i++)
        {
            string s = a[i];
            if (s == "-h" || s == "--help" || s == "-V" || s == "--version" || s == "--print-startup-config")
                return false;
            if (s == "--listen")
            {
                string v = i + 1 < a.Length ? a[i + 1] : "";
                if (!v.StartsWith("stdio", StringComparison.OrdinalIgnoreCase)) return false;
                i++;
                continue;
            }
            if (s.StartsWith("--listen="))
            {
                if (!s.Substring(9).StartsWith("stdio", StringComparison.OrdinalIgnoreCase)) return false;
                continue;
            }
            if (ValueOptions.Contains(s)) { i++; continue; }
            if (s.StartsWith("-")) continue;
            // First positional after app-server options: a subcommand means "not the stdio server".
            return !AppServerSubcommands.Contains(s);
        }
        return true;
    }

    private static string StripProgramName(string cmd)
    {
        int i = 0;
        while (i < cmd.Length && (cmd[i] == ' ' || cmd[i] == '\t')) i++;
        if (i < cmd.Length && cmd[i] == '"')
        {
            int end = cmd.IndexOf('"', i + 1);
            i = end < 0 ? cmd.Length : end + 1;
        }
        else
        {
            while (i < cmd.Length && cmd[i] != ' ' && cmd[i] != '\t') i++;
        }
        while (i < cmd.Length && (cmd[i] == ' ' || cmd[i] == '\t')) i++;
        return cmd.Substring(i);
    }

    [DllImport("shell32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CommandLineToArgvW(string lpCmdLine, out int pNumArgs);

    [DllImport("kernel32.dll")]
    private static extern IntPtr LocalFree(IntPtr hMem);

    private static string[] SplitArgs(string tail)
    {
        if (tail.Trim().Length == 0) return new string[0];
        int n;
        // Prefix a dummy program name so the tail is parsed with argument (not argv[0]) rules.
        IntPtr p = CommandLineToArgvW("x " + tail, out n);
        if (p == IntPtr.Zero) return new string[0];
        try
        {
            var res = new string[Math.Max(0, n - 1)];
            for (int k = 1; k < n; k++)
                res[k - 1] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(p, k * IntPtr.Size));
            return res;
        }
        finally { LocalFree(p); }
    }

    private static string Quote(string a)
    {
        if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0) return a;
        var sb = new StringBuilder("\"");
        for (int i = 0; i < a.Length; i++)
        {
            int bs = 0;
            while (i < a.Length && a[i] == '\\') { bs++; i++; }
            if (i == a.Length) { sb.Append('\\', bs * 2); break; }
            if (a[i] == '"') { sb.Append('\\', bs * 2 + 1); sb.Append('"'); }
            else { sb.Append('\\', bs); sb.Append(a[i]); }
        }
        return sb.Append('"').ToString();
    }

    // ---------------------------------------------------------------- real CLI / node discovery

    private static string ResolveReal()
    {
        string self = GetSelfPath();
        var candidates = new List<string>();

        string env = Environment.GetEnvironmentVariable("CODEX_FAST_SHIM_REAL");
        if (!string.IsNullOrWhiteSpace(env)) candidates.Add(env.Trim().Trim('"'));

        // 1) The Desktop that launched us: <app>\ChatGPT.exe -> <app>\resources\codex.exe.
        foreach (string exe in AncestorImagePaths(8))
        {
            string d = Path.GetDirectoryName(exe);
            if (d == null) continue;
            candidates.Add(Path.Combine(d, "resources", "codex.exe"));
        }
        // 2) Newest registered OpenAI.Codex MSIX package.
        candidates.AddRange(PackagedCodexCandidates());
        // 3) Path recorded by install.ps1.
        try
        {
            string recorded = Path.Combine(Dir, "real-codex-path.txt");
            if (File.Exists(recorded)) candidates.Add(File.ReadAllText(recorded).Trim());
        }
        catch { }

        foreach (string c in candidates)
        {
            try
            {
                if (string.IsNullOrEmpty(c) || !File.Exists(c)) continue;
                string full = Path.GetFullPath(c);
                if (string.Equals(full, self, StringComparison.OrdinalIgnoreCase)) continue;
                return full;
            }
            catch { }
        }
        return null;
    }

    private static IEnumerable<string> PackagedCodexCandidates()
    {
        var found = new List<KeyValuePair<Version, string>>();
        try
        {
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(
                @"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages"))
            {
                if (k != null)
                {
                    foreach (string name in k.GetSubKeyNames())
                    {
                        // e.g. OpenAI.Codex_26.1212.5555.0_x64__2p2nqsd0c76g0
                        if (!name.StartsWith("OpenAI.Codex_", StringComparison.OrdinalIgnoreCase)) continue;
                        string[] parts = name.Split('_');
                        Version v;
                        if (parts.Length < 2 || !Version.TryParse(parts[1], out v)) continue;
                        using (RegistryKey pk = k.OpenSubKey(name))
                        {
                            string root = pk == null ? null : pk.GetValue("PackageRootFolder") as string;
                            if (string.IsNullOrEmpty(root)) continue;
                            found.Add(new KeyValuePair<Version, string>(v, Path.Combine(root, "app", "resources", "codex.exe")));
                        }
                    }
                }
            }
        }
        catch { }
        found.Sort((x, y) => y.Key.CompareTo(x.Key));
        foreach (var kv in found) yield return kv.Value;
    }

    private static string ResolveNode(string real)
    {
        var candidates = new List<string>();
        string env = Environment.GetEnvironmentVariable("CODEX_FAST_SHIM_NODE");
        if (!string.IsNullOrWhiteSpace(env)) candidates.Add(env.Trim().Trim('"'));
        string resDir = Path.GetDirectoryName(real);
        if (resDir != null) candidates.Add(Path.Combine(resDir, "cua_node", "bin", "node.exe"));
        string path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string p in path.Split(';'))
        {
            string t = p.Trim().Trim('"');
            if (t.Length > 0) candidates.Add(Path.Combine(t, "node.exe"));
        }
        foreach (string c in candidates)
        {
            try { if (File.Exists(c)) return Path.GetFullPath(c); } catch { }
        }
        return null;
    }

    // ---------------------------------------------------------------- process plumbing

    private static int Passthrough(string real, string tail, string reason)
    {
        Log("passthrough reason=" + reason + " real=" + real);
        return Run(real, Quote(real) + (tail.Length > 0 ? " " + tail : ""));
    }

    private static int Run(string app, string cmdLine)
    {
        Console.CancelKeyPress += (s, e) => { e.Cancel = true; }; // let the child handle Ctrl+C

        IntPtr job = CreateKillOnCloseJob();

        var si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdInput = InheritableStd(STD_INPUT_HANDLE);
        si.hStdOutput = InheritableStd(STD_OUTPUT_HANDLE);
        si.hStdError = InheritableStd(STD_ERROR_HANDLE);

        PROCESS_INFORMATION pi;
        var sbCmd = new StringBuilder(cmdLine);
        if (!CreateProcessW(app, sbCmd, IntPtr.Zero, IntPtr.Zero, true,
                CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT, IntPtr.Zero, null, ref si, out pi))
        {
            int err = Marshal.GetLastWin32Error();
            Log("spawn error app=" + app + " win32=" + err + " " + new Win32Exception(err).Message);
            Console.Error.WriteLine("codex fast-shim: failed to start " + app + ": " + new Win32Exception(err).Message);
            return 127;
        }
        if (job != IntPtr.Zero && !AssignProcessToJobObject(job, pi.hProcess))
            Log("warn: AssignProcessToJobObject failed win32=" + Marshal.GetLastWin32Error());
        ResumeThread(pi.hThread);
        CloseHandle(pi.hThread);

        WaitForSingleObject(pi.hProcess, INFINITE);
        uint code;
        if (!GetExitCodeProcess(pi.hProcess, out code)) code = 1;
        CloseHandle(pi.hProcess);
        // job handle is closed by process exit; children of the child die with it (kill-on-close).
        return unchecked((int)code);
    }

    private static IntPtr InheritableStd(int which)
    {
        IntPtr h = GetStdHandle(which);
        if (h != IntPtr.Zero && h != new IntPtr(-1))
            SetHandleInformation(h, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
        return h;
    }

    private static IntPtr CreateKillOnCloseJob()
    {
        IntPtr job = CreateJobObjectW(IntPtr.Zero, null);
        if (job == IntPtr.Zero) return IntPtr.Zero;
        var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        int len = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
        IntPtr buf = Marshal.AllocHGlobal(len);
        try
        {
            Marshal.StructureToPtr(info, buf, false);
            if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, buf, (uint)len))
            {
                CloseHandle(job);
                return IntPtr.Zero;
            }
        }
        finally { Marshal.FreeHGlobal(buf); }
        return job;
    }

    private static IEnumerable<string> AncestorImagePaths(int maxDepth)
    {
        var parent = new Dictionary<uint, uint>();
        IntPtr snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snap != new IntPtr(-1))
        {
            try
            {
                var pe = new PROCESSENTRY32W();
                pe.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
                if (Process32FirstW(snap, ref pe))
                {
                    do { parent[pe.th32ProcessID] = pe.th32ParentProcessID; }
                    while (Process32NextW(snap, ref pe));
                }
            }
            finally { CloseHandle(snap); }
        }
        var result = new List<string>();
        uint pid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
        var seen = new HashSet<uint>();
        for (int depth = 0; depth < maxDepth; depth++)
        {
            uint ppid;
            if (!parent.TryGetValue(pid, out ppid) || ppid == 0 || !seen.Add(ppid)) break;
            string img = ImagePath(ppid);
            if (img != null) result.Add(img);
            pid = ppid;
        }
        return result;
    }

    private static string ImagePath(uint pid)
    {
        IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (h == IntPtr.Zero) return null;
        try
        {
            var sb = new StringBuilder(32768);
            int size = sb.Capacity;
            return QueryFullProcessImageNameW(h, 0, sb, ref size) ? sb.ToString(0, size) : null;
        }
        finally { CloseHandle(h); }
    }

    private static string GetSelfPath()
    {
        var sb = new StringBuilder(32768);
        int n = GetModuleFileNameW(IntPtr.Zero, sb, sb.Capacity);
        return Path.GetFullPath(sb.ToString(0, n));
    }

    // Never log argument values: callers may pass credentials in -c overrides.
    private static void Log(string msg)
    {
        try
        {
            File.AppendAllText(LogPath, DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") +
                " launcher pid=" + System.Diagnostics.Process.GetCurrentProcess().Id + " " + msg + Environment.NewLine);
        }
        catch { }
    }

    // ---------------------------------------------------------------- Win32

    private const int STD_INPUT_HANDLE = -10, STD_OUTPUT_HANDLE = -11, STD_ERROR_HANDLE = -12;
    private const int STARTF_USESTDHANDLES = 0x100;
    private const uint CREATE_SUSPENDED = 0x4, CREATE_UNICODE_ENVIRONMENT = 0x400;
    private const uint HANDLE_FLAG_INHERIT = 1;
    private const uint INFINITE = 0xFFFFFFFF;
    private const uint TH32CS_SNAPPROCESS = 2;
    private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    private const int JobObjectExtendedLimitInformation = 9;
    private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000, JOB_OBJECT_LIMIT_BREAKAWAY_OK = 0x800;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct STARTUPINFO
    {
        public int cb; public string lpReserved, lpDesktop, lpTitle;
        public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
        public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit;
        public UIntPtr Affinity; public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IO_COUNTERS
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct PROCESSENTRY32W
    {
        public uint dwSize, cntUsage, th32ProcessID; public IntPtr th32DefaultHeapID;
        public uint th32ModuleID, cntThreads, th32ParentProcessID; public int pcPriClassBase; public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit,
        uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GetStdHandle(int n);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern uint ResumeThread(IntPtr h);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern uint WaitForSingleObject(IntPtr h, uint ms);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetExitCodeProcess(IntPtr h, out uint code);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] private static extern IntPtr CreateJobObjectW(IntPtr sa, string name);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetInformationJobObject(IntPtr job, int cls, IntPtr info, uint len);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr proc);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] private static extern bool Process32FirstW(IntPtr snap, ref PROCESSENTRY32W pe);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] private static extern bool Process32NextW(IntPtr snap, ref PROCESSENTRY32W pe);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageNameW(IntPtr h, int flags, StringBuilder sb, ref int size);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] private static extern int GetModuleFileNameW(IntPtr mod, StringBuilder sb, int size);
}
