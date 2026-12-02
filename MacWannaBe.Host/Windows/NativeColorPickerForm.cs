using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Windows.Forms;

namespace MacWannaBe.Host.Windows;

/// <summary>
/// Full-screen native Windows pixel-magnifier Color Picker (macOS Digital Color Meter style).
/// Captures a frozen 1:1 snapshot of the screen, tracks mouse movement with an 11x11 circular
/// zoomed pixel loupe + live #RRGGBB pill, copies picked HEX to clipboard on left-click,
/// and cancels cleanly on right-click or Escape.
/// </summary>
public sealed class NativeColorPickerForm : Form
{
    private readonly Rectangle _virtualBounds;
    private readonly Bitmap _snapshot;
    private readonly Action<string> _onPicked;
    private Point _cursorClient;
    private Color _hoveredColor = Color.Black;
    private bool _completed;

    public NativeColorPickerForm(Action<string> onPicked)
    {
        _onPicked = onPicked;
        _virtualBounds = SystemInformation.VirtualScreen;

        _snapshot = new Bitmap(_virtualBounds.Width, _virtualBounds.Height, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(_snapshot))
        {
            g.CopyFromScreen(
                _virtualBounds.Left,
                _virtualBounds.Top,
                0,
                0,
                _virtualBounds.Size,
                CopyPixelOperation.SourceCopy);
        }

        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = _virtualBounds;
        ShowInTaskbar = false;
        TopMost = true;
        DoubleBuffered = true;
        KeyPreview = true;
        Cursor = Cursors.Cross;

        Point screenPt = Cursor.Position;
        _cursorClient = new Point(screenPt.X - _virtualBounds.Left, screenPt.Y - _virtualBounds.Top);
        SampleAt(_cursorClient);
    }

    private void SampleAt(Point pt)
    {
        int x = Math.Clamp(pt.X, 0, _snapshot.Width - 1);
        int y = Math.Clamp(pt.Y, 0, _snapshot.Height - 1);
        _hoveredColor = _snapshot.GetPixel(x, y);
    }

    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        _cursorClient = e.Location;
        SampleAt(_cursorClient);
        Invalidate();
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button == MouseButtons.Left && !_completed)
        {
            _completed = true;
            SampleAt(e.Location);
            string hex = $"#{_hoveredColor.R:X2}{_hoveredColor.G:X2}{_hoveredColor.B:X2}";
            Close();
            _onPicked(hex);
        }
        else if (e.Button == MouseButtons.Right)
        {
            Close();
        }
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.KeyCode == Keys.Escape)
        {
            Close();
        }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.DrawImageUnscaled(_snapshot, 0, 0);

        const int gridCells = 11;
        const int cellPx = 12;
        const int loupeSize = gridCells * cellPx; // 132px
        const int halfCells = gridCells / 2;
        const int offset = 24;

        int lx = _cursorClient.X + offset;
        int ly = _cursorClient.Y + offset;
        if (lx + loupeSize + 16 > ClientSize.Width) lx = _cursorClient.X - loupeSize - offset;
        if (ly + loupeSize + 44 > ClientSize.Height) ly = _cursorClient.Y - loupeSize - offset - 32;
        lx = Math.Clamp(lx, 8, Math.Max(8, ClientSize.Width - loupeSize - 8));
        ly = Math.Clamp(ly, 8, Math.Max(8, ClientSize.Height - loupeSize - 44));

        var loupeRect = new Rectangle(lx, ly, loupeSize, loupeSize);

        // Soft drop shadow behind circular loupe
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var shadowBrush = new SolidBrush(Color.FromArgb(110, 0, 0, 0)))
        {
            g.FillEllipse(shadowBrush, lx - 2, ly + 4, loupeSize + 4, loupeSize + 4);
        }

        // Clipped 11x11 nearest-neighbor zoomed pixel grid
        var state = g.Save();
        using (var clipPath = new GraphicsPath())
        {
            clipPath.AddEllipse(loupeRect);
            g.SetClip(clipPath);
            g.SmoothingMode = SmoothingMode.None;
            g.InterpolationMode = InterpolationMode.NearestNeighbor;
            g.PixelOffsetMode = PixelOffsetMode.Half;

            int srcX = _cursorClient.X - halfCells;
            int srcY = _cursorClient.Y - halfCells;
            g.DrawImage(
                _snapshot,
                loupeRect,
                new Rectangle(srcX, srcY, gridCells, gridCells),
                GraphicsUnit.Pixel);

            using (var gridPen = new Pen(Color.FromArgb(38, 255, 255, 255), 1f))
            {
                for (int i = 1; i < gridCells; i++)
                {
                    g.DrawLine(gridPen, lx + i * cellPx, ly, lx + i * cellPx, ly + loupeSize);
                    g.DrawLine(gridPen, lx, ly + i * cellPx, lx + loupeSize, ly + i * cellPx);
                }
            }

            // Highlight exact center sampled pixel
            int cx = lx + halfCells * cellPx;
            int cy = ly + halfCells * cellPx;
            using var darkOutline = new Pen(Color.FromArgb(220, 0, 0, 0), 2f);
            using var lightOutline = new Pen(Color.White, 1.5f);
            g.DrawRectangle(darkOutline, cx - 1, cy - 1, cellPx + 2, cellPx + 2);
            g.DrawRectangle(lightOutline, cx, cy, cellPx, cellPx);
        }
        g.Restore(state);

        // Crisp ring border around loupe
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var outerPen = new Pen(Color.FromArgb(230, 255, 255, 255), 2.5f))
        using (var innerPen = new Pen(Color.FromArgb(160, 0, 0, 0), 1f))
        {
            g.DrawEllipse(outerPen, loupeRect);
            g.DrawEllipse(innerPen, lx - 1, ly - 1, loupeSize + 2, loupeSize + 2);
        }

        // HEX readout pill directly below loupe
        string hex = $"#{_hoveredColor.R:X2}{_hoveredColor.G:X2}{_hoveredColor.B:X2}";
        var pillRect = new Rectangle(lx + (loupeSize - 108) / 2, ly + loupeSize + 8, 108, 28);
        using (var pillPath = CreateRoundedRect(pillRect, 14))
        using (var pillBg = new SolidBrush(Color.FromArgb(232, 16, 16, 22)))
        using (var pillBorder = new Pen(Color.FromArgb(75, 255, 255, 255), 1f))
        {
            g.FillPath(pillBg, pillPath);
            g.DrawPath(pillBorder, pillPath);
        }

        using (var swatchBrush = new SolidBrush(_hoveredColor))
        using (var swatchBorder = new Pen(Color.FromArgb(140, 255, 255, 255), 1f))
        {
            var swRect = new Rectangle(pillRect.X + 9, pillRect.Y + 7, 14, 14);
            g.FillEllipse(swatchBrush, swRect);
            g.DrawEllipse(swatchBorder, swRect);
        }

        using var font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
        using var textBrush = new SolidBrush(Color.White);
        g.DrawString(hex, font, textBrush, pillRect.X + 29, pillRect.Y + 6);
    }

    private static GraphicsPath CreateRoundedRect(Rectangle r, int radius)
    {
        int d = radius * 2;
        var path = new GraphicsPath();
        path.AddArc(r.X, r.Y, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _snapshot.Dispose();
        }
        base.Dispose(disposing);
    }
}
