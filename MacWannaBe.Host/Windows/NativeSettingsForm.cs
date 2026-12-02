using System.Drawing;
using System.IO;
using System.Numerics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Windows.UI.Composition;
using Windows.UI.Composition.Desktop;
using MacWannaBe.Host.Native;

namespace MacWannaBe.Host.Windows;

/// <summary>
/// Standalone Settings window hosted with CoreWebView2CompositionController so it shares the exact
/// same CoreWebView2Environment (and localStorage settings) as NativeOverlayForm without hitting
/// WebView2's 0x8007139F restriction against mixing legacy HWND controllers with composition controllers.
/// </summary>
public sealed class NativeSettingsForm : Form
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

    private readonly CompositionWebViewHost _host;

    public NativeSettingsForm(Action<string, JsonElement?> onCommand)
    {
        Text = "MacWannaBe Settings";
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.Sizable;
        Size = new Size(820, 580);
        MinimumSize = new Size(680, 460);
        BackColor = Color.FromArgb(14, 14, 18);
        ShowInTaskbar = true;

        _host = new CompositionWebViewHost(onCommand)
        {
            Dock = DockStyle.Fill,
            BackColor = Color.FromArgb(14, 14, 18)
        };
        Controls.Add(_host);

        Activated += (_, _) => _host.FocusWebView();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            int dark = 1;
            DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
        }
        catch
        {
            // Ignore on older Windows 10 builds
        }
    }

    public void SendMessage(string type, object? payload = null) => _host.SendMessage(type, payload);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private sealed class CompositionWebViewHost : Control
    {
        private const int WM_SETFOCUS = 0x0007;
        private const int WM_SETCURSOR = 0x0020;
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
        private const uint TME_LEAVE = 0x00000002;

        private readonly Action<string, JsonElement?> _onCommand;
        private DesktopWindowTarget? _target;
        private ContainerVisual? _root;
        private CoreWebView2CompositionController? _compController;
        private CoreWebView2? _coreWebView2;
        private bool _isReady;
        private bool _trackingMouse;
        private IntPtr _currentCursor = IntPtr.Zero;

        public CompositionWebViewHost(Action<string, JsonElement?> onCommand)
        {
            _onCommand = onCommand;
            SetStyle(ControlStyles.Opaque | ControlStyles.Selectable, true);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            _ = InitializeAsync();
        }

        private async Task InitializeAsync()
        {
            try
            {
                var compositor = CompositionGlassHelper.GetSharedCompositor();
                _target = CompositionGlassHelper.CreateDesktopWindowTarget(compositor, Handle, isTopmost: false);
                if (_target is null) return;

                _root = compositor.CreateContainerVisual();
                _root.Size = new Vector2(ClientSize.Width, ClientSize.Height);
                _target.Root = _root;

                var env = await OverlayWindow.GetSharedEnvironmentAsync();
                if (IsDisposed || !IsHandleCreated) return;

                _compController = await env.CreateCoreWebView2CompositionControllerAsync(Handle);
                _compController.DefaultBackgroundColor = Color.FromArgb(255, 14, 14, 18);
                _compController.BoundsMode = CoreWebView2BoundsMode.UseRawPixels;
                _compController.Bounds = new Rectangle(0, 0, ClientSize.Width, ClientSize.Height);
                _compController.RootVisualTarget = _root;
                _compController.IsVisible = true;
                _compController.CursorChanged += OnCursorChanged;

                _coreWebView2 = _compController.CoreWebView2;
                _coreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
                _coreWebView2.Settings.AreDefaultContextMenusEnabled = false;
                _coreWebView2.Settings.IsStatusBarEnabled = false;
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
                    _coreWebView2.Navigate("https://app.macwannabe.local/index.html?mode=settings");
                }
                else
                {
                    _coreWebView2.Navigate("http://localhost:5173/?mode=settings");
                }

                _isReady = true;
                FocusWebView();
                OverlayWindow.DisableWebViewProcessesEcoQoS(env);
            }
            catch
            {
                // Keep app alive cleanly if WebView2 runtime is busy
            }
        }

        private void OnCursorChanged(object? sender, object e)
        {
            if (_compController is null || IsDisposed) return;
            _currentCursor = _compController.Cursor;
            if (_currentCursor != IntPtr.Zero)
            {
                try { SetCursor(_currentCursor); } catch { }
            }
        }

        public void FocusWebView()
        {
            if (_compController is null || IsDisposed) return;
            try
            {
                _compController.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
            }
            catch
            {
                // Ignore if closing
            }
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (ClientSize.Width <= 0 || ClientSize.Height <= 0) return;
            if (_root is not null)
            {
                _root.Size = new Vector2(ClientSize.Width, ClientSize.Height);
            }
            if (_compController is not null)
            {
                _compController.Bounds = new Rectangle(0, 0, ClientSize.Width, ClientSize.Height);
            }
        }

        protected override void WndProc(ref Message m)
        {
            switch (m.Msg)
            {
                case WM_SETCURSOR:
                    if (((int)m.LParam & 0xFFFF) == HTCLIENT && _currentCursor != IntPtr.Zero)
                    {
                        SetCursor(_currentCursor);
                        m.Result = (IntPtr)1;
                        return;
                    }
                    break;

                case WM_SETFOCUS:
                    FocusWebView();
                    break;

                case WM_MOUSEMOVE:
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
                    ForwardClientMouse(CoreWebView2MouseEventKind.Move, m.WParam, m.LParam, 0);
                    return;

                case WM_MOUSELEAVE:
                    _trackingMouse = false;
                    ForwardMousePoint(CoreWebView2MouseEventKind.Leave, CoreWebView2MouseEventVirtualKeys.None, 0, Point.Empty);
                    return;

                case WM_LBUTTONDOWN:
                    Focus();
                    FocusWebView();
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

        private void ForwardClientMouse(CoreWebView2MouseEventKind kind, IntPtr wParam, IntPtr lParam, uint mouseData)
        {
            var pt = new Point(SignedLowWord(lParam), SignedHighWord(lParam));
            ForwardMousePoint(kind, ExtractVirtualKeys(wParam), mouseData, pt);
        }

        private void ForwardWheelMouse(CoreWebView2MouseEventKind kind, IntPtr wParam, IntPtr lParam)
        {
            var screenPt = new Point(SignedLowWord(lParam), SignedHighWord(lParam));
            Point clientPt = PointToClient(screenPt);
            ForwardMousePoint(kind, ExtractVirtualKeys(wParam), HighWord(wParam), clientPt);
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
                try
                {
                    if (_compController is not null)
                    {
                        _compController.CursorChanged -= OnCursorChanged;
                        _compController.RootVisualTarget = null;
                        _compController.Close();
                        _compController = null;
                    }
                }
                catch
                {
                    // Ignore teardown errors
                }

                _root?.Dispose();
                _target?.Dispose();
            }
            base.Dispose(disposing);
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
    }
}
