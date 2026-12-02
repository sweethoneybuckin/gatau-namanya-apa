using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace MacWannaBe.Host.Services;

/// <summary>
/// Offline Windows Native OCR (0 MB extra dependency) with WIC multi-format decoding
/// (PNG, JPEG, WEBP, BMP, GIF, TIFF) and Smart Pre-Processing:
/// detects dark-mode screenshots -> auto-inverts to black-on-white + 2.5x bicubic upscale
/// before running Windows.Media.Ocr for dramatically higher accuracy on UI text.
/// </summary>
public sealed class OcrService
{
    public async Task<string> ExtractTextFromFileAsync(string filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath))
        {
            throw new FileNotFoundException("Dropped image file was not found.", filePath);
        }

        byte[] bytes = await File.ReadAllBytesAsync(filePath);
        return await ExtractTextFromImageBytesAsync(bytes);
    }

    public Task<string> ExtractTextFromPngBytesAsync(byte[] pngBytes) =>
        ExtractTextFromImageBytesAsync(pngBytes);

    public async Task<string> ExtractTextFromImageBytesAsync(byte[] imageBytes)
    {
        var engine = OcrEngine.TryCreateFromUserProfileLanguages();
        if (engine is null)
        {
            throw new InvalidOperationException("Windows OCR language pack is not installed.");
        }

        using var sourceBmp = await DecodeToBitmapAsync(imageBytes);
        using var processed = PreprocessBitmap(sourceBmp);
        using var softwareBitmap = ToSoftwareBitmap(processed);

        var result = await engine.RecognizeAsync(softwareBitmap);
        return string.Join(Environment.NewLine, result.Lines.Select(l => l.Text)).Trim();
    }

    /// <summary>
    /// Decodes PNG, JPEG, WEBP, BMP, GIF, TIFF via Windows Imaging Component (WinRT BitmapDecoder),
    /// with a GDI+ fallback so modern formats like WEBP always work reliably.
    /// </summary>
    private static async Task<Bitmap> DecodeToBitmapAsync(byte[] imageBytes)
    {
        try
        {
            using var ras = new InMemoryRandomAccessStream();
            using (var writer = new DataWriter(ras.GetOutputStreamAt(0)))
            {
                writer.WriteBytes(imageBytes);
                await writer.StoreAsync();
                await writer.FlushAsync();
                writer.DetachStream();
            }
            ras.Seek(0);

            var decoder = await BitmapDecoder.CreateAsync(ras);
            int w = (int)decoder.PixelWidth;
            int h = (int)decoder.PixelHeight;
            var pixelProvider = await decoder.GetPixelDataAsync(
                BitmapPixelFormat.Bgra8,
                BitmapAlphaMode.Premultiplied,
                new BitmapTransform(),
                ExifOrientationMode.RespectExifOrientation,
                ColorManagementMode.DoNotColorManage);

            byte[] pixels = pixelProvider.DetachPixelData();
            var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            var rect = new Rectangle(0, 0, w, h);
            var data = bmp.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            try
            {
                int rowBytes = w * 4;
                if (data.Stride == rowBytes)
                {
                    Marshal.Copy(pixels, 0, data.Scan0, Math.Min(pixels.Length, rowBytes * h));
                }
                else
                {
                    for (int y = 0; y < h; y++)
                    {
                        Marshal.Copy(pixels, y * rowBytes, IntPtr.Add(data.Scan0, y * data.Stride), rowBytes);
                    }
                }
            }
            finally
            {
                bmp.UnlockBits(data);
            }
            return bmp;
        }
        catch
        {
            using var inputStream = new MemoryStream(imageBytes);
            using var raw = new Bitmap(inputStream);
            return new Bitmap(raw);
        }
    }

    private static Bitmap PreprocessBitmap(Bitmap src)
    {
        bool isDark = EstimateAverageLuminance(src) < 122.0;

        double scale = Math.Min(2.5, 2200.0 / Math.Max(src.Width, Math.Max(src.Height, 1)));
        int targetW = Math.Max(1, (int)Math.Round(src.Width * Math.Max(1.0, scale)));
        int targetH = Math.Max(1, (int)Math.Round(src.Height * Math.Max(1.0, scale)));

        var dest = new Bitmap(targetW, targetH, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(dest))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;

            using var attrs = new ImageAttributes();
            float c = 1.35f;
            float t = (1.0f - c) * 0.5f;
            ColorMatrix matrix = isDark
                ? new ColorMatrix(new float[][]
                {
                    new float[] { -c, 0f,  0f, 0f, 0f },
                    new float[] { 0f, -c,  0f, 0f, 0f },
                    new float[] { 0f, 0f, -c,  0f, 0f },
                    new float[] { 0f, 0f,  0f, 1f, 0f },
                    new float[] { 1f + t, 1f + t, 1f + t, 0f, 1f }
                })
                : new ColorMatrix(new float[][]
                {
                    new float[] { c,  0f, 0f, 0f, 0f },
                    new float[] { 0f, c,  0f, 0f, 0f },
                    new float[] { 0f, 0f, c,  0f, 0f },
                    new float[] { 0f, 0f, 0f, 1f, 0f },
                    new float[] { t,  t,  t,  0f, 1f }
                });
            attrs.SetColorMatrix(matrix);
            g.DrawImage(src, new Rectangle(0, 0, targetW, targetH), 0, 0, src.Width, src.Height, GraphicsUnit.Pixel, attrs);
        }

        return dest;
    }

    private static double EstimateAverageLuminance(Bitmap bmp)
    {
        int stepX = Math.Max(1, bmp.Width / 32);
        int stepY = Math.Max(1, bmp.Height / 32);
        double total = 0;
        int count = 0;
        for (int y = 0; y < bmp.Height; y += stepY)
        {
            for (int x = 0; x < bmp.Width; x += stepX)
            {
                Color p = bmp.GetPixel(x, y);
                total += 0.299 * p.R + 0.587 * p.G + 0.114 * p.B;
                count++;
            }
        }
        return count > 0 ? total / count : 200.0;
    }

    private static SoftwareBitmap ToSoftwareBitmap(Bitmap bmp)
    {
        var rect = new Rectangle(0, 0, bmp.Width, bmp.Height);
        var data = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            int byteCount = Math.Abs(data.Stride) * bmp.Height;
            byte[] buffer = new byte[byteCount];
            Marshal.Copy(data.Scan0, buffer, 0, byteCount);

            var sb = new SoftwareBitmap(BitmapPixelFormat.Bgra8, bmp.Width, bmp.Height, BitmapAlphaMode.Premultiplied);
            using (var writer = new DataWriter())
            {
                writer.WriteBytes(buffer);
                sb.CopyFromBuffer(writer.DetachBuffer());
            }
            return sb;
        }
        finally
        {
            bmp.UnlockBits(data);
        }
    }
}
