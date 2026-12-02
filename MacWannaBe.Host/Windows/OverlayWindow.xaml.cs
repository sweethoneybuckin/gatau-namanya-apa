using System.Drawing;
using System.IO;
using System.Text.Json;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using MacWannaBe.Host.Native;

namespace MacWannaBe.Host.Windows;

public partial class OverlayWindow : Window
{
    private static readonly object EnvLock = new();
    private static Task<CoreWebView2Environment>? _sharedEnvTask;
    private static CoreWebView2Environment? _sharedEnvInstance;

    private readonly string _mode;
    private readonly bool _noActivate;
    private readonly Action<string, JsonElement?> _onCommand;
    private bool _visibleInScreenshots = true;
    private bool _clickThrough;

    public OverlayWindow(
        string mode,
        double width,
        double height,
        double left,
        double top,
        bool noActivate,
        Action<string, JsonElement?> onCommand)
    {
        InitializeComponent();
        _mode = mode;
        _noActivate = noActivate;
        _onCommand = onCommand;

        Width = width;
        Height = height;
        Left = left;
        Top = top;

        Loaded += OnLoaded;
    }

    public static Task<CoreWebView2Environment> GetSharedEnvironmentAsync()
    {
        lock (EnvLock)
        {
            if (_sharedEnvTask is null)
            {
                string userDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "MacWannaBe",
                    "WebView2_v3");
                Directory.CreateDirectory(userDataDir);
                _sharedEnvTask = CreateEnvironmentWithFallbackAsync(userDataDir);
            }
            return _sharedEnvTask;
        }
    }

    private static async Task<CoreWebView2Environment> CreateEnvironmentWithFallbackAsync(string userDataDir)
    {
        CoreWebView2Environment env;
        try
        {
            var options = new CoreWebView2EnvironmentOptions(
                additionalBrowserArguments:
                    "--disable-renderer-backgrounding --disable-background-timer-throttling " +
                    "--disable-backgrounding-occluded-windows " +
                    "--disable-extensions --disable-background-networking --disable-sync " +
                    "--disable-default-apps --disable-component-update " +
                    "--disable-features=Translate,OptimizationHints,MediaRouter " +
                    "--js-flags=--max-old-space-size=96");
            env = await CoreWebView2Environment.CreateAsync(null, userDataDir, options);
        }
        catch
        {
            env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
        }

        _sharedEnvInstance = env;
        env.ProcessInfosChanged += (_, _) => DisableWebViewProcessesEcoQoS(env);
        DisableWebViewProcessesEcoQoS(env);
        return env;
    }

    public static void DisableWebViewProcessesEcoQoS(CoreWebView2Environment env)
    {
        try
        {
            foreach (var info in env.GetProcessInfos())
            {
                Win32Interop.DisableProcessEcoQoS(info.ProcessId);
            }
        }
        catch
        {
            // Ignore transient enumeration errors
        }
    }

    public static void RefreshSharedWebViewEcoQoS()
    {
        var env = _sharedEnvInstance;
        if (env is not null)
        {
            DisableWebViewProcessesEcoQoS(env);
        }
    }

    public static string? ResolveUiIndexPath()
    {
        string bundledUi = Path.Combine(AppContext.BaseDirectory, "ui", "index.html");
        if (File.Exists(bundledUi)) return bundledUi;

        string devDistPath = Path.GetFullPath(
            Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "MacWannaBe.UI", "dist", "index.html"));
        if (File.Exists(devDistPath)) return devDistPath;

        return null;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        Win32Interop.ApplyOverlayWindowStyles(this, _noActivate);
        Win32Interop.SetVisibleInScreenshots(this, _visibleInScreenshots);
        Win32Interop.SetClickThrough(this, _clickThrough);

        try
        {
            var env = await GetSharedEnvironmentAsync();
            await WebView.EnsureCoreWebView2Async(env);
            WebView.DefaultBackgroundColor = Color.Transparent;

            WebView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            WebView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            WebView.CoreWebView2.WebMessageReceived += (_, args) =>
            {
                try
                {
                    using var doc = JsonDocument.Parse(args.WebMessageAsJson);
                    if (doc.RootElement.TryGetProperty("type", out var typeProp))
                    {
                        string? cmdType = typeProp.GetString();
                        JsonElement? payload = doc.RootElement.TryGetProperty("payload", out var p) ? p.Clone() : null;
                        if (!string.IsNullOrEmpty(cmdType))
                        {
                            Dispatcher.BeginInvoke(() => _onCommand(cmdType, payload));
                        }
                    }
                }
                catch
                {
                    // Ignore malformed messages
                }
            };

            string? resolvedIndex = ResolveUiIndexPath();
            if (resolvedIndex is not null)
            {
                WebView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "app.macwannabe.local",
                    Path.GetDirectoryName(resolvedIndex)!,
                    CoreWebView2HostResourceAccessKind.Allow);
                WebView.Source = new Uri($"https://app.macwannabe.local/index.html?mode={_mode}");
            }
            else
            {
                WebView.Source = new Uri($"http://localhost:5173/?mode={_mode}");
            }
        }
        catch
        {
            // Keep overlay alive without unhandled async void exception
        }
    }

    public void ResizeAndPosition(double width, double height, double left, double top)
    {
        if (Math.Abs(Width - width) > 1) Width = width;
        if (Math.Abs(Height - height) > 1) Height = height;
        if (Math.Abs(Left - left) > 1) Left = left;
        if (Math.Abs(Top - top) > 1) Top = top;
    }

    public void SetClickThrough(bool clickThrough)
    {
        if (_clickThrough == clickThrough) return;
        _clickThrough = clickThrough;
        Win32Interop.SetClickThrough(this, clickThrough);
    }

    public void SetVisibleInScreenshots(bool visible)
    {
        _visibleInScreenshots = visible;
        Win32Interop.SetVisibleInScreenshots(this, visible);
    }

    public void SendMessage(string type, object? payload = null)
    {
        if (WebView.CoreWebView2 is null) return;
        try
        {
            string json = JsonSerializer.Serialize(new { type, payload });
            WebView.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch
        {
            // Window may be closing
        }
    }
}
