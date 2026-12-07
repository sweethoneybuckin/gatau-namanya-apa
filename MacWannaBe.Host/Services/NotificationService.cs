using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Xml.Linq;

namespace MacWannaBe.Host.Services;

public sealed record WindowsNotificationDto(
    string id,
    string appId,
    string appName,
    string title,
    string body,
    long timestampMs,
    string? iconUrl);

/// <summary>
/// Reads live Windows 11 Notification Center toasts from the current user's wpndatabase.db
/// using built-in Windows winsqlite3.dll (zero external packages, zero Developer Mode required),
/// and optionally suppresses native Windows bottom-right toast popups cleanly via Windows
/// Do Not Disturb (IQuietHoursSettings) while always restoring the original profile on exit.
/// </summary>
public sealed class NotificationService : IDisposable
{
    private const int SQLITE_OPEN_READONLY = 0x00000001;
    private const int SQLITE_ROW = 100;

    private const string ProfileUnrestricted = "Microsoft.QuietHoursProfile.Unrestricted";
    private const string ProfileAlarmsOnly = "Microsoft.QuietHoursProfile.AlarmsOnly";

    private static readonly Guid CLSID_QuietHoursSettings = new("F53321FA-34F8-4B7F-B9A3-361877CB94CF");
    private static readonly Guid FOLDERID_AppsFolder = new("1E87508D-89C2-42F0-8A7E-645A0F50CA58");
    private static readonly Guid IID_IShellItem = new("43826D1E-E718-42EE-BC55-A1E261C37BFE");

    private readonly string _wpnDir;
    private readonly string _snapDir;
    private readonly object _syncLock = new();
    private readonly HashSet<long> _dismissedIds = [];
    private readonly HashSet<long> _seenIds = [];
    private readonly List<WindowsNotificationDto> _testNotifications = [];
    private int _testNotifCounter;
    private readonly ConcurrentDictionary<string, (string Name, string? IconUrl)> _appMetaCache = new(StringComparer.OrdinalIgnoreCase);

    private FileSystemWatcher? _watcher;
    private System.Threading.Timer? _debounceTimer;
    private bool _baselineSeeded;
    private bool _enabled = true;
    private bool _suppressingToasts;
    private string? _originalQuietHoursProfile;
    private string _lastSignature = string.Empty;
    private IReadOnlyList<WindowsNotificationDto> _latest = [];
    private bool _disposed;

    public event Action<IReadOnlyList<WindowsNotificationDto>>? NotificationsChanged;
    public event Action<WindowsNotificationDto>? NewNotificationArrived;

    public bool IsSuppressingWindowsToasts => _suppressingToasts;

    public NotificationService()
    {
        _wpnDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Microsoft", "Windows", "Notifications");
        _snapDir = Path.Combine(Path.GetTempPath(), $"MacWannaBe_WpnSnap_{Environment.ProcessId}");
    }

    public void Start()
    {
        if (_disposed) return;

        // Seed initial snapshot so pre-existing notifications populate the list without popping HUD banners
        _ = Task.Run(() => RefreshNow(emitNewToastHud: false));

        if (!Directory.Exists(_wpnDir)) return;
        try
        {
            _watcher = new FileSystemWatcher(_wpnDir, "wpndatabase.db*")
            {
                NotifyFilter = NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.FileName,
                IncludeSubdirectories = false,
                EnableRaisingEvents = true
            };
            _watcher.Changed += OnWpnFileTouched;
            _watcher.Created += OnWpnFileTouched;
            _watcher.Renamed += OnWpnFileTouched;
        }
        catch
        {
            // Keep polling fallback functional even if FileSystemWatcher cannot attach
        }
    }

    public void SetEnabled(bool enabled)
    {
        _enabled = enabled;
        if (enabled)
        {
            _ = Task.Run(() => RefreshNow(emitNewToastHud: false, forceEmit: true));
        }
    }

