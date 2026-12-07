using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;
using NAudio.CoreAudioApi;
using Windows.Devices.Bluetooth;
using Windows.Devices.Enumeration;
using Windows.Devices.Enumeration.Pnp;
using Windows.Devices.Radios;
using Windows.Media.Audio;
using MacWannaBe.Host.Native;

namespace MacWannaBe.Host.Services;

public sealed class SystemControlService : IDisposable
{
    private readonly CancellationTokenSource _cts = new();
    private PerformanceCounter? _cpuCounter;
    private PerformanceCounter? _diskCounter;
    private readonly List<PerformanceCounter> _thermalCounters = [];
    private bool _nvmlChecked;
    private bool _nvmlAvailable;
    private IntPtr _nvmlDeviceHandle;
    private MMDeviceEnumerator? _audioEnumerator;
    private MMDevice? _defaultRenderDevice;
    private volatile int _cachedBrightness = 75;
    private volatile int _lastVolumePercent = -1;
    private volatile bool _lastVolumeMuted;
    private long _lastSelfVolumeTicks;
    private long _lastSelfBrightnessTicks;

    // Single coalesced latest-value dispatchers for Volume & Brightness (eliminates thread-pool storms & out-of-order jumps)
    private int _pendingVolume = -1;
    private int _volumeWorkerRunning;
    private int _pendingBrightness = -1;
    private int _brightnessWorkerRunning;
    private readonly object _lcdLock = new();
    private IntPtr _lcdHandle = IntPtr.Zero;
    private bool _lcdProbeFailed;
    private volatile bool _lastWifiEnabled = true;
    private volatile bool _lastBluetoothEnabled;
    private readonly List<AudioPlaybackConnection> _activeAudioConnections = [];

    public event Action<int, bool>? HardwareVolumeChanged;
    public event Action<int>? HardwareBrightnessChanged;

    public SystemControlService()
    {
        // Initialize slow Windows PerformanceCounters, CoreAudio notification hook,
        // and WMI brightness event listener on background threads so the WPF UI thread never stalls.
        _ = Task.Run(() =>
        {
            try
            {
                var cpu = new PerformanceCounter("Processor", "% Processor Time", "_Total");
                _ = cpu.NextValue();
                _cpuCounter = cpu;
            }
            catch
            {
                // Performance counters may be unavailable in restricted sessions
            }

            try
            {
                var disk = new PerformanceCounter("PhysicalDisk", "% Disk Time", "_Total");
                _ = disk.NextValue();
                _diskCounter = disk;
            }
            catch
            {
                // Ignore
            }

            InitThermalCounters();

            _cachedBrightness = ReadBrightnessWmiBlocking();
            StartHardwareVolumeListener();
        });

        _ = Task.Run(() => RunHardwareBrightnessWatcher(_cts.Token), _cts.Token);
    }

    private void StartHardwareVolumeListener()
    {
        try
        {
            _audioEnumerator = new MMDeviceEnumerator();
            _defaultRenderDevice = _audioEnumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
            _lastVolumePercent = Math.Clamp((int)Math.Round(_defaultRenderDevice.AudioEndpointVolume.MasterVolumeLevelScalar * 100f), 0, 100);
            _lastVolumeMuted = _defaultRenderDevice.AudioEndpointVolume.Mute;
            _defaultRenderDevice.AudioEndpointVolume.OnVolumeNotification += OnHardwareVolumeNotification;
        }
        catch
        {
            // Ignore when no audio endpoint is active
        }
    }

    private void OnHardwareVolumeNotification(AudioVolumeNotificationData data)
    {
        try
        {
            int pct = Math.Clamp((int)Math.Round(data.MasterVolume * 100f), 0, 100);
            bool muted = data.Muted;
            if (pct == _lastVolumePercent && muted == _lastVolumeMuted) return;
            _lastVolumePercent = pct;
            _lastVolumeMuted = muted;

            // Suppress duplicate HUD echo right after the user drags our own Control tab slider
            long selfTicks = Interlocked.Read(ref _lastSelfVolumeTicks);
            if ((DateTime.UtcNow.Ticks - selfTicks) < TimeSpan.FromMilliseconds(350).Ticks)
            {
                return;
            }

            HardwareVolumeChanged?.Invoke(pct, muted);
        }
        catch
        {
            // Never throw inside CoreAudio callback thread
        }
    }

