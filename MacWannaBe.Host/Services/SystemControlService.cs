using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;
using NAudio.CoreAudioApi;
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
        Interlocked.Exchange(ref _lastSelfVolumeTicks, DateTime.UtcNow.Ticks);
        _ = Task.Run(() =>
        {
            try
            {
                if (_defaultRenderDevice is not null)
                {
                    _defaultRenderDevice.AudioEndpointVolume.Mute = false;
                    _defaultRenderDevice.AudioEndpointVolume.MasterVolumeLevelScalar = clamped / 100f;
                    return;
                }
                using var enumerator = new MMDeviceEnumerator();
                using var device = enumerator.GetDefaultAudioEndpoint(DataFlow.Render, Role.Multimedia);
                device.AudioEndpointVolume.Mute = false;
                device.AudioEndpointVolume.MasterVolumeLevelScalar = clamped / 100f;
            }
            catch
            {
                // Ignore when no audio endpoint is active
            }
        });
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

    public int GetBrightness() => _cachedBrightness;

    private static int ReadBrightnessWmiBlocking()
    {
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
        _ = Task.Run(() =>
        {
            try
            {
                var locatorType = Type.GetTypeFromProgID("WbemScripting.SWbemLocator");
                if (locatorType is null) return;
                dynamic? locator = Activator.CreateInstance(locatorType);
                if (locator is null) return;
                dynamic services = locator.ConnectServer(".", @"root\wmi");
                dynamic methods = services.ExecQuery("SELECT * FROM WmiMonitorBrightnessMethods");
                foreach (dynamic m in methods)
                {
                    m.WmiSetBrightness(1, (byte)clamped);
                }
            }
            catch
            {
                // Ignore when monitor does not support WMI backlight control
            }
        });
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

            return (object)new
            {
                wifiEnabled,
                wifiScanStatus = "ready",
                wifiNetworks = networks
            };
        });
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
        _cts.Dispose();
    }
}
