using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Numerics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Windows.UI.Composition;
using Windows.UI.Composition.Desktop;
using MacWannaBe.Host.Native;

namespace MacWannaBe.Host.Windows;

/// <summary>
/// Single-window hardware-accelerated DirectComposition overlay hosting BOTH:
///   1. Real-time GPU HostBackdropBrush + GaussianBlur pill visuals (for Frosted & Liquid Glass)
///   2. CoreWebView2CompositionController (Visual Hosting via RootVisualTarget)
/// Eliminates the second glass HWND, child-HWND clipping overhead, WS_EX_LAYERED toggling,
/// and 60Hz glass JSON IPC so Dock & Dynamic Island stay locked at 60-144fps even over MS Edge.
/// </summary>
public sealed class NativeOverlayForm : Form
{
    private const int WS_EX_NOREDIRECTIONBITMAP = 0x00200000;

    private const int WM_SETFOCUS = 0x0007;
    private const int WM_SETCURSOR = 0x0020;
    private const int WM_MOUSEACTIVATE = 0x0021;
    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_LBUTTONDOWN = 0x0201;
    private const int WM_LBUTTONUP = 0x0202;
    private const int WM_LBUTTONDBLCLK = 0x0203;
    private const int WM_RBUTTONDOWN = 0x0204;
    private const int WM_RBUTTONUP = 0x0205;
    private const int WM_RBUTTONDBLCLK = 0x0206;
    private const int WM_MBUTTONDOWN = 0x0207;
    private const int WM_MBUTTONUP = 0x0208;
    private const int WM_MBUTTONDBLCLK = 0x0209;
    private const int WM_MOUSEWHEEL = 0x020A;
    private const int WM_XBUTTONDOWN = 0x020B;
    private const int WM_XBUTTONUP = 0x020C;
    private const int WM_XBUTTONDBLCLK = 0x020D;
    private const int WM_MOUSEHWHEEL = 0x020E;
    private const int WM_MOUSELEAVE = 0x02A3;
    private const int HTCLIENT = 1;
    private const int MA_NOACTIVATE = 3;
    private const uint TME_LEAVE = 0x00000002;

    private readonly string _mode;
    private readonly bool _noActivate;
    private readonly Action<string, JsonElement?> _onCommand;
    private readonly Action<int>? _onHotkey;

    private Compositor? _compositor;
    private DesktopWindowTarget? _target;
    private ContainerVisual? _root;
    private ContainerVisual? _dockPillContainer;
    private SpriteVisual? _glassVisual;
    private CompositionRoundedRectangleGeometry? _glassGeo;
    private ShapeVisual? _dockSurfaceVisual;
    private CompositionRoundedRectangleGeometry? _dockSurfaceGeo;
    private CompositionSpriteShape? _dockSurfaceShape;
    private SpriteVisual? _menuGlassVisual;
    private CompositionRoundedRectangleGeometry? _menuGlassGeo;
    private ContainerVisual? _webVisual;

    private CoreWebView2CompositionController? _compController;
    private CoreWebView2? _coreWebView2;

    private string _glassTheme = "pitch";
    private bool _visibleInScreenshots = true;
    private bool _clickThrough;
    private bool _isReady;
    private bool _trackingMouse;
    private IntPtr _currentCursor = IntPtr.Zero;

    // Dock zero-IPC native GPU hover & slide state (physical pixels)
    private bool _dockLayoutConfigured;
    private bool _dockVisible;
    private float _dockBaseX;
    private float _dockBaseY;
    private float _dockBaseW;
    private float _dockBaseH;
    private float _dockBaseSizePx = 52f;
    private float _dockDpiScale = 1f;
    private bool _dockMagEnabled = true;
    private float _dockMagScale = 1.35f;
    private float[] _dockSlotCentersPx = [];
    private float[] _dockSlotWidthsPx = [];
    private float _currentDockScaleX = 1f;
    private float _targetDockScaleX = 1f;
    private float _dockScaleVel;
    private long _lastSpringTicks;
    private volatile bool _dockSpringActive;
    private volatile bool _springDisposed;
    private int _springFramePending;
    private ManualResetEventSlim? _springWakeEvent;
    private bool _dockMenuOpen;