    /// <summary>
    /// Enables or restores Windows Do Not Disturb (IQuietHoursSettings) so native bottom-right
    /// Windows toast popups stay hidden while notifications still flow into MacWannaBe.
    /// Must be called on an STA thread (e.g. WPF Dispatcher).
    /// </summary>
    public bool SetSuppressWindowsToasts(bool suppress)
    {
        if (_disposed) return false;
        if (suppress == _suppressingToasts) return _suppressingToasts;

        try
        {
            var type = Type.GetTypeFromCLSID(CLSID_QuietHoursSettings);
            if (type is null) return false;
            var qh = Activator.CreateInstance(type) as IQuietHoursSettings;
            if (qh is null) return false;

            if (suppress)
            {
                if (_originalQuietHoursProfile is null)
                {
                    qh.GetUserSelectedProfile(out string current);
                    _originalQuietHoursProfile = string.IsNullOrWhiteSpace(current)
                        ? ProfileUnrestricted
                        : current;
                }
                qh.SetUserSelectedProfile(ProfileAlarmsOnly);
                _suppressingToasts = true;
            }
            else
            {
                string restoreTo = string.IsNullOrWhiteSpace(_originalQuietHoursProfile)
                    ? ProfileUnrestricted
                    : _originalQuietHoursProfile;
                qh.SetUserSelectedProfile(restoreTo);
                _suppressingToasts = false;
                _originalQuietHoursProfile = null;
            }
            return _suppressingToasts;
        }
        catch
        {
            return _suppressingToasts;
        }
    }

    /// <summary>
    /// Unconditionally restores the user's original Windows Do Not Disturb profile on exit / panic exit.
    /// </summary>
    public void RestoreWindowsToasts()
    {
        if (!_suppressingToasts && _originalQuietHoursProfile is null) return;
        try
        {
            var type = Type.GetTypeFromCLSID(CLSID_QuietHoursSettings);
            if (type is null) return;
            if (Activator.CreateInstance(type) is IQuietHoursSettings qh)
            {
                string restoreTo = string.IsNullOrWhiteSpace(_originalQuietHoursProfile)
                    ? ProfileUnrestricted
                    : _originalQuietHoursProfile;
                qh.SetUserSelectedProfile(restoreTo);
            }
        }
        catch
        {
            // Never throw during shutdown
        }
        finally
        {
            _suppressingToasts = false;
            _originalQuietHoursProfile = null;
        }
    }

    public IReadOnlyList<WindowsNotificationDto> GetLatestSnapshot()
    {
        lock (_syncLock)
        {
            return _latest;
        }
    }

    public void DismissNotification(string idStr)
    {
        if (!long.TryParse(idStr, out long id)) return;
        IReadOnlyList<WindowsNotificationDto> updated;
        lock (_syncLock)
        {
            _dismissedIds.Add(id);
            _testNotifications.RemoveAll(n => n.id == idStr);
            updated = _latest.Where(n => n.id != idStr).ToList();
            _latest = updated;
            _lastSignature = ComputeSignature(updated);
        }
        NotificationsChanged?.Invoke(updated);
    }

    public void ClearAllNotifications()
    {
        IReadOnlyList<WindowsNotificationDto> updated = [];
        lock (_syncLock)
        {
            foreach (var item in _latest)
            {
                if (long.TryParse(item.id, out long id))
                {
                    _dismissedIds.Add(id);
                }
            }
            _testNotifications.Clear();
            _latest = updated;
            _lastSignature = string.Empty;
        }
        NotificationsChanged?.Invoke(updated);
    }

