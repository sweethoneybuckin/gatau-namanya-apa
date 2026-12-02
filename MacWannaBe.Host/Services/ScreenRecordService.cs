using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using NAudio.Wave;

namespace MacWannaBe.Host.Services;

public sealed record ScreenRecordOptions(
    int Fps,
    string Resolution,
    bool SystemAudio,
    bool MicAudio,
    bool HideIsland,
    bool ShowCursor,
    string OutputFolder);

public sealed record ScreenRecordResult(bool Ok, string? FilePath, string? FileName, string? Error);

/// <summary>
/// Zero-dependency native Windows Media Foundation H.264 + AAC (.mp4) screen recorder
/// with optional WASAPI System Audio loopback and Microphone mixing via NAudio.
/// </summary>
public sealed class ScreenRecordService : IDisposable
{
    private static readonly Guid MF_MT_MAJOR_TYPE = new("48eba18e-f8c9-4687-bf11-0a74c9f96a8f");
    private static readonly Guid MF_MT_SUBTYPE = new("f7e34c9a-42e8-4714-b74b-cb29d72c35e5");
    private static readonly Guid MF_MT_AVG_BITRATE = new("20332624-fb0d-4d9e-bd0d-cbf6786c102e");
    private static readonly Guid MF_MT_INTERLACE_MODE = new("e2724bb8-e676-4806-b4b2-a8d6efb44ccd");
    private static readonly Guid MF_MT_FRAME_SIZE = new("1652c33d-d6b2-4012-b834-72030849a37d");
    private static readonly Guid MF_MT_FRAME_RATE = new("c459a2e8-3d2c-4e44-b132-fee5156c7bb0");
    private static readonly Guid MF_MT_PIXEL_ASPECT_RATIO = new("c6376a1e-8d0a-4027-be45-6d9a0ad39bb6");
    private static readonly Guid MF_MT_DEFAULT_STRIDE = new("644b4e48-1e02-4516-b0eb-c01ca9d49ac6");
    private static readonly Guid MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS = new("a634a91c-822b-41b9-a494-4de4643612b0");

    private static readonly Guid MF_MT_AUDIO_NUM_CHANNELS = new("37e48bf5-645e-4c5b-89de-ada9e29b696a");
    private static readonly Guid MF_MT_AUDIO_SAMPLES_PER_SECOND = new("5faeeae7-0290-4c31-9e8a-c534f68d9dba");
    private static readonly Guid MF_MT_AUDIO_BITS_PER_SAMPLE = new("f2deb57f-40fa-4764-aa33-ed4f2d1ff669");
    private static readonly Guid MF_MT_AUDIO_AVG_BYTES_PER_SECOND = new("1aab75c8-cfef-451c-ab95-ac034b8e1731");
    private static readonly Guid MF_MT_AUDIO_BLOCK_ALIGNMENT = new("322de230-9eeb-43bd-ab7a-ff4122515416");

    private static readonly Guid MFMediaType_Video = new("73646976-0000-0010-8000-00aa00389b71");
    private static readonly Guid MFVideoFormat_H264 = new("34363248-0000-0010-8000-00aa00389b71");
    private static readonly Guid MFVideoFormat_RGB32 = new("00000016-0000-0010-8000-00aa00389b71");
    private static readonly Guid MFMediaType_Audio = new("73647561-0000-0010-8000-00aa00389b71");
    private static readonly Guid MFAudioFormat_AAC = new("00001610-0000-0010-8000-00aa00389b71");
    private static readonly Guid MFAudioFormat_PCM = new("00000001-0000-0010-8000-00aa00389b71");

    private const int AudioSampleRate = 48000;
    private const int AudioChannels = 2;
    private const int AudioBytesPerSample = 2; // 16-bit PCM
    private const int AudioBlockAlign = AudioChannels * AudioBytesPerSample; // 4 bytes per frame
    private const int AudioChunkFrames = 1920; // 40ms @ 48kHz
    private const int AudioChunkBytes = AudioChunkFrames * AudioBlockAlign; // 7680 bytes

    private readonly object _stateLock = new();
    private readonly object _writerLock = new();

    private volatile bool _isRecording;
    private CancellationTokenSource? _cts;
    private Task? _videoTask;
    private Task? _audioMixTask;

