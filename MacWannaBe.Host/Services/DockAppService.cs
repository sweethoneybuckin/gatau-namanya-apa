using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using MacWannaBe.Host.Native;
using Microsoft.Win32;

namespace MacWannaBe.Host.Services;

public sealed record DockAppItemDto(
    string id,
    string name,
    string executablePath,
    string iconKey,
    string? iconDataUrl,
    bool isPinned,
    bool isRunning,
    bool isFocused);

public sealed class DockAppService
{
    private sealed record PinnedShortcut(
        string Id,
        string Name,
        string LaunchTarget,
        string MatchKey,
        bool IsAppsFolderAumid);

    private static readonly Regex AumidRegex = new(
        @"[A-Za-z0-9][A-Za-z0-9._-]{5,}_[a-z0-9]{13}![A-Za-z0-9._-]+",
        RegexOptions.Compiled);

    private readonly object _sync = new();
    private readonly List<PinnedShortcut> _pinnedShortcuts = [];
    private readonly HashSet<string> _pinnedIds = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, string?> _iconCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, IntPtr> _windowHandles = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, string> _knownExePaths = new(StringComparer.OrdinalIgnoreCase);
    private bool _pinnedLoaded;
    private string? _recycleBinIconCache;

    public string? GetRecycleBinIconDataUrl()
    {
        if (_recycleBinIconCache is not null) return _recycleBinIconCache;
        _recycleBinIconCache = ExtractShellIconDataUrl("shell:RecycleBinFolder", 128);
        return _recycleBinIconCache;
    }

    public void ReloadTaskbarPinnedApps()
    {
        lock (_sync)
        {
            _pinnedShortcuts.Clear();
            _pinnedIds.Clear();
            _pinnedLoaded = false;
        }
        EnsurePinnedShortcutsLoaded();
    }

    private void EnsurePinnedShortcutsLoaded()
    {
        lock (_sync)
        {
            if (_pinnedLoaded) return;
            _pinnedLoaded = true;
        }

        var loaded = DiscoverWindowsTaskbarPinnedApps();

        lock (_sync)
        {
            _pinnedShortcuts.Clear();
            _pinnedIds.Clear();
            foreach (var item in loaded)
            {
                if (_pinnedIds.Add(item.Id))
                {
                    _pinnedShortcuts.Add(item);
                }
            }
        }
    }

    private List<PinnedShortcut> DiscoverWindowsTaskbarPinnedApps()
    {
        var ordered = new List<PinnedShortcut>();
        var seenIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        string pinnedDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar");

        var lnkByFileName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var lnkFilesOrderedByTime = new List<string>();
        try
        {
            if (Directory.Exists(pinnedDir))
            {
                lnkFilesOrderedByTime = Directory.GetFiles(pinnedDir, "*.lnk")
                    .OrderBy(File.GetCreationTimeUtc)
                    .ToList();
                foreach (string lnk in lnkFilesOrderedByTime)
                {
                    lnkByFileName[Path.GetFileName(lnk)] = lnk;
                }
            }
        }
        catch
        {
            // Ignore access errors
        }

        // 1. Read Windows Taskband\Favorites to preserve exact left-to-right taskbar order
        //    AND include pinned Microsoft Store / MSIX apps (WhatsApp, Windows Terminal, etc.)
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Explorer\Taskband");
            if (key?.GetValue("Favorites") is byte[] blob && blob.Length >= 4)
            {
                string utf16 = Encoding.Unicode.GetString(blob);
                var tokens = new List<(int Pos, string Kind, string Value)>();

                // Find .lnk references in Favorites
                foreach (var kvp in lnkByFileName)
                {
                    int idx = utf16.IndexOf(kvp.Key, StringComparison.OrdinalIgnoreCase);
                    if (idx >= 0)
                    {
                        tokens.Add((idx, "lnk", kvp.Value));
                    }
                }

                // Find MSIX / UWP AUMIDs (e.g. WhatsApp, Windows Terminal) in Favorites
                foreach (Match m in AumidRegex.Matches(utf16))
                {
                    tokens.Add((m.Index, "aumid", m.Value));
                }

                tokens.Sort((a, b) => a.Pos.CompareTo(b.Pos));

                foreach (var (_, kind, value) in tokens)
                {
                    if (kind == "lnk")
                    {
                        TryAddLnkPinned(value, ordered, seenIds);
                    }
                    else if (kind == "aumid")
                    {
                        TryAddAumidPinned(value, ordered, seenIds);
                    }
                }
            }
        }
        catch
        {
            // Fall through cleanly to TaskBar\*.lnk scan
        }

