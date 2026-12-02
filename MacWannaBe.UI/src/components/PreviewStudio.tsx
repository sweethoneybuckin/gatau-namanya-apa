import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import type { DockTheme, WallpaperPreset } from '../types';
import { DynamicIsland } from './island/DynamicIsland';
import { MacDock } from './dock/MacDock';
import { SettingsApp } from './settings/SettingsApp';
import { CursorLocatorOverlay } from './CursorLocatorOverlay';
import { SettingsGearIcon } from './Icons';

const WALLPAPER_STYLES: Record<Exclude<WallpaperPreset, 'retro'>, string> = {
  obsidian:
    'radial-gradient(circle at 50% 35%, #232530 0%, #101116 58%, #07070A 100%)',
  midnight:
    'radial-gradient(circle at 30% 20%, #1D3557 0%, #121C2E 52%, #090D16 100%)',
  daylight:
    'linear-gradient(155deg, #D9E2EC 0%, #BCCCDC 48%, #9FB3C8 100%)',
};

export const PreviewStudio: React.FC = () => {
  const {
    settings,
    updateSettings,
    control,
    setVolume,
    setBrightness,
    settingsOpen,
    setSettingsOpen,
    simulatedFullscreen,
    setSimulatedFullscreen,
    simulatedWindowTouchesBottom,
    setSimulatedWindowTouchesBottom,
    wallpaper,
    setWallpaper,
    setIslandVisible,
    setIslandExpanded,
    setActiveTab,
    addSimulatedShelfFile,
    triggerCursorLocatorDemo,
  } = useApp();

  const [controlsCollapsed, setControlsCollapsed] = useState(false);

  const isLightWallpaper = wallpaper === 'daylight';

  const simulateDragToTop = () => {
    setIslandVisible(true);
    setIslandExpanded(true);
    setActiveTab('shelf');
    addSimulatedShelfFile();
  };

  return (
    <div
      style={
        wallpaper === 'retro'
          ? { backgroundColor: '#FFFFFF' }
          : { background: WALLPAPER_STYLES[wallpaper] }
      }
      className="relative w-screen h-screen overflow-hidden select-none transition-[background] duration-500"
    >
      {/* Full-bleed Retro Diagonal Lines wallpaper for testing Liquid Glass vs Frosted Glass */}
      {wallpaper === 'retro' && (
        <img
          src="./assets/wallpaper-retro.jpg"
          alt=""
          width={1920}
          height={1080}
          fetchPriority="high"
          draggable={false}
          className="fixed inset-0 w-full h-full object-cover pointer-events-none"
        />
      )}
      {/* Simulated maximized desktop window to demonstrate Smart Auto-Hide Dock */}
      {simulatedWindowTouchesBottom && !simulatedFullscreen && (
        <div
          aria-label="Simulated maximized application window"
          className="fixed inset-x-6 top-14 bottom-0 z-10 rounded-t-[16px] bg-[#181920]/95 border border-white/12 shadow-2xl flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/10 bg-[#1F212B]">
            <span className="text-[12.5px] font-medium text-white">
              Simulated Maximized Window (reaches bottom edge)
            </span>
            <button
              type="button"
              onClick={() => setSimulatedWindowTouchesBottom(false)}
              className="px-2.5 py-1 rounded-[8px] bg-[#2B2B35] hover:bg-[#3A3A47] text-[11.5px] text-white font-medium"
            >
              Restore window
            </button>
          </div>
          <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
            <p className="text-[15px] font-semibold text-white">
              Maximized Window Active
            </p>
            <p className="text-[13px] text-[#A8A8B3] mt-1.5 max-w-[440px]">
              Use this simulated maximized window to test Allow Windows Above Dock or Adaptive Ink under Liquid Glass.
            </p>
          </div>
        </div>
      )}

      {/* Simulated Fullscreen Game / Video Banner */}
      {simulatedFullscreen && (
        <div className="fixed inset-0 z-20 bg-[#050608] flex flex-col items-center justify-center text-center px-6">
          <p className="text-[18px] font-semibold text-white">
            Simulated Fullscreen Mode Active
          </p>
          <p className="text-[13px] text-[#A8A8B3] mt-1.5 max-w-[420px]">
            {settings.fullscreenAutoSuppress
              ? 'Fullscreen Auto-Suppress is enabled: both Dynamic Island and Dock are completely hidden so they never interrupt games or video.'
              : 'Fullscreen Auto-Suppress is turned off in Settings: overlays remain accessible.'}
          </p>
          <button
            type="button"
            onClick={() => setSimulatedFullscreen(false)}
            className="mt-5 px-4 py-2 rounded-[10px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[13px] font-semibold"
          >
            Exit Fullscreen Simulation
          </button>
        </div>
      )}

      {/* Center Desktop Welcome Orientation (visible when desktop is clear) */}
      {!simulatedWindowTouchesBottom && !simulatedFullscreen && (
        <main className="relative z-10 h-full flex flex-col items-center justify-center text-center px-6 pointer-events-none">
          <div
            className={
              wallpaper === 'retro'
                ? 'px-7 py-5 rounded-[22px] bg-black/82 backdrop-blur-[12px] border border-white/18 shadow-2xl'
                : ''
            }
          >
            <h1
              className={`text-[28px] sm:text-[34px] font-semibold tracking-tight ${
                isLightWallpaper ? 'text-[#11131A]' : 'text-white'
              }`}
            >
              MacWannaBe Desktop Preview
            </h1>
            <p
              className={`text-[13.5px] mt-2 max-w-[480px] leading-relaxed ${
                isLightWallpaper ? 'text-[#2F3747]' : 'text-[#D4D4DC]'
              }`}
            >
              Hover the top-center edge or press Alt + Space to interact with Dynamic Island. Glide across the Dock at the bottom to test magnification, or shake your mouse to trigger Cursor Locator.
            </p>
          </div>
        </main>
      )}

      {/* Compact Web Preview Simulator Panel */}
      <aside
        aria-label="Web Preview simulator controls"
        className="fixed left-4 bottom-24 sm:bottom-auto sm:top-16 z-30 w-[264px] max-w-[90vw] rounded-[16px] bg-[#101015]/92 border border-white/14 shadow-xl text-white backdrop-blur-[12px]"
      >
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-white/10">
          <div>
            <p className="text-[12px] font-semibold text-white">Web Preview Simulator</p>
            <p className="text-[10.5px] text-[#A8A8B3]">Safe browser sandbox</p>
          </div>
          <button
            type="button"
            onClick={() => setControlsCollapsed((v) => !v)}
            aria-expanded={!controlsCollapsed}
            className="px-2 py-1 rounded-[7px] bg-[#1F1F26] hover:bg-[#2B2B35] text-[11px] text-white font-medium"
          >
            {controlsCollapsed ? 'Show' : 'Hide'}
          </button>
        </div>

        {!controlsCollapsed && (
          <div className="p-3 space-y-3 text-[12px]">
            {/* Hardware HUD triggers */}
            <div>
              <p className="text-[11px] font-medium text-[#A8A8B3] mb-1.5">
                Volume & Brightness HUD
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setVolume(control.volume >= 90 ? 35 : control.volume + 10, true)}
                  className="py-1.5 px-2 rounded-[9px] bg-[#1F1F26] hover:bg-[#2B2B35] text-white font-medium"
                >
                  Vol ({control.volume}%)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setBrightness(control.brightness >= 90 ? 40 : control.brightness + 10, true)
                  }
                  className="py-1.5 px-2 rounded-[9px] bg-[#1F1F26] hover:bg-[#2B2B35] text-white font-medium"
                >
                  Bright ({control.brightness}%)
                </button>
              </div>
            </div>

            {/* Dynamic Island Theme quick switch */}
            <div>
              <p className="text-[11px] font-medium text-[#A8A8B3] mb-1.5">Dynamic Island Theme</p>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'pitch', label: 'Pitch' },
                    { id: 'frosted', label: 'Frosted' },
                    { id: 'liquid', label: 'Liquid' },
                  ] as { id: DockTheme; label: string }[]
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => updateSettings({ islandTheme: t.id })}
                    className={`py-1.5 rounded-[8px] font-medium transition-colors ${
                      settings.islandTheme === t.id
                        ? 'bg-[#0066D6] text-white'
                        : 'bg-[#1F1F26] text-[#A8A8B3] hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Dock Theme quick switch */}
            <div>
              <p className="text-[11px] font-medium text-[#A8A8B3] mb-1.5">Dock Theme</p>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'frosted', label: 'Frosted' },
                    { id: 'liquid', label: 'Liquid' },
                    { id: 'pitch', label: 'Pitch' },
                  ] as { id: DockTheme; label: string }[]
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => updateSettings({ dockTheme: t.id })}
                    className={`py-1.5 rounded-[8px] font-medium transition-colors ${
                      settings.dockTheme === t.id
                        ? 'bg-[#0066D6] text-white'
                        : 'bg-[#1F1F26] text-[#A8A8B3] hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* OS State Simulations */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-[#A8A8B3]">Test OS Scenarios</p>
              <button
                type="button"
                onClick={() => setSimulatedWindowTouchesBottom(!simulatedWindowTouchesBottom)}
                aria-pressed={simulatedWindowTouchesBottom}
                className={`w-full py-1.5 px-2.5 rounded-[9px] text-left font-medium transition-colors ${
                  simulatedWindowTouchesBottom
                    ? 'bg-[#0066D6] text-white'
                    : 'bg-[#1F1F26] hover:bg-[#2B2B35] text-white'
                }`}
              >
                {simulatedWindowTouchesBottom
                  ? 'Maximized window: ON'
                  : 'Simulate Maximized Window'}
              </button>

              <button
                type="button"
                onClick={() => setSimulatedFullscreen(!simulatedFullscreen)}
                aria-pressed={simulatedFullscreen}
                className={`w-full py-1.5 px-2.5 rounded-[9px] text-left font-medium transition-colors ${
                  simulatedFullscreen
                    ? 'bg-[#C9342C] text-white'
                    : 'bg-[#1F1F26] hover:bg-[#2B2B35] text-white'
                }`}
              >
                {simulatedFullscreen
                  ? 'Exit Fullscreen Game Mode'
                  : 'Test Fullscreen Suppress'}
              </button>

              <button
                type="button"
                onClick={simulateDragToTop}
                className="w-full py-1.5 px-2.5 rounded-[9px] bg-[#1F1F26] hover:bg-[#2B2B35] text-left text-white font-medium"
              >
                Simulate Drag File to Shelf
              </button>

              <button
                type="button"
                onClick={triggerCursorLocatorDemo}
                className="w-full py-1.5 px-2.5 rounded-[9px] bg-[#1F1F26] hover:bg-[#2B2B35] text-left text-white font-medium"
              >
                Test Cursor Enlargement
              </button>
            </div>

            {/* Wallpaper Contrast Check */}
            <div>
              <p className="text-[11px] font-medium text-[#A8A8B3] mb-1.5">Desktop Wallpaper</p>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { id: 'retro', label: 'Retro' },
                    { id: 'obsidian', label: 'Dark' },
                    { id: 'midnight', label: 'Blue' },
                    { id: 'daylight', label: 'Light' },
                  ] as { id: WallpaperPreset; label: string }[]
                ).map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setWallpaper(w.id)}
                    className={`py-1 rounded-[8px] text-[11px] font-medium transition-colors ${
                      wallpaper === w.id
                        ? 'bg-white text-black'
                        : 'bg-[#1F1F26] text-[#A8A8B3] hover:text-white'
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="w-full py-2 px-3 rounded-[10px] bg-[#0066D6] hover:bg-[#0052AD] text-white font-semibold flex items-center justify-center gap-2 transition-colors"
            >
              <SettingsGearIcon size={15} />
              <span>Open Settings App</span>
            </button>
          </div>
        )}
      </aside>

      {/* Core MacWannaBe Overlays */}
      <DynamicIsland />
      <MacDock />
      <CursorLocatorOverlay />
      {settingsOpen && <SettingsApp onClose={() => setSettingsOpen(false)} />}
    </div>
  );
};
