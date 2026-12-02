using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
using MacWannaBe.Host.Native;
using Microsoft.Win32;

namespace MacWannaBe.Host.Services;

public sealed class DesktopBackdropService : IDisposable
{
    private const int CanvasWidth = 384;

    private readonly object _sync = new();
    private string _lastWallpaperSignature = string.Empty;
    private Bitmap? _cachedWallpaperBase;
    private int _canvasHeight = 216;
    private string _lastSceneSignature = string.Empty;
    private DateTime _lastCaptureUtc = DateTime.MinValue;
    private string? _cachedFrostedUrl;
    private string? _cachedLiquidUrl;
    private string _lastTopTone = "dark";

    public (bool Changed, string? FrostedUrl, string? LiquidUrl, string TopTone) CaptureLiveBackdrops(
        int ownPid,
        bool needFrosted,
        bool needLiquid,
        bool force = false)
    {
        if (!needFrosted && !needLiquid)
        {
            return (false, null, null, _lastTopTone);
        }

        lock (_sync)
        {
            try
            {
                var bounds = Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
                double screenAspect = bounds.Height > 0 ? (double)bounds.Width / bounds.Height : 16.0 / 9.0;
                _canvasHeight = Math.Max(96, (int)Math.Round(CanvasWidth / screenAspect));

                bool wallpaperChanged = EnsureWallpaperBase(bounds, screenAspect);

                // Collect visible top-level windows overlapping Dynamic Island (top) or Dock (bottom)
                var windows = CollectOverlappingWindows(ownPid, bounds);

                // Build a lightweight scene signature to skip redundant captures when nothing moved
                var sigBuilder = new StringBuilder(_lastWallpaperSignature);
                sigBuilder.Append('|').Append(Win32Interop.GetForegroundWindow().ToInt64());
                foreach (var w in windows)
                {
                    sigBuilder.Append('|')
                        .Append(w.Hwnd.ToInt64())
                        .Append(':')
                        .Append(w.Rect.Left).Append(',')
                        .Append(w.Rect.Top).Append(',')
                        .Append(w.Rect.Right).Append(',')
                        .Append(w.Rect.Bottom);
                }
                string sceneSig = sigBuilder.ToString();

                bool timerExpired = (DateTime.UtcNow - _lastCaptureUtc).TotalMilliseconds >= 1800;
                bool missingNeeded = (needFrosted && _cachedFrostedUrl is null) || (needLiquid && _cachedLiquidUrl is null);
                if (!force && !wallpaperChanged && !missingNeeded && sceneSig == _lastSceneSignature && !timerExpired)
                {
                    return (false, _cachedFrostedUrl, _cachedLiquidUrl, _lastTopTone);
                }

                // Start from cached wallpaper base (or deep dark neutral if wallpaper unavailable)
                using var composite = new Bitmap(CanvasWidth, _canvasHeight, PixelFormat.Format32bppArgb);
                using (var g = Graphics.FromImage(composite))
                {
                    g.CompositingMode = CompositingMode.SourceOver;
                    g.CompositingQuality = CompositingQuality.HighSpeed;
                    g.InterpolationMode = InterpolationMode.Bilinear;
                    g.PixelOffsetMode = PixelOffsetMode.Half;

                    if (_cachedWallpaperBase is not null &&
                        _cachedWallpaperBase.Width == CanvasWidth &&
                        _cachedWallpaperBase.Height == _canvasHeight)
                    {
                        g.DrawImage(_cachedWallpaperBase, 0, 0, CanvasWidth, _canvasHeight);
                    }
                    else
                    {
                        g.Clear(Color.FromArgb(255, 16, 18, 26));
                    }

                    // Draw overlapping windows in bottom-to-top Z-order so Frosted & Liquid Glass
                    // reflect the REAL open apps behind them instead of only the static wallpaper
                    float scaleX = (float)CanvasWidth / Math.Max(1, bounds.Width);
                    float scaleY = (float)_canvasHeight / Math.Max(1, bounds.Height);

                    for (int i = windows.Count - 1; i >= 0; i--)
                    {
                        var (hwnd, r) = windows[i];
                        int winW = r.Right - r.Left;
                        int winH = r.Bottom - r.Top;
                        if (winW < 60 || winH < 60 || winW > 4096 || winH > 2400) continue;

                        try
                        {
                            using var winBmp = new Bitmap(winW, winH, PixelFormat.Format32bppArgb);
                            bool captured;
                            using (var wg = Graphics.FromImage(winBmp))
                            {
                                IntPtr hdc = wg.GetHdc();
                                try
                                {
                                    captured = Win32Interop.PrintWindow(hwnd, hdc, Win32Interop.PW_RENDERFULLCONTENT);
                                }
                                finally
                                {
                                    wg.ReleaseHdc(hdc);
                                }
                            }

                            if (captured)
                            {
                                float dx = (r.Left - bounds.Left) * scaleX;
                                float dy = (r.Top - bounds.Top) * scaleY;
                                float dw = winW * scaleX;
                                float dh = winH * scaleY;
                                g.DrawImage(winBmp, dx, dy, dw, dh);
                            }
                        }
                        catch
                        {
                            // Skip protected/transient windows cleanly
                        }
                    }
                }

                // Measure real brightness behind Dynamic Island for Auto Adaptive Ink
                _lastTopTone = SampleTopCenterTone(composite);

                string? liquidUrl = _cachedLiquidUrl;
                if (needLiquid)
                {
                    using var liqBmp = (Bitmap)composite.Clone();
                    ApplyFastSeparableBlur(liqBmp, radius: 2, passes: 2);
                    liquidUrl = EncodeJpegDataUrl(liqBmp, 76L);
                }

                string? frostedUrl = _cachedFrostedUrl;
                if (needFrosted)
                {
                    using var frostBmp = (Bitmap)composite.Clone();
                    ApplyFastSeparableBlur(frostBmp, radius: 10, passes: 3);
                    frostedUrl = EncodeJpegDataUrl(frostBmp, 74L);
                }

                bool payloadChanged =
                    !string.Equals(liquidUrl, _cachedLiquidUrl, StringComparison.Ordinal) ||
                    !string.Equals(frostedUrl, _cachedFrostedUrl, StringComparison.Ordinal);

                _lastSceneSignature = sceneSig;
                _lastCaptureUtc = DateTime.UtcNow;
                _cachedLiquidUrl = liquidUrl;
                _cachedFrostedUrl = frostedUrl;

                return (payloadChanged || force, frostedUrl, liquidUrl, _lastTopTone);
            }
            catch
            {
                return (false, _cachedFrostedUrl, _cachedLiquidUrl, _lastTopTone);
            }
        }
    }