    /// <summary>
    /// Injects a realistic local test notification so the user can preview both the
    /// collapsed Dynamic Island top HUD banner and the Home notification card in 1 click.
    /// </summary>
    public void TriggerTestNotification()
    {
        if (_disposed) return;

        int seq = Interlocked.Increment(ref _testNotifCounter);
        (string AppId, string FallbackName, string Title, string Body) sample = (seq % 3) switch
        {
            1 => ("5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App", "WhatsApp", "Test WhatsApp", "Ini contoh notifikasi dummy untuk cek tampilan Dynamic Island."),
            2 => ("com.squirrel.Discord.Discord", "Discord", "#general (Test)", "Build terbaru siap dicek tanpa perlu kirim chat dari HP."),
            _ => ("Microsoft.Windows.Shell.RunDialog", "MacWannaBe", "Test Notification", "Pop-up notifikasi Dynamic Island berjalan normal.")
        };

        var (resolvedName, iconUrl) = ResolveAppMetadata(sample.AppId);
        string displayName = string.IsNullOrWhiteSpace(resolvedName) || resolvedName == "RunDialog"
            ? sample.FallbackName
            : resolvedName;

        var dto = new WindowsNotificationDto(
            id: (-seq).ToString(),
            appId: sample.AppId,
            appName: displayName,
            title: sample.Title,
            body: sample.Body,
            timestampMs: DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            iconUrl: iconUrl);

        IReadOnlyList<WindowsNotificationDto> merged;
        lock (_syncLock)
        {
            _testNotifications.Insert(0, dto);
            if (_testNotifications.Count > 10)
            {
                _testNotifications.RemoveRange(10, _testNotifications.Count - 10);
            }

            merged = _testNotifications
                .Concat(_latest.Where(x => !long.TryParse(x.id, out long nid) || nid > 0))
                .OrderByDescending(x => x.timestampMs)
                .Take(30)
                .ToList();
            _latest = merged;
            _lastSignature = ComputeSignature(merged);
        }

        NotificationsChanged?.Invoke(merged);
        NewNotificationArrived?.Invoke(dto);
    }

    public static void OpenNotificationApp(string appId)
    {
        if (string.IsNullOrWhiteSpace(appId)) return;
        try
        {
            Process.Start(new ProcessStartInfo("explorer.exe", $"shell:AppsFolder\\{appId}")
            {
                UseShellExecute = true
            });
        }
        catch
        {
            // Ignore shell launch errors for non-activatable system handlers
        }
    }

    private void OnWpnFileTouched(object sender, FileSystemEventArgs e)
    {
        if (_disposed || !_enabled) return;
        lock (_syncLock)
        {
            _debounceTimer ??= new System.Threading.Timer(_ => RefreshNow(emitNewToastHud: true), null, Timeout.Infinite, Timeout.Infinite);
            _debounceTimer.Change(170, Timeout.Infinite);
        }
    }

    public void RefreshNow(bool emitNewToastHud = true, bool forceEmit = false)
    {
        if (_disposed || !_enabled) return;

        List<WindowsNotificationDto> parsed;
        try
        {
            parsed = ReadNotificationsFromDatabase();
        }
        catch
        {
            return;
        }

        WindowsNotificationDto? newestArrival = null;
        bool shouldEmit = false;

        lock (_syncLock)
        {
            var filtered = parsed
                .Where(n => !long.TryParse(n.id, out long numId) || !_dismissedIds.Contains(numId))
                .Concat(_testNotifications)
                .OrderByDescending(n => n.timestampMs)
                .Take(30)
                .ToList();

            if (!_baselineSeeded)
            {
                foreach (var item in filtered)
                {
                    if (long.TryParse(item.id, out long numId)) _seenIds.Add(numId);
                }
                _baselineSeeded = true;
            }
            else if (emitNewToastHud)
            {
                foreach (var item in filtered)
                {
                    if (long.TryParse(item.id, out long numId) && _seenIds.Add(numId))
                    {
                        newestArrival ??= item;
                    }
                }
            }

            string sig = ComputeSignature(filtered);
            if (forceEmit || sig != _lastSignature)
            {
                _lastSignature = sig;
                _latest = filtered;
                shouldEmit = true;
            }
        }

        if (shouldEmit)
        {
            NotificationsChanged?.Invoke(GetLatestSnapshot());
        }
        if (newestArrival is not null)
        {
            NewNotificationArrived?.Invoke(newestArrival);
        }
    }