    // Native Windows OLE Drag-and-Drop state for Dynamic Island (Shelf vs Pict to Text)
    private static readonly HashSet<string> ImageExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff", ".jfif", ".heic"
    };
    private bool _fileDragActive;
    private bool _dragHasImage;
    private string? _lastHoverZone;
    private string _dragFirstFileName = string.Empty;
    private int _dragFileCount;

    public bool IsFileDragActive => _fileDragActive;
    public event Action<bool>? FileDragStateChanged;
    public event Action<string, string[]>? FilesDropped;

    public NativeOverlayForm(
        string mode,
        Rectangle bounds,
        bool noActivate,
        Action<string, JsonElement?> onCommand,
        Action<int>? onHotkey = null)
    {
        _mode = mode;
        _noActivate = noActivate;
        _onCommand = onCommand;
        _onHotkey = onHotkey;

        // Guarantee transparent DirectComposition WebView2 swap-chain from first paint
        Environment.SetEnvironmentVariable("WEBVIEW2_DEFAULT_BACKGROUND_COLOR", "0");

        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        Bounds = bounds;
        BackColor = Color.Black;

        if (_mode == "island")
        {
            AllowDrop = true;
        }

        Load += OnFormLoad;
    }

    protected override bool ShowWithoutActivation => _noActivate;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            // WS_EX_LAYERED is set ONCE at creation alongside WS_EX_NOREDIRECTIONBITMAP
            // and NEVER toggled at runtime (only WS_EX_TRANSPARENT toggles for click-through).
            cp.ExStyle |= Win32Interop.WS_EX_TOOLWINDOW | Win32Interop.WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP;
            if (_noActivate)
            {
                cp.ExStyle |= Win32Interop.WS_EX_NOACTIVATE;
            }
            return cp;
        }
    }

    public void UpdateBounds(Rectangle nextBounds)
    {
        if (Bounds != nextBounds)
        {
            Bounds = nextBounds;
            SyncCompositionBounds();
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);

        Win32Interop.SetVisibleInScreenshots(Handle, _visibleInScreenshots);
        ApplyClickThroughStyle(_clickThrough);
        CompositionGlassHelper.EnableWindowHostBackdrop(Handle);
        InitializeDirectComposition();
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        SyncCompositionBounds();
    }

    private void InitializeDirectComposition()
    {
        try
        {
            _compositor = CompositionGlassHelper.GetSharedCompositor();
            _target = CompositionGlassHelper.CreateDesktopWindowTarget(_compositor, Handle, isTopmost: true);
            if (_target is null) return;

            _root = _compositor.CreateContainerVisual();
            _target.Root = _root;

            (_glassVisual, _glassGeo) = CreateGlassPillVisual(_compositor);
            (_menuGlassVisual, _menuGlassGeo) = CreateGlassPillVisual(_compositor);

            _webVisual = _compositor.CreateContainerVisual();
            _webVisual.Size = new Vector2(ClientSize.Width, ClientSize.Height);

            if (_mode == "dock")
            {
                // Unify BOTH the real-time HostBackdrop blur AND the vector Frosted/Liquid/Pitch tint +
                // glossy rim inside ONE atomic ContainerVisual so blur and rim can NEVER separate or lag!
                _dockPillContainer = _compositor.CreateContainerVisual();
                _dockPillContainer.IsVisible = false;
                _dockPillContainer.Scale = Vector3.One;

                _dockSurfaceVisual = _compositor.CreateShapeVisual();
                _dockSurfaceGeo = _compositor.CreateRoundedRectangleGeometry();
                _dockSurfaceGeo.CornerRadius = new Vector2(22f, 22f);
                _dockSurfaceShape = _compositor.CreateSpriteShape(_dockSurfaceGeo);
                _dockSurfaceVisual.Shapes.Add(_dockSurfaceShape);

                _dockPillContainer.Children.InsertAtBottom(_glassVisual);
                _dockPillContainer.Children.InsertAtTop(_dockSurfaceVisual);

                _root.Children.InsertAtBottom(_dockPillContainer);
                _root.Children.InsertAtTop(_menuGlassVisual);
                _root.Children.InsertAtTop(_webVisual);

                StartDockVSyncSpringThread();
            }
            else
            {
                // Dynamic Island strip: real-time HostBackdrop blur strictly behind WebView2 content.
                _root.Children.InsertAtBottom(_glassVisual);
                _root.Children.InsertAtTop(_menuGlassVisual);
                _root.Children.InsertAtTop(_webVisual);
            }

            ApplyThemeBrush(_glassVisual, _glassTheme);
            ApplyThemeBrush(_menuGlassVisual, _glassTheme);
            ApplyDockSurfaceTheme(_glassTheme);
        }
        catch
        {
            // Keep app running cleanly if composition fails on legacy builds
        }
    }

    private static (SpriteVisual Visual, CompositionRoundedRectangleGeometry Geo) CreateGlassPillVisual(Compositor compositor)
    {
        var visual = compositor.CreateSpriteVisual();
        visual.IsVisible = false;
        visual.Size = Vector2.Zero;
        visual.Offset = Vector3.Zero;
        visual.Scale = Vector3.One;

        var geo = compositor.CreateRoundedRectangleGeometry();
        geo.Size = Vector2.Zero;
        geo.CornerRadius = new Vector2(22f, 22f);
        visual.Clip = compositor.CreateGeometricClip(geo);

        return (visual, geo);
    }

    private void SyncCompositionBounds()
    {
        if (ClientSize.Width <= 0 || ClientSize.Height <= 0) return;
        if (_webVisual is not null)
        {
            _webVisual.Size = new Vector2(ClientSize.Width, ClientSize.Height);
        }
        if (_compController is not null)
        {
            _compController.Bounds = new Rectangle(0, 0, ClientSize.Width, ClientSize.Height);
        }
    }

    private async void OnFormLoad(object? sender, EventArgs e)
    {
        try
        {
            var env = await OverlayWindow.GetSharedEnvironmentAsync();
            _compController = await env.CreateCoreWebView2CompositionControllerAsync(Handle);
            _compController.DefaultBackgroundColor = Color.Transparent;
            _compController.BoundsMode = CoreWebView2BoundsMode.UseRawPixels;
            _compController.Bounds = new Rectangle(0, 0, ClientSize.Width, ClientSize.Height);

            if (_webVisual is not null)
            {
                _compController.RootVisualTarget = _webVisual;
            }
            _compController.IsVisible = true;
            _compController.CursorChanged += OnWebViewCursorChanged;

            _coreWebView2 = _compController.CoreWebView2;
            _coreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
            _coreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            _coreWebView2.Settings.IsStatusBarEnabled = false;
            _coreWebView2.Settings.AreDevToolsEnabled = true;

            _coreWebView2.WebMessageReceived += (_, args) =>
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
                            BeginInvoke(() => _onCommand(cmdType, payload));
                        }
                    }
                }
                catch
                {
                    // Ignore malformed messages
                }
            };

            string? resolvedIndex = OverlayWindow.ResolveUiIndexPath();
            if (resolvedIndex is not null)
            {
                _coreWebView2.SetVirtualHostNameToFolderMapping(
                    "app.macwannabe.local",
                    Path.GetDirectoryName(resolvedIndex)!,
                    CoreWebView2HostResourceAccessKind.Allow);
                _coreWebView2.Navigate($"https://app.macwannabe.local/index.html?mode={_mode}");
            }
            else
            {
                _coreWebView2.Navigate($"http://localhost:5173/?mode={_mode}");
            }

            _isReady = true;
            OverlayWindow.DisableWebViewProcessesEcoQoS(env);
        }
        catch
        {
            // Keep host alive cleanly if WebView2 runtime is busy
        }
    }

    private void OnWebViewCursorChanged(object? sender, object e)
    {
        if (_compController is null || IsDisposed) return;
        IntPtr nextCursor = _compController.Cursor;
        _currentCursor = nextCursor;
        if (nextCursor != IntPtr.Zero && !_clickThrough)
        {
            try
            {
                SetCursor(nextCursor);
            }
            catch
            {
                // Ignore cursor errors during teardown
            }
        }
    }

    protected override void WndProc(ref Message m)
    {
        switch (m.Msg)
        {
            case Win32Interop.WM_HOTKEY:
                if (_onHotkey is not null)
                {
                    _onHotkey(m.WParam.ToInt32());
                    return;
                }
                break;

            case WM_MOUSEACTIVATE:
                if (_noActivate)
                {
                    m.Result = (IntPtr)MA_NOACTIVATE;
                    return;
                }
                break;

            case WM_SETCURSOR:
                if (((int)m.LParam & 0xFFFF) == HTCLIENT && _currentCursor != IntPtr.Zero)
                {
                    SetCursor(_currentCursor);
                    m.Result = (IntPtr)1;
                    return;
                }
                break;

            case WM_SETFOCUS:
                if (!_noActivate && _compController is not null)
                {
                    try
                    {
                        _compController.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
                    }
                    catch
                    {
                        // Ignore if closing
                    }
                }
                break;

            case WM_MOUSEMOVE:
                HandleMouseMove(m.WParam, m.LParam);
                return;

            case WM_MOUSELEAVE:
                HandleMouseLeave();
                return;

            case WM_LBUTTONDOWN:
                if (!_noActivate)
                {
                    if (!Focused) Activate();
                    _compController?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
                }
                SetCapture(Handle);
                ForwardClientMouse(CoreWebView2MouseEventKind.LeftButtonDown, m.WParam, m.LParam, 0);
                return;

            case WM_LBUTTONUP:
                if (GetCapture() == Handle) ReleaseCapture();
                ForwardClientMouse(CoreWebView2MouseEventKind.LeftButtonUp, m.WParam, m.LParam, 0);
                return;

            case WM_LBUTTONDBLCLK:
                ForwardClientMouse(CoreWebView2MouseEventKind.LeftButtonDoubleClick, m.WParam, m.LParam, 0);
                return;

            case WM_RBUTTONDOWN:
                ForwardClientMouse(CoreWebView2MouseEventKind.RightButtonDown, m.WParam, m.LParam, 0);
                return;

            case WM_RBUTTONUP:
                ForwardClientMouse(CoreWebView2MouseEventKind.RightButtonUp, m.WParam, m.LParam, 0);
                return;

            case WM_RBUTTONDBLCLK:
                ForwardClientMouse(CoreWebView2MouseEventKind.RightButtonDoubleClick, m.WParam, m.LParam, 0);
                return;

            case WM_MBUTTONDOWN:
                ForwardClientMouse(CoreWebView2MouseEventKind.MiddleButtonDown, m.WParam, m.LParam, 0);
                return;

            case WM_MBUTTONUP:
                ForwardClientMouse(CoreWebView2MouseEventKind.MiddleButtonUp, m.WParam, m.LParam, 0);
                return;

            case WM_MBUTTONDBLCLK:
                ForwardClientMouse(CoreWebView2MouseEventKind.MiddleButtonDoubleClick, m.WParam, m.LParam, 0);
                return;

            case WM_XBUTTONDOWN:
                ForwardClientMouse(CoreWebView2MouseEventKind.XButtonDown, m.WParam, m.LParam, HighWord(m.WParam));
                return;

            case WM_XBUTTONUP:
                ForwardClientMouse(CoreWebView2MouseEventKind.XButtonUp, m.WParam, m.LParam, HighWord(m.WParam));
                return;

            case WM_XBUTTONDBLCLK:
                ForwardClientMouse(CoreWebView2MouseEventKind.XButtonDoubleClick, m.WParam, m.LParam, HighWord(m.WParam));
                return;

            case WM_MOUSEWHEEL:
                ForwardWheelMouse(CoreWebView2MouseEventKind.Wheel, m.WParam, m.LParam);
                return;

            case WM_MOUSEHWHEEL:
                ForwardWheelMouse(CoreWebView2MouseEventKind.HorizontalWheel, m.WParam, m.LParam);
                return;
        }

        base.WndProc(ref m);
    }

    private void HandleMouseMove(IntPtr wParam, IntPtr lParam)
    {
        if (!_trackingMouse)
        {
            _trackingMouse = true;
            var tme = new TRACKMOUSEEVENT
            {
                cbSize = (uint)Marshal.SizeOf<TRACKMOUSEEVENT>(),
                dwFlags = TME_LEAVE,
                hwndTrack = Handle,
                dwHoverTime = 0
            };
            TrackMouseEvent(ref tme);
        }

        int x = SignedLowWord(lParam);
        int y = SignedHighWord(lParam);

        ForwardMousePoint(CoreWebView2MouseEventKind.Move, ExtractVirtualKeys(wParam), 0, new Point(x, y));

        if (_mode == "dock" && _dockLayoutConfigured && _dockVisible)
        {
            UpdateDockGlassHoverScaleFromMouse(x, y);
        }
    }

    private void HandleMouseLeave()
    {
        _trackingMouse = false;
        ForwardMousePoint(CoreWebView2MouseEventKind.Leave, CoreWebView2MouseEventVirtualKeys.None, 0, Point.Empty);
        if (_mode == "dock")
        {
            AnimateDockGlassScaleX(1f, durationMs: 145);
        }
    }

    private void ForwardClientMouse(CoreWebView2MouseEventKind kind, IntPtr wParam, IntPtr lParam, uint mouseData)
    {
        var pt = new Point(SignedLowWord(lParam), SignedHighWord(lParam));
        ForwardMousePoint(kind, ExtractVirtualKeys(wParam), mouseData, pt);
    }

    private void ForwardWheelMouse(CoreWebView2MouseEventKind kind, IntPtr wParam, IntPtr lParam)
    {
        var screenPt = new Point(SignedLowWord(lParam), SignedHighWord(lParam));
        Point clientPt = PointToClient(screenPt);
        uint wheelDelta = HighWord(wParam);
        ForwardMousePoint(kind, ExtractVirtualKeys(wParam), wheelDelta, clientPt);
    }

    private void ForwardMousePoint(
        CoreWebView2MouseEventKind kind,
        CoreWebView2MouseEventVirtualKeys vKeys,
        uint mouseData,
        Point clientPt)
    {
        if (_compController is null || IsDisposed) return;
        try
        {
            _compController.SendMouseInput(kind, vKeys, mouseData, clientPt);
        }
        catch
        {
            // Ignore during shutdown
        }
    }

    private static int SignedLowWord(IntPtr v) => unchecked((short)(v.ToInt64() & 0xFFFF));
    private static int SignedHighWord(IntPtr v) => unchecked((short)((v.ToInt64() >> 16) & 0xFFFF));
    private static uint HighWord(IntPtr v) => (uint)((v.ToInt64() >> 16) & 0xFFFF);

    private static CoreWebView2MouseEventVirtualKeys ExtractVirtualKeys(IntPtr wParam)
    {
        int raw = (int)(wParam.ToInt64() & 0xFFFF);
        var keys = CoreWebView2MouseEventVirtualKeys.None;
        if ((raw & 0x0001) != 0) keys |= CoreWebView2MouseEventVirtualKeys.LeftButton;
        if ((raw & 0x0002) != 0) keys |= CoreWebView2MouseEventVirtualKeys.RightButton;
        if ((raw & 0x0004) != 0) keys |= CoreWebView2MouseEventVirtualKeys.Shift;
        if ((raw & 0x0008) != 0) keys |= CoreWebView2MouseEventVirtualKeys.Control;
        if ((raw & 0x0010) != 0) keys |= CoreWebView2MouseEventVirtualKeys.MiddleButton;
        if ((raw & 0x0020) != 0) keys |= CoreWebView2MouseEventVirtualKeys.XButton1;
        if ((raw & 0x0040) != 0) keys |= CoreWebView2MouseEventVirtualKeys.XButton2;
        return keys;
    }

    public void SetClickThrough(bool clickThrough)
    {
        if (_clickThrough == clickThrough) return;
        _clickThrough = clickThrough;
        if (IsHandleCreated)
        {
            ApplyClickThroughStyle(clickThrough);
        }
        if (clickThrough && _trackingMouse)
        {
            HandleMouseLeave();
        }
    }

    private void ApplyClickThroughStyle(bool clickThrough)
    {
        int exStyle = Win32Interop.GetWindowLong(Handle, Win32Interop.GWL_EXSTYLE);
        // Strictly toggle ONLY WS_EX_TRANSPARENT so DWM never recreates our DirectComposition surface.
        int next = clickThrough
            ? (exStyle | Win32Interop.WS_EX_TRANSPARENT)
            : (exStyle & ~Win32Interop.WS_EX_TRANSPARENT);
        if (next != exStyle)
        {
            Win32Interop.SetWindowLong(Handle, Win32Interop.GWL_EXSTYLE, next);
        }
    }

    public void SetVisibleInScreenshots(bool visible)
    {
        _visibleInScreenshots = visible;
        if (IsHandleCreated)
        {
            Win32Interop.SetVisibleInScreenshots(Handle, visible);
        }
    }

    public void SetGlassTheme(string theme)
    {
        _glassTheme = theme;
        ApplyThemeBrush(_glassVisual, theme);
        ApplyThemeBrush(_menuGlassVisual, theme);
        ApplyDockSurfaceTheme(theme);
        if (_mode == "dock" && _dockLayoutConfigured)
        {
            RefreshDockGlassBrushAndVisibility();
        }
    }

    private void ApplyDockSurfaceTheme(string theme)
    {
        if (_compositor is null || _dockSurfaceShape is null) return;

        float strokeW = MathF.Max(1f, 1.5f * _dockDpiScale);
        if (theme == "liquid")
        {
            var fill = _compositor.CreateLinearGradientBrush();
            fill.MappingMode = CompositionMappingMode.Relative;
            fill.StartPoint = new Vector2(0.5f, 0f);
            fill.EndPoint = new Vector2(0.5f, 1f);
            fill.ColorStops.Add(_compositor.CreateColorGradientStop(0.00f, global::Windows.UI.Color.FromArgb(74, 255, 255, 255)));
            fill.ColorStops.Add(_compositor.CreateColorGradientStop(0.32f, global::Windows.UI.Color.FromArgb(16, 255, 255, 255)));
            fill.ColorStops.Add(_compositor.CreateColorGradientStop(0.72f, global::Windows.UI.Color.FromArgb(36, 16, 20, 30)));
            fill.ColorStops.Add(_compositor.CreateColorGradientStop(1.00f, global::Windows.UI.Color.FromArgb(54, 255, 255, 255)));
            _dockSurfaceShape.FillBrush = fill;

            var rim = _compositor.CreateLinearGradientBrush();
            rim.MappingMode = CompositionMappingMode.Relative;
            rim.StartPoint = new Vector2(0.5f, 0f);
            rim.EndPoint = new Vector2(0.5f, 1f);
            rim.ColorStops.Add(_compositor.CreateColorGradientStop(0.00f, global::Windows.UI.Color.FromArgb(215, 255, 255, 255)));
            rim.ColorStops.Add(_compositor.CreateColorGradientStop(0.50f, global::Windows.UI.Color.FromArgb(120, 255, 255, 255)));
            rim.ColorStops.Add(_compositor.CreateColorGradientStop(1.00f, global::Windows.UI.Color.FromArgb(175, 255, 255, 255)));
            _dockSurfaceShape.StrokeBrush = rim;
            _dockSurfaceShape.StrokeThickness = strokeW;
        }
        else if (theme == "pitch")
        {
            _dockSurfaceShape.FillBrush = _compositor.CreateColorBrush(global::Windows.UI.Color.FromArgb(255, 0, 0, 0));
            _dockSurfaceShape.StrokeBrush = _compositor.CreateColorBrush(global::Windows.UI.Color.FromArgb(42, 255, 255, 255));
            _dockSurfaceShape.StrokeThickness = MathF.Max(1f, 1f * _dockDpiScale);
        }
        else
        {
            // Frosted Glass: smooth translucent dark tint over real-time 20px GPU HostBackdrop blur
            _dockSurfaceShape.FillBrush = _compositor.CreateColorBrush(global::Windows.UI.Color.FromArgb(124, 20, 22, 30));
            _dockSurfaceShape.StrokeBrush = _compositor.CreateColorBrush(global::Windows.UI.Color.FromArgb(26, 255, 255, 255));
            _dockSurfaceShape.StrokeThickness = MathF.Max(1f, 1f * _dockDpiScale);
        }
    }

    private static void ApplyThemeBrush(SpriteVisual? visual, string theme)
    {
        if (visual is null) return;
        var brush = CompositionGlassHelper.GetBrushForTheme(theme);
        if (brush is not null)
        {
            visual.Brush = brush;
        }
        else
        {
            visual.IsVisible = false;
        }
    }

    public void UpdateMainGlass(bool visible, float xPx, float yPx, float wPx, float hPx, float radiusPx, float opacity = 1f)
    {
        UpdatePillVisual(_glassVisual, _glassGeo, visible, xPx, yPx, wPx, hPx, radiusPx, opacity);
    }

    public void UpdateMenuGlass(bool visible, float xPx, float yPx, float wPx, float hPx, float radiusPx, float opacity = 1f)
    {
        _dockMenuOpen = visible;
        if (visible)
        {
            AnimateDockGlassScaleX(1f, durationMs: 120);
        }
        UpdatePillVisual(_menuGlassVisual, _menuGlassGeo, visible, xPx, yPx, wPx, hPx, radiusPx, opacity);
    }

    public void HideGlass()
    {
        if (_dockPillContainer is not null) _dockPillContainer.IsVisible = false;
        if (_glassVisual is not null) _glassVisual.IsVisible = false;
        if (_menuGlassVisual is not null) _menuGlassVisual.IsVisible = false;
    }

    /// <summary>
    /// Configures the unified Dock pill (HostBackdrop blur + vector Frosted/Liquid/Pitch surface)
    /// ONCE whenever icon count/size/settings change. Both blur and rim share ONE ContainerVisual,
    /// so hover stretch and Auto-Hide slide stay 100% locked together on DWM's GPU thread.
    /// </summary>
    public void ConfigureDockGlassLayout(
        bool visible,
        float xPx,
        float yPx,
        float wPx,
        float hPx,
        float radiusPx,
        float baseSizePx,
        float dpiScale,
        bool magEnabled,
        float magScale,
        float[] slotCentersPx,
        float[] slotWidthsPx)
    {
        if (_dockPillContainer is null || _glassVisual is null || _glassGeo is null || _dockSurfaceVisual is null || _dockSurfaceGeo is null)
        {
            return;
        }

        float w = MathF.Max(8f, wPx);
        float h = MathF.Max(8f, hPx);
        float r = MathF.Min(MathF.Max(0f, radiusPx), MathF.Min(w, h) * 0.5f);

        bool wasConfigured = _dockLayoutConfigured;
        bool prevVisible = _dockVisible;

        _dockLayoutConfigured = true;
        _dockVisible = visible;
        _dockBaseX = xPx;
        _dockBaseY = yPx;
        _dockBaseW = w;
        _dockBaseH = h;
        _dockBaseSizePx = MathF.Max(24f, baseSizePx);
        _dockDpiScale = MathF.Max(0.75f, dpiScale);
        _dockMagEnabled = magEnabled;
        _dockMagScale = Math.Clamp(magScale, 1f, 2f);
        _dockSlotCentersPx = slotCentersPx;
        _dockSlotWidthsPx = slotWidthsPx;

        // Parent container owns position, opacity, and centered horizontal scaleX for BOTH blur & rim
        _dockPillContainer.Size = new Vector2(w, h);
        _dockPillContainer.CenterPoint = new Vector3(w * 0.5f, h * 0.5f, 0f);

        // Child 1: real-time GPU HostBackdrop blur inset by 0.75px so blur never bleeds outside the crisp rim
        float blurInset = _glassTheme == "liquid" ? 0.75f * _dockDpiScale : 0.5f;
        float bw = MathF.Max(2f, w - blurInset * 2f);
        float bh = MathF.Max(2f, h - blurInset * 2f);
        float br = MathF.Min(MathF.Max(0f, r - blurInset), MathF.Min(bw, bh) * 0.5f);
        _glassVisual.Offset = new Vector3(blurInset, blurInset, 0f);
        _glassVisual.Size = new Vector2(bw, bh);
        _glassVisual.Scale = Vector3.One;
        _glassVisual.Opacity = 1f;
        _glassGeo.Size = new Vector2(bw, bh);
        _glassGeo.CornerRadius = new Vector2(br, br);

        // Child 2: vector tint + Liquid/Frosted/Pitch glossy border inset by half stroke width so stroke isn't clipped
        float halfStroke = (_glassTheme == "liquid" ? 0.8f : 0.5f) * _dockDpiScale;
        float sw = MathF.Max(2f, w - halfStroke * 2f);
        float sh = MathF.Max(2f, h - halfStroke * 2f);
        float sr = MathF.Min(MathF.Max(0f, r - halfStroke), MathF.Min(sw, sh) * 0.5f);
        _dockSurfaceVisual.Offset = Vector3.Zero;
        _dockSurfaceVisual.Size = new Vector2(w, h);
        _dockSurfaceGeo.Offset = new Vector2(halfStroke, halfStroke);
        _dockSurfaceGeo.Size = new Vector2(sw, sh);
        _dockSurfaceGeo.CornerRadius = new Vector2(sr, sr);
        ApplyDockSurfaceTheme(_glassTheme);

        if (!wasConfigured)
        {
            float startY = visible ? _dockBaseY : _dockBaseY + 96f * _dockDpiScale;
            _dockPillContainer.Offset = new Vector3(_dockBaseX, startY, 0f);
            _dockPillContainer.Opacity = visible ? 1f : 0f;
            _dockPillContainer.Scale = Vector3.One;
            _currentDockScaleX = 1f;
            _targetDockScaleX = 1f;
            _dockScaleVel = 0f;
            RefreshDockGlassBrushAndVisibility();
        }
        else if (prevVisible != visible)
        {
            AnimateDockGlassVisibility(visible);
        }
        else
        {
            float targetY = visible ? _dockBaseY : _dockBaseY + 96f * _dockDpiScale;
            _dockPillContainer.Offset = new Vector3(_dockBaseX, targetY, 0f);
            RefreshDockGlassBrushAndVisibility();
        }
    }

    public void SetDockGlassVisibility(bool visible)
    {
        if (!_dockLayoutConfigured) return;
        if (_dockVisible == visible)
        {
            RefreshDockGlassBrushAndVisibility();
            return;
        }
        _dockVisible = visible;
        AnimateDockGlassVisibility(visible);
    }

    public void ResetDockGlassHover()
    {
        if (_mode == "dock")
        {
            AnimateDockGlassScaleX(1f, durationMs: 135);
        }
    }

    private void RefreshDockGlassBrushAndVisibility()
    {
        if (_dockPillContainer is null || _glassVisual is null) return;
        if (_dockBaseW < 8f || _dockBaseH < 8f)
        {
            _dockPillContainer.IsVisible = false;
            return;
        }

        var brush = CompositionGlassHelper.GetBrushForTheme(_glassTheme);
        if (brush is not null)
        {
            if (!ReferenceEquals(_glassVisual.Brush, brush))
            {
                _glassVisual.Brush = brush;
            }
            _glassVisual.IsVisible = true;
        }
        else
        {
            // Pitch Black uses opaque vector fill without HostBackdrop blur
            _glassVisual.IsVisible = false;
        }

        _dockPillContainer.IsVisible = _dockVisible || _dockPillContainer.Opacity > 0.02f;
    }

    private void AnimateDockGlassVisibility(bool visible)
    {
        if (_dockPillContainer is null || _glassVisual is null || _compositor is null) return;
        RefreshDockGlassBrushAndVisibility();
        _dockPillContainer.IsVisible = true;

        float hiddenY = _dockBaseY + 96f * _dockDpiScale;
        var ease = _compositor.CreateCubicBezierEasingFunction(new Vector2(0.22f, 1f), new Vector2(0.36f, 1f));
        var duration = TimeSpan.FromMilliseconds(visible ? 220 : 185);

        var offsetAnim = _compositor.CreateVector3KeyFrameAnimation();
        offsetAnim.InsertKeyFrame(1f, new Vector3(_dockBaseX, visible ? _dockBaseY : hiddenY, 0f), ease);
        offsetAnim.Duration = duration;
        _dockPillContainer.StartAnimation("Offset", offsetAnim);

        var opacityAnim = _compositor.CreateScalarKeyFrameAnimation();
        opacityAnim.InsertKeyFrame(1f, visible ? 1f : 0f, ease);
        opacityAnim.Duration = duration;
        _dockPillContainer.StartAnimation("Opacity", opacityAnim);

        if (!visible)
        {
            AnimateDockGlassScaleX(1f, durationMs: 130);
        }
    }

    private void UpdateDockGlassHoverScaleFromMouse(int xPx, int yPx)
    {
        if (_dockMenuOpen || !_dockMagEnabled || _dockMagScale <= 1.001f || _dockSlotCentersPx.Length == 0)
        {
            return;
        }

        // Match <nav> bounds closely (allowing upward hover onto already-magnified icon tops)
        float activeScale = MathF.Max(_currentDockScaleX, _targetDockScaleX);
        float halfLiveW = (_dockBaseW * activeScale) * 0.5f + 6f * _dockDpiScale;
        float midX = _dockBaseX + _dockBaseW * 0.5f;
        float topExtra = activeScale > 1.01f
            ? _dockBaseSizePx * (_dockMagScale - 1f) + 6f * _dockDpiScale
            : 4f * _dockDpiScale;
        bool insideNav =
            xPx >= midX - halfLiveW &&
            xPx <= midX + halfLiveW &&
            yPx >= _dockBaseY - topExtra &&
            yPx <= _dockBaseY + _dockBaseH + 4f * _dockDpiScale;

        if (!insideNav)
        {
            AnimateDockGlassScaleX(1f, durationMs: 135);
            return;
        }

        float radius = MathF.Max(155f * _dockDpiScale, _dockBaseSizePx * _dockMagScale * 1.55f);
        float totalExtra = 0f;
        for (int i = 0; i < _dockSlotCentersPx.Length; i++)
        {
            float dist = MathF.Abs(xPx - _dockSlotCentersPx[i]);
            if (dist < radius)
            {
                float bell = 0.5f * (1f + MathF.Cos(MathF.PI * dist / radius));
                float targetS = 1f + (_dockMagScale - 1f) * bell;
                float slotW = i < _dockSlotWidthsPx.Length ? _dockSlotWidthsPx[i] : _dockBaseSizePx;
                totalExtra += slotW * (targetS - 1f) * 1.04f;
            }
        }

        float targetScaleX = MathF.Max(1f, (_dockBaseW + totalExtra) / MathF.Max(1f, _dockBaseW));
        AnimateDockGlassScaleX(targetScaleX, durationMs: 75);
    }

    private void AnimateDockGlassScaleX(float targetScaleX, int durationMs)
    {
        _ = durationMs;
        if (_dockPillContainer is null) return;
        _targetDockScaleX = MathF.Max(1f, targetScaleX);

        if (!_dockPillContainer.IsVisible)
        {
            _currentDockScaleX = _targetDockScaleX;
            _dockScaleVel = 0f;
            _dockPillContainer.Scale = new Vector3(_currentDockScaleX, 1f, 1f);
            return;
        }

        if (!_dockSpringActive &&
            (MathF.Abs(_targetDockScaleX - _currentDockScaleX) > 0.0004f || MathF.Abs(_dockScaleVel) > 0.001f))
        {
            _lastSpringTicks = Stopwatch.GetTimestamp();
            _dockSpringActive = true;
            _springWakeEvent?.Set();
        }
    }

    /// <summary>
    /// Dedicated DwmFlush() VSync pacemaker that sleeps at 0% CPU whenever settled and drives
    /// continuous spring velocity (stiffness=360, damping=29 — identical to MacDock icon physics)
    /// without ever restarting a keyframe animation from 0 velocity on WM_MOUSEMOVE.
    /// </summary>
    private void StartDockVSyncSpringThread()
    {
        if (_springWakeEvent is not null) return;
        _springWakeEvent = new ManualResetEventSlim(false);
        var thread = new Thread(() =>
        {
            while (!_springDisposed)
            {
                try
                {
                    _springWakeEvent.Wait();
                }
                catch (ObjectDisposedException)
                {
                    break;
                }
                if (_springDisposed) break;

                while (_dockSpringActive && !_springDisposed)
                {
                    if (DwmFlush() != 0)
                    {
                        Thread.Sleep(16);
                    }
                    if (!_dockSpringActive || _springDisposed || IsDisposed || !IsHandleCreated) break;

                    if (Interlocked.Exchange(ref _springFramePending, 1) == 0)
                    {
                        try
                        {
                            BeginInvoke(StepDockScaleSpring);
                        }
                        catch
                        {
                            Interlocked.Exchange(ref _springFramePending, 0);
                            break;
                        }
                    }
                }
            }
        })
        {
            IsBackground = true,
            Name = "MacWannaBe.DockVSyncSpring"
        };
        thread.Start();
    }

    private void StepDockScaleSpring()
    {
        Interlocked.Exchange(ref _springFramePending, 0);
        if (_dockPillContainer is null || IsDisposed) return;

        long now = Stopwatch.GetTimestamp();
        float dt = (float)(now - _lastSpringTicks) / Stopwatch.Frequency;
        _lastSpringTicks = now;
        dt = Math.Clamp(dt, 0.002f, 0.032f);

        float acc = (_targetDockScaleX - _currentDockScaleX) * 360f - _dockScaleVel * 29f;
        _dockScaleVel += acc * dt;
        _currentDockScaleX += _dockScaleVel * dt;

        if (MathF.Abs(_targetDockScaleX - _currentDockScaleX) < 0.0003f && MathF.Abs(_dockScaleVel) < 0.0012f)
        {
            _currentDockScaleX = _targetDockScaleX;
            _dockScaleVel = 0f;
            _dockSpringActive = false;
            _springWakeEvent?.Reset();
        }

        _dockPillContainer.Scale = new Vector3(MathF.Max(1f, _currentDockScaleX), 1f, 1f);
    }

    private void UpdatePillVisual(
        SpriteVisual? visual,
        CompositionRoundedRectangleGeometry? geo,
        bool visible,
        float xPx,
        float yPx,
        float wPx,
        float hPx,
        float radiusPx,
        float opacity)
    {
        if (visual is null || geo is null) return;

        var targetBrush = CompositionGlassHelper.GetBrushForTheme(_glassTheme);
        if (targetBrush is null || !visible || wPx < 8f || hPx < 8f || opacity <= 0.02f)
        {
            visual.IsVisible = false;
            return;
        }

        if (!ReferenceEquals(visual.Brush, targetBrush))
        {
            visual.Brush = targetBrush;
        }

        float inset = _glassTheme == "liquid" ? 1.0f : 0.5f;
        float w = MathF.Max(2f, wPx - inset * 2f);
        float h = MathF.Max(2f, hPx - inset * 2f);
        float r = MathF.Min(MathF.Max(0f, radiusPx - inset), MathF.Min(w, h) * 0.5f);

        visual.Offset = new Vector3(xPx + inset, yPx + inset, 0f);
        visual.Size = new Vector2(w, h);
        visual.CenterPoint = new Vector3(w * 0.5f, h * 0.5f, 0f);
        visual.Scale = Vector3.One;
        visual.Opacity = Math.Clamp(opacity, 0f, 1f);
        geo.Size = new Vector2(w, h);
        geo.CornerRadius = new Vector2(r, r);
        visual.IsVisible = true;
    }

    private static bool IsImageFile(string path)
    {
        try
        {
            string ext = Path.GetExtension(path);
            return !string.IsNullOrEmpty(ext) && ImageExtensions.Contains(ext);
        }
        catch
        {
            return false;
        }
    }

    private string ComputeDropZone(int screenX, bool hasImage)
    {
        if (!hasImage) return "shelf";
        Point clientPt = PointToClient(new Point(screenX, Top));
        return clientPt.X >= ClientSize.Width / 2 ? "ocr" : "shelf";
    }

    protected override void OnDragEnter(DragEventArgs drgevent)
    {
        base.OnDragEnter(drgevent);
        if (_mode != "island") return;

        if (drgevent.Data?.GetDataPresent(DataFormats.FileDrop) == true &&
            drgevent.Data.GetData(DataFormats.FileDrop) is string[] paths &&
            paths.Length > 0)
        {
            _dragHasImage = paths.Any(IsImageFile);
            _dragFirstFileName = Path.GetFileName(paths[0]);
            _dragFileCount = paths.Length;
            _fileDragActive = true;
            _lastHoverZone = ComputeDropZone(drgevent.X, _dragHasImage);

            drgevent.Effect = DragDropEffects.Copy;
            FileDragStateChanged?.Invoke(true);
            SendMessage("island:fileDrag", new
            {
                active = true,
                isImage = _dragHasImage,
                hoverZone = _lastHoverZone,
                fileName = _dragFirstFileName,
                fileCount = _dragFileCount
            });
        }
        else
        {
            drgevent.Effect = DragDropEffects.None;
        }
    }

    protected override void OnDragOver(DragEventArgs drgevent)
    {
        base.OnDragOver(drgevent);
        if (_mode != "island" || !_fileDragActive) return;

        drgevent.Effect = DragDropEffects.Copy;
        string nextZone = ComputeDropZone(drgevent.X, _dragHasImage);
        if (!string.Equals(nextZone, _lastHoverZone, StringComparison.Ordinal))
        {
            _lastHoverZone = nextZone;
            SendMessage("island:fileDrag", new
            {
                active = true,
                isImage = _dragHasImage,
                hoverZone = nextZone,
                fileName = _dragFirstFileName,
                fileCount = _dragFileCount
            });
        }
    }

    protected override void OnDragLeave(EventArgs e)
    {
        base.OnDragLeave(e);
        if (_mode != "island" || !_fileDragActive) return;
        CancelStaleFileDrag();
    }

    protected override void OnDragDrop(DragEventArgs drgevent)
    {
        base.OnDragDrop(drgevent);
        if (_mode != "island") return;

        bool wasActive = _fileDragActive;
        _fileDragActive = false;
        _lastHoverZone = null;
        if (wasActive)
        {
            FileDragStateChanged?.Invoke(false);
        }

        if (drgevent.Data?.GetDataPresent(DataFormats.FileDrop) == true &&
            drgevent.Data.GetData(DataFormats.FileDrop) is string[] paths &&
            paths.Length > 0)
        {
            bool hasImage = paths.Any(IsImageFile);
            string target = ComputeDropZone(drgevent.X, hasImage);
            FilesDropped?.Invoke(target, paths);
        }
        else
        {
            SendMessage("island:fileDrag", new { active = false });
        }
    }

    public void CancelStaleFileDrag()
    {
        if (!_fileDragActive) return;
        _fileDragActive = false;
        _lastHoverZone = null;
        FileDragStateChanged?.Invoke(false);
        SendMessage("island:fileDrag", new { active = false });
    }

    public void OpenDevTools()
    {
        if (!_isReady || _coreWebView2 is null || IsDisposed) return;
        try
        {
            _coreWebView2.OpenDevToolsWindow();
        }
        catch
        {
            // Ignore if unavailable
        }
    }

    public void SendMessage(string type, object? payload = null)
    {
        if (!_isReady || _coreWebView2 is null || IsDisposed) return;
        try
        {
            string json = JsonSerializer.Serialize(new { type, payload });
            _coreWebView2.PostWebMessageAsJson(json);
        }
        catch
        {
            // Window may be closing
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _springDisposed = true;
            _dockSpringActive = false;
            _springWakeEvent?.Set();
            _springWakeEvent?.Dispose();
            _springWakeEvent = null;

            try
            {
                if (_compController is not null)
                {
                    _compController.CursorChanged -= OnWebViewCursorChanged;
                    _compController.RootVisualTarget = null;
                    _compController.Close();
                    _compController = null;
                }
            }
            catch
            {
                // Ignore teardown errors
            }

            _dockSurfaceShape?.Dispose();
            _dockSurfaceGeo?.Dispose();
            _dockSurfaceVisual?.Dispose();
            _dockPillContainer?.Dispose();
            _glassVisual?.Dispose();
            _glassGeo?.Dispose();
            _menuGlassVisual?.Dispose();
            _menuGlassGeo?.Dispose();
            _webVisual?.Dispose();
            _root?.Dispose();
            _target?.Dispose();
        }
        base.Dispose(disposing);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct TRACKMOUSEEVENT
    {
        public uint cbSize;
        public uint dwFlags;
        public IntPtr hwndTrack;
        public uint dwHoverTime;
    }

    [DllImport("user32.dll")]
    private static extern bool TrackMouseEvent(ref TRACKMOUSEEVENT lpEventTrack);

    [DllImport("user32.dll")]
    private static extern IntPtr SetCursor(IntPtr hCursor);

    [DllImport("user32.dll")]
    private static extern IntPtr SetCapture(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern IntPtr GetCapture();

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("dwmapi.dll")]
    private static extern int DwmFlush();
}