        // 2. Append any remaining User Pinned\TaskBar\*.lnk shortcuts not found in Favorites
        foreach (string lnk in lnkFilesOrderedByTime)
        {
            TryAddLnkPinned(lnk, ordered, seenIds);
        }

        // 3. Ensure File Explorer is present if Windows did not store a .lnk for it
        if (!ordered.Any(p => p.MatchKey.Contains("explorer")))
        {
            string explorerExe = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
            const string id = "pin-explorer";
            if (seenIds.Add(id))
            {
                ordered.Insert(0, new PinnedShortcut(id, "File Explorer", explorerExe, "explorer", false));
            }
        }

        return ordered;
    }

    private static void TryAddLnkPinned(
        string lnk,
        List<PinnedShortcut> list,
        HashSet<string> seenIds)
    {
        string name = Path.GetFileNameWithoutExtension(lnk);
        if (string.IsNullOrWhiteSpace(name)) return;

        string target = ResolveShortcutTarget(lnk);
        string matchKey = !string.IsNullOrWhiteSpace(target)
            ? Path.GetFileNameWithoutExtension(target).ToLowerInvariant()
            : NormalizeKey(name);
        if (string.IsNullOrWhiteSpace(matchKey)) matchKey = NormalizeKey(name);

        string id = $"pin-{matchKey}";
        if (seenIds.Add(id))
        {
            list.Add(new PinnedShortcut(id, name, lnk, matchKey, false));
        }
    }

    private static void TryAddAumidPinned(
        string aumid,
        List<PinnedShortcut> list,
        HashSet<string> seenIds)
    {
        string parsingName = $"shell:AppsFolder\\{aumid}";
        string? displayName = GetShellItemDisplayName(parsingName);
        if (string.IsNullOrWhiteSpace(displayName)) return;

        string matchKey = NormalizeKey(displayName);
        if (aumid.Contains("WindowsTerminal", StringComparison.OrdinalIgnoreCase))
        {
            matchKey = "windowsterminal";
        }
        else if (aumid.Contains("WhatsApp", StringComparison.OrdinalIgnoreCase))
        {
            matchKey = "whatsapp";
        }
        else if (aumid.Contains("MicrosoftEdge", StringComparison.OrdinalIgnoreCase))
        {
            matchKey = "msedge";
        }

        if (string.IsNullOrWhiteSpace(matchKey)) return;
        string id = $"pin-{matchKey}";
        if (seenIds.Add(id))
        {
            list.Add(new PinnedShortcut(id, displayName, parsingName, matchKey, true));
        }
    }

    public IReadOnlyList<DockAppItemDto> ReadDockApps()
    {
        EnsurePinnedShortcutsLoaded();

        int ownPid = Environment.ProcessId;
        IntPtr foregroundHwnd = Win32Interop.GetForegroundWindow();

        var runningByKey = new Dictionary<string, (IntPtr Hwnd, string Name, string ExePath, bool Focused)>(
            StringComparer.OrdinalIgnoreCase);

        Win32Interop.EnumWindows((hwnd, lParam) =>
        {
            if (!Win32Interop.IsWindowVisible(hwnd)) return true;
            if (Win32Interop.IsWindowCloaked(hwnd)) return true;

            int exStyle = Win32Interop.GetWindowLong(hwnd, Win32Interop.GWL_EXSTYLE);
            if ((exStyle & Win32Interop.WS_EX_TOOLWINDOW) != 0) return true;

            int titleLen = Win32Interop.GetWindowTextLength(hwnd);
            if (titleLen <= 0) return true;

            var sb = new StringBuilder(titleLen + 1);
            Win32Interop.GetWindowText(hwnd, sb, sb.Capacity);
            string title = sb.ToString().Trim();
            if (string.IsNullOrEmpty(title) ||
                title == "Program Manager" ||
                title == "Windows Input Experience" ||
                title == "Microsoft Text Input Application")
            {
                return true;
            }

            Win32Interop.GetWindowThreadProcessId(hwnd, out uint pid);
            if (pid == 0 || pid == ownPid) return true;

            // Safely query full image path even for Administrator-elevated processes (like Task Manager)
            string exePath = Win32Interop.GetProcessImagePathSafe(pid);
            string procName;
            try
            {
                using var proc = Process.GetProcessById((int)pid);
                procName = proc.ProcessName;
                if (string.IsNullOrEmpty(exePath))
                {
                    try
                    {
                        exePath = proc.MainModule?.FileName ?? string.Empty;
                    }
                    catch
                    {
                        // Protected process
                    }
                }
            }
            catch
            {
                if (string.IsNullOrEmpty(exePath)) return true;
                procName = Path.GetFileNameWithoutExtension(exePath);
            }

            if (string.Equals(procName, "TextInputHost", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(procName, "SearchHost", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(procName, "ShellExperienceHost", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(procName, "StartMenuExperienceHost", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            // For UWP apps hosted inside ApplicationFrameHost, resolve child CoreWindow executable if possible
            string key;
            if (string.Equals(procName, "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase))
            {
                uint childPid = FindUwpChildProcessId(hwnd, pid);
                string childExe = childPid != 0 ? Win32Interop.GetProcessImagePathSafe(childPid) : string.Empty;
                if (!string.IsNullOrEmpty(childExe))
                {
                    exePath = childExe;
                }
                key = $"uwp-{NormalizeKey(title)}";
            }
            else
            {
                key = procName.ToLowerInvariant();
            }

            bool isFocused = hwnd == foregroundHwnd;

            if (!runningByKey.TryGetValue(key, out var existing) || isFocused)
            {
                string displayName = string.Equals(procName, "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)
                    ? title
                    : CleanDisplayName(procName, title);
                runningByKey[key] = (hwnd, displayName, exePath, isFocused || existing.Focused);
                if (!string.IsNullOrEmpty(exePath))
                {
                    lock (_sync)
                    {
                        _knownExePaths[key] = exePath;
                    }
                }
            }

            return true;
        }, IntPtr.Zero);

        List<PinnedShortcut> pinnedSnapshot;
        HashSet<string> pinnedIdsSnapshot;
        lock (_sync)
        {
            pinnedSnapshot = [.. _pinnedShortcuts];
            pinnedIdsSnapshot = new HashSet<string>(_pinnedIds, StringComparer.OrdinalIgnoreCase);
        }

        var nextHandles = new Dictionary<string, IntPtr>(StringComparer.OrdinalIgnoreCase);
        var result = new List<DockAppItemDto>();
        var consumedKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        // 1. Pinned Apps (exact left-to-right order copied from Windows Taskbar)
        foreach (var pin in pinnedSnapshot)
        {
            string? matchedRunKey = FindMatchingRunningKey(pin, runningByKey);
            bool running = matchedRunKey is not null;
            bool focused = false;
            IntPtr hwnd = IntPtr.Zero;
            string exePath = pin.LaunchTarget;

            if (running && matchedRunKey is not null)
            {
                var info = runningByKey[matchedRunKey];
                consumedKeys.Add(matchedRunKey);
                hwnd = info.Hwnd;
                focused = info.Focused;
                nextHandles[pin.Id] = hwnd;
                if (!string.IsNullOrEmpty(info.ExePath)) exePath = info.ExePath;
            }

            bool isPinned = pinnedIdsSnapshot.Contains(pin.Id);
            if (!isPinned && !running) continue;

            string? iconDataUrl =
                ExtractShellIconDataUrl(pin.LaunchTarget, 128)
                ?? (!string.IsNullOrEmpty(exePath) ? ExtractShellIconDataUrl(exePath, 128) : null)
                ?? (hwnd != IntPtr.Zero ? ExtractWindowIconDataUrl(hwnd) : null);

            result.Add(new DockAppItemDto(
                id: pin.Id,
                name: pin.Name,
                executablePath: pin.LaunchTarget,
                iconKey: pin.MatchKey,
                iconDataUrl: iconDataUrl,
                isPinned: isPinned,
                isRunning: running,
                isFocused: focused));
        }

        // 2. Currently Running Unpinned Apps (shown to the right of the divider)
        foreach (var (procKey, info) in runningByKey)
        {
            if (consumedKeys.Contains(procKey)) continue;
            string id = $"app-{procKey}";
            nextHandles[id] = info.Hwnd;

            string? iconDataUrl =
                (!string.IsNullOrEmpty(info.ExePath)
                    ? ExtractShellIconDataUrl(info.ExePath, 128)
                    : null)
                ?? ExtractWindowIconDataUrl(info.Hwnd);

            result.Add(new DockAppItemDto(
                id: id,
                name: info.Name,
                executablePath: info.ExePath,
                iconKey: procKey,
                iconDataUrl: iconDataUrl,
                isPinned: pinnedIdsSnapshot.Contains(id),
                isRunning: true,
                isFocused: info.Focused));
        }

        lock (_sync)
        {
            _windowHandles.Clear();
            foreach (var kvp in nextHandles)
            {
                _windowHandles[kvp.Key] = kvp.Value;
            }
        }

        return result;
    }

    private static string? FindMatchingRunningKey(
        PinnedShortcut pin,
        Dictionary<string, (IntPtr Hwnd, string Name, string ExePath, bool Focused)> running)
    {
        if (running.ContainsKey(pin.MatchKey)) return pin.MatchKey;
        string pinNorm = NormalizeKey(pin.Name);
        foreach (var kvp in running)
        {
            string runKey = kvp.Key.Replace("uwp-", "");
            string runNameNorm = NormalizeKey(kvp.Value.Name);
            if (runKey == pin.MatchKey || runKey == pinNorm || runNameNorm == pinNorm)
            {
                return kvp.Key;
            }
            if (pinNorm.Length >= 4 && (runKey.Contains(pinNorm) || runNameNorm.Contains(pinNorm)))
            {
                return kvp.Key;
            }
            if (pin.MatchKey.Length >= 4 && (runKey.Contains(pin.MatchKey) || runNameNorm.Contains(pin.MatchKey)))
            {
                return kvp.Key;
            }
        }
        return null;
    }

    public void TogglePin(string id)
    {
        lock (_sync)
        {
            if (_pinnedIds.Contains(id))
            {
                _pinnedIds.Remove(id);
            }
            else
            {
                _pinnedIds.Add(id);
                // If pinning a currently running unpinned app, remember it in _pinnedShortcuts so it stays pinned after closing
                if (!_pinnedShortcuts.Any(p => string.Equals(p.Id, id, StringComparison.OrdinalIgnoreCase)) &&
                    id.StartsWith("app-", StringComparison.OrdinalIgnoreCase))
                {
                    string key = id[4..];
                    if (_knownExePaths.TryGetValue(key, out string? exePath) && File.Exists(exePath))
                    {
                        string name = CleanDisplayName(key, Path.GetFileNameWithoutExtension(exePath));
                        _pinnedShortcuts.Add(new PinnedShortcut(id, name, exePath, key, false));
                    }
                }
            }
        }
    }

    /// <summary>
    /// Click behavior matching native Windows taskbar:
    /// - If app is already open and currently focused -> minimize it (returns true).
    /// - If app is open in background or minimized -> restore and focus it (returns false).
    /// - If app is not running -> launch it (returns false).
    /// </summary>
    public bool ActivateOrLaunch(string id, IntPtr lastExternalForegroundHwnd)
    {
        try
        {
            IntPtr hwnd = GetTrackedHandle(id);
            if (hwnd != IntPtr.Zero && Win32Interop.IsWindow(hwnd))
            {
                bool isMinimized = Win32Interop.IsIconic(hwnd);
                IntPtr currentFg = Win32Interop.GetForegroundWindow();

                if (!isMinimized &&
                    (hwnd == currentFg ||
                     (lastExternalForegroundHwnd != IntPtr.Zero && hwnd == lastExternalForegroundHwnd)))
                {
                    Win32Interop.ShowWindow(hwnd, Win32Interop.SW_MINIMIZE);
                    return true;
                }

                if (isMinimized)
                {
                    Win32Interop.ShowWindow(hwnd, Win32Interop.SW_RESTORE);
                }

                Win32Interop.SwitchToThisWindow(hwnd, true);
                Win32Interop.SetForegroundWindow(hwnd);
                return false;
            }

            LaunchAppById(id);
        }
        catch
        {
            // Ignore focus/launch errors (e.g. UIPI on elevated windows)
        }
        return false;
    }

    public void OpenNewWindow(string id)
    {
        try
        {
            LaunchAppById(id);
        }
        catch
        {
            // Ignore launch failures
        }
    }

    public void MinimizeApp(string id)
    {
        try
        {
            IntPtr hwnd = GetTrackedHandle(id);
            if (hwnd != IntPtr.Zero && Win32Interop.IsWindow(hwnd))
            {
                Win32Interop.ShowWindow(hwnd, Win32Interop.SW_MINIMIZE);
            }
        }
        catch
        {
            // Ignore
        }
    }

    public void CloseApp(string id)
    {
        try
        {
            IntPtr hwnd = GetTrackedHandle(id);
            if (hwnd != IntPtr.Zero && Win32Interop.IsWindow(hwnd))
            {
                Win32Interop.PostMessage(hwnd, Win32Interop.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            }
        }
        catch
        {
            // Ignore
        }
    }

    public void EndTask(string id)
    {
        try
        {
            IntPtr hwnd = GetTrackedHandle(id);
            if (hwnd == IntPtr.Zero || !Win32Interop.IsWindow(hwnd)) return;

            Win32Interop.GetWindowThreadProcessId(hwnd, out uint pid);
            if (pid == 0 || pid == Environment.ProcessId) return;

            uint targetPid = pid;
            try
            {
                using var proc = Process.GetProcessById((int)pid);
                if (string.Equals(proc.ProcessName, "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase))
                {
                    uint childPid = FindUwpChildProcessId(hwnd, pid);
                    if (childPid != 0 && childPid != pid)
                    {
                        targetPid = childPid;
                    }
                    else
                    {
                        // Do not kill shared ApplicationFrameHost; close this window instead
                        Win32Interop.PostMessage(hwnd, Win32Interop.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
                        return;
                    }
                }
            }
            catch
            {
                // Continue with targetPid
            }

            using var targetProc = Process.GetProcessById((int)targetPid);
            targetProc.Kill(entireProcessTree: true);
        }
        catch
        {
            // Elevated processes (e.g. Task Manager) cannot be terminated without elevation
        }
    }

    private IntPtr GetTrackedHandle(string id)
    {
        lock (_sync)
        {
            return _windowHandles.TryGetValue(id, out IntPtr hwnd) ? hwnd : IntPtr.Zero;
        }
    }

    private void LaunchAppById(string id)
    {
        PinnedShortcut? pinned;
        string? knownExe = null;
        lock (_sync)
        {
            pinned = _pinnedShortcuts.FirstOrDefault(p => string.Equals(p.Id, id, StringComparison.OrdinalIgnoreCase));
            if (id.StartsWith("app-", StringComparison.OrdinalIgnoreCase))
            {
                _knownExePaths.TryGetValue(id[4..], out knownExe);
            }
        }

        if (pinned is not null)
        {
            if (pinned.IsAppsFolderAumid)
            {
                Process.Start(new ProcessStartInfo("explorer.exe", pinned.LaunchTarget)
                {
                    UseShellExecute = true
                });
                return;
            }

            if (File.Exists(pinned.LaunchTarget))
            {
                Process.Start(new ProcessStartInfo(pinned.LaunchTarget) { UseShellExecute = true });
                return;
            }
        }

        if (!string.IsNullOrEmpty(knownExe) && File.Exists(knownExe))
        {
            Process.Start(new ProcessStartInfo(knownExe) { UseShellExecute = true });
            return;
        }

        // Last resort: launch executable from tracked HWND process path
        IntPtr hwnd = GetTrackedHandle(id);
        if (hwnd != IntPtr.Zero && Win32Interop.IsWindow(hwnd))
        {
            Win32Interop.GetWindowThreadProcessId(hwnd, out uint pid);
            string exe = Win32Interop.GetProcessImagePathSafe(pid);
            if (!string.IsNullOrEmpty(exe) && File.Exists(exe))
            {
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true });
            }
        }
    }

    private static uint FindUwpChildProcessId(IntPtr parentHwnd, uint hostPid)
    {
        uint found = 0;
        Win32Interop.EnumChildWindows(parentHwnd, (child, lParam) =>
        {
            Win32Interop.GetWindowThreadProcessId(child, out uint childPid);
            if (childPid != 0 && childPid != hostPid)
            {
                found = childPid;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    private static string ResolveShortcutTarget(string lnkPath)
    {
        try
        {
            var shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType is null) return string.Empty;
            dynamic? shell = Activator.CreateInstance(shellType);
            if (shell is null) return string.Empty;
            dynamic shortcut = shell.CreateShortcut(lnkPath);
            string target = shortcut.TargetPath as string ?? string.Empty;
            return target;
        }
        catch
        {
            return string.Empty;
        }
    }

    private static string? GetShellItemDisplayName(string parsingName)
    {
        try
        {
            Guid iid = new("43826d1e-e718-42ee-bc55-a1e261c37bfe"); // IShellItem
            int hr = SHCreateItemFromParsingNameItem(parsingName, IntPtr.Zero, ref iid, out IShellItem? item);
            if (hr == 0 && item is not null)
            {
                try
                {
                    if (item.GetDisplayName(0 /* SIGDN_NORMALDISPLAY */, out IntPtr pszName) == 0 && pszName != IntPtr.Zero)
                    {
                        try
                        {
                            return Marshal.PtrToStringUni(pszName);
                        }
                        finally
                        {
                            Marshal.FreeCoTaskMem(pszName);
                        }
                    }
                }
                finally
                {
                    Marshal.ReleaseComObject(item);
                }
            }
        }
        catch
        {
            // Ignore invalid parsing names
        }
        return null;
    }

    /// <summary>
    /// Uses Windows Shell IShellItemImageFactory to extract crisp 128x128 32-bit ARGB icons
    /// directly from .lnk shortcuts, .exe files, UWP shell:AppsFolder AUMIDs, and Recycle Bin.
    /// </summary>
    private string? ExtractShellIconDataUrl(string path, int sizePx)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        string cacheKey = $"{path}|{sizePx}";
        lock (_sync)
        {
            if (_iconCache.TryGetValue(cacheKey, out string? cached)) return cached;
        }

        string? result = null;
        try
        {
            Guid iid = new("bcc18b79-ba16-442f-80c4-8a59c30c463b"); // IShellItemImageFactory
            int hr = SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out IShellItemImageFactory? factory);
            if (hr == 0 && factory is not null)
            {
                try
                {
                    var sz = new SIZE { cx = sizePx, cy = sizePx };
                    // SIIGBF_ICONONLY (0x04) | SIIGBF_BIGGERSIZEOK (0x01)
                    if (factory.GetImage(sz, 0x05, out IntPtr hBitmap) == 0 && hBitmap != IntPtr.Zero)
                    {
                        try
                        {
                            result = HBitmapToPngDataUrl(hBitmap);
                        }
                        finally
                        {
                            DeleteObject(hBitmap);
                        }
                    }
                }
                finally
                {
                    Marshal.ReleaseComObject(factory);
                }
            }

            if (result is null && File.Exists(path))
            {
                using Icon? icon = Icon.ExtractAssociatedIcon(path);
                if (icon is not null)
                {
                    using Bitmap bmp = icon.ToBitmap();
                    result = BitmapToPngDataUrl(bmp);
                }
            }
        }
        catch
        {
            result = null;
        }

        lock (_sync)
        {
            _iconCache[cacheKey] = result;
        }
        return result;
    }

    private string? ExtractWindowIconDataUrl(IntPtr hwnd)
    {
        string cacheKey = $"hwnd|{hwnd.ToInt64()}";
        lock (_sync)
        {
            if (_iconCache.TryGetValue(cacheKey, out string? cached)) return cached;
        }

        string? result = null;
        try
        {
            const uint WM_GETICON = 0x007F;
            const int ICON_BIG = 1;
            const int ICON_SMALL2 = 2;
            const int GCL_HICON = -14;

            IntPtr hIcon = SendMessage(hwnd, WM_GETICON, (IntPtr)ICON_BIG, IntPtr.Zero);
            if (hIcon == IntPtr.Zero) hIcon = SendMessage(hwnd, WM_GETICON, (IntPtr)ICON_SMALL2, IntPtr.Zero);
            if (hIcon == IntPtr.Zero) hIcon = GetClassLongPtr(hwnd, GCL_HICON);

            if (hIcon != IntPtr.Zero)
            {
                using Icon icon = Icon.FromHandle(hIcon);
                using Bitmap bmp = icon.ToBitmap();
                result = BitmapToPngDataUrl(bmp);
            }
        }
        catch
        {
            result = null;
        }

        if (result is not null)
        {
            lock (_sync)
            {
                _iconCache[cacheKey] = result;
            }
        }
        return result;
    }

    private static string? HBitmapToPngDataUrl(IntPtr hBitmap)
    {
        var bm = new BITMAP();
        if (GetObject(hBitmap, Marshal.SizeOf<BITMAP>(), ref bm) == 0) return null;
        int w = bm.bmWidth;
        int h = bm.bmHeight;
        if (w <= 0 || h <= 0) return null;

        var bmi = new BITMAPINFO
        {
            biSize = Marshal.SizeOf<BITMAPINFO>(),
            biWidth = w,
            biHeight = -h, // top-down DIB
            biPlanes = 1,
            biBitCount = 32,
            biCompression = 0 // BI_RGB
        };

        byte[] pixels = new byte[w * h * 4];
        IntPtr hdc = GetDC(IntPtr.Zero);
        try
        {
            int rows = GetDIBits(hdc, hBitmap, 0, (uint)h, pixels, ref bmi, 0);
            if (rows == 0) return null;
        }
        finally
        {
            ReleaseDC(IntPtr.Zero, hdc);
        }

        using var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        var data = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
        try
        {
            Marshal.Copy(pixels, 0, data.Scan0, pixels.Length);
        }
        finally
        {
            bmp.UnlockBits(data);
        }

        return BitmapToPngDataUrl(bmp);
    }

    private static string BitmapToPngDataUrl(Bitmap bmp)
    {
        using var ms = new MemoryStream();
        bmp.Save(ms, ImageFormat.Png);
        return $"data:image/png;base64,{Convert.ToBase64String(ms.ToArray())}";
    }

    private static string NormalizeKey(string text)
    {
        var sb = new StringBuilder();
        foreach (char c in text.ToLowerInvariant())
        {
            if (char.IsLetterOrDigit(c)) sb.Append(c);
        }
        return sb.ToString();
    }

    private static string CleanDisplayName(string procName, string title)
    {
        if (string.Equals(procName, "chrome", StringComparison.OrdinalIgnoreCase)) return "Google Chrome";
        if (string.Equals(procName, "msedge", StringComparison.OrdinalIgnoreCase)) return "Microsoft Edge";
        if (string.Equals(procName, "firefox", StringComparison.OrdinalIgnoreCase)) return "Firefox";
        if (string.Equals(procName, "spotify", StringComparison.OrdinalIgnoreCase)) return "Spotify";
        if (string.Equals(procName, "code", StringComparison.OrdinalIgnoreCase)) return "VS Code";
        if (string.Equals(procName, "WindowsTerminal", StringComparison.OrdinalIgnoreCase)) return "Terminal";
        if (string.Equals(procName, "cmd", StringComparison.OrdinalIgnoreCase)) return "Command Prompt";
        if (string.Equals(procName, "notepad", StringComparison.OrdinalIgnoreCase)) return "Notepad";
        if (string.Equals(procName, "Taskmgr", StringComparison.OrdinalIgnoreCase)) return "Task Manager";

        if (title.Length <= 24) return title;
        return char.ToUpperInvariant(procName[0]) + procName[1..];
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe")]
    private interface IShellItem
    {
        int BindToHandler(IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid bhid, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IntPtr ppv);
        int GetParent(out IShellItem ppsi);
        [PreserveSig]
        int GetDisplayName(uint sigdnName, out IntPtr ppszName);
        int GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        int Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
    private interface IShellItemImageFactory
    {
        [PreserveSig]
        int GetImage([In, MarshalAs(UnmanagedType.Struct)] SIZE size, [In] int flags, [Out] out IntPtr phbm);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SIZE
    {
        public int cx;
        public int cy;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BITMAP
    {
        public int bmType;
        public int bmWidth;
        public int bmHeight;
        public int bmWidthBytes;
        public ushort bmPlanes;
        public ushort bmBitsPixel;
        public IntPtr bmBits;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BITMAPINFO
    {
        public int biSize;
        public int biWidth;
        public int biHeight;
        public short biPlanes;
        public short biBitCount;
        public int biCompression;
        public int biSizeImage;
        public int biXPelsPerMeter;
        public int biYPelsPerMeter;
        public int biClrUsed;
        public int biClrImportant;
        public uint bmiColors;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(
        [MarshalAs(UnmanagedType.LPWStr)] string pszPath,
        IntPtr pbc,
        ref Guid riid,
        [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory? ppv);

    [DllImport("shell32.dll", EntryPoint = "SHCreateItemFromParsingName", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingNameItem(
        [MarshalAs(UnmanagedType.LPWStr)] string pszPath,
        IntPtr pbc,
        ref Guid riid,
        [MarshalAs(UnmanagedType.Interface)] out IShellItem? ppv);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr hObject);

    [DllImport("gdi32.dll")]
    private static extern int GetObject(IntPtr h, int c, ref BITMAP pv);

    [DllImport("gdi32.dll")]
    private static extern int GetDIBits(
        IntPtr hdc,
        IntPtr hbm,
        uint start,
        uint cLines,
        [Out] byte[] lpvBits,
        ref BITMAPINFO lpbmi,
        uint usage);

    [DllImport("user32.dll")]
    private static extern IntPtr GetDC(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", EntryPoint = "GetClassLongPtrW")]
    private static extern IntPtr GetClassLongPtr(IntPtr hWnd, int nIndex);
}