    private List<WindowsNotificationDto> ReadNotificationsFromDatabase()
    {
        var results = new List<WindowsNotificationDto>();
        string srcDb = Path.Combine(_wpnDir, "wpndatabase.db");
        if (!File.Exists(srcDb)) return results;

        Directory.CreateDirectory(_snapDir);
        string snapDb = Path.Combine(_snapDir, "wpndatabase.db");
        string snapWal = Path.Combine(_snapDir, "wpndatabase.db-wal");
        string snapShm = Path.Combine(_snapDir, "wpndatabase.db-shm");

        CopySharedReadOnly(srcDb, snapDb);
        CopyOrDelete(Path.Combine(_wpnDir, "wpndatabase.db-wal"), snapWal);
        CopyOrDelete(Path.Combine(_wpnDir, "wpndatabase.db-shm"), snapShm);

        int rc = sqlite3_open_v2(snapDb, out IntPtr db, SQLITE_OPEN_READONLY, IntPtr.Zero);
        if (rc != 0 || db == IntPtr.Zero)
        {
            if (db != IntPtr.Zero) sqlite3_close_v2(db);
            return results;
        }

        try
        {
            const string sql =
                "SELECT n.Id, h.PrimaryId, n.ArrivalTime, n.ExpiryTime, n.Payload " +
                "FROM Notification n " +
                "LEFT JOIN NotificationHandler h ON n.HandlerId = h.RecordId " +
                "WHERE n.Type = 'toast' " +
                "ORDER BY n.ArrivalTime DESC " +
                "LIMIT 30";

            if (sqlite3_prepare_v2(db, sql, -1, out IntPtr stmt, out _) != 0)
            {
                return results;
            }

            long nowFileTime = DateTime.UtcNow.ToFileTimeUtc();
            try
            {
                while (sqlite3_step(stmt) == SQLITE_ROW)
                {
                    long id = sqlite3_column_int64(stmt, 0);
                    string primaryId = PtrToUtf8(sqlite3_column_text(stmt, 1));
                    long arrivalFt = sqlite3_column_int64(stmt, 2);
                    long expiryFt = sqlite3_column_int64(stmt, 3);

                    if (expiryFt > 0 && expiryFt < nowFileTime)
                    {
                        continue;
                    }

                    IntPtr blobPtr = sqlite3_column_blob(stmt, 4);
                    int blobLen = sqlite3_column_bytes(stmt, 4);
                    if (blobPtr == IntPtr.Zero || blobLen <= 0) continue;

                    string xml = Marshal.PtrToStringUTF8(blobPtr, blobLen) ?? string.Empty;
                    if (string.IsNullOrWhiteSpace(xml)) continue;

                    var (title, body, overrideLogoSrc) = ParseToastXml(xml);
                    if (string.IsNullOrWhiteSpace(title) && string.IsNullOrWhiteSpace(body)) continue;

                    var (appName, appIconUrl) = ResolveAppMetadata(primaryId);
                    string? finalIcon = TryLoadOverrideLogoDataUrl(overrideLogoSrc) ?? appIconUrl;

                    long timestampMs;
                    try
                    {
                        timestampMs = arrivalFt > 0
                            ? DateTimeOffset.FromFileTime(arrivalFt).ToUnixTimeMilliseconds()
                            : DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    }
                    catch
                    {
                        timestampMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    }

                    results.Add(new WindowsNotificationDto(
                        id: id.ToString(),
                        appId: primaryId,
                        appName: appName,
                        title: string.IsNullOrWhiteSpace(title) ? appName : title,
                        body: body,
                        timestampMs: timestampMs,
                        iconUrl: finalIcon));
                }
            }
            finally
            {
                sqlite3_finalize(stmt);
            }
        }
        finally
        {
            sqlite3_close_v2(db);
        }

        return results;
    }

