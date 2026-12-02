import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../../context/AppContext';
import { formatMMSS } from '../../../lib/priority';
import { captureScreenFrameBlob, extractTextFromImage } from '../../../lib/ocr';
import {
  AirplaneIcon,
  BluetoothIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EyedropperIcon,
  LockIcon,
  MicIcon,
  MicOffIcon,
  MoonIcon,
  RefreshIcon,
  ScreenRecordIcon,
  SunIcon,
  TextScanIcon,
  VolumeIcon,
  WifiIcon,
} from '../../Icons';

type ControlSubPage = 'main' | 'wifi' | 'bluetooth' | 'ocr';

interface VerticalSliderProps {
  label: string;
  value: number;
  icon: React.ReactNode;
  isLiquid: boolean;
  onChange: (val: number) => void;
}

const VerticalSlider: React.FC<VerticalSliderProps> = ({
  label,
  value,
  icon,
  isLiquid,
  onChange,
}) => {
  const handlePointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = 1 - (e.clientY - rect.top) / rect.height;
    onChange(Math.max(0, Math.min(100, Math.round(ratio * 100))));
  };

  return (
    <div className="flex flex-col items-center h-full">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          handlePointer(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 1) handlePointer(e);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
            e.preventDefault();
            onChange(Math.min(100, value + 5));
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
            e.preventDefault();
            onChange(Math.max(0, value - 5));
          }
        }}
        className={`relative w-[22px] flex-1 rounded-full overflow-hidden select-none cursor-pointer flex flex-col justify-end ${
          isLiquid ? 'liquid-frosted-surface' : 'bg-[#1F1F26]'
        }`}
      >
        <div
          className="w-full bg-white rounded-b-full transition-[height] duration-75"
          style={{ height: `${value}%` }}
        />
      </div>

      <div className="flex flex-col items-center gap-0.5 mt-2 text-[var(--mw-island-fg)]">
        {icon}
        <span className="text-[11px] font-semibold tabular-nums text-[var(--mw-island-fg)] leading-tight">
          {value}
        </span>
      </div>
    </div>
  );
};