    private static List<(IntPtr Hwnd, Win32Interop.RECT Rect)> CollectOverlappingWindows(int ownPid, Rectangle bounds)
    {
        var list = new List<(IntPtr Hwnd, Win32Interop.RECT Rect)>(6);
        int topZoneBottom = bounds.Top + 360;
        int bottomZoneTop = bounds.Bottom - 160;

        Win32Interop.EnumWindows((hwnd, lParam) =>
        {
            if (list.Count >= 6) return false;
            if (!Win32Interop.IsWindowVisible(hwnd)) return true;
            if (Win32Interop.IsIconic(hwnd)) return true;
            if (Win32Interop.IsWindowCloaked(hwnd)) return true;

            int exStyle = Win32Interop.GetWindowLong(hwnd, Win32Interop.GWL_EXSTYLE);
            if ((exStyle & Win32Interop.WS_EX_TOOLWINDOW) != 0) return true;

            Win32Interop.GetWindowThreadProcessId(hwnd, out uint pid);
            if (pid == 0 || pid == ownPid) return true;

            string cls = Win32Interop.GetWindowClassName(hwnd);
            if (cls is "Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd" or "Windows.UI.Core.CoreWindow")
            {
                return true;
            }

            if (!Win32Interop.GetWindowRect(hwnd, out var r)) return true;
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w < 80 || h < 60) return true;

            // Must intersect primary monitor horizontally
            if (r.Right <= bounds.Left || r.Left >= bounds.Right) return true;

            // Must overlap either Dynamic Island (top) or Dock (bottom) region
            bool hitsTop = r.Top < topZoneBottom && r.Bottom > bounds.Top;
            bool hitsBottom = r.Bottom > bottomZoneTop && r.Top < bounds.Bottom;
            if (!hitsTop && !hitsBottom) return true;

            list.Add((hwnd, r));

            // Optimization: if this topmost window already covers the entire primary screen,
            // no windows underneath it are visible behind Dynamic Island or Dock.
            if (r.Left <= bounds.Left + 8 &&
                r.Top <= bounds.Top + 8 &&
                r.Right >= bounds.Right - 8 &&
                r.Bottom >= bounds.Bottom - 8)
            {
                return false;
            }

            return true;
        }, IntPtr.Zero);