    private static (string Title, string Body, string? OverrideLogoSrc) ParseToastXml(string rawXml)
    {
        try
        {
            int xmlStart = rawXml.IndexOf('<');
            if (xmlStart < 0) return (string.Empty, string.Empty, null);
            string cleanXml = xmlStart > 0 ? rawXml[xmlStart..] : rawXml;
            int nullIdx = cleanXml.IndexOf('\0');
            if (nullIdx >= 0) cleanXml = cleanXml[..nullIdx];

            var doc = XDocument.Parse(cleanXml, LoadOptions.None);
            var binding = doc.Descendants().FirstOrDefault(el => el.Name.LocalName.Equals("binding", StringComparison.OrdinalIgnoreCase));
            var scope = binding ?? doc.Root;
            if (scope is null) return (string.Empty, string.Empty, null);

            // Prefer direct <text> elements in <binding>, then fall back to nested <text> (excluding attribution/subtle counts)
            var directTexts = scope.Elements()
                .Where(el => el.Name.LocalName.Equals("text", StringComparison.OrdinalIgnoreCase))
                .Where(el => !string.Equals(el.Attribute("placement")?.Value, "attribution", StringComparison.OrdinalIgnoreCase))
                .Select(el => CleanBidiAndWhitespace(el.Value))
                .Where(s => !string.IsNullOrWhiteSpace(s))
                .ToList();

            if (directTexts.Count == 0)
            {
                directTexts = scope.Descendants()
                    .Where(el => el.Name.LocalName.Equals("text", StringComparison.OrdinalIgnoreCase))
                    .Where(el => !string.Equals(el.Attribute("placement")?.Value, "attribution", StringComparison.OrdinalIgnoreCase))
                    .Select(el => CleanBidiAndWhitespace(el.Value))
                    .Where(s => !string.IsNullOrWhiteSpace(s))
                    .ToList();
            }

            string title = directTexts.Count > 0 ? directTexts[0] : string.Empty;
            string body = directTexts.Count > 1 ? string.Join(" · ", directTexts.Skip(1).Take(2)) : string.Empty;

            // Optional appLogoOverride local image (e.g. sender avatar on Discord/WhatsApp)
            string? logoSrc = scope.Descendants()
                .Where(el => el.Name.LocalName.Equals("image", StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(el => string.Equals(el.Attribute("placement")?.Value, "appLogoOverride", StringComparison.OrdinalIgnoreCase) ? 1 : 0)
                .Select(el => el.Attribute("src")?.Value)
                .FirstOrDefault(s => !string.IsNullOrWhiteSpace(s));

            return (title, body, logoSrc);
        }
        catch
        {
            return (string.Empty, string.Empty, null);
        }
    }

    private static string CleanBidiAndWhitespace(string input)
    {
        if (string.IsNullOrWhiteSpace(input)) return string.Empty;
        var sb = new StringBuilder(input.Length);
        foreach (char c in input)
        {
            if (c is '\u2066' or '\u2067' or '\u2068' or '\u2069' or '\u200E' or '\u200F' or '\u202A' or '\u202B' or '\u202C' or '\u202D' or '\u202E')
            {
                continue;
            }
            sb.Append(c is '\r' or '\n' or '\t' ? ' ' : c);
        }
        // Collapse repeated spaces cleanly
        string s = sb.ToString().Trim();
        while (s.Contains("  ", StringComparison.Ordinal))
        {
            s = s.Replace("  ", " ", StringComparison.Ordinal);
        }
        return s;
    }

    private (string Name, string? IconUrl) ResolveAppMetadata(string primaryId)
    {
        if (string.IsNullOrWhiteSpace(primaryId))
        {
            return ("Windows", null);
        }

        return _appMetaCache.GetOrAdd(primaryId, id =>
        {
            string? displayName = null;
            string? iconDataUrl = null;

            try
            {
                if (SHCreateItemInKnownFolder(FOLDERID_AppsFolder, 0, id, IID_IShellItem, out var shellItem) == 0 && shellItem is not null)
                {
                    try
                    {
                        shellItem.GetDisplayName(0 /* SIGDN_NORMALDISPLAY */, out string name);
                        if (!string.IsNullOrWhiteSpace(name))
                        {
                            displayName = name.Trim();
                        }
                    }
                    catch { }

                    if (shellItem is IShellItemImageFactory factory)
                    {
                        iconDataUrl = ExtractFactoryIconDataUrl(factory, 48);
                    }
                }
            }
            catch
            {
                // Fall back to prettified app ID
            }

            displayName ??= PrettifyAppId(id);
            return (displayName, iconDataUrl);
        });
    }

    private static string? ExtractFactoryIconDataUrl(IShellItemImageFactory factory, int size)
    {
        try
        {
            int hr = factory.GetImage(new SIZE { cx = size, cy = size }, 0x00000000 /* SIIGBF_RESIZETOFIT */, out IntPtr hBitmap);
            if (hr != 0 || hBitmap == IntPtr.Zero) return null;
            try
            {
                using var bmp = Image.FromHbitmap(hBitmap);
                return BitmapToSmallPngDataUrl(bmp, 44);
            }
            finally
            {
                DeleteObject(hBitmap);
            }
        }
        catch
        {
            return null;
        }
    }

    private static string? TryLoadOverrideLogoDataUrl(string? src)
    {
        if (string.IsNullOrWhiteSpace(src)) return null;
        string trimmed = src.Trim();
        if (trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
            trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            // WebView2 can render HTTPS avatars cleanly without blocking host I/O
            return trimmed;
        }

        try
        {
            string localPath = trimmed;
            if (localPath.StartsWith("file:///", StringComparison.OrdinalIgnoreCase))
            {
                localPath = Uri.UnescapeDataString(localPath["file:///".Length..]).Replace('/', '\\');
            }
            if (!File.Exists(localPath)) return null;
            var fi = new FileInfo(localPath);
            if (fi.Length <= 0 || fi.Length > 1_024_000) return null;

            using var bmp = new Bitmap(localPath);
            return BitmapToSmallPngDataUrl(bmp, 44);
        }
        catch
        {
            return null;
        }
    }

    private static string BitmapToSmallPngDataUrl(Bitmap src, int maxPx)
    {
        int w = src.Width;
        int h = src.Height;
        if (w <= 0 || h <= 0) return string.Empty;

        double scale = Math.Min(1.0, (double)maxPx / Math.Max(w, h));
        int tw = Math.Max(1, (int)Math.Round(w * scale));
        int th = Math.Max(1, (int)Math.Round(h * scale));

        using var resized = new Bitmap(tw, th, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(resized))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.DrawImage(src, 0, 0, tw, th);
        }
        using var ms = new MemoryStream();
        resized.Save(ms, ImageFormat.Png);
        return $"data:image/png;base64,{Convert.ToBase64String(ms.ToArray())}";
    }

    private static string PrettifyAppId(string primaryId)
    {
        if (primaryId.Contains("WhatsApp", StringComparison.OrdinalIgnoreCase)) return "WhatsApp";
        if (primaryId.Contains("Discord", StringComparison.OrdinalIgnoreCase)) return "Discord";
        if (primaryId.Contains("Telegram", StringComparison.OrdinalIgnoreCase)) return "Telegram";
        if (primaryId.Contains("Spotify", StringComparison.OrdinalIgnoreCase)) return "Spotify";
        if (primaryId.Contains("MSEdge", StringComparison.OrdinalIgnoreCase) || primaryId.Contains("MicrosoftEdge", StringComparison.OrdinalIgnoreCase)) return "Microsoft Edge";
        if (primaryId.Contains("Chrome", StringComparison.OrdinalIgnoreCase)) return "Google Chrome";
        if (primaryId.Contains("Windows.SystemToast", StringComparison.OrdinalIgnoreCase)) return "Windows System";

        string trimmed = primaryId;
        int bang = trimmed.IndexOf('!');
        if (bang > 0) trimmed = trimmed[..bang];
        int under = trimmed.IndexOf('_');
        if (under > 0) trimmed = trimmed[..under];
        int lastDot = trimmed.LastIndexOf('.');
        if (lastDot >= 0 && lastDot < trimmed.Length - 1) trimmed = trimmed[(lastDot + 1)..];
        int lastSlash = trimmed.LastIndexOf('\\');
        if (lastSlash >= 0 && lastSlash < trimmed.Length - 1) trimmed = Path.GetFileNameWithoutExtension(trimmed[(lastSlash + 1)..]);
        return string.IsNullOrWhiteSpace(trimmed) ? "Windows" : trimmed;
    }

    private static void CopySharedReadOnly(string source, string dest)
    {
        using var srcStream = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var dstStream = new FileStream(dest, FileMode.Create, FileAccess.Write, FileShare.Read);
        srcStream.CopyTo(dstStream);
    }

    private static void CopyOrDelete(string source, string dest)
    {
        if (File.Exists(source))
        {
            CopySharedReadOnly(source, dest);
        }
        else if (File.Exists(dest))
        {
            try { File.Delete(dest); } catch { }
        }
    }

    private static string ComputeSignature(IReadOnlyList<WindowsNotificationDto> items)
    {
        var sb = new StringBuilder(items.Count * 40);
        foreach (var n in items)
        {
            sb.Append(n.id).Append('|').Append(n.timestampMs).Append('|').Append(n.title).Append('|').Append(n.body).Append('\n');
        }
        return sb.ToString();
    }

    private static string PtrToUtf8(IntPtr ptr) => ptr == IntPtr.Zero ? string.Empty : (Marshal.PtrToStringUTF8(ptr) ?? string.Empty);

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        RestoreWindowsToasts();
        try
        {
            if (_watcher is not null)
            {
                _watcher.EnableRaisingEvents = false;
                _watcher.Changed -= OnWpnFileTouched;
                _watcher.Created -= OnWpnFileTouched;
                _watcher.Renamed -= OnWpnFileTouched;
                _watcher.Dispose();
                _watcher = null;
            }
            _debounceTimer?.Dispose();
            _debounceTimer = null;
            if (Directory.Exists(_snapDir))
            {
                Directory.Delete(_snapDir, recursive: true);
            }
        }
        catch
        {
            // Ignore cleanup errors on exit
        }
    }