    private void RunHardwareBrightnessWatcher(CancellationToken token)
    {
        try
        {
            var locatorType = Type.GetTypeFromProgID("WbemScripting.SWbemLocator");
            if (locatorType is null) return;
            dynamic? locator = Activator.CreateInstance(locatorType);
            if (locator is null) return;
            dynamic services = locator.ConnectServer(".", @"root\wmi");

            // Confirm WmiMonitorBrightness exists (desktop monitors without backlight skip cleanly)
            int initial = -1;
            try
            {
                dynamic items = services.ExecQuery("SELECT CurrentBrightness FROM WmiMonitorBrightness");
                foreach (dynamic item in items)
                {
                    initial = Math.Clamp((int)item.CurrentBrightness, 0, 100);
                    break;
                }
            }
            catch
            {
                return;
            }

            if (initial < 0) return;
            _cachedBrightness = initial;

            // Primary path: 0% CPU event-driven WMI brightness listener
            try
            {
                dynamic eventSource = services.ExecNotificationQuery("SELECT * FROM WmiMonitorBrightnessEvent");
                while (!token.IsCancellationRequested)
                {
                    try
                    {
                        dynamic evt = eventSource.NextEvent(600);
                        int nextVal = Math.Clamp((int)evt.Brightness, 0, 100);
                        NotifyBrightnessIfExternal(nextVal);
                    }
                    catch (COMException ex) when ((uint)ex.ErrorCode == 0x80043001)
                    {
                        // wbemErrTimedout: normal wakeup to check cancellation token
                    }
                }
                return;
            }
            catch
            {
                // Fall back to lightweight persistent-connection polling if event query is blocked
            }

            while (!token.IsCancellationRequested)
            {
                Thread.Sleep(350);
                if (token.IsCancellationRequested) break;
                try
                {
                    dynamic items = services.ExecQuery("SELECT CurrentBrightness FROM WmiMonitorBrightness");
                    foreach (dynamic item in items)
                    {
                        int nextVal = Math.Clamp((int)item.CurrentBrightness, 0, 100);
                        NotifyBrightnessIfExternal(nextVal);
                        break;
                    }
                }
                catch
                {
                    break;
                }
            }
        }
        catch
        {
            // Monitor does not support WMI brightness events
        }
    }

    private void NotifyBrightnessIfExternal(int nextVal)
    {
        if (nextVal == _cachedBrightness) return;
        _cachedBrightness = nextVal;

        long selfTicks = Interlocked.Read(ref _lastSelfBrightnessTicks);
        if ((DateTime.UtcNow.Ticks - selfTicks) < TimeSpan.FromMilliseconds(450).Ticks)
        {
            return;
        }

        HardwareBrightnessChanged?.Invoke(nextVal);
    }

    public void SetVolume(int percent)
    {
        int clamped = Math.Clamp(percent, 0, 100);
        _lastVolumePercent = clamped;
        _lastVolumeMuted = clamped == 0;
        Interlocked.Exchange(ref _lastSelfVolumeTicks, DateTime.UtcNow.Ticks);
        Interlocked.Exchange(ref _pendingVolume, clamped);

        if (Interlocked.CompareExchange(ref _volumeWorkerRunning, 1, 0) == 0)
        {
            _ = Task.Run(DrainVolumeQueue);
        }
    }

    private void DrainVolumeQueue()
    {
        try
        {
            while (!_cts.IsCancellationRequested)
            {
                int target = Interlocked.Exchange(ref _pendingVolume, -1);
                if (target < 0) break;

                try
                {
                    if (_defaultRenderDevice is not null)
                    {
                        _defaultRenderDevice.AudioEndpointVolume.Mute = target == 0;
                        _defaultRenderDevice.AudioEndpointVolume.MasterVolumeLevelScalar = target / 100f;
                    }
                    else
                    {
                        using var enumerator = new MMDeviceEnumerator();
                        using var device = enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
                        device.AudioEndpointVolume.Mute = target == 0;
                        device.AudioEndpointVolume.MasterVolumeLevelScalar = target / 100f;
                    }
                }
                catch
                {
                    // Ignore when no audio endpoint is active
                }
            }
        }
        finally
        {
            Interlocked.Exchange(ref _volumeWorkerRunning, 0);
            if (Volatile.Read(ref _pendingVolume) >= 0 &&
                !_cts.IsCancellationRequested &&
                Interlocked.CompareExchange(ref _volumeWorkerRunning, 1, 0) == 0)
            {
                _ = Task.Run(DrainVolumeQueue);
            }
        }
    }

    public int GetVolume()
    {
        try
        {
            if (_defaultRenderDevice is not null)
            {
                return _defaultRenderDevice.AudioEndpointVolume.Mute
                    ? 0
                    : (int)Math.Round(_defaultRenderDevice.AudioEndpointVolume.MasterVolumeLevelScalar * 100f);
            }
            using var enumerator = new MMDeviceEnumerator();
            using var device = enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
            return device.AudioEndpointVolume.Mute
                ? 0
                : (int)Math.Round(device.AudioEndpointVolume.MasterVolumeLevelScalar * 100f);
        }
        catch
        {
            return 50;
        }
    }

