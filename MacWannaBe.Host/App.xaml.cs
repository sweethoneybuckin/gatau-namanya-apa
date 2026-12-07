using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Forms;
using System.Windows.Threading;
using MacWannaBe.Host.Native;
using MacWannaBe.Host.Services;
using MacWannaBe.Host.Windows;
using Application = System.Windows.Application;

namespace MacWannaBe.Host;

public partial class App : Application
{
    private const double IslandStripWidthDip = 740;
    private const double IslandStripHeightDip = 424;
    private const double DockStripMaxWidthDip = 1760;
    private const double DockStripHeightDip = 368;

    private NotifyIcon? _trayIcon;

    // Two compact single-window DirectComposition strips (WebView2 CompositionController +
    // real-time HostBackdrop GPU blur unified inside one visual tree per strip).
    private NativeOverlayForm? _islandOverlay;
    private NativeOverlayForm? _dockOverlay;
    private NativeSettingsForm? _settingsWindow;

    private SystemControlService? _systemControl;
    private readonly MediaService _mediaService = new();
    private readonly DockAppService _dockAppService = new();
    private readonly OcrService _ocrService = new();
    private readonly ScreenRecordService _screenRecordService = new();
    private readonly NotificationService _notificationService = new();
    private NativeColorPickerForm? _colorPickerForm;
    private bool _islandHiddenForRecording;

    private DispatcherTimer? _telemetryTimer;
    private DispatcherTimer? _hitTestTimer;

    private string _lastBackdropTone = "dark";
    private string _lastDockSignature = string.Empty;
    private readonly Dictionary<string, string?> _sentDockIcons = new(StringComparer.OrdinalIgnoreCase);
    private string _lastControlJson = string.Empty;
    private string _lastMediaJson = string.Empty;

    private bool _taskbarHiddenByApp;
    private bool _expandWorkAreaFullScreen = true;
    private bool _workAreaExpandedByApp;
    private bool _originalTaskbarAutoHide;
    private Win32Interop.RECT _originalWorkArea;
    private bool _hasOriginalWorkArea;

    private bool _islandEnabled = true;
    private bool _dockEnabled = true;
    private bool _islandNotificationsEnabled = true;
    private bool _islandSuppressWindowsToasts = true;
    private int _staleFileDragTicks;
    private DateTime _ignoreIslandDeactivateUntilUtc = DateTime.MinValue;
    private bool _islandVisibleInScreenshots = true;
    private bool _dockVisibleInScreenshots = true;
    private bool _dockAllowWindowsAbove;
    private bool _showVolumeBrightnessHud = true;
    private string _islandTheme = "pitch";
    private string _dockTheme = "frosted";

    private bool _islandRevealOnIdle;
    private int _islandRevealIdleSeconds = 10;
    private bool _lastIslandIdleState;

    private bool _dockRevealOnIdle;
    private int _dockRevealIdleSeconds = 10;
    private bool _lastDockIdleState;

    private bool _lastFullscreenState;
    private bool _fullscreenAutoSuppress = true;
    private IntPtr _lastExternalForegroundHwnd = IntPtr.Zero;
    private int _hitTestTickCounter;
    private int _ecoQosTickCounter;

    // Dynamic Island interactive hit-rect (in WPF DIPs)
    private bool _islandAlwaysShow;
    private int _islandHoverSensitivityPx = 14;
    private string _islandState = "collapsed";
    private double _islandHitW = 220;
    private double _islandHitH = 44;
    private double _islandHitTop = 16;

    // Dock interactive hit-rect (in WPF DIPs)
    private bool _dockAutoHide;
    private bool _dockVisible = true;
    private bool _dockTrayOpen;
    private bool _dockContextMenuOpen;
    private double _dockBarW = 620;
    private double _dockHoverW = 800;
    private double _dockBarH = 92;
    private double _dockHoverH = 164;
    private bool _cursorWasInsideDock;

    private volatile bool _telemetryBusy;
    private int _mediaPushQueued;
    private string _lastTrackIdentity = string.Empty;
    private CancellationTokenSource? _mediaFollowUpCts;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        Win32Interop.DisableCurrentProcessEcoQoS();
        AppDomain.CurrentDomain.UnhandledException += (_, _) =>
        {
            RestoreTaskbarAndWorkArea();
            _notificationService.RestoreWindowsToasts();
        };

        _originalTaskbarAutoHide = Win32Interop.GetTaskbarAutoHide();
        if (Win32Interop.TryGetWorkArea(out var wa))
        {
            _originalWorkArea = wa;
            _hasOriginalWorkArea = true;
        }

        _systemControl = new SystemControlService();
        _systemControl.HardwareVolumeChanged += OnHardwareVolumeChanged;
        _systemControl.HardwareBrightnessChanged += OnHardwareBrightnessChanged;
        _mediaService.MediaChanged += OnSmtcMediaChanged;
        _mediaService.MediaMetadataChanged += OnSmtcMediaMetadataChanged;
        _notificationService.NotificationsChanged += OnNotificationsChanged;
        _notificationService.NewNotificationArrived += OnNewNotificationArrived;
        _notificationService.Start();

        Rectangle islandRect = ComputeIslandStripBounds();
        Rectangle dockRect = ComputeDockStripBounds();

        // 1. Single-Window Compact Top Strip: Dynamic Island (DirectComposition Glass + WebView2)
        _islandOverlay = new NativeOverlayForm(
            mode: "island",
            bounds: islandRect,
            noActivate: false,
            onCommand: HandleUiCommand,
            onHotkey: OnGlobalHotkey);
        _islandOverlay.SetGlassTheme(_islandTheme);

        _islandOverlay.FileDragStateChanged += active =>
        {
            _ = Dispatcher.BeginInvoke(() =>
            {
                if (active)
                {
                    _staleFileDragTicks = 0;
                    _islandOverlay?.SetClickThrough(false);
                }
            });
        };
        _islandOverlay.FilesDropped += OnIslandFilesDropped;

        _islandOverlay.Deactivate += (_, _) =>
        {
            if (_islandOverlay is not null && _islandOverlay.IsFileDragActive)
            {
                return;
            }
            if (DateTime.UtcNow < _ignoreIslandDeactivateUntilUtc)
            {
                return;
            }
            if (_islandState == "expanded")
            {
                _islandState = "collapsed";
                _islandOverlay?.SendMessage("island:collapse");
            }
        };

        _islandOverlay.Show();
        _islandOverlay.SetClickThrough(true);

        // 2. Single-Window Compact Bottom Strip: Dock (DirectComposition Glass + WebView2, WS_EX_NOACTIVATE)
        _dockOverlay = new NativeOverlayForm(
            mode: "dock",
            bounds: dockRect,
            noActivate: true,
            onCommand: HandleUiCommand);
        _dockOverlay.SetGlassTheme(_dockTheme);

        _dockOverlay.Show();
        _dockOverlay.SetClickThrough(true);

        SetupGlobalHotkeys();
        SetupSystemTray();
        StartTelemetryLoop();
        StartHitTestLoop();