    private IntPtr _sinkWriter;
    private uint _videoStreamIndex;
    private uint _audioStreamIndex;
    private bool _hasAudioStream;
    private bool _mfStarted;
    private string? _currentFilePath;
    private Stopwatch? _clock;

    // Audio capture & lightweight thread-safe PCM queues (48kHz stereo float32)
    private WasapiLoopbackCapture? _loopback;
    private WaveInEvent? _micCapture;
    private readonly object _sysQueueLock = new();
    private readonly Queue<float> _sysFloatQueue = new();
    private readonly object _micQueueLock = new();
    private readonly Queue<float> _micFloatQueue = new();

    public bool IsRecording => _isRecording;

    public static string ResolveOutputFolder(string? configuredPath)
    {
        string raw = configuredPath?.Trim() ?? string.Empty;
        if (string.IsNullOrEmpty(raw))
        {
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.MyVideos),
                "MacWannaBe");
        }

        string expanded = Environment.ExpandEnvironmentVariables(raw);
        if (Path.IsPathRooted(expanded))
        {
            return expanded;
        }

        string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        return Path.GetFullPath(Path.Combine(userProfile, expanded));
    }

    public ScreenRecordResult Start(ScreenRecordOptions options)
    {
        lock (_stateLock)
        {
            if (_isRecording)
            {
                return new ScreenRecordResult(true, _currentFilePath, Path.GetFileName(_currentFilePath), null);
            }

            try
            {
                string outDir = ResolveOutputFolder(options.OutputFolder);
                Directory.CreateDirectory(outDir);
                string fileName = $"MacWannaBe_{DateTime.Now:yyyyMMdd_HHmmss}.mp4";
                string fullPath = Path.Combine(outDir, fileName);

                Rectangle screenBounds = Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
                (int outW, int outH) = ComputeTargetDimensions(screenBounds.Width, screenBounds.Height, options.Resolution);
                int fps = options.Fps >= 55 ? 60 : 30;

                bool wantAudio = options.SystemAudio || options.MicAudio;
                bool audioCaptureStarted = false;
                if (wantAudio)
                {
                    audioCaptureStarted = StartAudioCaptures(options.SystemAudio, options.MicAudio);
                }

                if (!InitializeSinkWriter(fullPath, (uint)outW, (uint)outH, (uint)fps, audioCaptureStarted, out string? initErr))
                {
                    StopAudioCaptures();
                    return new ScreenRecordResult(false, null, null, initErr ?? "Unable to initialize MP4 encoder.");
                }

                _currentFilePath = fullPath;
                _clock = Stopwatch.StartNew();
                _cts = new CancellationTokenSource();
                _isRecording = true;

                var token = _cts.Token;
                _videoTask = Task.Run(() => RunVideoCaptureLoop(screenBounds, outW, outH, fps, options.ShowCursor, token), token);
                if (_hasAudioStream)
                {
                    _audioMixTask = Task.Run(() => RunAudioMixLoop(token), token);
                }

                return new ScreenRecordResult(true, fullPath, fileName, null);
            }
            catch (Exception ex)
            {
                StopAudioCaptures();
                CleanupWriterNoFinalize();
                return new ScreenRecordResult(false, null, null, $"Screen recording failed: {ex.Message}");
            }
        }
    }

    public async Task<ScreenRecordResult> StopAsync()
    {
        Task? videoTask;
        Task? audioTask;
        string? filePath;

        lock (_stateLock)
        {
            if (!_isRecording)
            {
                return new ScreenRecordResult(false, null, null, "Not currently recording.");
            }
            _isRecording = false;
            try { _cts?.Cancel(); } catch { }
            videoTask = _videoTask;
            audioTask = _audioMixTask;
            filePath = _currentFilePath;
            _videoTask = null;
            _audioMixTask = null;
        }

        StopAudioCaptures();

        try
        {
            var tasks = new List<Task>(2);
            if (videoTask is not null) tasks.Add(videoTask);
            if (audioTask is not null) tasks.Add(audioTask);
            if (tasks.Count > 0)
            {
                await Task.WhenAll(tasks).WaitAsync(TimeSpan.FromSeconds(4));
            }
        }
        catch
        {
            // Continue cleanly to finalize MP4 file
        }

        bool ok = FinalizeAndReleaseWriter();
        lock (_stateLock)
        {
            _cts?.Dispose();
            _cts = null;
            _clock = null;
            _currentFilePath = null;
        }

        if (ok && !string.IsNullOrEmpty(filePath) && File.Exists(filePath))
        {
            return new ScreenRecordResult(true, filePath, Path.GetFileName(filePath), null);
        }

        return new ScreenRecordResult(false, filePath, Path.GetFileName(filePath), "Could not finalize recording file.");
    }

    private static (int Width, int Height) ComputeTargetDimensions(int srcW, int srcH, string resolution)
    {
        int maxH = resolution switch
        {
            "720p" => 720,
            "1080p" => 1080,
            _ => srcH
        };

        int targetW = srcW;
        int targetH = srcH;
        if (maxH > 0 && srcH > maxH)
        {
            double ratio = (double)maxH / srcH;
            targetH = maxH;
            targetW = (int)Math.Round(srcW * ratio);
        }

        // H.264 requires even dimensions
        targetW = Math.Max(320, targetW & ~1);
        targetH = Math.Max(240, targetH & ~1);
        return (targetW, targetH);
    }

    private unsafe bool InitializeSinkWriter(
        string outputPath,
        uint width,
        uint height,
        uint fps,
        bool includeAudio,
        out string? error)
    {
        error = null;
        int hr = MFStartup(0x00020070, 0);
        if (hr != 0)
        {
            error = $"Media Foundation startup failed (0x{hr:X8}).";
            return false;
        }
        _mfStarted = true;

        IntPtr attrs = IntPtr.Zero;
        IntPtr vOut = IntPtr.Zero;
        IntPtr vIn = IntPtr.Zero;
        IntPtr aOut = IntPtr.Zero;
        IntPtr aIn = IntPtr.Zero;

        try
        {
            hr = MFCreateAttributes(out attrs, 1);
            if (hr == 0 && attrs != IntPtr.Zero)
            {
                SetUint32(attrs, MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, 1);
            }

            hr = MFCreateSinkWriterFromURL(outputPath, IntPtr.Zero, attrs, out _sinkWriter);
            if (hr != 0 || _sinkWriter == IntPtr.Zero)
            {
                error = $"Cannot create MP4 file at output path (0x{hr:X8}).";
                return false;
            }

            IntPtr* wv = *(IntPtr**)_sinkWriter;
            var addStream = (delegate* unmanaged[Stdcall]<IntPtr, IntPtr, out uint, int>)wv[3];
            var setInput = (delegate* unmanaged[Stdcall]<IntPtr, uint, IntPtr, IntPtr, int>)wv[4];
            var beginWriting = (delegate* unmanaged[Stdcall]<IntPtr, int>)wv[5];

            // Compute crisp bitrate scaled by resolution & framerate
            uint bitrate = (width * height >= 1920 * 1080)
                ? (fps >= 60 ? 10_000_000u : 6_500_000u)
                : (fps >= 60 ? 6_000_000u : 4_000_000u);

            MFCreateMediaType(out vOut);
            SetGuid(vOut, MF_MT_MAJOR_TYPE, MFMediaType_Video);
            SetGuid(vOut, MF_MT_SUBTYPE, MFVideoFormat_H264);
            SetUint32(vOut, MF_MT_AVG_BITRATE, bitrate);
            SetUint32(vOut, MF_MT_INTERLACE_MODE, 2); // Progressive
            SetUint64(vOut, MF_MT_FRAME_SIZE, Pack(width, height));
            SetUint64(vOut, MF_MT_FRAME_RATE, Pack(fps, 1));
            SetUint64(vOut, MF_MT_PIXEL_ASPECT_RATIO, Pack(1, 1));

            hr = addStream(_sinkWriter, vOut, out _videoStreamIndex);
            if (hr != 0)
            {
                error = $"H.264 stream creation failed (0x{hr:X8}).";
                return false;
            }

            MFCreateMediaType(out vIn);
            SetGuid(vIn, MF_MT_MAJOR_TYPE, MFMediaType_Video);
            SetGuid(vIn, MF_MT_SUBTYPE, MFVideoFormat_RGB32);
            SetUint32(vIn, MF_MT_INTERLACE_MODE, 2);
            // Positive default stride matches top-down System.Drawing.Bitmap LockBits scan order!
            SetUint32(vIn, MF_MT_DEFAULT_STRIDE, width * 4);
            SetUint64(vIn, MF_MT_FRAME_SIZE, Pack(width, height));
            SetUint64(vIn, MF_MT_FRAME_RATE, Pack(fps, 1));
            SetUint64(vIn, MF_MT_PIXEL_ASPECT_RATIO, Pack(1, 1));

            hr = setInput(_sinkWriter, _videoStreamIndex, vIn, IntPtr.Zero);
            if (hr != 0)
            {
                error = $"Video input type configuration failed (0x{hr:X8}).";
                return false;
            }

            _hasAudioStream = false;
            if (includeAudio)
            {
                MFCreateMediaType(out aOut);
                SetGuid(aOut, MF_MT_MAJOR_TYPE, MFMediaType_Audio);
                SetGuid(aOut, MF_MT_SUBTYPE, MFAudioFormat_AAC);
                SetUint32(aOut, MF_MT_AUDIO_BITS_PER_SAMPLE, 16);
                SetUint32(aOut, MF_MT_AUDIO_SAMPLES_PER_SECOND, AudioSampleRate);
                SetUint32(aOut, MF_MT_AUDIO_NUM_CHANNELS, AudioChannels);
                SetUint32(aOut, MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 24000); // 192 kbps AAC

                if (addStream(_sinkWriter, aOut, out _audioStreamIndex) == 0)
                {
                    MFCreateMediaType(out aIn);
                    SetGuid(aIn, MF_MT_MAJOR_TYPE, MFMediaType_Audio);
                    SetGuid(aIn, MF_MT_SUBTYPE, MFAudioFormat_PCM);
                    SetUint32(aIn, MF_MT_AUDIO_BITS_PER_SAMPLE, 16);
                    SetUint32(aIn, MF_MT_AUDIO_SAMPLES_PER_SECOND, AudioSampleRate);
                    SetUint32(aIn, MF_MT_AUDIO_NUM_CHANNELS, AudioChannels);
                    SetUint32(aIn, MF_MT_AUDIO_BLOCK_ALIGNMENT, AudioBlockAlign);
                    SetUint32(aIn, MF_MT_AUDIO_AVG_BYTES_PER_SECOND, AudioSampleRate * AudioBlockAlign);

                    if (setInput(_sinkWriter, _audioStreamIndex, aIn, IntPtr.Zero) == 0)
                    {
                        _hasAudioStream = true;
                    }
                }
            }

            hr = beginWriting(_sinkWriter);
            if (hr != 0)
            {
                error = $"Sink writer BeginWriting failed (0x{hr:X8}).";
                return false;
            }

            return true;
        }
        finally
        {
            if (aIn != IntPtr.Zero) Marshal.Release(aIn);
            if (aOut != IntPtr.Zero) Marshal.Release(aOut);
            if (vIn != IntPtr.Zero) Marshal.Release(vIn);
            if (vOut != IntPtr.Zero) Marshal.Release(vOut);
            if (attrs != IntPtr.Zero) Marshal.Release(attrs);
        }
    }

    private void RunVideoCaptureLoop(
        Rectangle screenBounds,
        int outW,
        int outH,
        int fps,
        bool showCursor,
        CancellationToken token)
    {
        bool needsScale = outW != screenBounds.Width || outH != screenBounds.Height;
        using var screenBmp = new Bitmap(screenBounds.Width, screenBounds.Height, PixelFormat.Format32bppRgb);
        using var scaledBmp = needsScale ? new Bitmap(outW, outH, PixelFormat.Format32bppRgb) : null;
        using var screenG = Graphics.FromImage(screenBmp);
        using var scaledG = scaledBmp is not null ? Graphics.FromImage(scaledBmp) : null;
        if (scaledG is not null)
        {
            scaledG.InterpolationMode = InterpolationMode.Bilinear;
            scaledG.CompositingQuality = CompositingQuality.HighSpeed;
        }

        long frameIntervalHns = 10_000_000L / fps;
        long nextTargetMs = 0;
        long lastSampleTimeHns = -1;
        double frameMs = 1000.0 / fps;

        while (!token.IsCancellationRequested && _isRecording)
        {
            var clock = _clock;
            if (clock is null) break;

            long nowMs = clock.ElapsedMilliseconds;
            if (nowMs < nextTargetMs)
            {
                int waitMs = (int)Math.Min(15, nextTargetMs - nowMs);
                if (waitMs > 1) Thread.Sleep(waitMs);
                continue;
            }
            nextTargetMs = nowMs + (long)Math.Round(frameMs);

            try
            {
                screenG.CopyFromScreen(
                    screenBounds.Left,
                    screenBounds.Top,
                    0,
                    0,
                    screenBounds.Size,
                    CopyPixelOperation.SourceCopy);

                if (showCursor)
                {
                    DrawMouseCursorOnGraphics(screenG, screenBounds.Left, screenBounds.Top);
                }

                Bitmap targetBmp = screenBmp;
                if (scaledBmp is not null && scaledG is not null)
                {
                    scaledG.DrawImage(screenBmp, 0, 0, outW, outH);
                    targetBmp = scaledBmp;
                }

                long sampleTimeHns = (long)(clock.ElapsedTicks * (10_000_000.0 / Stopwatch.Frequency));
                if (sampleTimeHns <= lastSampleTimeHns)
                {
                    sampleTimeHns = lastSampleTimeHns + 10_000; // Strictly monotonic
                }
                lastSampleTimeHns = sampleTimeHns;

                WriteBitmapFrame(targetBmp, outW, outH, sampleTimeHns, frameIntervalHns);
            }
            catch
            {
                // Skip transient GDI frame hiccup cleanly
            }
        }
    }

    private unsafe void WriteBitmapFrame(Bitmap bmp, int w, int h, long sampleTimeHns, long durationHns)
    {
        var rect = new Rectangle(0, 0, w, h);
        BitmapData data = bmp.LockBits(rect, ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
        try
        {
            uint byteCount = (uint)(w * h * 4);
            if (MFCreateMemoryBuffer(byteCount, out IntPtr buffer) != 0 || buffer == IntPtr.Zero) return;
            try
            {
                IntPtr* bv = *(IntPtr**)buffer;
                var lockBuf = (delegate* unmanaged[Stdcall]<IntPtr, out IntPtr, out uint, out uint, int>)bv[3];
                var unlockBuf = (delegate* unmanaged[Stdcall]<IntPtr, int>)bv[4];
                var setCurLen = (delegate* unmanaged[Stdcall]<IntPtr, uint, int>)bv[6];

                if (lockBuf(buffer, out IntPtr dst, out _, out _) == 0)
                {
                    int rowBytes = w * 4;
                    if (data.Stride == rowBytes)
                    {
                        Buffer.MemoryCopy((void*)data.Scan0, (void*)dst, byteCount, byteCount);
                    }
                    else
                    {
                        for (int y = 0; y < h; y++)
                        {
                            byte* srcRow = (byte*)data.Scan0 + y * data.Stride;
                            byte* dstRow = (byte*)dst + y * rowBytes;
                            Buffer.MemoryCopy(srcRow, dstRow, rowBytes, rowBytes);
                        }
                    }
                    unlockBuf(buffer);
                    setCurLen(buffer, byteCount);
                }

                WriteMediaSample(_videoStreamIndex, buffer, sampleTimeHns, durationHns);
            }
            finally
            {
                Marshal.Release(buffer);
            }
        }
        finally
        {
            bmp.UnlockBits(data);
        }
    }

    private bool StartAudioCaptures(bool captureSystem, bool captureMic)
    {
        lock (_sysQueueLock) _sysFloatQueue.Clear();
        lock (_micQueueLock) _micFloatQueue.Clear();

        bool anyStarted = false;

        if (captureSystem)
        {
            try
            {
                var lb = new WasapiLoopbackCapture();
                WaveFormat fmt = lb.WaveFormat;
                lb.DataAvailable += (_, e) =>
                {
                    if (!_isRecording || e.BytesRecorded <= 0) return;
                    EnqueueConvertedStereo48k(e.Buffer, e.BytesRecorded, fmt, _sysFloatQueue, _sysQueueLock);
                };
                lb.StartRecording();
                _loopback = lb;
                anyStarted = true;
            }
            catch
            {
                // Continue without system audio if loopback endpoint is unavailable
            }
        }

        if (captureMic)
        {
            try
            {
                var mic = new WaveInEvent
                {
                    WaveFormat = new WaveFormat(AudioSampleRate, 16, 1),
                    BufferMilliseconds = 40
                };
                WaveFormat fmt = mic.WaveFormat;
                mic.DataAvailable += (_, e) =>
                {
                    if (!_isRecording || e.BytesRecorded <= 0) return;
                    EnqueueConvertedStereo48k(e.Buffer, e.BytesRecorded, fmt, _micFloatQueue, _micQueueLock);
                };
                mic.StartRecording();
                _micCapture = mic;
                anyStarted = true;
            }
            catch
            {
                // Continue without mic if no input device is present
            }
        }

        return anyStarted;
    }

    private void StopAudioCaptures()
    {
        try
        {
            _loopback?.StopRecording();
            _loopback?.Dispose();
        }
        catch { }
        _loopback = null;

        try
        {
            _micCapture?.StopRecording();
            _micCapture?.Dispose();
        }
        catch { }
        _micCapture = null;
    }

    private static void EnqueueConvertedStereo48k(
        byte[] buffer,
        int bytesRecorded,
        WaveFormat fmt,
        Queue<float> destQueue,
        object queueLock)
    {
        int srcChannels = Math.Max(1, fmt.Channels);
        int srcRate = Math.Max(8000, fmt.SampleRate);
        int bytesPerSample = Math.Max(1, fmt.BitsPerSample / 8);
        int srcFrames = bytesRecorded / (srcChannels * bytesPerSample);
        if (srcFrames <= 0) return;

        bool isFloat = fmt.Encoding == WaveFormatEncoding.IeeeFloat ||
                       (fmt is WaveFormatExtensible ext && ext.SubFormat == new Guid("00000003-0000-0010-8000-00aa00389b71"));

        double ratio = (double)AudioSampleRate / srcRate;
        int dstFrames = Math.Max(1, (int)Math.Round(srcFrames * ratio));

        float ReadSample(int frame, int ch)
        {
            int c = Math.Min(ch, srcChannels - 1);
            int offset = (frame * srcChannels + c) * bytesPerSample;
            if (offset + bytesPerSample > bytesRecorded) return 0f;
            if (isFloat && bytesPerSample == 4)
            {
                return BitConverter.ToSingle(buffer, offset);
            }
            if (bytesPerSample == 2)
            {
                return BitConverter.ToInt16(buffer, offset) / 32768f;
            }
            return 0f;
        }

        lock (queueLock)
        {
            // Cap queue at ~1 second to prevent memory drift
            const int maxSamples = AudioSampleRate * AudioChannels;
            for (int i = 0; i < dstFrames; i++)
            {
                int srcIdx = Math.Min(srcFrames - 1, (int)(i / ratio));
                float left = ReadSample(srcIdx, 0);
                float right = srcChannels > 1 ? ReadSample(srcIdx, 1) : left;
                if (destQueue.Count < maxSamples)
                {
                    destQueue.Enqueue(left);
                    destQueue.Enqueue(right);
                }
            }
        }
    }

    private unsafe void RunAudioMixLoop(CancellationToken token)
    {
        byte[] pcmBytes = new byte[AudioChunkBytes];
        const long chunkDurHns = 400_000L; // 40ms in 100ns units
        long audioTimeHns = 0;

        while (!token.IsCancellationRequested && _isRecording)
        {
            var clock = _clock;
            if (clock is null) break;

            long targetElapsedHns = (long)(clock.ElapsedTicks * (10_000_000.0 / Stopwatch.Frequency));
            if (audioTimeHns + chunkDurHns > targetElapsedHns + 100_000L)
            {
                Thread.Sleep(15);
                continue;
            }

            int totalFloats = AudioChunkFrames * AudioChannels;
            int outByteIdx = 0;
            lock (_sysQueueLock)
            lock (_micQueueLock)
            {
                for (int i = 0; i < totalFloats; i++)
                {
                    float s = 0f;
                    if (_sysFloatQueue.Count > 0) s += _sysFloatQueue.Dequeue();
                    if (_micFloatQueue.Count > 0) s += _micFloatQueue.Dequeue();
                    short pcm = (short)Math.Clamp((int)(s * 32767f), short.MinValue, short.MaxValue);
                    pcmBytes[outByteIdx++] = (byte)(pcm & 0xFF);
                    pcmBytes[outByteIdx++] = (byte)((pcm >> 8) & 0xFF);
                }
            }

            if (MFCreateMemoryBuffer((uint)AudioChunkBytes, out IntPtr buffer) == 0 && buffer != IntPtr.Zero)
            {
                try
                {
                    IntPtr* bv = *(IntPtr**)buffer;
                    var lockBuf = (delegate* unmanaged[Stdcall]<IntPtr, out IntPtr, out uint, out uint, int>)bv[3];
                    var unlockBuf = (delegate* unmanaged[Stdcall]<IntPtr, int>)bv[4];
                    var setCurLen = (delegate* unmanaged[Stdcall]<IntPtr, uint, int>)bv[6];

                    if (lockBuf(buffer, out IntPtr dst, out _, out _) == 0)
                    {
                        Marshal.Copy(pcmBytes, 0, dst, AudioChunkBytes);
                        unlockBuf(buffer);
                        setCurLen(buffer, (uint)AudioChunkBytes);
                    }
                    WriteMediaSample(_audioStreamIndex, buffer, audioTimeHns, chunkDurHns);
                }
                finally
                {
                    Marshal.Release(buffer);
                }
            }

            audioTimeHns += chunkDurHns;
        }
    }

    private unsafe void WriteMediaSample(uint streamIndex, IntPtr buffer, long sampleTimeHns, long durationHns)
    {
        if (MFCreateSample(out IntPtr sample) != 0 || sample == IntPtr.Zero) return;
        try
        {
            IntPtr* sv = *(IntPtr**)sample;
            ((delegate* unmanaged[Stdcall]<IntPtr, IntPtr, int>)sv[42])(sample, buffer); // AddBuffer
            ((delegate* unmanaged[Stdcall]<IntPtr, long, int>)sv[36])(sample, sampleTimeHns); // SetSampleTime
            ((delegate* unmanaged[Stdcall]<IntPtr, long, int>)sv[38])(sample, durationHns); // SetSampleDuration

            lock (_writerLock)
            {
                if (_sinkWriter != IntPtr.Zero && _isRecording)
                {
                    IntPtr* wv = *(IntPtr**)_sinkWriter;
                    ((delegate* unmanaged[Stdcall]<IntPtr, uint, IntPtr, int>)wv[6])(_sinkWriter, streamIndex, sample);
                }
            }
        }
        finally
        {
            Marshal.Release(sample);
        }
    }

    private unsafe bool FinalizeAndReleaseWriter()
    {
        bool finalized = false;
        lock (_writerLock)
        {
            if (_sinkWriter != IntPtr.Zero)
            {
                try
                {
                    IntPtr* wv = *(IntPtr**)_sinkWriter;
                    int hr = ((delegate* unmanaged[Stdcall]<IntPtr, int>)wv[11])(_sinkWriter); // Finalize
                    finalized = hr == 0;
                }
                catch
                {
                    finalized = false;
                }
                finally
                {
                    Marshal.Release(_sinkWriter);
                    _sinkWriter = IntPtr.Zero;
                }
            }
        }

        if (_mfStarted)
        {
            _mfStarted = false;
            try { MFShutdown(); } catch { }
        }
        return finalized;
    }

    private void CleanupWriterNoFinalize()
    {
        lock (_writerLock)
        {
            if (_sinkWriter != IntPtr.Zero)
            {
                Marshal.Release(_sinkWriter);
                _sinkWriter = IntPtr.Zero;
            }
        }
        if (_mfStarted)
        {
            _mfStarted = false;
            try { MFShutdown(); } catch { }
        }
    }

    private static void DrawMouseCursorOnGraphics(Graphics g, int originX, int originY)
    {
        var ci = new CURSORINFO { cbSize = Marshal.SizeOf<CURSORINFO>() };
        if (!GetCursorInfo(ref ci) || (ci.flags & CURSOR_SHOWING) == 0 || ci.hCursor == IntPtr.Zero)
        {
            return;
        }

        int x = ci.ptScreenPos.X - originX;
        int y = ci.ptScreenPos.Y - originY;

        if (GetIconInfo(ci.hCursor, out ICONINFO ii))
        {
            x -= ii.xHotspot;
            y -= ii.yHotspot;
            if (ii.hbmMask != IntPtr.Zero) DeleteObject(ii.hbmMask);
            if (ii.hbmColor != IntPtr.Zero) DeleteObject(ii.hbmColor);
        }

        IntPtr hdc = g.GetHdc();
        try
        {
            DrawIconEx(hdc, x, y, ci.hCursor, 0, 0, 0, IntPtr.Zero, DI_NORMAL);
        }
        finally
        {
            g.ReleaseHdc(hdc);
        }
    }

    public void Dispose()
    {
        if (_isRecording)
        {
            try { StopAsync().GetAwaiter().GetResult(); } catch { }
        }
        else
        {
            StopAudioCaptures();
            CleanupWriterNoFinalize();
        }
    }

    private static ulong Pack(uint hi, uint lo) => ((ulong)hi << 32) | lo;

    private static unsafe void SetUint32(IntPtr attr, Guid key, uint val) =>
        ((delegate* unmanaged[Stdcall]<IntPtr, in Guid, uint, int>)(*(IntPtr**)attr)[21])(attr, in key, val);

    private static unsafe void SetUint64(IntPtr attr, Guid key, ulong val) =>
        ((delegate* unmanaged[Stdcall]<IntPtr, in Guid, ulong, int>)(*(IntPtr**)attr)[22])(attr, in key, val);

    private static unsafe void SetGuid(IntPtr attr, Guid key, Guid val) =>
        ((delegate* unmanaged[Stdcall]<IntPtr, in Guid, in Guid, int>)(*(IntPtr**)attr)[24])(attr, in key, in val);

    private const int CURSOR_SHOWING = 0x00000001;
    private const uint DI_NORMAL = 0x0003;

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct CURSORINFO
    {
        public int cbSize;
        public int flags;
        public IntPtr hCursor;
        public POINT ptScreenPos;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ICONINFO
    {
        public bool fIcon;
        public int xHotspot;
        public int yHotspot;
        public IntPtr hbmMask;
        public IntPtr hbmColor;
    }

    [DllImport("user32.dll")]
    private static extern bool GetCursorInfo(ref CURSORINFO pci);

    [DllImport("user32.dll")]
    private static extern bool GetIconInfo(IntPtr hIcon, out ICONINFO piconinfo);

    [DllImport("user32.dll")]
    private static extern bool DrawIconEx(
        IntPtr hdc, int xLeft, int yTop, IntPtr hIcon, int cxWidth, int cyWidth,
        uint istepIfAniCur, IntPtr hbrFlickerFreeDraw, uint diFlags);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr hObject);

    [DllImport("mfplat.dll")]
    private static extern int MFStartup(uint version, uint flags);

    [DllImport("mfplat.dll")]
    private static extern int MFShutdown();

    [DllImport("mfplat.dll")]
    private static extern int MFCreateMediaType(out IntPtr ppMFType);

    [DllImport("mfplat.dll")]
    private static extern int MFCreateAttributes(out IntPtr ppMFAttributes, uint cInitialSize);

    [DllImport("mfplat.dll")]
    private static extern int MFCreateMemoryBuffer(uint cbMaxLength, out IntPtr ppBuffer);

    [DllImport("mfplat.dll")]
    private static extern int MFCreateSample(out IntPtr ppSample);

    [DllImport("mfreadwrite.dll", CharSet = CharSet.Unicode)]
    private static extern int MFCreateSinkWriterFromURL(
        string pwszOutputURL,
        IntPtr pByteStream,
        IntPtr pAttributes,
        out IntPtr ppSinkWriter);
}