    [ComImport]
    [Guid("6BFF4732-81EC-4FFB-AE67-B6C1BC29631F")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IQuietHoursSettings
    {
        void GetUserSelectedProfile([MarshalAs(UnmanagedType.LPWStr)] out string profileId);
        void SetUserSelectedProfile([MarshalAs(UnmanagedType.LPWStr)] string profileId);
    }

    [ComImport]
    [Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        void BindToHandler(IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid bhid, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IntPtr ppv);
        void GetParent(out IShellItem ppsi);
        void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
        void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
        void Compare(IShellItem psi, uint hint, out int piOrder);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SIZE
    {
        public int cx;
        public int cy;
    }

    [ComImport]
    [Guid("BCC18B79-BA16-442F-80C4-8A59C30C463B")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItemImageFactory
    {
        [PreserveSig]
        int GetImage(SIZE size, uint flags, out IntPtr phbm);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHCreateItemInKnownFolder(
        [MarshalAs(UnmanagedType.LPStruct)] Guid kfid,
        uint dwKFFlags,
        string pszItem,
        [MarshalAs(UnmanagedType.LPStruct)] Guid riid,
        [MarshalAs(UnmanagedType.Interface)] out IShellItem ppv);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr hObject);

    [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_open_v2(
        [MarshalAs(UnmanagedType.LPUTF8Str)] string filename,
        out IntPtr db, int flags, IntPtr zVfs);

    [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_close_v2(IntPtr db);

    [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_prepare_v2(
        IntPtr db, [MarshalAs(UnmanagedType.LPUTF8Str)] string sql, int nByte,
        out IntPtr stmt, out IntPtr tail);

    [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_step(IntPtr stmt);

    [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_finalize(IntPtr stmt);

    [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern long sqlite3_column_int64(IntPtr stmt, int col);

    [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr sqlite3_column_text(IntPtr stmt, int col);

    [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr sqlite3_column_blob(IntPtr stmt, int col);

    [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int sqlite3_column_bytes(IntPtr stmt, int col);
}