        _ = Task.Delay(4500).ContinueWith(_ => Win32Interop.TrimWorkingSet());
    }

    private double GetDpiScale()
    {
        var bounds = Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
        double dipW = SystemParameters.PrimaryScreenWidth;
        return dipW > 0 ? bounds.Width / dipW : 1.0;
    }

    private Rectangle ComputeIslandStripBounds()
    {
        var screen = Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
        double scale = GetDpiScale();
        int w = Math.Min(screen.Width - 16, (int)Math.Round(IslandStripWidthDip * scale));
        int h = Math.Min((int)(screen.Height * 0.65), (int)Math.Round(IslandStripHeightDip * scale));
        int x = screen.Left + (screen.Width - w) / 2;
        int y = screen.Top;
        return new Rectangle(x, y, Math.Max(320, w), Math.Max(160, h));
    }

    private Rectangle ComputeDockStripBounds()
    {
        var screen = Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
        var work = Screen.PrimaryScreen?.WorkingArea ?? screen;
        double scale = GetDpiScale();
        int w = Math.Min(screen.Width - 8, (int)Math.Round(DockStripMaxWidthDip * scale));
        int h = Math.Min(screen.Height / 2, (int)Math.Round(DockStripHeightDip * scale));
        int x = screen.Left + (screen.Width - w) / 2;
        int bottom = _taskbarHiddenByApp ? screen.Bottom : work.Bottom;
        int y = bottom - h;
        return new Rectangle(x, y, Math.Max(400, w), Math.Max(180, h));
    }

    private void RepositionDockStrip()
    {
        Rectangle dockRect = ComputeDockStripBounds();
        _dockOverlay?.UpdateBounds(dockRect);
    }

    private void OnHardwareVolumeChanged(int percent, bool muted)
    {
        _ = Dispatcher.BeginInvoke(() =>
        {
            int displayPct = muted ? 0 : percent;
            var stateObj = new { volume = displayPct };
            _islandOverlay?.SendMessage("control:state", stateObj);
            _dockOverlay?.SendMessage("control:state", stateObj);
            if (_islandEnabled && _showVolumeBrightnessHud && !(_fullscreenAutoSuppress && _lastFullscreenState))
            {
                _islandOverlay?.SendMessage("hud:show", new
                {
                    kind = "volume",
                    label = muted ? "Muted" : "Volume",
                    value = displayPct
                });
            }
        });
    }

    private void OnHardwareBrightnessChanged(int percent)
    {
        _ = Dispatcher.BeginInvoke(() =>
        {
            _islandOverlay?.SendMessage("control:state", new { brightness = percent });
            if (_islandEnabled && _showVolumeBrightnessHud && !(_fullscreenAutoSuppress && _lastFullscreenState))
            {
                _islandOverlay?.SendMessage("hud:show", new
                {
                    kind = "brightness",
                    label = "Brightness",
                    value = percent
                });
            }
        });
    }

    private double GetDockBottomEdgeDip()
    {
        if (_taskbarHiddenByApp) return SystemParameters.PrimaryScreenHeight;
        return SystemParameters.WorkArea.Bottom;
    }

    private void UpdateDockTopmost()
    {
        if (_dockOverlay is null) return;
        bool dockStayTop = !_dockAllowWindowsAbove;
        if (_dockOverlay.TopMost != dockStayTop)
        {
            _dockOverlay.TopMost = dockStayTop;
        }
    }

    private void SetupGlobalHotkeys()
    {
        if (_islandOverlay is null) return;
        IntPtr handle = _islandOverlay.Handle;

        Win32Interop.RegisterHotKey(handle, Win32Interop.HOTKEY_TOGGLE_ISLAND, Win32Interop.MOD_ALT, Win32Interop.VK_SPACE);
        Win32Interop.RegisterHotKey(
            handle,
            Win32Interop.HOTKEY_DEVTOOLS_DOCK,
            Win32Interop.MOD_CONTROL | Win32Interop.MOD_SHIFT | Win32Interop.MOD_ALT,
            Win32Interop.VK_D);
        Win32Interop.RegisterHotKey(
            handle,
            Win32Interop.HOTKEY_PANIC_EXIT,
            Win32Interop.MOD_CONTROL | Win32Interop.MOD_SHIFT | Win32Interop.MOD_ALT,
            Win32Interop.VK_K);
    }

    private void OnGlobalHotkey(int id)
    {
        if (id == Win32Interop.HOTKEY_PANIC_EXIT)
        {
            EmergencyShutdown();
        }
        else if (id == Win32Interop.HOTKEY_DEVTOOLS_DOCK)
        {
            _dockOverlay?.OpenDevTools();
        }
        else if (id == Win32Interop.HOTKEY_TOGGLE_ISLAND)
        {
            if (_islandEnabled && !(_fullscreenAutoSuppress && _lastFullscreenState))
            {
                _islandOverlay?.SetClickThrough(false);
                _islandOverlay?.Activate();
                _islandOverlay?.SendMessage("island:toggle");
            }
        }
    }

    private void SetupSystemTray()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("Open Settings", null, (_, _) => OpenSettingsWindow());
        menu.Items.Add("Toggle Dynamic Island", null, (_, _) =>
        {
            _islandOverlay?.SetClickThrough(false);
            _islandOverlay?.Activate();
            _islandOverlay?.SendMessage("island:toggle");
        });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Inspect Dock (DevTools)", null, (_, _) => _dockOverlay?.OpenDevTools());
        menu.Items.Add("Inspect Island (DevTools)", null, (_, _) => _islandOverlay?.OpenDevTools());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Emergency Exit (Ctrl+Shift+Alt+K)", null, (_, _) => EmergencyShutdown());

        _trayIcon = new NotifyIcon
        {
            Text = "MacWannaBe (Double-click for Settings | Panic: Ctrl+Shift+Alt+K)",
            Icon = SystemIcons.Application,
            ContextMenuStrip = menu,
            Visible = true
        };
        _trayIcon.DoubleClick += (_, _) => OpenSettingsWindow();
    }

    /// <summary>
    /// 25ms Win32 cursor hit-test loop toggling WS_EX_TRANSPARENT independently on the
    /// compact Island strip and compact Dock strip.
    /// </summary>
    private void StartHitTestLoop()
    {
        _hitTestTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(25) };
        _hitTestTimer.Tick += (_, _) =>
        {
            if (_islandOverlay is null || _dockOverlay is null) return;

            IntPtr fg = Win32Interop.GetForegroundWindow();
            if (fg != IntPtr.Zero)
            {
                Win32Interop.GetWindowThreadProcessId(fg, out uint fgPid);
                if (fgPid != 0 && fgPid != Environment.ProcessId)
                {
                    string cls = Win32Interop.GetWindowClassName(fg);
                    if (cls is not ("Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd"))
                    {
                        _lastExternalForegroundHwnd = fg;
                    }
                }
            }

            _hitTestTickCounter++;
            if (_hitTestTickCounter >= 10)
            {
                _hitTestTickCounter = 0;
                PollIdleRevealStates();
            }

            if (_fullscreenAutoSuppress && _lastFullscreenState)
            {
                _islandOverlay.SetClickThrough(true);
                _dockOverlay.SetClickThrough(true);
                _islandOverlay.HideGlass();
                _dockOverlay.HideGlass();
                return;
            }

            if (!Win32Interop.GetCursorPos(out var pt)) return;

            var bounds = Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
            double screenW = SystemParameters.PrimaryScreenWidth;
            double dpiScale = screenW > 0 ? bounds.Width / screenW : 1.0;

            double cx = (pt.X - bounds.Left) / dpiScale;
            double cy = (pt.Y - bounds.Top) / dpiScale;
            double midX = screenW / 2.0;

            // 1. Dynamic Island strip hit-test (plus OLE file drag-and-drop capture near top-center)
            if (!_islandEnabled)
            {
                _islandOverlay.SetClickThrough(true);
            }
            else
            {
                bool leftDown = (Win32Interop.GetAsyncKeyState(Win32Interop.VK_LBUTTON) & 0x8000) != 0;
                bool fileDragActive = _islandOverlay.IsFileDragActive;
                bool insideIsland;

                if (fileDragActive)
                {
                    if (!leftDown)
                    {
                        _staleFileDragTicks++;
                        if (_staleFileDragTicks >= 10)
                        {
                            _staleFileDragTicks = 0;
                            _islandOverlay.CancelStaleFileDrag();
                        }
                    }
                    else
                    {
                        _staleFileDragTicks = 0;
                    }
                    insideIsland = true;
                }
                else
                {
                    _staleFileDragTicks = 0;
                    bool approachingWithDrag =
                        leftDown &&
                        !Win32Interop.IsForegroundWindowInMoveSizeLoop() &&
                        cy >= 0 &&
                        cy <= Math.Max(92, _islandHitTop + _islandHitH + 28) &&
                        Math.Abs(cx - midX) <= 230;

                    if (approachingWithDrag)
                    {
                        insideIsland = true;
                    }
                    else if (_islandState == "hidden")
                    {
                        int catchH = Math.Clamp(_islandHoverSensitivityPx, 0, 100);
                        insideIsland = catchH > 0 && cy >= 0 && cy <= catchH && Math.Abs(cx - midX) <= 170;
                        if (insideIsland && !_islandAlwaysShow)
                        {
                            _islandOverlay.SendMessage("island:visibility", true);
                        }
                    }
                    else
                    {
                        double halfW = _islandHitW / 2.0 + 18;
                        double maxY = _islandHitTop + _islandHitH + 16;
                        insideIsland = cy >= 0 && cy <= maxY && Math.Abs(cx - midX) <= halfW;
                    }
                }
                _islandOverlay.SetClickThrough(!insideIsland);
            }

            // 2. Dock strip hit-test
            if (!_dockEnabled)
            {
                _cursorWasInsideDock = false;
                _dockOverlay.SetClickThrough(true);
            }
            else
            {
                double dockBottom = GetDockBottomEdgeDip();
                bool insideDock;
                if (!_dockVisible)
                {
                    _cursorWasInsideDock = false;
                    insideDock =
                        _dockAutoHide &&
                        cy >= dockBottom - 8 &&
                        cy <= dockBottom + 6 &&
                        Math.Abs(cx - midX) <= 280;
                    if (insideDock)
                    {
                        _dockOverlay.SendMessage("dock:reveal", true);
                    }
                }
                else
                {
                    double activeW = _cursorWasInsideDock || _dockContextMenuOpen ? _dockHoverW : _dockBarW + 32;
                    double extraH = (_dockTrayOpen ? 64 : 0) + (_dockContextMenuOpen ? 260 : 0);
                    double activeH = (_cursorWasInsideDock ? _dockHoverH : _dockBarH) + extraH;

                    insideDock =
                        cy <= dockBottom + 4 &&
                        cy >= dockBottom - activeH &&
                        Math.Abs(cx - midX) <= activeW / 2.0;

                    if (insideDock)
                    {
                        _cursorWasInsideDock = true;
                    }
                    else if (_cursorWasInsideDock)
                    {
                        _cursorWasInsideDock = false;
                        _dockOverlay.ResetDockGlassHover();
                        if (!_dockContextMenuOpen)
                        {
                            _dockOverlay.SendMessage("dock:mouseLeave");
                        }
                    }

                    // Close Dock context menu cleanly when clicking anywhere outside Dock without focus stealing
                    if (_dockContextMenuOpen && !insideDock)
                    {
                        bool mouseDown =
                            (Win32Interop.GetAsyncKeyState(Win32Interop.VK_LBUTTON) & 0x8000) != 0 ||
                            (Win32Interop.GetAsyncKeyState(Win32Interop.VK_RBUTTON) & 0x8000) != 0;
                        if (mouseDown)
                        {
                            _dockContextMenuOpen = false;
                            _dockOverlay.UpdateMenuGlass(false, 0, 0, 0, 0, 14, 0);
                            _dockOverlay.SendMessage("dock:closeMenu");
                        }
                    }
                }
                _dockOverlay.SetClickThrough(!insideDock);
            }
        };
        _hitTestTimer.Start();
    }

    private void PollIdleRevealStates()
    {
        if (!_islandRevealOnIdle && !_dockRevealOnIdle && !_lastIslandIdleState && !_lastDockIdleState)
        {
            return;
        }

        double idleSec = Win32Interop.GetSystemIdleSeconds();
        bool islandIdle = _islandRevealOnIdle && !_islandAlwaysShow && idleSec >= _islandRevealIdleSeconds;
        bool dockIdle = _dockRevealOnIdle && _dockAutoHide && idleSec >= _dockRevealIdleSeconds;

        if (islandIdle != _lastIslandIdleState)
        {
            _lastIslandIdleState = islandIdle;
            _islandOverlay?.SendMessage("idle:state", new { island = islandIdle, dock = dockIdle });
        }
        if (dockIdle != _lastDockIdleState)
        {
            _lastDockIdleState = dockIdle;
            _dockOverlay?.SendMessage("idle:state", new { island = islandIdle, dock = dockIdle });
        }
    }

    private void StartTelemetryLoop()
    {
        _telemetryTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        _telemetryTimer.Tick += (_, _) => _ = RunBackgroundTelemetryTickAsync(forceSend: false);
        _telemetryTimer.Start();
    }

    private static string ComputeDockSignature(IReadOnlyList<DockAppItemDto> apps)
    {
        var sb = new StringBuilder(apps.Count * 32);
        foreach (var a in apps)
        {
            sb.Append(a.id).Append(':')
              .Append(a.name).Append(':')
              .Append(a.isPinned ? '1' : '0')
              .Append(a.isRunning ? '1' : '0')
              .Append(a.isFocused ? '1' : '0')
              .Append(':')
              .Append(a.iconDataUrl?.Length ?? 0)
              .Append('|');
        }
        return sb.ToString();
    }

    private IReadOnlyList<DockAppItemDto> BuildDeltaIconPayload(IReadOnlyList<DockAppItemDto> apps, bool forceFullIcons)
    {
        if (forceFullIcons)
        {
            _sentDockIcons.Clear();
        }

        var list = new List<DockAppItemDto>(apps.Count);
        foreach (var app in apps)
        {
            if (!forceFullIcons &&
                app.iconDataUrl is not null &&
                _sentDockIcons.TryGetValue(app.id, out string? prev) &&
                string.Equals(prev, app.iconDataUrl, StringComparison.Ordinal))
            {
                list.Add(app with { iconDataUrl = "@cached" });
            }
            else
            {
                _sentDockIcons[app.id] = app.iconDataUrl;
                list.Add(app);
            }
        }
        return list;
    }

    private async Task RunBackgroundTelemetryTickAsync(bool forceSend)
    {
        if (_telemetryBusy || _systemControl is null) return;
        _telemetryBusy = true;

        try
        {
            var svc = _systemControl;
            bool islandEnabled = _islandEnabled;
            bool dockEnabled = _dockEnabled;
            bool islandExpanded = islandEnabled && _islandState == "expanded";
            bool sampleLiquidInk = islandEnabled && _islandTheme == "liquid";

            var snapshot = await Task.Run(async () =>
            {
                bool isFullscreen = Win32Interop.IsFullscreenAppActive(Environment.ProcessId);
                object? metrics = (islandExpanded || (forceSend && islandEnabled)) ? svc.ReadSystemMetrics() : null;
                object controlSnap = svc.ReadControlState();
                IReadOnlyList<DockAppItemDto>? dockApps = dockEnabled ? _dockAppService.ReadDockApps() : null;
                string dockSig = dockApps is not null ? ComputeDockSignature(dockApps) : string.Empty;
                string? recycleBinIcon = (forceSend && dockEnabled) ? _dockAppService.GetRecycleBinIconDataUrl() : null;
                string tone = sampleLiquidInk ? SampleTinyTopStripTone() : "dark";
                MediaTrackSnapshot? track = islandEnabled ? await _mediaService.ReadCurrentTrackAsync() : null;

                string controlJson = JsonSerializer.Serialize(controlSnap);
                string mediaSig = BuildMediaSignature(track);

                return (isFullscreen, metrics, controlSnap, dockApps, dockSig, recycleBinIcon, tone, track, controlJson, mediaSig);
            });

            _ = Dispatcher.BeginInvoke(() =>
            {
                if (snapshot.isFullscreen != _lastFullscreenState || forceSend)
                {
                    _lastFullscreenState = snapshot.isFullscreen;
                    _islandOverlay?.SendMessage("system:fullscreen", snapshot.isFullscreen);
                    _dockOverlay?.SendMessage("system:fullscreen", snapshot.isFullscreen);
                    if (snapshot.isFullscreen && _fullscreenAutoSuppress)
                    {
                        _islandOverlay?.HideGlass();
                        _dockOverlay?.HideGlass();
                    }
                }

                // Re-affirm EcoQoS OFF every ~6s in case Windows attempts to throttle unfocused WebView2
                _ecoQosTickCounter++;
                if (_ecoQosTickCounter >= 3)
                {
                    _ecoQosTickCounter = 0;
                    OverlayWindow.RefreshSharedWebViewEcoQoS();
                }

                if (forceSend)
                {
                    // DockOverlay's bottom edge is already positioned right at the screen/workarea bottom,
                    // so dockBottomInsetPx inside DockOverlay is always 0.
                    _dockOverlay?.SendMessage("desktop:insets", new
                    {
                        dockBottomInsetPx = 0,
                        recycleBinIconUrl = snapshot.recycleBinIcon
                    });
                }

                if (snapshot.tone != _lastBackdropTone || forceSend)
                {
                    _lastBackdropTone = snapshot.tone;
                    _islandOverlay?.SendMessage("island:backdropTone", snapshot.tone);
                }

                // Send system metrics ONLY to IslandOverlay and ONLY when Island is expanded!
                if (snapshot.metrics is not null)
                {
                    _islandOverlay?.SendMessage("system:metrics", snapshot.metrics);
                }

                if (snapshot.controlJson != _lastControlJson || forceSend)
                {
                    _lastControlJson = snapshot.controlJson;
                    _islandOverlay?.SendMessage("control:state", snapshot.controlSnap);
                    _dockOverlay?.SendMessage("control:state", snapshot.controlSnap);
                }

                if (snapshot.mediaSig != _lastMediaJson || forceSend)
                {
                    _lastMediaJson = snapshot.mediaSig;
                    _islandOverlay?.SendMessage("media:update", snapshot.track);
                }

                if (snapshot.dockApps is not null && (snapshot.dockSig != _lastDockSignature || forceSend))
                {
                    _lastDockSignature = snapshot.dockSig;
                    var compactApps = BuildDeltaIconPayload(snapshot.dockApps, forceFullIcons: forceSend);
                    _dockOverlay?.SendMessage("dock:apps", compactApps);
                }
            });
        }
        catch
        {
            // Never crash telemetry loop on transient OS queries
        }
        finally
        {
            _telemetryBusy = false;
        }
    }

    private static string SampleTinyTopStripTone()
    {
        try
        {
            var screen = Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
            int srcX = screen.Left + (screen.Width / 2) - 8;
            int srcY = screen.Top + 6;
            using var bmp = new Bitmap(16, 1);
            using (var g = Graphics.FromImage(bmp))
            {
                g.CopyFromScreen(srcX, srcY, 0, 0, new System.Drawing.Size(16, 1));
            }
            double sum = 0;
            for (int x = 0; x < 16; x += 2)
            {
                Color c = bmp.GetPixel(x, 0);
                sum += (0.2126 * c.R + 0.7152 * c.G + 0.0722 * c.B) / 255.0;
            }
            return (sum / 8.0) >= 0.56 ? "light" : "dark";
        }
        catch
        {
            return "dark";
        }
    }

    private static string BuildMediaSignature(MediaTrackSnapshot? track) =>
        track is null
            ? "null"
            : $"{track.artist}|{track.title}|{track.album}|{track.coverHash}|{track.isPlaying}|{Math.Round(track.positionSec, 1)}|{track.durationSec}";

    private void OnSmtcMediaMetadataChanged()
    {
        ScheduleMediaFollowUpRefreshes();
    }

    private void ScheduleMediaFollowUpRefreshes()
    {
        CancellationTokenSource nextCts = new();
        var prev = Interlocked.Exchange(ref _mediaFollowUpCts, nextCts);
        try { prev?.Cancel(); prev?.Dispose(); } catch { }

        var token = nextCts.Token;
        _ = Task.Run(async () =>
        {
            try
            {
                // Browsers like YouTube Music / Chrome often update Title, Artist, and Artwork asynchronously
                // over 250ms-1800ms after a skip without always firing extra SMTC events.
                int[] delaysMs = [350, 650, 1000];
                foreach (int delay in delaysMs)
                {
                    await Task.Delay(delay, token);
                    await PushFreshMediaNowAsync(forceRefreshCover: true);
                }
            }
            catch (OperationCanceledException)
            {
                // Newer track transition superseded this burst
            }
            catch
            {
                // Ignore transient SMTC errors
            }
        });
    }

    private void OnSmtcMediaChanged()
    {
        // Coalesce bursty SMTC property/timeline notifications into a single instant push (~60ms)
        if (Interlocked.Exchange(ref _mediaPushQueued, 1) != 0) return;
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(60);
                Interlocked.Exchange(ref _mediaPushQueued, 0);
                await PushFreshMediaNowAsync();
            }
            catch
            {
                Interlocked.Exchange(ref _mediaPushQueued, 0);
            }
        });
    }

    private async Task PushFreshMediaNowAsync(bool forceRefreshCover = false, bool forceSend = false)
    {
        try
        {
            var track = await _mediaService.ReadCurrentTrackAsync(forceRefreshCover);
            string mediaSig = BuildMediaSignature(track);
            string identity = track is null ? string.Empty : $"{track.artist}::{track.title}::{track.album}";
            bool trackSwitched = !string.Equals(identity, _lastTrackIdentity, StringComparison.Ordinal);
            if (trackSwitched)
            {
                _lastTrackIdentity = identity;
                if (!string.IsNullOrEmpty(identity))
                {
                    ScheduleMediaFollowUpRefreshes();
                }
            }

            _ = Dispatcher.BeginInvoke(() =>
            {
                if (forceSend || mediaSig != _lastMediaJson)
                {
                    _lastMediaJson = mediaSig;
                    _islandOverlay?.SendMessage("media:update", track);
                }
            });
        }
        catch
        {
            // Ignore transient SMTC errors
        }
    }

    private void RefreshDockAppsNow(int delayMs = 0, bool forceFullIcons = false)
    {
        _ = Task.Run(async () =>
        {
            if (delayMs > 0) await Task.Delay(delayMs);
            var apps = _dockAppService.ReadDockApps();
            string sig = ComputeDockSignature(apps);
            _ = Dispatcher.BeginInvoke(() =>
            {
                _lastDockSignature = sig;
                var compact = BuildDeltaIconPayload(apps, forceFullIcons);
                _dockOverlay?.SendMessage("dock:apps", compact);
            });
        });
    }

    private void OpenSettingsWindow()
    {
        if (_settingsWindow is not null && !_settingsWindow.IsDisposed && _settingsWindow.Visible)
        {
            if (_settingsWindow.WindowState == FormWindowState.Minimized)
            {
                _settingsWindow.WindowState = FormWindowState.Normal;
            }
            _settingsWindow.Activate();
            return;
        }

        _settingsWindow = new NativeSettingsForm(HandleUiCommand);
        _settingsWindow.FormClosed += (_, _) =>
        {
            _settingsWindow = null;
            _ = Task.Delay(500).ContinueWith(_ => Win32Interop.TrimWorkingSet());
        };
        _settingsWindow.Show();
        _settingsWindow.Activate();
    }

    private async Task PushBluetoothScanAsync()
    {
        if (_systemControl is null) return;
        try
        {
            object bt = await _systemControl.ScanBluetoothDevicesAsync();
            _ = Dispatcher.BeginInvoke(() =>
            {
                _islandOverlay?.SendMessage("control:state", bt);
                _dockOverlay?.SendMessage("control:state", bt);
            });
        }
        catch
        {
            // Ignore Bluetooth scan errors on machines without Bluetooth hardware
        }
    }

    private async Task PushWifiScanAsync()
    {
        if (_systemControl is null) return;
        try
        {
            object wifi = await _systemControl.ScanWifiNetworksAsync();
            _ = Dispatcher.BeginInvoke(() =>
            {
                _islandOverlay?.SendMessage("control:state", wifi);
                _dockOverlay?.SendMessage("control:state", wifi);
            });
        }
        catch
        {
            // Ignore Wi-Fi scan errors on Ethernet-only machines
        }
    }

    private void HandleUiCommand(string type, JsonElement? payload)
    {
        switch (type)
        {
            case "app:ready":
                _ = RunBackgroundTelemetryTickAsync(forceSend: true);
                _ = PushWifiScanAsync();
                _ = PushBluetoothScanAsync();
                PushNotificationsSnapshot();
                break;
            case "notifications:sendTest":
                if (_islandEnabled)
                {
                    if (_islandState == "expanded")
                    {
                        _islandState = "collapsed";
                        _islandOverlay?.SendMessage("island:collapse");
                    }
                    _ = Task.Run(() => _notificationService.TriggerTestNotification());
                }
                break;
            case "notifications:dismiss":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    _notificationService.DismissNotification(payload.Value.GetString() ?? string.Empty);
                }
                break;
            case "notifications:clearAll":
                _notificationService.ClearAllNotifications();
                break;
            case "notifications:openApp":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    NotificationService.OpenNotificationApp(payload.Value.GetString() ?? string.Empty);
                }
                break;
            case "notifications:refresh":
                _ = Task.Run(() => _notificationService.RefreshNow(emitNewToastHud: false, forceEmit: true));
                break;
            case "settings:open":
                OpenSettingsWindow();
                break;
            case "settings:sync":
                ApplySyncedSettings(payload);
                break;
            case "settings:broadcast":
                _islandOverlay?.SendMessage("settings:changed");
                _dockOverlay?.SendMessage("settings:changed");
                _settingsWindow?.SendMessage("settings:changed");
                break;
            case "island:openTab":
                if (_islandEnabled && payload?.ValueKind == JsonValueKind.String)
                {
                    string tab = payload.Value.GetString() ?? "control";
                    _islandOverlay?.SetClickThrough(false);
                    _islandOverlay?.Activate();
                    _islandOverlay?.SendMessage("island:openTab", tab);
                }
                break;
            case "island:toggleFromDock":
                if (_islandEnabled && !(_fullscreenAutoSuppress && _lastFullscreenState))
                {
                    _islandOverlay?.SetClickThrough(false);
                    _islandOverlay?.Activate();
                    _islandOverlay?.SendMessage("island:toggle");
                }
                break;
            case "island:hitRect":
                ApplyIslandHitRect(payload);
                break;
            case "dock:hitRect":
                ApplyDockHitRect(payload);
                break;
            case "glass:island":
                ApplyGlassRect(payload, target: "island");
                break;
            case "glass:dock":
                ApplyGlassRect(payload, target: "dock");
                break;
            case "glass:menu":
                ApplyGlassRect(payload, target: "menu");
                break;
            case "dock:glassLayout":
                ApplyDockGlassLayout(payload);
                break;
            case "dock:visibility":
                if (payload?.ValueKind == JsonValueKind.True || payload?.ValueKind == JsonValueKind.False)
                {
                    bool vis = payload.Value.GetBoolean();
                    if (_fullscreenAutoSuppress && _lastFullscreenState) vis = false;
                    _dockOverlay?.SetDockGlassVisibility(vis);
                }
                break;
            case "dock:hoverEnd":
                _dockOverlay?.ResetDockGlassHover();
                break;
            case "media:refresh":
                _ = PushFreshMediaNowAsync(forceRefreshCover: true, forceSend: true);
                break;
            case "media:togglePlayPause":
                _ = _mediaService.TogglePlayPauseAsync().ContinueWith(async _ =>
                {
                    await Task.Delay(120);
                    await PushFreshMediaNowAsync();
                });
                break;
            case "media:next":
                _ = _mediaService.NextAsync().ContinueWith(async _ =>
                {
                    await Task.Delay(180);
                    await PushFreshMediaNowAsync(forceRefreshCover: true);
                    ScheduleMediaFollowUpRefreshes();
                });
                break;
            case "media:prev":
                _ = _mediaService.PreviousAsync().ContinueWith(async _ =>
                {
                    await Task.Delay(180);
                    await PushFreshMediaNowAsync(forceRefreshCover: true);
                    ScheduleMediaFollowUpRefreshes();
                });
                break;
            case "media:seek":
                if (payload?.ValueKind == JsonValueKind.Number)
                {
                    double targetSec = payload.Value.GetDouble();
                    _ = _mediaService.SeekAsync(targetSec).ContinueWith(async _ =>
                    {
                        await Task.Delay(140);
                        await PushFreshMediaNowAsync();
                    });
                }
                break;
            case "control:brightness":
                if (payload?.ValueKind == JsonValueKind.Number)
                    _systemControl?.SetBrightness(payload.Value.GetInt32());
                break;
            case "control:volume":
                if (payload?.ValueKind == JsonValueKind.Number)
                    _systemControl?.SetVolume(payload.Value.GetInt32());
                break;
            case "control:mic":
                if (payload?.ValueKind == JsonValueKind.True || payload?.ValueKind == JsonValueKind.False)
                    _systemControl?.SetMicrophoneEnabled(payload.Value.GetBoolean());
                break;
            case "control:darkMode":
                if (payload?.ValueKind == JsonValueKind.True || payload?.ValueKind == JsonValueKind.False)
                    _systemControl?.SetDarkMode(payload.Value.GetBoolean());
                break;
            case "control:wifi":
                if (payload?.ValueKind == JsonValueKind.True || payload?.ValueKind == JsonValueKind.False)
                {
                    bool enabled = payload.Value.GetBoolean();
                    _ = _systemControl?.SetWifiEnabledAsync(enabled).ContinueWith(async _ =>
                    {
                        await Task.Delay(500);
                        await PushWifiScanAsync();
                    });
                }
                break;
            case "control:bluetooth":
                if (payload?.ValueKind == JsonValueKind.True || payload?.ValueKind == JsonValueKind.False)
                {
                    bool enabled = payload.Value.GetBoolean();
                    _ = _systemControl?.SetBluetoothEnabledAsync(enabled).ContinueWith(async _ =>
                    {
                        await Task.Delay(600);
                        await PushBluetoothScanAsync();
                    });
                }
                break;
            case "control:airplane":
                if (payload?.ValueKind == JsonValueKind.True || payload?.ValueKind == JsonValueKind.False)
                {
                    bool on = payload.Value.GetBoolean();
                    _ = _systemControl?.SetAirplaneModeAsync(on).ContinueWith(async _ =>
                    {
                        await Task.Delay(600);
                        await PushWifiScanAsync();
                        await PushBluetoothScanAsync();
                    });
                }
                break;
            case "control:wifiScan":
                _ = PushWifiScanAsync();
                break;
            case "control:wifiConnect":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    string ssid = payload.Value.GetString() ?? string.Empty;
                    _ = _systemControl?.ConnectWifiAsync(ssid).ContinueWith(_ => PushWifiScanAsync());
                }
                break;
            case "control:bluetoothScan":
                _ = PushBluetoothScanAsync();
                break;
            case "control:bluetoothToggleDevice":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    string devId = payload.Value.GetString() ?? string.Empty;
                    _ = _systemControl?.ToggleBluetoothDeviceAsync(devId).ContinueWith(async _ =>
                    {
                        await Task.Delay(1100);
                        await PushBluetoothScanAsync();
                    });
                }
                break;
            case "control:lock":
                Win32Interop.LockWorkStation();
                break;
            case "control:colorPicker":
                LaunchNativeColorPicker();
                break;
            case "screenRecord:start":
                StartNativeScreenRecord(payload);
                break;
            case "screenRecord:stop":
                _ = StopNativeScreenRecordAsync();
                break;
            case "screenRecord:pickFolder":
                PickScreenRecordFolder(payload);
                break;
            case "screenRecord:openFolder":
                OpenScreenRecordFolder(payload);
                break;
            case "control:ocrImage":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    string base64 = payload.Value.GetString() ?? string.Empty;
                    _ = RunNativeOcrAsync(base64);
                }
                break;
            case "dock:activateApp":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    string id = payload.Value.GetString() ?? string.Empty;
                    IntPtr lastFg = _lastExternalForegroundHwnd;
                    _ = Task.Run(() =>
                    {
                        bool minimized = _dockAppService.ActivateOrLaunch(id, lastFg);
                        if (minimized)
                        {
                            _lastExternalForegroundHwnd = IntPtr.Zero;
                        }
                    });
                }
                break;
            case "dock:newWindow":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    string id = payload.Value.GetString() ?? string.Empty;
                    _ = Task.Run(() => _dockAppService.OpenNewWindow(id));
                }
                break;
            case "dock:minimizeApp":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    string id = payload.Value.GetString() ?? string.Empty;
                    _ = Task.Run(() => _dockAppService.MinimizeApp(id));
                }
                break;
            case "dock:closeApp":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    string id = payload.Value.GetString() ?? string.Empty;
                    _ = Task.Run(() => _dockAppService.CloseApp(id));
                    RefreshDockAppsNow(delayMs: 380);
                }
                break;
            case "dock:endTask":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    string id = payload.Value.GetString() ?? string.Empty;
                    _ = Task.Run(() => _dockAppService.EndTask(id));
                    RefreshDockAppsNow(delayMs: 380);
                }
                break;
            case "dock:syncTaskbarPinned":
                _ = Task.Run(() =>
                {
                    _dockAppService.ReloadTaskbarPinnedApps();
                    RefreshDockAppsNow(delayMs: 0, forceFullIcons: true);
                });
                break;
            case "dock:togglePin":
                if (payload?.ValueKind == JsonValueKind.String)
                {
                    string id = payload.Value.GetString() ?? string.Empty;
                    _ = Task.Run(() =>
                    {
                        _dockAppService.TogglePin(id);
                        RefreshDockAppsNow(delayMs: 0, forceFullIcons: false);
                    });
                }
                break;
            case "dock:startMenu":
                Win32Interop.OpenStartMenu();
                break;
            case "dock:search":
                Win32Interop.OpenSearch();
                break;
            case "dock:taskView":
                Win32Interop.OpenTaskView();
                break;
            case "dock:recycleBin":
                Win32Interop.OpenRecycleBin();
                break;
            case "dock:showDesktop":
                Win32Interop.ToggleShowDesktop();
                break;
            default:
                break;
        }
    }

    private void ApplyGlassRect(JsonElement? payload, string target)
    {
        if (payload is null || payload.Value.ValueKind != JsonValueKind.Object) return;
        var root = payload.Value;

        bool visible = root.TryGetProperty("visible", out var v) && v.ValueKind == JsonValueKind.True;
        float scale = (float)GetDpiScale();
        float x = root.TryGetProperty("x", out var xp) && xp.ValueKind == JsonValueKind.Number ? (float)xp.GetDouble() * scale : 0f;
        float y = root.TryGetProperty("y", out var yp) && yp.ValueKind == JsonValueKind.Number ? (float)yp.GetDouble() * scale : 0f;
        float w = root.TryGetProperty("w", out var wp) && wp.ValueKind == JsonValueKind.Number ? (float)wp.GetDouble() * scale : 0f;
        float h = root.TryGetProperty("h", out var hp) && hp.ValueKind == JsonValueKind.Number ? (float)hp.GetDouble() * scale : 0f;
        float r = root.TryGetProperty("r", out var rp) && rp.ValueKind == JsonValueKind.Number ? (float)rp.GetDouble() * scale : 22f * scale;
        float opacity = root.TryGetProperty("opacity", out var op) && op.ValueKind == JsonValueKind.Number ? (float)op.GetDouble() : 1f;

        if (_fullscreenAutoSuppress && _lastFullscreenState) visible = false;
        if (target == "island" && !_islandEnabled) visible = false;
        if ((target is "dock" or "menu") && !_dockEnabled) visible = false;

        switch (target)
        {
            case "island":
                _islandOverlay?.UpdateMainGlass(visible, x, y, w, h, r, opacity);
                break;
            case "dock":
                _dockOverlay?.UpdateMainGlass(visible, x, y, w, h, r, opacity);
                break;
            case "menu":
                _dockOverlay?.UpdateMenuGlass(visible, x, y, w, h, r, opacity);
                break;
        }
    }

    private void ApplyDockGlassLayout(JsonElement? payload)
    {
        if (_dockOverlay is null || payload is null || payload.Value.ValueKind != JsonValueKind.Object) return;
        var root = payload.Value;

        bool visible = root.TryGetProperty("visible", out var v) && v.ValueKind == JsonValueKind.True;
        if (!_dockEnabled || (_fullscreenAutoSuppress && _lastFullscreenState)) visible = false;

        float scale = (float)GetDpiScale();
        float x = root.TryGetProperty("x", out var xp) && xp.ValueKind == JsonValueKind.Number ? (float)xp.GetDouble() * scale : 0f;
        float y = root.TryGetProperty("y", out var yp) && yp.ValueKind == JsonValueKind.Number ? (float)yp.GetDouble() * scale : 0f;
        float w = root.TryGetProperty("w", out var wp) && wp.ValueKind == JsonValueKind.Number ? (float)wp.GetDouble() * scale : 0f;
        float h = root.TryGetProperty("h", out var hp) && hp.ValueKind == JsonValueKind.Number ? (float)hp.GetDouble() * scale : 0f;
        float r = root.TryGetProperty("r", out var rp) && rp.ValueKind == JsonValueKind.Number ? (float)rp.GetDouble() * scale : 22f * scale;
        float baseSize = root.TryGetProperty("baseSize", out var bs) && bs.ValueKind == JsonValueKind.Number ? (float)bs.GetDouble() * scale : 52f * scale;
        bool magEnabled = root.TryGetProperty("magEnabled", out var me) && me.ValueKind == JsonValueKind.True;
        float magScale = root.TryGetProperty("magScale", out var ms) && ms.ValueKind == JsonValueKind.Number ? (float)ms.GetDouble() : 1.35f;

        float[] centers = [];
        if (root.TryGetProperty("slotCenters", out var sc) && sc.ValueKind == JsonValueKind.Array)
        {
            centers = new float[sc.GetArrayLength()];
            int idx = 0;
            foreach (var item in sc.EnumerateArray())
            {
                centers[idx++] = item.ValueKind == JsonValueKind.Number ? (float)item.GetDouble() * scale : 0f;
            }
        }

        float[] widths = [];
        if (root.TryGetProperty("slotWidths", out var sw) && sw.ValueKind == JsonValueKind.Array)
        {
            widths = new float[sw.GetArrayLength()];
            int idx = 0;
            foreach (var item in sw.EnumerateArray())
            {
                widths[idx++] = item.ValueKind == JsonValueKind.Number ? (float)item.GetDouble() * scale : baseSize;
            }
        }

        _dockOverlay.ConfigureDockGlassLayout(
            visible, x, y, w, h, r, baseSize, scale, magEnabled, magScale, centers, widths);
    }

    private void ApplyIslandHitRect(JsonElement? payload)
    {
        if (payload is null || payload.Value.ValueKind != JsonValueKind.Object) return;
        var root = payload.Value;

        string prevState = _islandState;
        _islandState = root.TryGetProperty("state", out var st) ? (st.GetString() ?? "collapsed") : "collapsed";

        if (root.TryGetProperty("width", out var wp) && wp.ValueKind == JsonValueKind.Number)
            _islandHitW = wp.GetDouble();
        if (root.TryGetProperty("height", out var hp) && hp.ValueKind == JsonValueKind.Number)
            _islandHitH = hp.GetDouble();
        if (root.TryGetProperty("topOffset", out var tp) && tp.ValueKind == JsonValueKind.Number)
            _islandHitTop = tp.GetDouble();

        if (_islandState == "expanded" && prevState != "expanded")
        {
            _islandOverlay?.SetClickThrough(false);
            if (_islandOverlay is not null && !_islandOverlay.IsFileDragActive)
            {
                _islandOverlay.Activate();
            }
            _ = PushFreshMediaNowAsync();
            _ = RunBackgroundTelemetryTickAsync(forceSend: false);
            if (_islandNotificationsEnabled)
            {
                _ = Task.Run(() => _notificationService.RefreshNow(emitNewToastHud: false));
            }
        }
    }

    private void ApplyDockHitRect(JsonElement? payload)
    {
        if (payload is null || payload.Value.ValueKind != JsonValueKind.Object) return;
        var root = payload.Value;

        if (root.TryGetProperty("visible", out var vis) &&
            (vis.ValueKind == JsonValueKind.True || vis.ValueKind == JsonValueKind.False))
        {
            _dockVisible = vis.GetBoolean();
        }
        if (root.TryGetProperty("trayOpen", out var tr) &&
            (tr.ValueKind == JsonValueKind.True || tr.ValueKind == JsonValueKind.False))
        {
            _dockTrayOpen = tr.GetBoolean();
        }
        if (root.TryGetProperty("contextMenuOpen", out var cm) &&
            (cm.ValueKind == JsonValueKind.True || cm.ValueKind == JsonValueKind.False))
        {
            _dockContextMenuOpen = cm.GetBoolean();
        }
        if (root.TryGetProperty("barWidth", out var bw) && bw.ValueKind == JsonValueKind.Number)
            _dockBarW = bw.GetDouble();
        if (root.TryGetProperty("hoverWidth", out var hw) && hw.ValueKind == JsonValueKind.Number)
            _dockHoverW = hw.GetDouble();
        if (root.TryGetProperty("barHeight", out var bh) && bh.ValueKind == JsonValueKind.Number)
            _dockBarH = bh.GetDouble();
        if (root.TryGetProperty("hoverHeight", out var hh) && hh.ValueKind == JsonValueKind.Number)
            _dockHoverH = hh.GetDouble();
    }

    private void LaunchNativeColorPicker()
    {
        if (_colorPickerForm is not null && !_colorPickerForm.IsDisposed)
        {
            _colorPickerForm.Activate();
            return;
        }

        // Collapse Dynamic Island first so it doesn't cover the area the user wants to sample
        if (_islandState == "expanded")
        {
            _islandState = "collapsed";
            _islandOverlay?.SendMessage("island:collapse");
        }

        _ = Task.Delay(190).ContinueWith(_ =>
        {
            Dispatcher.BeginInvoke(() =>
            {
                try
                {
                    _colorPickerForm = new NativeColorPickerForm(hex =>
                    {
                        try
                        {
                            System.Windows.Clipboard.SetText(hex);
                        }
                        catch
                        {
                            // Ignore transient clipboard lock
                        }
                        _islandOverlay?.SendMessage("control:colorPicked", new { hex });
                    });
                    _colorPickerForm.FormClosed += (_, _) => _colorPickerForm = null;
                    _colorPickerForm.Show();
                    _colorPickerForm.Activate();
                }
                catch
                {
                    _colorPickerForm = null;
                }
            });
        });
    }

    private void StartNativeScreenRecord(JsonElement? payload)
    {
        int fps = 30;
        string resolution = "native";
        bool systemAudio = true;
        bool micAudio = false;
        bool hideIsland = true;
        bool showCursor = true;
        string outputFolder = string.Empty;

        if (payload is not null && payload.Value.ValueKind == JsonValueKind.Object)
        {
            var root = payload.Value;
            if (root.TryGetProperty("fps", out var fp) && fp.ValueKind == JsonValueKind.Number)
                fps = fp.GetInt32();
            if (root.TryGetProperty("resolution", out var rp) && rp.ValueKind == JsonValueKind.String)
                resolution = rp.GetString() ?? "native";
            if (root.TryGetProperty("systemAudio", out var sa) && (sa.ValueKind == JsonValueKind.True || sa.ValueKind == JsonValueKind.False))
                systemAudio = sa.GetBoolean();
            if (root.TryGetProperty("micAudio", out var ma) && (ma.ValueKind == JsonValueKind.True || ma.ValueKind == JsonValueKind.False))
                micAudio = ma.GetBoolean();
            if (root.TryGetProperty("hideIsland", out var hi) && (hi.ValueKind == JsonValueKind.True || hi.ValueKind == JsonValueKind.False))
                hideIsland = hi.GetBoolean();
            if (root.TryGetProperty("showCursor", out var sc) && (sc.ValueKind == JsonValueKind.True || sc.ValueKind == JsonValueKind.False))
                showCursor = sc.GetBoolean();
            if (root.TryGetProperty("outputFolder", out var of) && of.ValueKind == JsonValueKind.String)
                outputFolder = of.GetString() ?? string.Empty;
        }

        if (hideIsland)
        {
            _islandHiddenForRecording = true;
            _islandOverlay?.SetVisibleInScreenshots(false);
        }

        var opts = new ScreenRecordOptions(fps, resolution, systemAudio, micAudio, hideIsland, showCursor, outputFolder);
        _ = Task.Run(() =>
        {
            var res = _screenRecordService.Start(opts);
            Dispatcher.BeginInvoke(() =>
            {
                if (!res.Ok)
                {
                    if (_islandHiddenForRecording)
                    {
                        _islandHiddenForRecording = false;
                        _islandOverlay?.SetVisibleInScreenshots(_islandVisibleInScreenshots);
                    }
                    _islandOverlay?.SendMessage("screenRecord:error", new { error = res.Error ?? "Could not start recording." });
                }
            });
        });
    }

    private async Task StopNativeScreenRecordAsync()
    {
        var res = await _screenRecordService.StopAsync();
        _ = Dispatcher.BeginInvoke(() =>
        {
            if (_islandHiddenForRecording)
            {
                _islandHiddenForRecording = false;
                _islandOverlay?.SetVisibleInScreenshots(_islandVisibleInScreenshots);
            }

            if (res.Ok)
            {
                _islandOverlay?.SendMessage("screenRecord:saved", new
                {
                    filePath = res.FilePath,
                    fileName = res.FileName ?? "recording.mp4"
                });
            }
            else
            {
                _islandOverlay?.SendMessage("screenRecord:error", new
                {
                    error = res.Error ?? "Could not save recording."
                });
            }
        });
    }

    private void PickScreenRecordFolder(JsonElement? payload)
    {
        string currentPath = payload?.ValueKind == JsonValueKind.String ? (payload.Value.GetString() ?? string.Empty) : string.Empty;
        string initialDir = ScreenRecordService.ResolveOutputFolder(currentPath);
        try { Directory.CreateDirectory(initialDir); } catch { }

        using var dialog = new FolderBrowserDialog
        {
            Description = "Choose folder to save MacWannaBe screen recordings",
            UseDescriptionForTitle = true,
            InitialDirectory = Directory.Exists(initialDir) ? initialDir : Environment.GetFolderPath(Environment.SpecialFolder.MyVideos),
            ShowNewFolderButton = true
        };

        DialogResult result = (_settingsWindow is not null && !_settingsWindow.IsDisposed && _settingsWindow.Visible)
            ? dialog.ShowDialog(_settingsWindow)
            : dialog.ShowDialog();

        if (result == DialogResult.OK && !string.IsNullOrWhiteSpace(dialog.SelectedPath))
        {
            _settingsWindow?.SendMessage("screenRecord:folderPicked", dialog.SelectedPath);
            _islandOverlay?.SendMessage("screenRecord:folderPicked", dialog.SelectedPath);
        }
    }

    private static void OpenScreenRecordFolder(JsonElement? payload)
    {
        string currentPath = payload?.ValueKind == JsonValueKind.String ? (payload.Value.GetString() ?? string.Empty) : string.Empty;
        string resolved = ScreenRecordService.ResolveOutputFolder(currentPath);
        try
        {
            Directory.CreateDirectory(resolved);
            Process.Start(new ProcessStartInfo("explorer.exe", $"\"{resolved}\"")
            {
                UseShellExecute = true
            });
        }
        catch
        {
            // Ignore shell launch errors
        }
    }

    private void OnNotificationsChanged(IReadOnlyList<WindowsNotificationDto> items)
    {
        _ = Dispatcher.BeginInvoke(() =>
        {
            _islandOverlay?.SendMessage("notifications:update", new
            {
                items,
                suppressingWindowsToasts = _notificationService.IsSuppressingWindowsToasts
            });
        });
    }

    private void OnNewNotificationArrived(WindowsNotificationDto newest)
    {
        _ = Dispatcher.BeginInvoke(() =>
        {
            if (!_islandEnabled || !_islandNotificationsEnabled) return;
            if (_fullscreenAutoSuppress && _lastFullscreenState) return;
            if (_islandState == "expanded") return;

            _islandOverlay?.SendMessage("hud:show", new
            {
                kind = "notification",
                label = newest.title,
                sublabel = string.IsNullOrWhiteSpace(newest.body) ? newest.appName : newest.body,
                iconUrl = newest.iconUrl
            });
        });
    }

    private void PushNotificationsSnapshot()
    {
        _islandOverlay?.SendMessage("notifications:update", new
        {
            items = _notificationService.GetLatestSnapshot(),
            suppressingWindowsToasts = _notificationService.IsSuppressingWindowsToasts
        });
    }

    private void SyncWindowsToastSuppression()
    {
        bool shouldSuppress = _islandEnabled && _islandNotificationsEnabled && _islandSuppressWindowsToasts;
        _notificationService.SetSuppressWindowsToasts(shouldSuppress);
        PushNotificationsSnapshot();
    }

    private static readonly HashSet<string> DropImageExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".jfif", ".heic"
    };

    private void OnIslandFilesDropped(string target, string[] paths)
    {
        _ = Dispatcher.BeginInvoke(() =>
        {
            if (paths.Length == 0) return;

            if (string.Equals(target, "ocr", StringComparison.OrdinalIgnoreCase))
            {
                string imgPath = paths.FirstOrDefault(p =>
                {
                    try { return DropImageExtensions.Contains(Path.GetExtension(p)); }
                    catch { return false; }
                }) ?? paths[0];

                string fileName = Path.GetFileName(imgPath);
                _ignoreIslandDeactivateUntilUtc = DateTime.UtcNow.AddMilliseconds(1000);
                _islandState = "expanded";
                _islandOverlay?.SetClickThrough(false);
                _islandOverlay?.Activate();
                _islandOverlay?.SendMessage("island:fileDrop", new
                {
                    target = "ocr",
                    fileName
                });
                _ = Task.Delay(140).ContinueWith(_ =>
                    Dispatcher.BeginInvoke(() => _islandOverlay?.Activate()));

                _ = Task.Run(async () =>
                {
                    try
                    {
                        string text = await _ocrService.ExtractTextFromFileAsync(imgPath);
                        if (!string.IsNullOrWhiteSpace(text))
                        {
                            _ = Dispatcher.BeginInvoke(() =>
                            {
                                try { System.Windows.Clipboard.SetText(text); } catch { }
                            });
                        }
                        _ = Dispatcher.BeginInvoke(() =>
                            _islandOverlay?.SendMessage("island:dropOcrResult", new
                            {
                                ok = !string.IsNullOrWhiteSpace(text),
                                text,
                                error = string.IsNullOrWhiteSpace(text)
                                    ? "No readable text detected in this image."
                                    : null,
                                fileName
                            }));
                    }
                    catch (Exception ex)
                    {
                        _ = Dispatcher.BeginInvoke(() =>
                            _islandOverlay?.SendMessage("island:dropOcrResult", new
                            {
                                ok = false,
                                text = string.Empty,
                                error = ex.Message,
                                fileName
                            }));
                    }
                });
                return;
            }

            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var shelfFiles = new List<object>(paths.Length);
            foreach (string rawPath in paths)
            {
                try
                {
                    if (File.Exists(rawPath))
                    {
                        var fi = new FileInfo(rawPath);
                        string ext = fi.Extension.TrimStart('.').ToUpperInvariant();
                        shelfFiles.Add(new
                        {
                            id = $"{nowMs}-{Guid.NewGuid():N}"[..24],
                            name = fi.Name,
                            sizeBytes = fi.Length,
                            extension = string.IsNullOrWhiteSpace(ext) ? "FILE" : ext,
                            path = fi.FullName,
                            addedAt = nowMs
                        });
                    }
                    else if (Directory.Exists(rawPath))
                    {
                        var di = new DirectoryInfo(rawPath);
                        shelfFiles.Add(new
                        {
                            id = $"{nowMs}-{Guid.NewGuid():N}"[..24],
                            name = di.Name,
                            sizeBytes = 0L,
                            extension = "DIR",
                            path = di.FullName,
                            addedAt = nowMs
                        });
                    }
                }
                catch
                {
                    // Skip unreadable entries
                }
            }

            _islandState = "collapsed";
            _islandOverlay?.SendMessage("island:fileDrop", new
            {
                target = "shelf",
                files = shelfFiles
            });
        });
    }

    private async Task RunNativeOcrAsync(string base64Png)
    {
        try
        {
            byte[] bytes = Convert.FromBase64String(base64Png);
            string text = await _ocrService.ExtractTextFromPngBytesAsync(bytes);
            if (!string.IsNullOrWhiteSpace(text))
            {
                _ = Dispatcher.BeginInvoke(() => System.Windows.Clipboard.SetText(text));
            }
            _ = Dispatcher.BeginInvoke(() => _islandOverlay?.SendMessage("ocr:result", new { ok = true, text }));
        }
        catch (Exception ex)
        {
            _ = Dispatcher.BeginInvoke(() => _islandOverlay?.SendMessage("ocr:result", new { ok = false, error = ex.Message }));
        }
    }

    private void ApplySyncedSettings(JsonElement? payload)
    {
        if (payload is null || payload.Value.ValueKind != JsonValueKind.Object) return;
        var root = payload.Value;

        if (root.TryGetProperty("islandEnabled", out var ie) &&
            (ie.ValueKind == JsonValueKind.True || ie.ValueKind == JsonValueKind.False))
        {
            bool nextIslandEnabled = ie.GetBoolean();
            if (nextIslandEnabled != _islandEnabled)
            {
                _islandEnabled = nextIslandEnabled;
                if (!_islandEnabled)
                {
                    _islandState = "hidden";
                    _islandOverlay?.HideGlass();
                    _islandOverlay?.SetClickThrough(true);
                    _islandOverlay?.Hide();
                }
                else
                {
                    _islandState = "collapsed";
                    _islandOverlay?.Show();
                    _islandOverlay?.SetClickThrough(true);
                    _ = PushFreshMediaNowAsync();
                    _ = RunBackgroundTelemetryTickAsync(forceSend: true);
                }
            }
        }

        if (root.TryGetProperty("dockEnabled", out var de) &&
            (de.ValueKind == JsonValueKind.True || de.ValueKind == JsonValueKind.False))
        {
            bool nextDockEnabled = de.GetBoolean();
            if (nextDockEnabled != _dockEnabled)
            {
                _dockEnabled = nextDockEnabled;
                if (!_dockEnabled)
                {
                    _cursorWasInsideDock = false;
                    _dockContextMenuOpen = false;
                    _dockOverlay?.HideGlass();
                    _dockOverlay?.SetClickThrough(true);
                    _dockOverlay?.Hide();
                    // Immediately restore native Windows taskbar & work area whenever Dock is turned off
                    RestoreTaskbarAndWorkArea();
                }
                else
                {
                    _dockOverlay?.Show();
                    _dockOverlay?.SetClickThrough(true);
                    RepositionDockStrip();
                    RefreshDockAppsNow(delayMs: 0, forceFullIcons: true);
                }
            }
        }

        if (root.TryGetProperty("islandAlwaysShow", out var ias) &&
            (ias.ValueKind == JsonValueKind.True || ias.ValueKind == JsonValueKind.False))
        {
            _islandAlwaysShow = ias.GetBoolean();
        }

        if (root.TryGetProperty("islandHoverSensitivityPx", out var ihp) &&
            ihp.ValueKind == JsonValueKind.Number)
        {
            _islandHoverSensitivityPx = Math.Clamp(ihp.GetInt32(), 0, 100);
        }

        if (root.TryGetProperty("islandTheme", out var ith) && ith.ValueKind == JsonValueKind.String)
        {
            _islandTheme = ith.GetString() ?? "pitch";
        }

        if (root.TryGetProperty("dockTheme", out var dth) && dth.ValueKind == JsonValueKind.String)
        {
            _dockTheme = dth.GetString() ?? "frosted";
        }

        _islandOverlay?.SetGlassTheme(_islandTheme);
        _dockOverlay?.SetGlassTheme(_dockTheme);

        if (root.TryGetProperty("islandShowVolumeBrightnessHud", out var hudProp) &&
            (hudProp.ValueKind == JsonValueKind.True || hudProp.ValueKind == JsonValueKind.False))
        {
            _showVolumeBrightnessHud = hudProp.GetBoolean();
        }

        if (root.TryGetProperty("islandNotificationsEnabled", out var notifProp) &&
            (notifProp.ValueKind == JsonValueKind.True || notifProp.ValueKind == JsonValueKind.False))
        {
            _islandNotificationsEnabled = notifProp.GetBoolean();
            _notificationService.SetEnabled(_islandNotificationsEnabled);
        }

        if (root.TryGetProperty("islandSuppressWindowsToasts", out var supToastProp) &&
            (supToastProp.ValueKind == JsonValueKind.True || supToastProp.ValueKind == JsonValueKind.False))
        {
            _islandSuppressWindowsToasts = supToastProp.GetBoolean();
        }

        SyncWindowsToastSuppression();

        if (root.TryGetProperty("dockVisibilityMode", out var dvm) &&
            dvm.ValueKind == JsonValueKind.String)
        {
            _dockAutoHide = dvm.GetString() == "auto-hide";
        }

        if (root.TryGetProperty("fullscreenAutoSuppress", out var fas) &&
            (fas.ValueKind == JsonValueKind.True || fas.ValueKind == JsonValueKind.False))
        {
            _fullscreenAutoSuppress = fas.GetBoolean();
        }

        if (root.TryGetProperty("islandVisibleInScreenshots", out var iv) &&
            (iv.ValueKind == JsonValueKind.True || iv.ValueKind == JsonValueKind.False))
        {
            _islandVisibleInScreenshots = iv.GetBoolean();
        }

        if (root.TryGetProperty("dockVisibleInScreenshots", out var dv) &&
            (dv.ValueKind == JsonValueKind.True || dv.ValueKind == JsonValueKind.False))
        {
            _dockVisibleInScreenshots = dv.GetBoolean();
        }

        _islandOverlay?.SetVisibleInScreenshots(_islandHiddenForRecording ? false : _islandVisibleInScreenshots);
        _dockOverlay?.SetVisibleInScreenshots(_dockVisibleInScreenshots);

        if (root.TryGetProperty("dockAllowWindowsAbove", out var above) &&
            (above.ValueKind == JsonValueKind.True || above.ValueKind == JsonValueKind.False))
        {
            _dockAllowWindowsAbove = above.GetBoolean();
            UpdateDockTopmost();
        }

        if (root.TryGetProperty("expandWorkAreaFullScreen", out var expWa) &&
            (expWa.ValueKind == JsonValueKind.True || expWa.ValueKind == JsonValueKind.False))
        {
            _expandWorkAreaFullScreen = expWa.GetBoolean();
        }

        if (root.TryGetProperty("hideWindowsTaskbar", out var hideTb) &&
            (hideTb.ValueKind == JsonValueKind.True || hideTb.ValueKind == JsonValueKind.False))
        {
            bool shouldHide = _dockEnabled && hideTb.GetBoolean();
            if (shouldHide && !_taskbarHiddenByApp)
            {
                if (!_hasOriginalWorkArea && Win32Interop.TryGetWorkArea(out var wa))
                {
                    _originalWorkArea = wa;
                    _hasOriginalWorkArea = true;
                }
                _taskbarHiddenByApp = true;
                ApplyFullScreenWorkAreaState();
                Win32Interop.SetWindowsTaskbarVisible(false);
                RepositionDockStrip();
            }
            else if (!shouldHide && _taskbarHiddenByApp)
            {
                RestoreWorkAreaIfExpanded();
                Win32Interop.SetWindowsTaskbarVisible(true);
                _taskbarHiddenByApp = false;
                RepositionDockStrip();
            }
            else
            {
                ApplyFullScreenWorkAreaState();
            }
        }
        else
        {
            ApplyFullScreenWorkAreaState();
        }

        if (root.TryGetProperty("islandRevealOnIdle", out var iIdle) &&
            (iIdle.ValueKind == JsonValueKind.True || iIdle.ValueKind == JsonValueKind.False))
        {
            _islandRevealOnIdle = iIdle.GetBoolean();
        }
        if (root.TryGetProperty("islandRevealIdleSeconds", out var iSec) &&
            iSec.ValueKind == JsonValueKind.Number)
        {
            _islandRevealIdleSeconds = Math.Clamp(iSec.GetInt32(), 3, 120);
        }

        if (root.TryGetProperty("dockRevealOnIdle", out var dIdle) &&
            (dIdle.ValueKind == JsonValueKind.True || dIdle.ValueKind == JsonValueKind.False))
        {
            _dockRevealOnIdle = dIdle.GetBoolean();
        }
        if (root.TryGetProperty("dockRevealIdleSeconds", out var dSec) &&
            dSec.ValueKind == JsonValueKind.Number)
        {
            _dockRevealIdleSeconds = Math.Clamp(dSec.GetInt32(), 3, 120);
        }

        PollIdleRevealStates();
    }

    private void ApplyFullScreenWorkAreaState()
    {
        if (_taskbarHiddenByApp && _expandWorkAreaFullScreen)
        {
            if (!_workAreaExpandedByApp)
            {
                if (!_hasOriginalWorkArea && Win32Interop.TryGetWorkArea(out var wa))
                {
                    _originalWorkArea = wa;
                    _hasOriginalWorkArea = true;
                }

                Win32Interop.SetTaskbarAutoHide(true);
                Win32Interop.SetWindowsTaskbarVisible(false);

                var bounds = Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
                Win32Interop.SetWorkArea(new Win32Interop.RECT
                {
                    Left = bounds.Left,
                    Top = bounds.Top,
                    Right = bounds.Right,
                    Bottom = bounds.Bottom
                });
                _workAreaExpandedByApp = true;

                _ = Task.Delay(250).ContinueWith(_ =>
                {
                    if (_taskbarHiddenByApp) Win32Interop.SetWindowsTaskbarVisible(false);
                    Dispatcher.BeginInvoke(RepositionDockStrip);
                });
            }
        }
        else
        {
            RestoreWorkAreaIfExpanded();
            if (_taskbarHiddenByApp)
            {
                Win32Interop.SetWindowsTaskbarVisible(false);
                _ = Task.Delay(250).ContinueWith(_ =>
                {
                    if (_taskbarHiddenByApp) Win32Interop.SetWindowsTaskbarVisible(false);
                    Dispatcher.BeginInvoke(RepositionDockStrip);
                });
            }
        }
    }

    private void RestoreWorkAreaIfExpanded()
    {
        if (_workAreaExpandedByApp)
        {
            Win32Interop.SetTaskbarAutoHide(_originalTaskbarAutoHide);
            if (_hasOriginalWorkArea)
            {
                Win32Interop.SetWorkArea(_originalWorkArea);
            }
            _workAreaExpandedByApp = false;
        }
    }

    private void RestoreTaskbarAndWorkArea()
    {
        RestoreWorkAreaIfExpanded();
        if (_taskbarHiddenByApp)
        {
            Win32Interop.SetWindowsTaskbarVisible(true);
            _taskbarHiddenByApp = false;
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        RestoreTaskbarAndWorkArea();
        _notificationService.RestoreWindowsToasts();
        _notificationService.Dispose();
        _screenRecordService.Dispose();
        _colorPickerForm?.Close();
        _settingsWindow?.Close();
        _islandOverlay?.Close();
        _dockOverlay?.Close();
        _systemControl?.Dispose();
        base.OnExit(e);
    }

    private void EmergencyShutdown()
    {
        RestoreTaskbarAndWorkArea();
        _notificationService.RestoreWindowsToasts();
        _notificationService.Dispose();
        _hitTestTimer?.Stop();
        _telemetryTimer?.Stop();
        _screenRecordService.Dispose();
        _colorPickerForm?.Close();
        if (_islandOverlay is not null && _islandOverlay.IsHandleCreated)
        {
            IntPtr handle = _islandOverlay.Handle;
            Win32Interop.UnregisterHotKey(handle, Win32Interop.HOTKEY_TOGGLE_ISLAND);
            Win32Interop.UnregisterHotKey(handle, Win32Interop.HOTKEY_DEVTOOLS_DOCK);
            Win32Interop.UnregisterHotKey(handle, Win32Interop.HOTKEY_PANIC_EXIT);
        }
        _settingsWindow?.Close();
        _islandOverlay?.Close();
        _dockOverlay?.Close();
        _trayIcon?.Dispose();
        _systemControl?.Dispose();
        Shutdown();
    }
}