        return list;
    }

    private bool EnsureWallpaperBase(Rectangle bounds, double screenAspect)
    {
        try
        {
            string? path = ResolveWallpaperPath();
            if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) return false;

            DateTime mtime = File.GetLastWriteTimeUtc(path);
            string sig = $"{path}|{mtime.Ticks}|{bounds.Width}x{bounds.Height}";
            if (sig == _lastWallpaperSignature && _cachedWallpaperBase is not null)
            {
                return false;
            }

            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var srcImg = Image.FromStream(fs, useEmbeddedColorManagement: false, validateImageData: false);
            Rectangle cropRect = ComputeCoverCrop(srcImg.Width, srcImg.Height, screenAspect);

            var nextBase = ResizeCrop(srcImg, cropRect, CanvasWidth, _canvasHeight);
            _cachedWallpaperBase?.Dispose();
            _cachedWallpaperBase = nextBase;
            _lastWallpaperSignature = sig;
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static string SampleTopCenterTone(Bitmap bmp)
    {
        try
        {
            int x0 = (int)(bmp.Width * 0.34);
            int x1 = (int)(bmp.Width * 0.66);
            int y1 = Math.Max(4, (int)(bmp.Height * 0.14));
            double sum = 0;
            int count = 0;
            for (int y = 0; y < y1; y += 2)
            {
                for (int x = x0; x < x1; x += 4)
                {
                    Color c = bmp.GetPixel(x, y);
                    sum += 0.2126 * c.R + 0.7152 * c.G + 0.0722 * c.B;
                    count++;
                }
            }
            double avg = count > 0 ? sum / count : 0;
            return avg >= 170 ? "light" : "dark";
        }
        catch
        {
            return "dark";
        }
    }

    private static string? ResolveWallpaperPath()
    {
        string transcoded = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "Microsoft", "Windows", "Themes", "TranscodedWallpaper");
        if (File.Exists(transcoded)) return transcoded;

        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Control Panel\Desktop", writable: false);
            string? regPath = key?.GetValue("WallPaper") as string;
            if (!string.IsNullOrWhiteSpace(regPath) && File.Exists(regPath)) return regPath;
        }
        catch
        {
            // Ignore registry errors
        }

        return null;
    }

    private static Rectangle ComputeCoverCrop(int imgW, int imgH, double targetAspect)
    {
        double imgAspect = imgH > 0 ? (double)imgW / imgH : targetAspect;
        if (imgAspect > targetAspect)
        {
            int cropW = Math.Max(1, (int)Math.Round(imgH * targetAspect));
            int x = Math.Max(0, (imgW - cropW) / 2);
            return new Rectangle(x, 0, Math.Min(cropW, imgW), imgH);
        }
        else
        {
            int cropH = Math.Max(1, (int)Math.Round(imgW / targetAspect));
            int y = Math.Max(0, (imgH - cropH) / 2);
            return new Rectangle(0, y, imgW, Math.Min(cropH, imgH));
        }
    }

    private static Bitmap ResizeCrop(Image src, Rectangle srcRect, int destW, int destH)
    {
        var bmp = new Bitmap(destW, destH, PixelFormat.Format32bppArgb);
        using var g = Graphics.FromImage(bmp);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.DrawImage(src, new Rectangle(0, 0, destW, destH), srcRect, GraphicsUnit.Pixel);
        return bmp;
    }

    private static void ApplyFastSeparableBlur(Bitmap bmp, int radius, int passes)
    {
        int w = bmp.Width;
        int h = bmp.Height;
        var rect = new Rectangle(0, 0, w, h);
        var data = bmp.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
        try
        {
            int stride = data.Stride;
            int byteCount = stride * h;
            byte[] src = new byte[byteCount];
            byte[] tmp = new byte[byteCount];
            Marshal.Copy(data.Scan0, src, 0, byteCount);

            int div = radius * 2 + 1;

            for (int pass = 0; pass < passes; pass++)
            {
                for (int y = 0; y < h; y++)
                {
                    int row = y * stride;
                    int rSum = 0, gSum = 0, bSum = 0;
                    for (int k = -radius; k <= radius; k++)
                    {
                        int cx = Math.Clamp(k, 0, w - 1);
                        int idx = row + cx * 4;
                        bSum += src[idx];
                        gSum += src[idx + 1];
                        rSum += src[idx + 2];
                    }

                    for (int x = 0; x < w; x++)
                    {
                        int outIdx = row + x * 4;
                        tmp[outIdx] = (byte)(bSum / div);
                        tmp[outIdx + 1] = (byte)(gSum / div);
                        tmp[outIdx + 2] = (byte)(rSum / div);
                        tmp[outIdx + 3] = 255;

                        int remX = Math.Clamp(x - radius, 0, w - 1);
                        int addX = Math.Clamp(x + radius + 1, 0, w - 1);
                        int remIdx = row + remX * 4;
                        int addIdx = row + addX * 4;

                        bSum += src[addIdx] - src[remIdx];
                        gSum += src[addIdx + 1] - src[remIdx + 1];
                        rSum += src[addIdx + 2] - src[remIdx + 2];
                    }
                }

                for (int x = 0; x < w; x++)
                {
                    int col = x * 4;
                    int rSum = 0, gSum = 0, bSum = 0;
                    for (int k = -radius; k <= radius; k++)
                    {
                        int cy = Math.Clamp(k, 0, h - 1);
                        int idx = cy * stride + col;
                        bSum += tmp[idx];
                        gSum += tmp[idx + 1];
                        rSum += tmp[idx + 2];
                    }

                    for (int y = 0; y < h; y++)
                    {
                        int outIdx = y * stride + col;
                        src[outIdx] = (byte)(bSum / div);
                        src[outIdx + 1] = (byte)(gSum / div);
                        src[outIdx + 2] = (byte)(rSum / div);
                        src[outIdx + 3] = 255;

                        int remY = Math.Clamp(y - radius, 0, h - 1);
                        int addY = Math.Clamp(y + radius + 1, 0, h - 1);
                        int remIdx = remY * stride + col;
                        int addIdx = addY * stride + col;

                        bSum += tmp[addIdx] - tmp[remIdx];
                        gSum += tmp[addIdx + 1] - tmp[remIdx + 1];
                        rSum += tmp[addIdx + 2] - tmp[remIdx + 2];
                    }
                }
            }

            Marshal.Copy(src, 0, data.Scan0, byteCount);
        }
        finally
        {
            bmp.UnlockBits(data);
        }
    }

    private static string EncodeJpegDataUrl(Bitmap bmp, long quality)
    {
        using var ms = new MemoryStream();
        var encoder = ImageCodecInfo.GetImageEncoders().FirstOrDefault(e => e.FormatID == ImageFormat.Jpeg.Guid);
        if (encoder is not null)
        {
            using var ep = new EncoderParameters(1);
            ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, quality);
            bmp.Save(ms, encoder, ep);
        }
        else
        {
            bmp.Save(ms, ImageFormat.Jpeg);
        }
        return $"data:image/jpeg;base64,{Convert.ToBase64String(ms.ToArray())}";
    }

    public void Dispose()
    {
        lock (_sync)
        {
            _cachedWallpaperBase?.Dispose();
            _cachedWallpaperBase = null;
        }
    }
}