export const ControlPanel: React.FC = () => {
  const {
    settings,
    control,
    setBrightness,
    setVolume,
    toggleWifi,
    toggleBluetooth,
    toggleAirplane,
    toggleDarkMode,
    toggleMic,
    rescanWifi,
    connectWifi,
    rescanBluetooth,
    toggleBluetoothDevice,
    pickScreenColor,
    lockWorkstation,
    screenRecord,
    toggleScreenRecord,
    triggerHud,
    createNoteWithContent,
    setActiveTab,
  } = useApp();

  const [subPage, setSubPage] = useState<ControlSubPage>('main');
  const isLiquid = settings.islandTheme === 'liquid';
  const tileSurface = isLiquid ? 'liquid-frosted-btn' : 'bg-[#141418] hover:bg-[#1F1F26]';
  const subPageSurface = isLiquid ? 'liquid-frosted-surface' : 'bg-[#141418]';

  // Pict to Text (OCR) state
  const [ocrStatus, setOcrStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrText, setOcrText] = useState('');
  const [ocrMeta, setOcrMeta] = useState('');
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const ocrFileRef = useRef<HTMLInputElement | null>(null);

  const runOcrOnBlob = useCallback(
    async (blob: Blob | File) => {
      setOcrStatus('loading');
      setOcrProgress(0);
      setOcrError(null);
      setCopiedNotice(false);
      try {
        const res = await extractTextFromImage(blob, (pct) => setOcrProgress(pct));
        if (!res.text) {
          setOcrText('');
          setOcrMeta(res.engineLabel);
          setOcrStatus('error');
          setOcrError('No readable text detected in this image. Try a clearer crop.');
          return;
        }
        setOcrText(res.text);
        setOcrMeta(res.engineLabel);
        setOcrStatus('ready');
        try {
          await navigator.clipboard.writeText(res.text);
          setCopiedNotice(true);
          triggerHud({ kind: 'info', label: 'Scanned text copied to clipboard' });
        } catch {
          // Clipboard write may require direct user gesture
        }
      } catch (err) {
        setOcrStatus('error');
        setOcrError(
          err instanceof Error ? err.message : 'Failed to extract text from image.'
        );
      }
    },
    [triggerHud]
  );

  // Support Ctrl+V image paste directly while Pict to Text view is open
  useEffect(() => {
    if (subPage !== 'ocr') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void runOcrOnBlob(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [runOcrOnBlob, subPage]);

  const handleCaptureScreenForOcr = async () => {
    try {
      const frame = await captureScreenFrameBlob();
      if (frame) {
        await runOcrOnBlob(frame);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'NotAllowedError') return;
      setOcrStatus('error');
      setOcrError('Screen capture was cancelled or unavailable.');
    }
  };

  const handleCopyOcrText = async () => {
    if (!ocrText) return;
    try {
      await navigator.clipboard.writeText(ocrText);
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleSendOcrToNotes = () => {
    if (!ocrText) return;
    const firstLine = ocrText.split('\n')[0]?.slice(0, 32) || 'Scanned Text';
    createNoteWithContent(firstLine, ocrText);
    setActiveTab('notes');
  };

  if (subPage === 'ocr') {
    return (
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f && f.type.startsWith('image/')) {
            void runOcrOnBlob(f);
          }
        }}
        className={`h-full flex flex-col rounded-[16px] p-3.5 text-white ${subPageSurface}`}
      >
        <input
          ref={ocrFileRef}
          type="file"
          accept="image/*"
          className="sr-only"
          aria-label="Choose an image to scan text"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void runOcrOnBlob(f);
            e.target.value = '';
          }}
        />

        <div className="flex items-center justify-between pb-2.5 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSubPage('main')}
              aria-label="Back to Control Center"
              className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[#A8A8B3] hover:text-white hover:bg-white/10"
            >
              <ChevronLeftIcon size={16} />
            </button>
            <TextScanIcon size={17} className="text-[#5AC8FA]" />
            <h2 className="text-[13.5px] font-semibold text-white">Pict to Text</h2>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCaptureScreenForOcr()}
              disabled={ocrStatus === 'loading'}
              className="px-2.5 py-1 rounded-[8px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[11.5px] font-semibold transition-colors"
            >
              Capture screen
            </button>
            <button
              type="button"
              onClick={() => ocrFileRef.current?.click()}
              disabled={ocrStatus === 'loading'}
              className="px-2.5 py-1 rounded-[8px] bg-[#1F1F26] hover:bg-[#2B2B35] text-white text-[11.5px] font-medium transition-colors"
            >
              Upload
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 pt-2.5 flex flex-col">
          {ocrStatus === 'idle' && (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-6 rounded-[13px] border border-dashed border-white/18">
              <TextScanIcon size={24} className="text-white/85" />
              <p className="text-[13px] font-semibold text-white mt-2">
                Paste screenshot (Ctrl + V) or drop image
              </p>
              <p className="text-[11.5px] text-[#D2D2DC] mt-1 max-w-[360px]">
                Auto-inverts dark mode screenshots and upscales small text for sharp extraction.
              </p>
            </div>
          )}

          {ocrStatus === 'loading' && (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
              <p className="text-[13px] font-semibold text-white">
                Extracting text... {ocrProgress > 0 ? `${ocrProgress}%` : ''}
              </p>
              <div className="w-[220px] h-[5px] rounded-full bg-white/14 mt-3 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#5AC8FA] transition-[width] duration-150"
                  style={{ width: `${Math.max(12, ocrProgress)}%` }}
                />
              </div>
              <p className="text-[11px] text-[#D2D2DC] mt-2">
                Applying Smart Pre-Processing before scan
              </p>
            </div>
          )}

          {ocrStatus === 'error' && (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
              <p className="text-[12.5px] font-medium text-[#FF6961]">
                {ocrError ?? 'Could not scan text from this image.'}
              </p>
              <button
                type="button"
                onClick={() => setOcrStatus('idle')}
                className="mt-3 px-3 py-1.5 rounded-[9px] bg-[#1F1F26] hover:bg-[#2B2B35] text-white text-[12px] font-medium"
              >
                Try another image
              </button>
            </div>
          )}

          {ocrStatus === 'ready' && (
            <div className="flex-1 min-h-0 flex flex-col gap-2">
              <textarea
                aria-label="Extracted text"
                value={ocrText}
                onChange={(e) => setOcrText(e.target.value)}
                className="flex-1 w-full rounded-[11px] bg-[#1F1F26] p-2.5 text-[12.5px] leading-relaxed text-white resize-none mw-no-scrollbar outline-none focus:outline-none focus-visible:outline-none"
              />
              <div className="flex items-center justify-between gap-2 shrink-0">
                <span className="text-[10.5px] text-[#D2D2DC] truncate">{ocrMeta}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setOcrStatus('idle')}
                    className="px-2.5 py-1 rounded-[8px] bg-[#1F1F26] hover:bg-[#2B2B35] text-[#D2D2DC] hover:text-white text-[11.5px] font-medium"
                  >
                    New
                  </button>
                  <button
                    type="button"
                    onClick={handleSendOcrToNotes}
                    className="px-2.5 py-1 rounded-[8px] bg-[#1F1F26] hover:bg-[#2B2B35] text-white text-[11.5px] font-medium"
                  >
                    Save to Notes
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyOcrText()}
                    className="px-3 py-1 rounded-[8px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[11.5px] font-semibold"
                  >
                    {copiedNotice ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (subPage === 'wifi') {
    return (
      <div className={`h-full flex flex-col rounded-[16px] p-3.5 text-white ${subPageSurface}`}>
        <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSubPage('main')}
              aria-label="Back to Control Center"
              className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[#A8A8B3] hover:text-white hover:bg-white/10"
            >
              <ChevronLeftIcon size={16} />
            </button>
            <WifiIcon size={16} className="text-[#5AC8FA]" />
            <h2 className="text-[13.5px] font-semibold text-white">Wi-Fi Networks</h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={rescanWifi}
              disabled={control.wifiScanStatus === 'loading'}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[#1F1F26] hover:bg-[#2B2B35] text-[12px] text-white font-medium"
            >
              <RefreshIcon
                size={13}
                className={control.wifiScanStatus === 'loading' ? 'animate-spin' : ''}
              />
              <span>{control.wifiScanStatus === 'loading' ? 'Scanning...' : 'Scan again'}</span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={control.wifiEnabled}
              aria-label="Toggle Wi-Fi radio"
              onClick={toggleWifi}
              className={`px-2.5 py-1 rounded-[8px] text-[12px] font-semibold transition-colors ${
                control.wifiEnabled
                  ? 'bg-[#0066D6] text-white'
                  : 'bg-[#1F1F26] text-[#A8A8B3]'
              }`}
            >
              {control.wifiEnabled ? 'On' : 'Off'}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto mw-scroll pt-2.5 space-y-1.5">
          {!control.wifiEnabled ? (
            <div className="h-full flex flex-col items-center justify-center text-center">
              <p className="text-[13px] text-[#D2D2DC]">Wi-Fi is turned off.</p>
              <button
                type="button"
                onClick={toggleWifi}
                className="mt-2 px-3 py-1 rounded-[8px] bg-[#0066D6] text-white text-[12px] font-medium"
              >
                Turn on Wi-Fi
              </button>
            </div>
          ) : control.wifiScanStatus === 'loading' ? (
            <div className="h-full flex items-center justify-center text-[12.5px] text-[#D2D2DC]">
              Scanning nearby Wi-Fi networks...
            </div>
          ) : control.wifiNetworks.length === 0 ? (
            <div className="h-full flex items-center justify-center text-[12.5px] text-[#D2D2DC]">
              No Wi-Fi networks detected. Click Scan again.
            </div>
          ) : (
            control.wifiNetworks.map((net) => (
              <button
                key={net.id}
                type="button"
                onClick={() => connectWifi(net.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-[12px] text-left transition-colors ${
                  net.connected
                    ? 'bg-[#0066D6]/25 border border-[#5AC8FA]/40'
                    : 'bg-[#1F1F26] hover:bg-[#2B2B35] border border-transparent'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <WifiIcon
                    size={16}
                    className={net.connected ? 'text-[#5AC8FA]' : 'text-[#A8A8B3]'}
                  />
                  <div>
                    <p className="text-[13px] font-medium text-white">{net.name}</p>
                    <p className="text-[11px] text-[#A8A8B3]">
                      {net.connected ? 'Connected' : `Signal ${net.signalStrength ?? 3}/4`}
                    </p>
                  </div>
                </div>
                <span className="text-[11.5px] font-semibold text-[#5AC8FA]">
                  {net.connected ? 'Active' : 'Connect'}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    );
  }

  if (subPage === 'bluetooth') {
    return (
      <div className={`h-full flex flex-col rounded-[16px] p-3.5 text-white ${subPageSurface}`}>
        <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSubPage('main')}
              aria-label="Back to Control Center"
              className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[#A8A8B3] hover:text-white hover:bg-white/10"
            >
              <ChevronLeftIcon size={16} />
            </button>
            <BluetoothIcon size={16} className="text-[#5AC8FA]" />
            <h2 className="text-[13.5px] font-semibold text-white">Bluetooth Devices</h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={rescanBluetooth}
              disabled={control.bluetoothScanStatus === 'loading'}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[#1F1F26] hover:bg-[#2B2B35] text-[12px] text-white font-medium"
            >
              <RefreshIcon
                size={13}
                className={control.bluetoothScanStatus === 'loading' ? 'animate-spin' : ''}
              />
              <span>
                {control.bluetoothScanStatus === 'loading' ? 'Scanning...' : 'Scan again'}
              </span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={control.bluetoothEnabled}
              aria-label="Toggle Bluetooth radio"
              onClick={toggleBluetooth}
              className={`px-2.5 py-1 rounded-[8px] text-[12px] font-semibold transition-colors ${
                control.bluetoothEnabled
                  ? 'bg-[#0066D6] text-white'
                  : 'bg-[#1F1F26] text-[#A8A8B3]'
              }`}
            >
              {control.bluetoothEnabled ? 'On' : 'Off'}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto mw-scroll pt-2.5 space-y-1.5">
          {!control.bluetoothEnabled ? (
            <div className="h-full flex flex-col items-center justify-center text-center">
              <p className="text-[13px] text-[#D2D2DC]">Bluetooth is turned off.</p>
              <button
                type="button"
                onClick={toggleBluetooth}
                className="mt-2 px-3 py-1 rounded-[8px] bg-[#0066D6] text-white text-[12px] font-medium"
              >
                Turn on Bluetooth
              </button>
            </div>
          ) : control.bluetoothScanStatus === 'loading' ? (
            <div className="h-full flex items-center justify-center text-[12.5px] text-[#D2D2DC]">
              Scanning nearby Bluetooth devices...
            </div>
          ) : control.bluetoothDevices.length === 0 ? (
            <div className="h-full flex items-center justify-center text-[12.5px] text-[#D2D2DC]">
              No paired or nearby Bluetooth devices found.
            </div>
          ) : (
            control.bluetoothDevices.map((dev) => (
              <button
                key={dev.id}
                type="button"
                onClick={() => toggleBluetoothDevice(dev.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-[12px] text-left transition-colors ${
                  dev.connected
                    ? 'bg-[#0066D6]/25 border border-[#5AC8FA]/40'
                    : 'bg-[#1F1F26] hover:bg-[#2B2B35] border border-transparent'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <BluetoothIcon
                    size={16}
                    className={dev.connected ? 'text-[#5AC8FA]' : 'text-[#A8A8B3]'}
                  />
                  <div>
                    <p className="text-[13px] font-medium text-white">{dev.name}</p>
                    <p className="text-[11px] text-[#A8A8B3]">
                      {dev.deviceType ?? 'Device'}
                      {dev.batteryPercent !== undefined ? `, ${dev.batteryPercent}% battery` : ''}
                    </p>
                  </div>
                </div>
                <span className="text-[11.5px] font-semibold text-[#5AC8FA]">
                  {dev.connected ? 'Disconnect' : 'Connect'}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    );
  }

  const connectedWifi = control.wifiNetworks.find((n) => n.connected)?.name ?? 'Not connected';
  const connectedBtCount = control.bluetoothDevices.filter((d) => d.connected).length;

  return (
    <div className="h-full grid grid-cols-12 gap-3.5">
      {/* Left: Control Tiles */}
      <div className="col-span-10 flex flex-col gap-2.5">
        {/* Row 1: Wi-Fi & Bluetooth drill-down tiles */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setSubPage('wifi')}
            className={`flex items-center justify-between p-3 rounded-[16px] text-left transition-colors ${tileSurface}`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                  control.wifiEnabled ? 'bg-[#0066D6] text-white' : 'bg-[#2B2B35] text-[#A8A8B3]'
                }`}
              >
                <WifiIcon size={17} />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-white">Wi-Fi</p>
                <p className="text-[11px] text-[#D2D2DC] truncate">
                  {control.wifiEnabled ? connectedWifi : 'Off'}
                </p>
              </div>
            </div>
            <ChevronRightIcon size={15} className="text-white/70 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setSubPage('bluetooth')}
            className={`flex items-center justify-between p-3 rounded-[16px] text-left transition-colors ${tileSurface}`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                  control.bluetoothEnabled
                    ? 'bg-[#0066D6] text-white'
                    : 'bg-[#2B2B35] text-[#A8A8B3]'
                }`}
              >
                <BluetoothIcon size={17} />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-white">Bluetooth</p>
                <p className="text-[11px] text-[#D2D2DC] truncate">
                  {control.bluetoothEnabled ? `${connectedBtCount} connected` : 'Off'}
                </p>
              </div>
            </div>
            <ChevronRightIcon size={15} className="text-white/70 shrink-0" />
          </button>
        </div>

        {/* Row 2: Airplane | Dark Mode | Microphone */}
        <div className="grid grid-cols-3 gap-2.5 flex-1">
          <button
            type="button"
            aria-pressed={control.airplaneMode}
            onClick={toggleAirplane}
            className={`flex flex-col items-center justify-center text-center gap-1.5 p-2.5 rounded-[16px] transition-colors ${
              control.airplaneMode
                ? isLiquid
                  ? 'bg-[#FF9F0A]/92 text-black'
                  : 'bg-[#FF9F0A] text-black'
                : `${tileSurface} text-white`
            }`}
          >
            <AirplaneIcon size={23} />
            <div>
              <p className="text-[12px] font-semibold leading-tight">Airplane</p>
              <p
                className={`text-[10.5px] mt-0.5 ${
                  control.airplaneMode ? 'text-black/80' : 'text-[#D2D2DC]'
                }`}
              >
                {control.airplaneMode ? 'Enabled' : 'Off'}
              </p>
            </div>
          </button>

          <button
            type="button"
            aria-pressed={control.darkMode}
            onClick={toggleDarkMode}
            className={`flex flex-col items-center justify-center text-center gap-1.5 p-2.5 rounded-[16px] transition-colors ${
              control.darkMode
                ? isLiquid
                  ? 'bg-white/92 text-black'
                  : 'bg-white text-black'
                : `${tileSurface} text-white`
            }`}
          >
            <MoonIcon size={23} />
            <div>
              <p className="text-[12px] font-semibold leading-tight">Dark Mode</p>
              <p
                className={`text-[10.5px] mt-0.5 ${
                  control.darkMode ? 'text-black/75' : 'text-[#D2D2DC]'
                }`}
              >
                {control.darkMode ? 'On' : 'Light'}
              </p>
            </div>
          </button>

          <button
            type="button"
            aria-pressed={!control.micEnabled}
            onClick={toggleMic}
            className={`flex flex-col items-center justify-center text-center gap-1.5 p-2.5 rounded-[16px] transition-colors ${
              !control.micEnabled
                ? isLiquid
                  ? 'bg-[#E0281E]/92 text-white'
                  : 'bg-[#E0281E] text-white'
                : `${tileSurface} text-white`
            }`}
          >
            {control.micEnabled ? <MicIcon size={23} /> : <MicOffIcon size={23} />}
            <div>
              <p className="text-[12px] font-semibold leading-tight">Microphone</p>
              <p className="text-[10.5px] mt-0.5 text-white/90">
                {control.micEnabled ? 'Active' : 'Muted'}
              </p>
            </div>
          </button>
        </div>

        {/* Row 3 (exact order): Record -> Pict to Text -> Color Picker -> Lock */}
        <div className="grid grid-cols-4 gap-2 h-[66px] shrink-0">
          <button
            type="button"
            aria-pressed={screenRecord.status !== 'idle'}
            onClick={() => void toggleScreenRecord()}
            className={`flex flex-col items-center justify-center gap-1.5 px-2 rounded-[15px] text-center transition-colors ${
              screenRecord.status !== 'idle'
                ? isLiquid
                  ? 'bg-[#E0281E]/92 text-white'
                  : 'bg-[#E0281E] text-white'
                : `${tileSurface} text-white`
            }`}
          >
            <ScreenRecordIcon size={21} className="shrink-0" />
            <span className="text-[11px] font-semibold leading-tight tabular-nums">
              {screenRecord.status === 'recording'
                ? `Stop ${formatMMSS(screenRecord.elapsedSec)}`
                : screenRecord.status === 'countdown'
                  ? `In ${screenRecord.countdownSec}s`
                  : 'Record'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubPage('ocr')}
            className={`flex flex-col items-center justify-center gap-1.5 px-2 rounded-[15px] text-white text-center transition-colors ${tileSurface}`}
          >
            <TextScanIcon size={21} className="shrink-0" />
            <span className="text-[11px] font-semibold leading-tight">Pict to Text</span>
          </button>

          <button
            type="button"
            onClick={() => void pickScreenColor()}
            className={`flex flex-col items-center justify-center gap-1.5 px-2 rounded-[15px] text-white text-center transition-colors ${tileSurface}`}
          >
            <EyedropperIcon size={20} className="shrink-0" />
            <span className="text-[11px] font-semibold leading-tight">Color Picker</span>
          </button>

          <button
            type="button"
            onClick={lockWorkstation}
            className={`flex flex-col items-center justify-center gap-1.5 px-2 rounded-[15px] text-white text-center transition-colors ${tileSurface}`}
          >
            <LockIcon size={19} className="shrink-0" />
            <span className="text-[11px] font-semibold leading-tight">Lock</span>
          </button>
        </div>
      </div>

      {/* Right: Containerless ultra-slim Vertical Brightness & Volume sliders */}
      <div className="col-span-2 flex items-stretch justify-center gap-4 py-1">
        <VerticalSlider
          label="Brightness"
          value={control.brightness}
          icon={<SunIcon size={15} />}
          isLiquid={isLiquid}
          onChange={(v) => setBrightness(v, false)}
        />
        <VerticalSlider
          label="Volume"
          value={control.volume}
          icon={<VolumeIcon size={15} level={control.volume} />}
          isLiquid={isLiquid}
          onChange={(v) => setVolume(v, false)}
        />
      </div>
    </div>
  );
};
