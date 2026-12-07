import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../../../context/AppContext';
import type { ControlSubPage } from '../../../types';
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

type DetailTarget = Exclude<ControlSubPage, 'main'>;
type MorphPhase = 'expanding' | 'open' | 'fading-out' | 'shrinking';

interface MorphRect {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius: number;
}

interface MorphState {
  target: DetailTarget;
  origin: MorphRect;
  fullWidth: number;
  fullHeight: number;
  phase: MorphPhase;
}

const EXPAND_SPRING = {
  type: 'spring' as const,
  stiffness: 285,
  damping: 27,
  mass: 0.86,
};

const SHRINK_SPRING = {
  type: 'spring' as const,
  stiffness: 330,
  damping: 32,
  mass: 0.8,
};

interface VerticalSliderProps {
  label: string;
  value: number;
  renderIcon: (liveValue: number) => React.ReactNode;
  getIconColorClass: (liveValue: number) => string;
  trackClassName: string;
  onChange: (val: number) => void;
}

const VerticalSlider: React.FC<VerticalSliderProps> = ({
  label,
  value,
  renderIcon,
  getIconColorClass,
  trackClassName,
  onChange,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragPercent, setDragPercent] = useState<number | null>(null);
  const lastEmitAtRef = useRef<number>(0);
  const lastEmittedValRef = useRef<number>(value);

  const visualPercent = dragPercent ?? value;
  const displayInt = Math.round(visualPercent);
  const isDragging = dragPercent !== null;

  const computePercentFromClientY = (clientY: number): number => {
    const track = trackRef.current;
    if (!track) return visualPercent;
    const rect = track.getBoundingClientRect();
    if (rect.height <= 0) return visualPercent;
    const ratio = 1 - (clientY - rect.top) / rect.height;
    return Math.max(0, Math.min(100, ratio * 100));
  };

  const emitThrottled = (nextInt: number, force = false) => {
    const now = performance.now();
    if (force || (nextInt !== lastEmittedValRef.current && now - lastEmitAtRef.current >= 28)) {
      lastEmitAtRef.current = now;
      lastEmittedValRef.current = nextInt;
      onChange(nextInt);
    }
  };

  // Push slightly past 100% strictly at 0 to prevent subpixel white fringe on fractional DPI displays
  const translateYPercent = visualPercent <= 0.05 ? 102 : 100 - visualPercent;

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={displayInt}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const nextFloat = computePercentFromClientY(e.clientY);
        setDragPercent(nextFloat);
        emitThrottled(Math.round(nextFloat), true);
      }}
      onPointerMove={(e) => {
        if (dragPercent !== null || e.buttons === 1) {
          const nextFloat = computePercentFromClientY(e.clientY);
          setDragPercent(nextFloat);
          emitThrottled(Math.round(nextFloat), false);
        }
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
        const finalFloat = computePercentFromClientY(e.clientY);
        emitThrottled(Math.round(finalFloat), true);
        setDragPercent(null);
      }}
      onPointerCancel={() => {
        setDragPercent(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
          e.preventDefault();
          onChange(Math.min(100, displayInt + 5));
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
          e.preventDefault();
          onChange(Math.max(0, displayInt - 5));
        }
      }}
      className={`relative w-[44px] h-full rounded-full overflow-hidden select-none cursor-pointer touch-none shrink-0 ${trackClassName}`}
    >
      <div
        aria-hidden="true"
        className={`absolute inset-0 rounded-t-[22px] bg-white will-change-transform ${
          isDragging ? 'transition-none' : 'transition-transform duration-150 ease-out'
        }`}
        style={{
          transform: `translateY(${translateYPercent.toFixed(2)}%)`,
        }}
      />
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-0 h-[44px] flex items-center justify-center z-10 transition-colors duration-200 ${getIconColorClass(
          visualPercent
        )}`}
      >
        {renderIcon(displayInt)}
      </div>
    </div>
  );
};

export const ControlPanel: React.FC = () => {
  const {
    settings,
    control,
    controlSubPage,
    setControlSubPage,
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

  const panelRef = useRef<HTMLDivElement | null>(null);
  const morphTimersRef = useRef<number[]>([]);
  const [morph, setMorph] = useState<MorphState | null>(null);

  const clearMorphTimers = useCallback(() => {
    for (const id of morphTimersRef.current) {
      window.clearTimeout(id);
    }
    morphTimersRef.current = [];
  }, []);

  useEffect(() => () => clearMorphTimers(), [clearMorphTimers]);

  // If Escape (in DynamicIsland) closes controlSubPage directly, run the smooth shrink-back transition
  useEffect(() => {
    if (
      controlSubPage === 'main' &&
      morph &&
      morph.phase !== 'shrinking' &&
      morph.phase !== 'fading-out'
    ) {
      clearMorphTimers();
      setMorph((prev) => (prev ? { ...prev, phase: 'shrinking' } : null));
      const doneTimer = window.setTimeout(() => {
        setMorph(null);
      }, 240);
      morphTimersRef.current.push(doneTimer);
    }
  }, [clearMorphTimers, controlSubPage, morph]);

  const openDetail = useCallback(
    (target: DetailTarget, triggerEl: HTMLElement | null) => {
      clearMorphTimers();
      const panelEl = panelRef.current;
      const fullWidth = panelEl?.clientWidth || 640;
      const fullHeight = target === 'ocr' ? 232 : 272;
      const startRadius = target === 'ocr' ? 32 : 30;

      let origin: MorphRect = {
        left: target === 'bluetooth' ? Math.round(fullWidth * 0.42) : 0,
        top: target === 'ocr' ? 83 : 3,
        width: target === 'ocr' ? 64 : 257,
        height: target === 'ocr' ? 64 : 60,
        borderRadius: startRadius,
      };

      if (panelEl && triggerEl) {
        const panelRect = panelEl.getBoundingClientRect();
        const btnRect = triggerEl.getBoundingClientRect();
        if (btnRect.width > 0 && btnRect.height > 0) {
          origin = {
            left: btnRect.left - panelRect.left,
            top: btnRect.top - panelRect.top,
            width: btnRect.width,
            height: btnRect.height,
            borderRadius: startRadius,
          };
        }
      }

      // Stage 1: expand the clicked capsule container sideways and downward first
      setMorph({
        target,
        origin,
        fullWidth,
        fullHeight,
        phase: 'expanding',
      });
      setControlSubPage(target);

      // Stage 2: reveal the detail UI cleanly once the container expansion finishes
      const revealTimer = window.setTimeout(() => {
        setMorph((prev) =>
          prev && prev.target === target && prev.phase === 'expanding'
            ? { ...prev, phase: 'open' }
            : prev
        );
      }, 215);
      morphTimersRef.current.push(revealTimer);
    },
    [clearMorphTimers, setControlSubPage]
  );

  const closeDetail = useCallback(() => {
    clearMorphTimers();
    if (!morph) {
      setControlSubPage('main');
      return;
    }

    // Stage 1 (close): fade out detail content while container holds steady
    setMorph((prev) => (prev ? { ...prev, phase: 'fading-out' } : null));

    // Stage 2 (close): shrink container back to its exact capsule rect alongside Dynamic Island
    const shrinkTimer = window.setTimeout(() => {
      setControlSubPage('main');
      setMorph((prev) => (prev ? { ...prev, phase: 'shrinking' } : null));
    }, 80);

    // Stage 3 (close): hand off seamlessly back to the real button
    const doneTimer = window.setTimeout(() => {
      setMorph(null);
    }, 320);

    morphTimersRef.current.push(shrinkTimer, doneTimer);
  }, [clearMorphTimers, morph, setControlSubPage]);

  const isFrosted = settings.islandTheme === 'frosted';
  const isLiquid = settings.islandTheme === 'liquid';
  const containerBtnSurface = isFrosted
    ? 'control-glass-btn'
    : isLiquid
      ? 'liquid-frosted-btn'
      : 'bg-[#1F202A] hover:bg-[#282A36]';
  const sliderTrackSurface = isFrosted
    ? 'control-glass-surface'
    : isLiquid
      ? 'liquid-frosted-surface'
      : 'bg-[#1F202A]';
  const subPageSurface = isFrosted
    ? 'control-glass-surface'
    : isLiquid
      ? 'liquid-frosted-surface'
      : 'bg-[#1F202A]';
  const activeWhiteCircle = isFrosted
    ? 'control-glass-active-white text-[#0B0D14]'
    : isLiquid
      ? 'bg-white/95 hover:bg-white text-[#0B0D14]'
      : 'bg-white hover:bg-[#F2F2F7] text-[#0B0D14]';
  const activeAmberCircle = isFrosted
    ? 'control-glass-active-amber text-[#0B0D14]'
    : isLiquid
      ? 'bg-[#FF9F0A]/92 hover:bg-[#FFAD2E] text-[#0B0D14]'
      : 'bg-[#FF9F0A] hover:bg-[#FFB340] text-[#0B0D14]';
  const activeRedCircle = isFrosted
    ? 'control-glass-active-red text-white'
    : isLiquid
      ? 'bg-[#FF453A]/92 hover:bg-[#FF5B52] text-white'
      : 'bg-[#FF453A] hover:bg-[#FF5B52] text-white';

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
    if (controlSubPage !== 'ocr') return;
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
  }, [runOcrOnBlob, controlSubPage]);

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

  const connectedWifi = control.wifiNetworks.find((n) => n.connected)?.name ?? 'Not connected';
  const connectedBtDevices = control.bluetoothDevices.filter((d) => d.connected);
  const btSubtitle = !control.bluetoothEnabled
    ? 'Off'
    : connectedBtDevices.length === 1
      ? connectedBtDevices[0].name
      : connectedBtDevices.length > 1
        ? `${connectedBtDevices.length} connected`
        : 'Not connected';

  const isOverlayActive = morph !== null;
  const hideOtherMainControls =
    morph !== null && (morph.phase === 'expanding' || morph.phase === 'open' || morph.phase === 'fading-out');
  const isCardExpanded =
    morph !== null && (morph.phase === 'expanding' || morph.phase === 'open' || morph.phase === 'fading-out');
  const showDetailContent = morph !== null && morph.phase === 'open';

  return (
    <div ref={panelRef} className="relative h-full w-full">
      {/* Main Control Center Grid */}
      <motion.div
        animate={{
          opacity: hideOtherMainControls ? 0 : 1,
          scale: hideOtherMainControls ? 0.975 : 1,
        }}
        transition={{
          duration: hideOtherMainControls ? 0.11 : 0.16,
          delay: hideOtherMainControls ? 0 : 0.08,
          ease: [0.22, 1, 0.36, 1],
        }}
        className={`pt-[3px] h-[147px] w-full flex items-center gap-4 ${
          isOverlayActive ? 'pointer-events-none select-none' : ''
        }`}
      >
        {/* Left Cluster: Wi-Fi & Bluetooth Capsules + 7 Equal Circular Icon Buttons */}
        <div className="flex-1 min-w-0 h-[144px] flex flex-col justify-between">
          {/* Row 1: Wi-Fi & Bluetooth Capsules */}
          <div className="grid grid-cols-2 gap-3 shrink-0">
            <button
              type="button"
              onClick={(e) => {
                if (control.wifiNetworks.length === 0) rescanWifi();
                openDetail('wifi', e.currentTarget);
              }}
              className={`h-[60px] rounded-full pl-2.5 pr-4 flex items-center justify-between text-left transition-colors active:scale-[0.985] ${containerBtnSurface} ${
                morph?.target === 'wifi' ? 'invisible' : ''
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    control.wifiEnabled
                      ? 'bg-[#0A84FF] text-white'
                      : 'bg-[#2B2B35] text-[#A8A8B3]'
                  }`}
                >
                  <WifiIcon size={24} />
                </span>
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-white leading-tight">Wi-Fi</p>
                  <p className="text-[11px] text-[#C6C8D4] truncate mt-0.5">
                    {control.wifiEnabled ? connectedWifi : 'Off'}
                  </p>
                </div>
              </div>
              <ChevronRightIcon size={15} className="text-white/70 shrink-0" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                rescanBluetooth();
                openDetail('bluetooth', e.currentTarget);
              }}
              className={`h-[60px] rounded-full pl-2.5 pr-4 flex items-center justify-between text-left transition-colors active:scale-[0.985] ${containerBtnSurface} ${
                morph?.target === 'bluetooth' ? 'invisible' : ''
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    control.bluetoothEnabled
                      ? 'bg-[#0A84FF] text-white'
                      : 'bg-[#2B2B35] text-[#A8A8B3]'
                  }`}
                >
                  <BluetoothIcon size={20} />
                </span>
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-white leading-tight">Bluetooth</p>
                  <p className="text-[11px] text-[#C6C8D4] truncate mt-0.5">{btSubtitle}</p>
                </div>
              </div>
              <ChevronRightIcon size={15} className="text-white/70 shrink-0" />
            </button>
          </div>

          {/* Row 2: 7 Equal Circular Icon-Only Buttons (flush edge-to-edge) */}
          <div className="flex items-center justify-between shrink-0">
            <button
              type="button"
              aria-label={`Airplane Mode: ${control.airplaneMode ? 'On' : 'Off'}`}
              aria-pressed={control.airplaneMode}
              title={control.airplaneMode ? 'Airplane Mode: On' : 'Airplane Mode: Off'}
              onClick={toggleAirplane}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 ${
                control.airplaneMode ? activeAmberCircle : `${containerBtnSurface} text-white`
              }`}
            >
              <AirplaneIcon size={26} />
            </button>

            <button
              type="button"
              aria-label={`Dark Mode: ${control.darkMode ? 'On' : 'Off'}`}
              aria-pressed={control.darkMode}
              title={control.darkMode ? 'Dark Mode: On' : 'Dark Mode: Light'}
              onClick={toggleDarkMode}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 ${
                control.darkMode ? activeWhiteCircle : `${containerBtnSurface} text-white`
              }`}
            >
              <MoonIcon size={26} />
            </button>

            <button
              type="button"
              aria-label={`Microphone: ${control.micEnabled ? 'Active' : 'Muted'}`}
              aria-pressed={!control.micEnabled}
              title={control.micEnabled ? 'Microphone: Active' : 'Microphone: Muted'}
              onClick={toggleMic}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 ${
                !control.micEnabled ? activeRedCircle : `${containerBtnSurface} text-white`
              }`}
            >
              {control.micEnabled ? <MicIcon size={28} /> : <MicOffIcon size={28} />}
            </button>

            <button
              type="button"
              aria-label={
                screenRecord.status === 'recording'
                  ? `Stop Screen Recording (${formatMMSS(screenRecord.elapsedSec)})`
                  : screenRecord.status === 'countdown'
                    ? `Screen Recording starting in ${screenRecord.countdownSec} seconds`
                    : 'Start Screen Recording'
              }
              aria-pressed={screenRecord.status !== 'idle'}
              title={
                screenRecord.status === 'recording'
                  ? `Stop Recording (${formatMMSS(screenRecord.elapsedSec)})`
                  : screenRecord.status === 'countdown'
                    ? `Recording in ${screenRecord.countdownSec}s`
                    : 'Screen Record'
              }
              onClick={() => void toggleScreenRecord()}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 ${
                screenRecord.status !== 'idle'
                  ? activeRedCircle
                  : `${containerBtnSurface} text-white`
              }`}
            >
              {screenRecord.status === 'countdown' ? (
                <span className="text-[20px] font-bold tabular-nums leading-none">
                  {screenRecord.countdownSec}
                </span>
              ) : (
                <ScreenRecordIcon size={34} />
              )}
            </button>

            <button
              type="button"
              aria-label="Pict to Text (OCR)"
              title="Pict to Text"
              onClick={(e) => openDetail('ocr', e.currentTarget)}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 ${containerBtnSurface} text-white ${
                morph?.target === 'ocr' ? 'invisible' : ''
              }`}
            >
              <TextScanIcon size={31} />
            </button>

            <button
              type="button"
              aria-label="Color Picker"
              title={
                control.lastPickedColor
                  ? `Color Picker (Last: ${control.lastPickedColor})`
                  : 'Color Picker'
              }
              onClick={() => void pickScreenColor()}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 ${containerBtnSurface} text-white`}
            >
              <EyedropperIcon size={24} />
            </button>

            <button
              type="button"
              aria-label="Lock Screen"
              title="Lock Screen"
              onClick={lockWorkstation}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-all active:scale-95 shrink-0 ${containerBtnSurface} text-white`}
            >
              <LockIcon size={24} />
            </button>
          </div>
        </div>

        {/* Right Cluster: Chunky Vertical Brightness & Volume Sliders (silky 100% -> 0% drain) */}
        <div className="h-[144px] flex items-stretch gap-2.5 shrink-0">
          <VerticalSlider
            label="Brightness"
            value={control.brightness}
            renderIcon={() => <SunIcon size={22} />}
            getIconColorClass={(v) => (v >= 16 ? 'text-[#F5B400]' : 'text-[#FFD60A]')}
            trackClassName={sliderTrackSurface}
            onChange={(v) => setBrightness(v, false)}
          />
          <VerticalSlider
            label="Volume"
            value={control.volume}
            renderIcon={(liveVol) => <VolumeIcon size={22} level={liveVol} />}
            getIconColorClass={(v) =>
              v <= 0.05 ? 'text-[#FF453A]' : v < 16 ? 'text-[#0A84FF]' : 'text-[#007AFF]'
            }
            trackClassName={sliderTrackSurface}
            onChange={(v) => setVolume(v, false)}
          />
        </div>
      </motion.div>

      {/* Two-Stage Expanding Container Morph: expands sideways & downward cleanly FIRST, then swaps content */}
      {morph && (
        <motion.div
          key={`morph-${morph.target}`}
          initial={{
            left: morph.origin.left,
            top: morph.origin.top,
            width: morph.origin.width,
            height: morph.origin.height,
            borderRadius: morph.origin.borderRadius,
          }}
          animate={
            isCardExpanded
              ? {
                  left: 0,
                  top: 0,
                  width: morph.fullWidth,
                  height: morph.fullHeight,
                  borderRadius: 20,
                }
              : {
                  left: morph.origin.left,
                  top: morph.origin.top,
                  width: morph.origin.width,
                  height: morph.origin.height,
                  borderRadius: morph.origin.borderRadius,
                }
          }
          transition={isCardExpanded ? EXPAND_SPRING : SHRINK_SPRING}
          className={`absolute z-10 overflow-hidden text-white ${subPageSurface}`}
        >
          {/* Capsule summary ghost fades out at start of expand, and fades gently back in as shrink lands */}
          {(morph.phase === 'expanding' || morph.phase === 'shrinking') && (
            <motion.div
              key={`ghost-${morph.phase}`}
              initial={{ opacity: morph.phase === 'expanding' ? 1 : 0 }}
              animate={{ opacity: morph.phase === 'expanding' ? 0 : 1 }}
              transition={
                morph.phase === 'expanding'
                  ? { duration: 0.08, ease: 'easeOut' }
                  : { delay: 0.12, duration: 0.1, ease: 'easeIn' }
              }
              style={{ width: morph.origin.width, height: morph.origin.height }}
              className="pointer-events-none absolute top-0 left-0 flex items-center justify-between pl-2.5 pr-4"
              aria-hidden="true"
            >
              {morph.target === 'wifi' && (
                <>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                        control.wifiEnabled
                          ? 'bg-[#0A84FF] text-white'
                          : 'bg-[#2B2B35] text-[#A8A8B3]'
                      }`}
                    >
                      <WifiIcon size={24} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold text-white leading-tight">Wi-Fi</p>
                      <p className="text-[11px] text-[#C6C8D4] truncate mt-0.5">
                        {control.wifiEnabled ? connectedWifi : 'Off'}
                      </p>
                    </div>
                  </div>
                  <ChevronRightIcon size={15} className="text-white/70 shrink-0" />
                </>
              )}
              {morph.target === 'bluetooth' && (
                <>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                        control.bluetoothEnabled
                          ? 'bg-[#0A84FF] text-white'
                          : 'bg-[#2B2B35] text-[#A8A8B3]'
                      }`}
                    >
                      <BluetoothIcon size={20} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold text-white leading-tight">
                        Bluetooth
                      </p>
                      <p className="text-[11px] text-[#C6C8D4] truncate mt-0.5">{btSubtitle}</p>
                    </div>
                  </div>
                  <ChevronRightIcon size={15} className="text-white/70 shrink-0" />
                </>
              )}
              {morph.target === 'ocr' && (
                <div className="w-full h-full flex items-center justify-center pr-1.5">
                  <TextScanIcon size={31} />
                </div>
              )}
            </motion.div>
          )}

          {/* Stage 2: Detail UI fades in cleanly ONLY after container has finished expanding */}
          <AnimatePresence>
            {showDetailContent && (
              <motion.div
                key={`detail-${morph.target}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: 0.16, ease: [0.22, 1, 0.36, 1] },
                }}
                exit={{
                  opacity: 0,
                  y: 3,
                  transition: { duration: 0.075, ease: 'easeOut' },
                }}
                style={{ width: morph.fullWidth, height: morph.fullHeight }}
                className="flex flex-col p-4"
              >
                {morph.target === 'wifi' && (
                  <>
                    <div className="flex items-center justify-between pb-3 shrink-0">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={closeDetail}
                          aria-label="Back to Control Center"
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[#C6C8D4] hover:text-white hover:bg-white/10 transition-colors"
                        >
                          <ChevronLeftIcon size={17} />
                        </button>
                        <span
                          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                            control.wifiEnabled
                              ? 'bg-[#0A84FF] text-white'
                              : 'bg-white/12 text-[#A8A8B3]'
                          }`}
                        >
                          <WifiIcon size={16} />
                        </span>
                        <h2 className="text-[14px] font-semibold text-white">Wi-Fi Networks</h2>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={rescanWifi}
                          disabled={control.wifiScanStatus === 'loading'}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12px] text-white font-medium transition-colors"
                        >
                          <RefreshIcon
                            size={13}
                            className={control.wifiScanStatus === 'loading' ? 'animate-spin' : ''}
                          />
                          <span>
                            {control.wifiScanStatus === 'loading' ? 'Scanning...' : 'Scan again'}
                          </span>
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={control.wifiEnabled}
                          aria-label="Toggle Wi-Fi radio"
                          onClick={toggleWifi}
                          className={`px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors ${
                            control.wifiEnabled
                              ? 'bg-[#0A84FF] text-white'
                              : 'bg-white/[0.08] text-[#A8A8B3]'
                          }`}
                        >
                          {control.wifiEnabled ? 'On' : 'Off'}
                        </button>
                      </div>
                    </div>

                    <div className="h-px bg-white/10 shrink-0" aria-hidden="true" />

                    <div className="flex-1 overflow-y-auto mw-scroll pt-3 space-y-2 pr-0.5">
                      {!control.wifiEnabled ? (
                        <div className="h-full flex flex-col items-center justify-center text-center">
                          <p className="text-[13px] text-[#D2D2DC]">Wi-Fi is turned off.</p>
                          <button
                            type="button"
                            onClick={toggleWifi}
                            className="mt-2.5 px-4 py-1.5 rounded-full bg-[#0A84FF] hover:bg-[#0071E3] text-white text-[12px] font-semibold transition-colors"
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
                            className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-[14px] text-left transition-colors ${
                              net.connected
                                ? 'bg-[#0A84FF]/22 hover:bg-[#0A84FF]/28'
                                : 'bg-white/[0.06] hover:bg-white/[0.12]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span
                                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                                  net.connected
                                    ? 'bg-[#0A84FF] text-white'
                                    : 'bg-white/[0.08] text-[#C6C8D4]'
                                }`}
                              >
                                <WifiIcon size={17} />
                              </span>
                              <div className="min-w-0">
                                <p className="text-[13px] font-semibold text-white truncate">
                                  {net.name}
                                </p>
                                <p className="text-[11px] text-[#B8BAC6]">
                                  {net.connected
                                    ? 'Connected'
                                    : `Signal ${net.signalStrength ?? 3}/4`}
                                </p>
                              </div>
                            </div>
                            <span className="text-[11.5px] font-semibold text-[#5AC8FA] shrink-0 pl-2">
                              {net.connected ? 'Active' : 'Connect'}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </>
                )}

                {morph.target === 'bluetooth' && (
                  <>
                    <div className="flex items-center justify-between pb-3 shrink-0">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={closeDetail}
                          aria-label="Back to Control Center"
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[#C6C8D4] hover:text-white hover:bg-white/10 transition-colors"
                        >
                          <ChevronLeftIcon size={17} />
                        </button>
                        <span
                          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                            control.bluetoothEnabled
                              ? 'bg-[#0A84FF] text-white'
                              : 'bg-white/12 text-[#A8A8B3]'
                          }`}
                        >
                          <BluetoothIcon size={15} />
                        </span>
                        <h2 className="text-[14px] font-semibold text-white">Bluetooth Devices</h2>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={rescanBluetooth}
                          disabled={control.bluetoothScanStatus === 'loading'}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12px] text-white font-medium transition-colors"
                        >
                          <RefreshIcon
                            size={13}
                            className={
                              control.bluetoothScanStatus === 'loading' ? 'animate-spin' : ''
                            }
                          />
                          <span>
                            {control.bluetoothScanStatus === 'loading'
                              ? 'Scanning...'
                              : 'Scan again'}
                          </span>
                        </button>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={control.bluetoothEnabled}
                          aria-label="Toggle Bluetooth radio"
                          onClick={toggleBluetooth}
                          className={`px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors ${
                            control.bluetoothEnabled
                              ? 'bg-[#0A84FF] text-white'
                              : 'bg-white/[0.08] text-[#A8A8B3]'
                          }`}
                        >
                          {control.bluetoothEnabled ? 'On' : 'Off'}
                        </button>
                      </div>
                    </div>

                    <div className="h-px bg-white/10 shrink-0" aria-hidden="true" />

                    <div className="flex-1 overflow-y-auto mw-scroll pt-3 space-y-2 pr-0.5">
                      {!control.bluetoothEnabled ? (
                        <div className="h-full flex flex-col items-center justify-center text-center">
                          <p className="text-[13px] text-[#D2D2DC]">Bluetooth is turned off.</p>
                          <button
                            type="button"
                            onClick={toggleBluetooth}
                            className="mt-2.5 px-4 py-1.5 rounded-full bg-[#0A84FF] hover:bg-[#0071E3] text-white text-[12px] font-semibold transition-colors"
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
                            className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-[14px] text-left transition-colors ${
                              dev.connected
                                ? 'bg-[#0A84FF]/22 hover:bg-[#0A84FF]/28'
                                : 'bg-white/[0.06] hover:bg-white/[0.12]'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span
                                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                                  dev.connected
                                    ? 'bg-[#0A84FF] text-white'
                                    : 'bg-white/[0.08] text-[#C6C8D4]'
                                }`}
                              >
                                <BluetoothIcon size={16} />
                              </span>
                              <div className="min-w-0">
                                <p className="text-[13px] font-semibold text-white truncate">
                                  {dev.name}
                                </p>
                                <p className="text-[11px] text-[#B8BAC6]">
                                  {dev.deviceType ?? 'Device'}
                                  {dev.batteryPercent !== undefined
                                    ? `, ${dev.batteryPercent}% battery`
                                    : ''}
                                </p>
                              </div>
                            </div>
                            <span className="text-[11.5px] font-semibold text-[#5AC8FA] shrink-0 pl-2">
                              {dev.connected ? 'Disconnect' : 'Connect'}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </>
                )}

                {morph.target === 'ocr' && (
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const f = e.dataTransfer.files?.[0];
                      if (f && f.type.startsWith('image/')) {
                        void runOcrOnBlob(f);
                      }
                    }}
                    className="h-full flex flex-col"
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

                    <div className="flex items-center justify-between pb-3 shrink-0">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={closeDetail}
                          aria-label="Back to Control Center"
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[#C6C8D4] hover:text-white hover:bg-white/10 transition-colors"
                        >
                          <ChevronLeftIcon size={17} />
                        </button>
                        <TextScanIcon size={18} className="text-[#5AC8FA]" />
                        <h2 className="text-[14px] font-semibold text-white">Pict to Text</h2>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCaptureScreenForOcr()}
                          disabled={ocrStatus === 'loading'}
                          className="px-3 py-1.5 rounded-full bg-[#0A84FF] hover:bg-[#0071E3] text-white text-[12px] font-semibold transition-colors"
                        >
                          Capture screen
                        </button>
                        <button
                          type="button"
                          onClick={() => ocrFileRef.current?.click()}
                          disabled={ocrStatus === 'loading'}
                          className="px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12px] font-medium transition-colors"
                        >
                          Upload
                        </button>
                      </div>
                    </div>

                    <div className="h-px bg-white/10 shrink-0" aria-hidden="true" />

                    <div className="flex-1 min-h-0 pt-3 flex flex-col">
                      {ocrStatus === 'idle' && (
                        <div className="flex-1 flex flex-col items-center justify-center text-center px-6 rounded-[14px] bg-white/[0.04]">
                          <TextScanIcon size={26} className="text-white/85" />
                          <p className="text-[13px] font-semibold text-white mt-2">
                            Paste screenshot (Ctrl + V) or drop image
                          </p>
                          <p className="text-[11.5px] text-[#C6C8D4] mt-1 max-w-[380px]">
                            Auto-inverts dark mode screenshots and upscales small text for sharp
                            extraction.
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
                          <p className="text-[11px] text-[#C6C8D4] mt-2">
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
                            className="mt-3 px-4 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12px] font-medium transition-colors"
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
                            className="flex-1 w-full rounded-[12px] bg-white/[0.07] p-2.5 text-[12.5px] leading-relaxed text-white resize-none mw-no-scrollbar"
                          />
                          <div className="flex items-center justify-between gap-2 shrink-0">
                            <span className="text-[10.5px] text-[#C6C8D4] truncate">{ocrMeta}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setOcrStatus('idle')}
                                className="px-3 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[#D2D2DC] hover:text-white text-[11.5px] font-medium transition-colors"
                              >
                                New
                              </button>
                              <button
                                type="button"
                                onClick={handleSendOcrToNotes}
                                className="px-3 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[11.5px] font-medium transition-colors"
                              >
                                Save to Notes
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCopyOcrText()}
                                className="px-3.5 py-1 rounded-full bg-[#0A84FF] hover:bg-[#0071E3] text-white text-[11.5px] font-semibold transition-colors"
                              >
                                {copiedNotice ? 'Copied' : 'Copy'}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      )}
    </div>
  );
};