    public void SetMicrophoneEnabled(bool enabled)
    {
        _ = Task.Run(() =>
        {
            try
            {
                using var enumerator = new MMDeviceEnumerator();
                using var mic = enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Communications);
                mic.AudioEndpointVolume.Mute = !enabled;
            }
            catch
            {
                // Ignore when no microphone endpoint is active
            }
        });
    }

    public void SetDarkMode(bool dark)
    {
        _ = Task.Run(() =>
        {
            try
            {
                using var key = Registry.CurrentUser.OpenSubKey(
                    @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                    writable: true);
                if (key is not null)
                {
                    int value = dark ? 0 : 1;
                    key.SetValue("AppsUseLightTheme", value, RegistryValueKind.DWord);
                    key.SetValue("SystemUsesLightTheme", value, RegistryValueKind.DWord);
                    key.Flush();
                }

                // Notify Windows Shell, Explorer, Taskbar, and UWP/WinUI apps to apply the theme immediately
                SendMessageTimeout(
                    new IntPtr(0xFFFF), // HWND_BROADCAST
                    0x001A,             // WM_SETTINGCHANGE
                    IntPtr.Zero,
                    "ImmersiveColorSet",
                    0x0002,             // SMTO_ABORTIFHUNG
                    500,
                    out _);
            }
            catch
            {
                // Ignore registry or shell broadcast errors
            }
        });
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr SendMessageTimeout(
        IntPtr hWnd,
        uint Msg,
        IntPtr wParam,
        string lParam,
        uint fuFlags,
        uint uTimeout,
        out IntPtr lpdwResult);

    private const uint GENERIC_READ = 0x80000000;
    private const uint GENERIC_WRITE = 0x40000000;
    private const uint FILE_SHARE_READ = 0x00000001;
    private const uint FILE_SHARE_WRITE = 0x00000002;
    private const uint OPEN_EXISTING = 3;
    private const uint IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS = 0x00230498;
    private const uint IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS = 0x0023049C;

    [StructLayout(LayoutKind.Sequential)]
    private struct DISPLAY_BRIGHTNESS
    {
        public byte ucDisplayPolicy; // 1=AC, 2=DC, 3=Both
        public byte ucACBrightness;
        public byte ucDCBrightness;
    }

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateFile(
        string lpFileName,
        uint dwDesiredAccess,
        uint dwShareMode,
        IntPtr lpSecurityAttributes,
        uint dwCreationDisposition,
        uint dwFlagsAndAttributes,
        IntPtr hTemplateFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DeviceIoControl(
        IntPtr hDevice,
        uint dwIoControlCode,
        ref DISPLAY_BRIGHTNESS lpInBuffer,
        uint nInBufferSize,
        IntPtr lpOutBuffer,
        uint nOutBufferSize,
        out uint lpBytesReturned,
        IntPtr lpOverlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DeviceIoControl(
        IntPtr hDevice,
        uint dwIoControlCode,
        IntPtr lpInBuffer,
        uint nInBufferSize,
        out DISPLAY_BRIGHTNESS lpOutBuffer,
        uint nOutBufferSize,
        out uint lpBytesReturned,
        IntPtr lpOverlapped);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    public int GetBrightness() => _cachedBrightness;

    private IntPtr EnsureLcdHandleLocked()
    {
        if (_lcdHandle != IntPtr.Zero && _lcdHandle != new IntPtr(-1))
        {
            return _lcdHandle;
        }
        if (_lcdProbeFailed) return IntPtr.Zero;

        IntPtr h = CreateFile(
            @"\\.\LCD",
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            IntPtr.Zero,
            OPEN_EXISTING,
            0,
            IntPtr.Zero);
        if (h == IntPtr.Zero || h == new IntPtr(-1))
        {
            _lcdProbeFailed = true;
            return IntPtr.Zero;
        }
        _lcdHandle = h;
        return _lcdHandle;
    }

    private bool TrySetBrightnessLcd(int percent)
    {
        lock (_lcdLock)
        {
            IntPtr h = EnsureLcdHandleLocked();
            if (h == IntPtr.Zero) return false;

            byte level = (byte)Math.Clamp(percent, 0, 100);
            var payload = new DISPLAY_BRIGHTNESS
            {
                ucDisplayPolicy = 3, // Apply to both AC & DC immediately
                ucACBrightness = level,
                ucDCBrightness = level
            };
            bool ok = DeviceIoControl(
                h,
                IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS,
                ref payload,
                (uint)Marshal.SizeOf<DISPLAY_BRIGHTNESS>(),
                IntPtr.Zero,
                0,
                out _,
                IntPtr.Zero);
            if (!ok)
            {
                // Re-open handle once on transient display reset
                CloseHandle(h);
                _lcdHandle = IntPtr.Zero;
            }
            return ok;
        }
    }

    private int ReadBrightnessWmiBlocking()
    {
        // Fast path: 0.05ms native \\.\LCD driver query
        lock (_lcdLock)
        {
            IntPtr h = EnsureLcdHandleLocked();
            if (h != IntPtr.Zero &&
                DeviceIoControl(
                    h,
                    IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS,
                    IntPtr.Zero,
                    0,
                    out var cur,
                    (uint)Marshal.SizeOf<DISPLAY_BRIGHTNESS>(),
                    out _,
                    IntPtr.Zero))
            {
                int val = cur.ucDisplayPolicy == 1 ? cur.ucACBrightness : cur.ucDCBrightness;
                return Math.Clamp(val, 0, 100);
            }
        }

        try
        {
            var locatorType = Type.GetTypeFromProgID("WbemScripting.SWbemLocator");
            if (locatorType is null) return 75;
            dynamic? locator = Activator.CreateInstance(locatorType);
            if (locator is null) return 75;
            dynamic services = locator.ConnectServer(".", @"root\wmi");
            dynamic items = services.ExecQuery("SELECT CurrentBrightness FROM WmiMonitorBrightness");
            foreach (dynamic item in items)
            {
                return Math.Clamp((int)item.CurrentBrightness, 0, 100);
            }
        }
        catch
        {
            // Desktop monitors may not expose WmiMonitorBrightness
        }
        return 75;
    }

    public void SetBrightness(int percent)
    {
        int clamped = Math.Clamp(percent, 0, 100);
        _cachedBrightness = clamped;
        Interlocked.Exchange(ref _lastSelfBrightnessTicks, DateTime.UtcNow.Ticks);
        Interlocked.Exchange(ref _pendingBrightness, clamped);

        if (Interlocked.CompareExchange(ref _brightnessWorkerRunning, 1, 0) == 0)
        {
            _ = Task.Run(DrainBrightnessQueue);
        }
    }

    private void DrainBrightnessQueue()
    {
        try
        {
            while (!_cts.IsCancellationRequested)
            {
                int target = Interlocked.Exchange(ref _pendingBrightness, -1);
                if (target < 0) break;

                // 1. Primary (~0.1ms instant hardware response): native \\.\LCD driver IOCTL
                if (TrySetBrightnessLcd(target))
                {
                    continue;
                }

                // 2. Fallback: WMI ExecMethod_ with Timeout=0 (instant, no 1s lag)
                try
                {
                    var locatorType = Type.GetTypeFromProgID("WbemScripting.SWbemLocator");
                    if (locatorType is null) continue;
                    dynamic? locator = Activator.CreateInstance(locatorType);
                    if (locator is null) continue;
                    dynamic services = locator.ConnectServer(".", @"root\wmi");
                    dynamic methods = services.ExecQuery("SELECT * FROM WmiMonitorBrightnessMethods");
                    foreach (dynamic m in methods)
                    {
                        dynamic methodObj = m.Methods_.Item("WmiSetBrightness");
                        dynamic inParams = methodObj.InParameters.SpawnInstance_();
                        inParams.Properties_.Item("Timeout").Value = 0;
                        inParams.Properties_.Item("Brightness").Value = target;
                        m.ExecMethod_("WmiSetBrightness", inParams);
                    }
                }
                catch
                {
                    // Ignore when monitor does not support backlight control
                }
            }
        }
        finally
        {
            Interlocked.Exchange(ref _brightnessWorkerRunning, 0);
            if (Volatile.Read(ref _pendingBrightness) >= 0 &&
                !_cts.IsCancellationRequested &&
                Interlocked.CompareExchange(ref _brightnessWorkerRunning, 1, 0) == 0)
            {
                _ = Task.Run(DrainBrightnessQueue);
            }
        }
    }

    public bool GetMicrophoneEnabled()
    {
        try
        {
            using var enumerator = new MMDeviceEnumerator();
            using var mic = enumerator.GetDefaultAudioEndpoint(DataFlow.Capture, Role.Communications);
            return !mic.AudioEndpointVolume.Mute;
        }
        catch
        {
            return true;
        }
    }

    public bool GetDarkMode()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                writable: false);
            if (key?.GetValue("AppsUseLightTheme") is int v)
            {
                return v == 0;
            }
        }
        catch
        {
            // Ignore registry errors
        }
        return true;
    }

    public (int Percent, bool Charging) GetBatteryStatus()
    {
        try
        {
            var ps = SystemInformation.PowerStatus;
            int pct = ps.BatteryLifePercent is >= 0f and <= 1f
                ? (int)Math.Round(ps.BatteryLifePercent * 100f)
                : 100;
            bool charging = ps.PowerLineStatus == PowerLineStatus.Online;
            return (Math.Clamp(pct, 0, 100), charging);
        }
        catch
        {
            return (100, true);
        }
    }

    public object ReadControlState()
    {
        var (batPct, batCharging) = GetBatteryStatus();
        return new
        {
            brightness = GetBrightness(),
            volume = GetVolume(),
            batteryPercent = batPct,
            batteryCharging = batCharging,
            wifiEnabled = _lastWifiEnabled,
            bluetoothEnabled = _lastBluetoothEnabled,
            micEnabled = GetMicrophoneEnabled(),
            darkMode = GetDarkMode()
        };
    }

    public async Task<object> ScanWifiNetworksAsync()
    {
        return await Task.Run(() =>
        {
            string? connectedSsid = null;
            bool wifiEnabled = true;

            string ifaceOut = RunSilentCommand("netsh", "wlan show interfaces");
            if (!string.IsNullOrWhiteSpace(ifaceOut))
            {
                if (ifaceOut.Contains("Software Off", StringComparison.OrdinalIgnoreCase) ||
                    ifaceOut.Contains("Hardware Off", StringComparison.OrdinalIgnoreCase))
                {
                    wifiEnabled = false;
                }
                var m = Regex.Match(ifaceOut, @"^\s*SSID\s*:\s*(.+)$", RegexOptions.Multiline);
                if (m.Success)
                {
                    connectedSsid = m.Groups[1].Value.Trim();
                }
            }

            var networks = new List<object>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            string scanOut = RunSilentCommand("netsh", "wlan show networks mode=bssid");
            string? currentSsid = null;
            int currentSignal = 3;

            void FlushCurrent()
            {
                if (string.IsNullOrWhiteSpace(currentSsid) || !seen.Add(currentSsid)) return;
                bool isConn = !string.IsNullOrWhiteSpace(connectedSsid) &&
                              string.Equals(currentSsid, connectedSsid, StringComparison.OrdinalIgnoreCase);
                networks.Add(new
                {
                    id = currentSsid,
                    name = currentSsid,
                    connected = isConn,
                    signalStrength = currentSignal
                });
            }

            foreach (string rawLine in scanOut.Split('\n'))
            {
                string line = rawLine.Trim();
                var ssidMatch = Regex.Match(line, @"^SSID\s+\d+\s*:\s*(.*)$");
                if (ssidMatch.Success)
                {
                    FlushCurrent();
                    currentSsid = ssidMatch.Groups[1].Value.Trim();
                    currentSignal = 3;
                    continue;
                }
                var sigMatch = Regex.Match(line, @"^Signal\s*:\s*(\d+)%");
                if (sigMatch.Success && int.TryParse(sigMatch.Groups[1].Value, out int pct))
                {
                    currentSignal = pct >= 75 ? 4 : pct >= 50 ? 3 : pct >= 25 ? 2 : 1;
                }
            }
            FlushCurrent();

            if (!string.IsNullOrWhiteSpace(connectedSsid) && seen.Add(connectedSsid))
            {
                networks.Insert(0, new
                {
                    id = connectedSsid,
                    name = connectedSsid,
                    connected = true,
                    signalStrength = 4
                });
            }

            _lastWifiEnabled = wifiEnabled;

            return (object)new
            {
                wifiEnabled,
                wifiScanStatus = "ready",
                wifiNetworks = networks
            };
        });
    }

    public async Task SetWifiEnabledAsync(bool enabled)
    {
        try
        {
            var access = await Radio.RequestAccessAsync();
            if (access != RadioAccessStatus.Allowed) return;
            var radios = await Radio.GetRadiosAsync();
            foreach (var r in radios)
            {
                if (r.Kind == RadioKind.WiFi)
                {
                    await r.SetStateAsync(enabled ? RadioState.On : RadioState.Off);
                    _lastWifiEnabled = enabled;
                }
            }
        }
        catch
        {
            // Ignore radio toggle errors
        }
    }

    public async Task SetBluetoothEnabledAsync(bool enabled)
    {
        try
        {
            var access = await Radio.RequestAccessAsync();
            if (access != RadioAccessStatus.Allowed) return;
            var radios = await Radio.GetRadiosAsync();
            foreach (var r in radios)
            {
                if (r.Kind == RadioKind.Bluetooth)
                {
                    await r.SetStateAsync(enabled ? RadioState.On : RadioState.Off);
                    _lastBluetoothEnabled = enabled;
                }
            }
        }
        catch
        {
            // Ignore radio toggle errors
        }
    }

    public async Task SetAirplaneModeAsync(bool airplaneOn)
    {
        try
        {
            var access = await Radio.RequestAccessAsync();
            if (access != RadioAccessStatus.Allowed) return;
            var radios = await Radio.GetRadiosAsync();
            var target = airplaneOn ? RadioState.Off : RadioState.On;
            foreach (var r in radios)
            {
                if (r.Kind is RadioKind.WiFi or RadioKind.Bluetooth)
                {
                    try { await r.SetStateAsync(target); } catch { }
                }
            }
            _lastWifiEnabled = !airplaneOn;
            _lastBluetoothEnabled = !airplaneOn;
        }
        catch
        {
            // Ignore radio toggle errors
        }
    }

    public async Task<object> ScanBluetoothDevicesAsync()
    {
        bool btEnabled = _lastBluetoothEnabled;
        try
        {
            var radios = await Radio.GetRadiosAsync();
            bool foundBt = false;
            foreach (var r in radios)
            {
                if (r.Kind == RadioKind.Bluetooth)
                {
                    btEnabled = r.State == RadioState.On;
                    foundBt = true;
                    break;
                }
            }
            if (!foundBt) btEnabled = false;
            _lastBluetoothEnabled = btEnabled;
        }
        catch
        {
            // Keep cached radio state if query fails
        }

        const string PropBattery = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2";
        var batteryByContainer = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

        try
        {
            var pnpDevices = await PnpObject.FindAllAsync(
                PnpObjectType.Device,
                new[] { "System.Devices.ContainerId", PropBattery });
            foreach (var pnp in pnpDevices)
            {
                if (pnp.Properties.TryGetValue(PropBattery, out object? rawBat) && rawBat is not null &&
                    pnp.Properties.TryGetValue("System.Devices.ContainerId", out object? rawCid) && rawCid is not null)
                {
                    int batVal = Convert.ToInt32(rawBat);
                    string cid = rawCid.ToString() ?? string.Empty;
                    if (batVal is >= 0 and <= 100 && !string.IsNullOrEmpty(cid))
                    {
                        batteryByContainer[cid] = batVal;
                    }
                }
            }
        }
        catch
        {
            // Battery PnP property is optional
        }

        string[] aepProps =
        [
            "System.Devices.Aep.IsConnected",
            "System.Devices.Aep.DeviceAddress",
            "System.Devices.Aep.Category",
            "System.Devices.Aep.ContainerId",
            PropBattery
        ];

        var byKey = new Dictionary<string, (string Id, string Name, bool Connected, string DeviceType, int? Battery)>(StringComparer.OrdinalIgnoreCase);

        async Task CollectSelectorAsync(string selector)
        {
            try
            {
                var found = await DeviceInformation.FindAllAsync(selector, aepProps);
                foreach (var d in found)
                {
                    if (string.IsNullOrWhiteSpace(d.Name)) continue;

                    bool connected = btEnabled &&
                        d.Properties.TryGetValue("System.Devices.Aep.IsConnected", out object? connObj) &&
                        connObj is true;

                    string addr = d.Properties.TryGetValue("System.Devices.Aep.DeviceAddress", out object? addrObj)
                        ? (addrObj?.ToString() ?? string.Empty)
                        : string.Empty;

                    string catRaw = string.Empty;
                    if (d.Properties.TryGetValue("System.Devices.Aep.Category", out object? catObj))
                    {
                        catRaw = catObj is string[] arr ? string.Join(",", arr) : (catObj?.ToString() ?? string.Empty);
                    }
                    string deviceType = MapBluetoothCategory(catRaw);

                    int? battery = null;
                    if (connected)
                    {
                        if (d.Properties.TryGetValue(PropBattery, out object? batObj) && batObj is not null)
                        {
                            int bv = Convert.ToInt32(batObj);
                            if (bv is >= 0 and <= 100) battery = bv;
                        }
                        if (battery is null &&
                            d.Properties.TryGetValue("System.Devices.Aep.ContainerId", out object? cidObj) &&
                            cidObj is not null &&
                            batteryByContainer.TryGetValue(cidObj.ToString() ?? string.Empty, out int pnpBat))
                        {
                            battery = pnpBat;
                        }
                    }

                    string dedupeKey = !string.IsNullOrWhiteSpace(addr) ? addr : d.Name;
                    if (byKey.TryGetValue(dedupeKey, out var existing))
                    {
                        // Prefer connected entry or one with battery / Classic Bluetooth ID
                        bool preferNew = (connected && !existing.Connected) ||
                                         (battery.HasValue && !existing.Battery.HasValue);
                        if (preferNew)
                        {
                            byKey[dedupeKey] = (d.Id, d.Name.Trim(), connected, deviceType != "Bluetooth" ? deviceType : existing.DeviceType, battery ?? existing.Battery);
                        }
                    }
                    else
                    {
                        byKey[dedupeKey] = (d.Id, d.Name.Trim(), connected, deviceType, battery);
                    }
                }
            }
            catch
            {
                // Ignore enumeration errors when BT stack is resetting
            }
        }

        await CollectSelectorAsync(BluetoothDevice.GetDeviceSelectorFromPairingState(true));
        await CollectSelectorAsync(BluetoothLEDevice.GetDeviceSelectorFromPairingState(true));

        var devices = byKey.Values
            .OrderByDescending(v => v.Connected)
            .ThenBy(v => v.Name, StringComparer.OrdinalIgnoreCase)
            .Select(v =>
            {
                if (v.Battery.HasValue)
                {
                    return (object)new
                    {
                        id = v.Id,
                        name = v.Name,
                        connected = v.Connected,
                        deviceType = v.DeviceType,
                        batteryPercent = v.Battery.Value
                    };
                }
                return (object)new
                {
                    id = v.Id,
                    name = v.Name,
                    connected = v.Connected,
                    deviceType = v.DeviceType
                };
            })
            .ToList();

        return new
        {
            bluetoothEnabled = btEnabled,
            bluetoothScanStatus = "ready",
            bluetoothDevices = devices
        };
    }

    private static string MapBluetoothCategory(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "Bluetooth";
        if (raw.Contains("Headset", StringComparison.OrdinalIgnoreCase) ||
            raw.Contains("Headphone", StringComparison.OrdinalIgnoreCase) ||
            raw.Contains("Audio", StringComparison.OrdinalIgnoreCase) ||
            raw.Contains("Speaker", StringComparison.OrdinalIgnoreCase))
        {
            return "Audio";
        }
        if (raw.Contains("Mouse", StringComparison.OrdinalIgnoreCase)) return "Mouse";
        if (raw.Contains("Keyboard", StringComparison.OrdinalIgnoreCase)) return "Keyboard";
        if (raw.Contains("Phone", StringComparison.OrdinalIgnoreCase)) return "Phone";
        if (raw.Contains("Game", StringComparison.OrdinalIgnoreCase) ||
            raw.Contains("Controller", StringComparison.OrdinalIgnoreCase))
        {
            return "Controller";
        }
        return "Bluetooth";
    }

    public async Task ToggleBluetoothDeviceAsync(string deviceId)
    {
        if (string.IsNullOrWhiteSpace(deviceId)) return;
        try
        {
            if (!_lastBluetoothEnabled)
            {
                await SetBluetoothEnabledAsync(true);
                await Task.Delay(500);
            }

            if (deviceId.StartsWith("BluetoothLE#", StringComparison.OrdinalIgnoreCase))
            {
                using var ble = await BluetoothLEDevice.FromIdAsync(deviceId);
                if (ble is null) return;
                if (ble.ConnectionStatus == BluetoothConnectionStatus.Disconnected)
                {
                    _ = await ble.GetGattServicesAsync(BluetoothCacheMode.Uncached);
                }
                return;
            }

            using var classic = await BluetoothDevice.FromIdAsync(deviceId);
            if (classic is null) return;

            if (classic.ConnectionStatus == BluetoothConnectionStatus.Connected)
            {
                DisconnectClassicBluetoothDevice(classic.BluetoothAddress);
                lock (_activeAudioConnections)
                {
                    foreach (var c in _activeAudioConnections)
                    {
                        try { c.Dispose(); } catch { }
                    }
                    _activeAudioConnections.Clear();
                }
            }
            else
            {
                // Wake Classic RFCOMM link
                try { _ = await classic.GetRfcommServicesAsync(BluetoothCacheMode.Uncached); } catch { }

                // Also attempt AudioPlaybackConnection if this device exposes an A2DP audio endpoint
                try
                {
                    var devInfo = await DeviceInformation.CreateFromIdAsync(deviceId, new[] { "System.Devices.Aep.ContainerId" });
                    if (devInfo.Properties.TryGetValue("System.Devices.Aep.ContainerId", out object? cidObj) && cidObj is not null)
                    {
                        string targetCid = cidObj.ToString() ?? string.Empty;
                        var audioInfos = await DeviceInformation.FindAllAsync(
                            AudioPlaybackConnection.GetDeviceSelector(),
                            new[] { "System.Devices.ContainerId" });
                        foreach (var ai in audioInfos)
                        {
                            if (ai.Properties.TryGetValue("System.Devices.ContainerId", out object? acid) &&
                                string.Equals(acid?.ToString(), targetCid, StringComparison.OrdinalIgnoreCase))
                            {
                                var conn = AudioPlaybackConnection.TryCreateFromId(ai.Id);
                                if (conn is not null)
                                {
                                    await conn.StartAsync();
                                    var openRes = await conn.OpenAsync();
                                    if (openRes.Status == AudioPlaybackConnectionOpenResultStatus.Success)
                                    {
                                        lock (_activeAudioConnections)
                                        {
                                            _activeAudioConnections.Add(conn);
                                        }
                                    }
                                    else
                                    {
                                        conn.Dispose();
                                    }
                                }
                                break;
                            }
                        }
                    }
                }
                catch
                {
                    // Non-audio devices or offline headsets skip cleanly
                }
            }
        }
        catch
        {
            // Ignore transient BT connect/disconnect errors
        }
    }

    private const uint IOCTL_BTH_DISCONNECT_DEVICE = 0x0041000C;

    [StructLayout(LayoutKind.Sequential)]
    private struct BLUETOOTH_FIND_RADIO_PARAMS
    {
        public uint dwSize;
    }

    [DllImport("BluetoothAPIs.dll", SetLastError = true)]
    private static extern IntPtr BluetoothFindFirstRadio(ref BLUETOOTH_FIND_RADIO_PARAMS pbtfrp, out IntPtr phRadio);

    [DllImport("BluetoothAPIs.dll", SetLastError = true)]
    private static extern bool BluetoothFindRadioClose(IntPtr hFind);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DeviceIoControl(
        IntPtr hDevice,
        uint dwIoControlCode,
        ref ulong lpInBuffer,
        uint nInBufferSize,
        IntPtr lpOutBuffer,
        uint nOutBufferSize,
        out uint lpBytesReturned,
        IntPtr lpOverlapped);

    private static void DisconnectClassicBluetoothDevice(ulong bluetoothAddress)
    {
        if (bluetoothAddress == 0) return;
        var param = new BLUETOOTH_FIND_RADIO_PARAMS { dwSize = (uint)Marshal.SizeOf<BLUETOOTH_FIND_RADIO_PARAMS>() };
        IntPtr hFind = BluetoothFindFirstRadio(ref param, out IntPtr hRadio);
        if (hFind == IntPtr.Zero) return;
        try
        {
            if (hRadio != IntPtr.Zero)
            {
                try
                {
                    ulong addr = bluetoothAddress;
                    DeviceIoControl(hRadio, IOCTL_BTH_DISCONNECT_DEVICE, ref addr, sizeof(ulong), IntPtr.Zero, 0, out _, IntPtr.Zero);
                }
                finally
                {
                    CloseHandle(hRadio);
                }
            }
        }
        finally
        {
            BluetoothFindRadioClose(hFind);
        }
    }

    public Task ConnectWifiAsync(string ssid)
    {
        if (string.IsNullOrWhiteSpace(ssid)) return Task.CompletedTask;
        string safe = ssid.Replace("\"", "");
        return Task.Run(() => RunSilentCommand("netsh", $"wlan connect name=\"{safe}\""));
    }

    private static string RunSilentCommand(string fileName, string arguments)
    {
        try
        {
            using var proc = Process.Start(new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = arguments,
                RedirectStandardOutput = true,
                UseShellExecute = false,
                CreateNoWindow = true
            });
            if (proc is null) return string.Empty;
            string output = proc.StandardOutput.ReadToEnd();
            proc.WaitForExit(2500);
            return output;
        }
        catch
        {
            return string.Empty;
        }
    }

    public object ReadSystemMetrics()
    {
        int cpu = 0;
        int disk = 0;
        try
        {
            if (_cpuCounter is not null) cpu = Math.Clamp((int)Math.Round(_cpuCounter.NextValue()), 0, 100);
            if (_diskCounter is not null) disk = Math.Clamp((int)Math.Round(_diskCounter.NextValue()), 0, 100);
        }
        catch
        {
            // Keep safe defaults
        }

        var mem = new Win32Interop.MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<Win32Interop.MEMORYSTATUSEX>() };
        double totalGb = 16.0;
        double usedGb = 0.0;
        int memPct = 0;

        if (Win32Interop.GlobalMemoryStatusEx(ref mem))
        {
            totalGb = Math.Round(mem.ullTotalPhys / (1024.0 * 1024.0 * 1024.0), 1);
            usedGb = Math.Round((mem.ullTotalPhys - mem.ullAvailPhys) / (1024.0 * 1024.0 * 1024.0), 1);
            memPct = (int)mem.dwMemoryLoad;
        }

        int diskFreeGb = 0;
        try
        {
            string sysRoot = Path.GetPathRoot(Environment.SystemDirectory) ?? @"C:\";
            var drive = new DriveInfo(sysRoot);
            if (drive.IsReady && drive.TotalSize > 0)
            {
                diskFreeGb = (int)Math.Round(drive.AvailableFreeSpace / (1024.0 * 1024.0 * 1024.0));
                disk = Math.Clamp(
                    (int)Math.Round((1.0 - (double)drive.AvailableFreeSpace / drive.TotalSize) * 100.0),
                    0,
                    100);
            }
        }
        catch
        {
            // Keep performance-counter fallback if system drive query fails
        }

        (int? tempC, string tempSource) = ReadHardwareTemperatureCelsius();

        return new
        {
            cpuPercent = cpu,
            cpuThreads = Environment.ProcessorCount,
            memoryPercent = memPct,
            memoryUsedGb = usedGb,
            memoryTotalGb = totalGb,
            diskPercent = disk,
            diskFreeGb = diskFreeGb,
            temperatureC = tempC,
            temperatureNote = tempSource,
            isSimulated = false
        };
    }

    private void InitThermalCounters()
    {
        try
        {
            var cat = new PerformanceCounterCategory("Thermal Zone Information");
            foreach (string instance in cat.GetInstanceNames())
            {
                try
                {
                    var counter = new PerformanceCounter("Thermal Zone Information", "Temperature", instance, readOnly: true);
                    _ = counter.NextValue();
                    _thermalCounters.Add(counter);
                }
                catch
                {
                    // Skip unreadable zone instance
                }
            }
        }
        catch
        {
            // Thermal Zone Information category not present on this machine
        }
    }

    private (int? TempC, string Source) ReadHardwareTemperatureCelsius()
    {
        // 1. Primary (0.05ms, Zero-Admin): Windows Thermal Zone Information Performance Counters (Kelvin -> Celsius)
        if (_thermalCounters.Count > 0)
        {
            double maxC = double.MinValue;
            foreach (var counter in _thermalCounters)
            {
                try
                {
                    float rawK = counter.NextValue();
                    double c = rawK - 273.15;
                    if (c is >= 15.0 and <= 115.0 && c > maxC)
                    {
                        maxC = c;
                    }
                }
                catch
                {
                    // Ignore transient counter hiccups
                }
            }
            if (maxC > double.MinValue)
            {
                return ((int)Math.Round(maxC), "System Thermal");
            }
        }

        // 2. Fallback (Zero-Admin WMI root\cimv2): Win32_PerfFormattedData_Counters_ThermalZoneInformation
        try
        {
            var locatorType = Type.GetTypeFromProgID("WbemScripting.SWbemLocator");
            if (locatorType is not null)
            {
                dynamic? locator = Activator.CreateInstance(locatorType);
                if (locator is not null)
                {
                    dynamic services = locator.ConnectServer(".", @"root\cimv2");
                    dynamic items = services.ExecQuery("SELECT Temperature FROM Win32_PerfFormattedData_Counters_ThermalZoneInformation");
                    double maxC = double.MinValue;
                    foreach (dynamic item in items)
                    {
                        double rawK = Convert.ToDouble(item.Temperature);
                        double c = rawK - 273.15;
                        if (c is >= 15.0 and <= 115.0 && c > maxC)
                        {
                            maxC = c;
                        }
                    }
                    if (maxC > double.MinValue)
                    {
                        return ((int)Math.Round(maxC), "System Thermal");
                    }
                }
            }
        }
        catch
        {
            // Ignore WMI thermal query errors
        }

        // 3. Fallback (Zero-Admin NVIDIA NVML direct DLL call, zero process spawns)
        if (TryReadNvmlGpuTemp(out int gpuTempC))
        {
            return (gpuTempC, "GPU Thermal");
        }

        return (null, "Sensor unavailable");
    }

    private bool TryReadNvmlGpuTemp(out int tempC)
    {
        tempC = 0;
        try
        {
            if (!_nvmlChecked)
            {
                _nvmlChecked = true;
                if (nvmlInit_v2() == 0 && nvmlDeviceGetHandleByIndex_v2(0, out IntPtr handle) == 0 && handle != IntPtr.Zero)
                {
                    _nvmlDeviceHandle = handle;
                    _nvmlAvailable = true;
                }
            }

            if (_nvmlAvailable && _nvmlDeviceHandle != IntPtr.Zero &&
                nvmlDeviceGetTemperature(_nvmlDeviceHandle, 0, out uint rawTemp) == 0 &&
                rawTemp is >= 15 and <= 115)
            {
                tempC = (int)rawTemp;
                return true;
            }
        }
        catch
        {
            _nvmlAvailable = false;
        }
        return false;
    }

    [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int nvmlInit_v2();

    [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int nvmlDeviceGetHandleByIndex_v2(uint index, out IntPtr device);

    [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
    private static extern int nvmlDeviceGetTemperature(IntPtr device, uint sensorType, out uint temp);

    public void Dispose()
    {
        try
        {
            _cts.Cancel();
        }
        catch
        {
            // Ignore
        }
        try
        {
            if (_defaultRenderDevice is not null)
            {
                _defaultRenderDevice.AudioEndpointVolume.OnVolumeNotification -= OnHardwareVolumeNotification;
            }
        }
        catch
        {
            // Ignore
        }
        _defaultRenderDevice?.Dispose();
        _audioEnumerator?.Dispose();
        _cpuCounter?.Dispose();
        _diskCounter?.Dispose();
        foreach (var tc in _thermalCounters)
        {
            try { tc.Dispose(); } catch { }
        }
        _thermalCounters.Clear();
        lock (_lcdLock)
        {
            if (_lcdHandle != IntPtr.Zero && _lcdHandle != new IntPtr(-1))
            {
                CloseHandle(_lcdHandle);
                _lcdHandle = IntPtr.Zero;
            }
        }
        lock (_activeAudioConnections)
        {
            foreach (var c in _activeAudioConnections)
            {
                try { c.Dispose(); } catch { }
            }
            _activeAudioConnections.Clear();
        }
        _cts.Dispose();
    }
}
