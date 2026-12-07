import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import type {
  DockTheme,
  DockVisibilityMode,
  DockWidgetsSettings,
  ScreenRecordFps,
  ScreenRecordResolution,
} from '../../types';
import { CloseIcon } from '../Icons';

type SettingsSection = 'general' | 'island' | 'dock' | 'record' | 'cursor';

interface SettingsAppProps {
  standalone?: boolean;
  onClose?: () => void;
}

const ToggleSwitch: React.FC<{
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}> = ({ id, label, description, checked, disabled = false, onChange }) => (
  <div className="flex items-center justify-between gap-4 py-3 border-b border-white/8 last:border-b-0">
    <div>
      <label htmlFor={id} className="text-[13px] font-medium text-white block">
        {label}
      </label>
      <p className="text-[11.5px] text-[#A8A8B3] mt-0.5">{description}</p>
    </div>
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
        checked ? 'bg-[#30D158]' : 'bg-[#2B2B35]'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

export const SettingsApp: React.FC<SettingsAppProps> = ({ standalone = false, onClose }) => {
  const {
    isNative,
    settings,
    updateSettings,
    resetSettings,
    copyPinnedFromWindowsTaskbar,
    triggerCursorLocatorDemo,
    pickScreenRecordFolder,
    openScreenRecordFolder,
    sendTestNotification,
  } = useApp();

  const [section, setSection] = useState<SettingsSection>('general');
  const [taskbarSyncDone, setTaskbarSyncDone] = useState(false);
  const [testNotifSent, setTestNotifSent] = useState(false);

  const handleSendTestNotif = () => {
    sendTestNotification();
    setTestNotifSent(true);
    window.setTimeout(() => setTestNotifSent(false), 1600);
  };

  const handleCopyFromTaskbar = () => {
    copyPinnedFromWindowsTaskbar();
    setTaskbarSyncDone(true);
    window.setTimeout(() => setTaskbarSyncDone(false), 2600);
  };

  useEffect(() => {
    if (standalone || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, standalone]);

  const navItems: { id: SettingsSection; label: string }[] = [
    { id: 'general', label: 'General & Safety' },
    { id: 'island', label: 'Dynamic Island' },
    { id: 'dock', label: 'Dock & Themes' },
    { id: 'record', label: 'Screen Record' },
    { id: 'cursor', label: 'Cursor Locator' },
  ];

  const shell = (
    <div
      role={standalone ? undefined : 'dialog'}
      aria-modal={standalone ? undefined : true}
      aria-label="MacWannaBe Settings"
      className={`${
        standalone
          ? 'w-full h-full'
          : 'w-[760px] max-w-[94vw] h-[520px] max-h-[86vh] rounded-[22px] border border-white/15 shadow-[0_28px_80px_rgba(0,0,0,0.75)]'
      } bg-[#0E0E12] text-white overflow-hidden flex flex-col`}
    >
      {/* Window Title Bar */}
      <header className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 bg-[#141418] shrink-0">
        <div className="flex items-center gap-3">
          {!standalone && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Settings"
              className="w-3.5 h-3.5 rounded-full bg-[#FF5F56] hover:bg-[#FF3B30] transition-colors"
            />
          )}
          <h1 className="text-[14px] font-semibold text-white tracking-tight">
            MacWannaBe Settings
          </h1>
        </div>
        {!standalone && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings window"
            className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[#A8A8B3] hover:text-white hover:bg-white/10"
          >
            <CloseIcon size={15} />
          </button>
        )}
      </header>

      <div className="flex-1 grid grid-cols-12 min-h-0">
        {/* Sidebar */}
        <aside
          aria-label="Settings categories"
          className="col-span-4 sm:col-span-3 border-r border-white/10 bg-[#111116] p-3 flex flex-col justify-between"
        >
          <div className="space-y-1">
            {navItems.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`w-full text-left px-3 py-2 rounded-[10px] text-[13px] font-medium transition-colors ${
                    active
                      ? 'bg-[#0066D6] text-white font-semibold'
                      : 'text-[#A8A8B3] hover:text-white hover:bg-white/8'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={resetSettings}
            className="w-full px-3 py-2 rounded-[10px] bg-[#1F1F26] hover:bg-[#2B2B35] text-[12px] text-[#A8A8B3] hover:text-white transition-colors"
          >
            Reset defaults
          </button>
        </aside>

        {/* Main Settings Detail */}
        <main className="col-span-8 sm:col-span-9 p-5 overflow-y-auto mw-scroll">
          {section === 'general' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[16px] font-semibold text-white">General & Safety</h2>
                <p className="text-[12px] text-[#A8A8B3] mt-0.5">
                  Enable or disable modules, shortcuts, fullscreen protection, and startup controls.
                </p>
              </div>

              {/* Active Modules: Independent On/Off toggles for Dynamic Island (Notch) & Dock */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <p className="text-[12.5px] font-semibold text-white pt-3.5 pb-1">
                  Active Modules
                </p>
                <ToggleSwitch
                  id="set-enable-island"
                  label="Enable Dynamic Island (Notch)"
                  description="Show the top Dynamic Island notch overlay for media, lyrics, controls, notes, and system monitor."
                  checked={settings.islandEnabled}
                  onChange={(v) => updateSettings({ islandEnabled: v })}
                />
                <ToggleSwitch
                  id="set-enable-dock"
                  label="Enable Dock"
                  description="Show the bottom macOS-style Dock. Turning this off pauses Dock polling and restores the Windows taskbar automatically."
                  checked={settings.dockEnabled}
                  onChange={(v) => updateSettings({ dockEnabled: v })}
                />
              </div>

              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <ToggleSwitch
                  id="set-fullscreen-suppress"
                  label="Fullscreen / Game Mode Auto-Suppress"
                  description="Hide both Dynamic Island and Dock automatically during fullscreen apps, games, or videos."
                  checked={settings.fullscreenAutoSuppress}
                  onChange={(v) => updateSettings({ fullscreenAutoSuppress: v })}
                />
                <ToggleSwitch
                  id="set-startup"
                  label="Run on Windows Startup"
                  description="Launch MacWannaBe quietly in the System Tray when you sign in (disabled during dev preview)."
                  checked={settings.runOnStartup}
                  onChange={(v) => updateSettings({ runOnStartup: v })}
                />
              </div>

              {/* Screenshot & Screen Capture Visibility */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <p className="text-[12.5px] font-semibold text-white pt-3.5 pb-1">
                  Screenshot & Capture Visibility
                </p>
                <ToggleSwitch
                  id="set-island-screenshot"
                  label="Show Dynamic Island in Screenshots"
                  description="Turn off to hide Dynamic Island from PrintScreen, Snipping Tool, and screen capture."
                  checked={settings.islandVisibleInScreenshots}
                  onChange={(v) => updateSettings({ islandVisibleInScreenshots: v })}
                />
                <ToggleSwitch
                  id="set-dock-screenshot"
                  label="Show Dock in Screenshots"
                  description="Turn off to hide the Dock from PrintScreen, Snipping Tool, and screen capture."
                  checked={settings.dockVisibleInScreenshots}
                  onChange={(v) => updateSettings({ dockVisibleInScreenshots: v })}
                />
              </div>

              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[13px] font-medium text-white">
                      Toggle Dynamic Island Shortcut
                    </p>
                    <p className="text-[11.5px] text-[#A8A8B3]">
                      Open or collapse Dynamic Island from anywhere without moving the mouse.
                    </p>
                  </div>
                  <select
                    aria-label="Global Dynamic Island shortcut"
                    value={settings.globalShortcut}
                    onChange={(e) => updateSettings({ globalShortcut: e.target.value })}
                    className="h-8 px-2.5 rounded-[8px] bg-[#1F1F26] border border-white/14 text-[12.5px] text-white"
                  >
                    <option value="Alt + Space">Alt + Space</option>
                    <option value="Alt + N">Alt + N</option>
                  </select>
                </div>

                <div className="flex items-center justify-between pt-2.5 border-t border-white/8">
                  <div>
                    <p className="text-[13px] font-medium text-white">Emergency Panic Exit</p>
                    <p className="text-[11.5px] text-[#A8A8B3]">
                      Immediately terminates all overlay windows and hooks in the Windows Host.
                    </p>
                  </div>
                  <kbd className="px-2.5 py-1 rounded-[8px] bg-[#1F1F26] border border-white/14 text-[12px] font-semibold text-white">
                    Ctrl + Shift + Alt + K
                  </kbd>
                </div>
              </div>
            </div>
          )}

          {section === 'island' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[16px] font-semibold text-white">Dynamic Island</h2>
                <p className="text-[12px] text-[#A8A8B3] mt-0.5">
                  Theme material, compact capsule size, auto-hide timing, and Pomodoro durations.
                </p>
              </div>

              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <ToggleSwitch
                  id="set-tab-enable-island"
                  label="Enable Dynamic Island (Notch)"
                  description="Turn off to completely hide and pause the top Dynamic Island overlay."
                  checked={settings.islandEnabled}
                  onChange={(v) => updateSettings({ islandEnabled: v })}
                />
              </div>

              {/* Dynamic Island Theme Picker (same 3 options as Dock) */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4">
                <p className="text-[13px] font-semibold text-white mb-2.5">Dynamic Island Theme</p>
                <div className="grid grid-cols-3 gap-2.5">
                  {(
                    [
                      {
                        id: 'pitch',
                        title: 'Pitch Black',
                        desc: 'Classic deep black capsule',
                        previewClass: 'dock-theme-pitch',
                      },
                      {
                        id: 'frosted',
                        title: 'Frosted Glass',
                        desc: 'Soft translucent blur',
                        previewClass: 'dock-theme-frosted',
                      },
                      {
                        id: 'liquid',
                        title: 'Liquid Glass',
                        desc: 'Refractive glossy rim',
                        previewClass: 'dock-theme-liquid',
                      },
                    ] as { id: DockTheme; title: string; desc: string; previewClass: string }[]
                  ).map((t) => {
                    const active = settings.islandTheme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => updateSettings({ islandTheme: t.id })}
                        className={`p-3 rounded-[14px] text-left border transition-colors ${
                          active
                            ? 'bg-[#0066D6]/20 border-[#5AC8FA]'
                            : 'bg-[#1F1F26] border-white/10 hover:bg-[#2B2B35]'
                        }`}
                      >
                        <div className="h-9 rounded-[10px] mb-2.5 flex items-center justify-center bg-gradient-to-r from-[#263248] via-[#403450] to-[#1D353A] p-1.5">
                          <div className={`w-full h-5 rounded-full ${t.previewClass}`} />
                        </div>
                        <p className="text-[12.5px] font-semibold text-white">{t.title}</p>
                        <p className="text-[11px] text-[#A8A8B3] mt-0.5">{t.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <ToggleSwitch
                  id="set-island-auto-hide"
                  label="Auto-Hide When Cursor Leaves"
                  description="Hide Dynamic Island when your cursor moves away, and reveal it when hovering the top edge or after being idle."
                  checked={!settings.islandAlwaysShow}
                  onChange={(autoHide) => updateSettings({ islandAlwaysShow: !autoHide })}
                />
                <ToggleSwitch
                  id="set-hud"
                  label="Volume & Brightness HUD Pop-up"
                  description="Drop down the Dynamic Island briefly when pressing hardware Fn volume or brightness keys."
                  checked={settings.islandShowVolumeBrightnessHud}
                  onChange={(v) => updateSettings({ islandShowVolumeBrightnessHud: v })}
                />
              </div>

              {/* Windows Notifications Integration */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <p className="text-[12.5px] font-semibold text-white pt-3.5 pb-1">
                  Windows Notifications
                </p>
                <ToggleSwitch
                  id="set-island-notifications"
                  label="Show Windows Notifications in Home"
                  description="Mirror live Windows notifications into Dynamic Island Home and show a compact top banner when new alerts arrive."
                  checked={settings.islandNotificationsEnabled}
                  onChange={(v) => updateSettings({ islandNotificationsEnabled: v })}
                />
                <ToggleSwitch
                  id="set-suppress-win-toasts"
                  label="Mute Windows Bottom-Right Toast Popups"
                  description="Uses Windows Do Not Disturb while MacWannaBe is running so bottom-right popups stay hidden, and restores Windows automatically on exit."
                  checked={settings.islandSuppressWindowsToasts}
                  disabled={!settings.islandNotificationsEnabled}
                  onChange={(v) => updateSettings({ islandSuppressWindowsToasts: v })}
                />
                <div className="flex items-center justify-between gap-4 py-3 border-t border-white/8">
                  <div>
                    <p className="text-[13px] font-medium text-white">
                      Test Notification Preview
                    </p>
                    <p className="text-[11.5px] text-[#A8A8B3] mt-0.5">
                      Trigger a dummy notification to inspect the top Dynamic Island pop-up banner and Home card immediately.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!settings.islandEnabled || !settings.islandNotificationsEnabled}
                    onClick={handleSendTestNotif}
                    className="px-3.5 py-1.5 rounded-[9px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[12px] font-semibold transition-colors shrink-0"
                  >
                    {testNotifSent ? 'Sent!' : 'Send Test'}
                  </button>
                </div>
              </div>

              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4 space-y-4">
                <div>
                  <div className="flex justify-between text-[12.5px] mb-1.5">
                    <label htmlFor="set-island-scale" className="font-medium text-white">
                      Collapsed Dynamic Island size
                    </label>
                    <span className="tabular-nums text-[#A8A8B3]">
                      {settings.islandScalePercent}%
                    </span>
                  </div>
                  <input
                    id="set-island-scale"
                    type="range"
                    min={75}
                    max={140}
                    step={5}
                    value={settings.islandScalePercent}
                    onChange={(e) =>
                      updateSettings({ islandScalePercent: Number(e.target.value) })
                    }
                    className="w-full accent-[#0066D6]"
                  />
                  <p className="text-[11px] text-[#8E8E9B] mt-1">
                    Applies only to the compact Dynamic Island capsule, not when opened.
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-3 text-[12.5px] mb-1.5">
                    <label htmlFor="set-hover-px" className="font-medium text-white">
                      Top-edge hover zone height
                    </label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        aria-label="Top-edge hover zone height in pixels"
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={settings.islandHoverSensitivityPx}
                        onChange={(e) =>
                          updateSettings({
                            islandHoverSensitivityPx: Math.max(
                              0,
                              Math.min(100, Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-[68px] h-7 px-2 rounded-[7px] bg-[#1F1F26] border border-white/14 text-[12px] text-white text-right tabular-nums"
                      />
                      <span className="text-[11.5px] text-[#A8A8B3]">px</span>
                    </div>
                  </div>
                  <input
                    id="set-hover-px"
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={settings.islandHoverSensitivityPx}
                    onChange={(e) =>
                      updateSettings({ islandHoverSensitivityPx: Number(e.target.value) })
                    }
                    className="w-full accent-[#0066D6]"
                  />
                  <p className="text-[11px] text-[#8E8E9B] mt-1">
                    Set to 0 px to disable top-edge hover reveal, or increase up to 100 px for easier activation.
                  </p>
                </div>

                <div className="pt-2 border-t border-white/8">
                  <div className="flex items-center justify-between gap-3 text-[12.5px] mb-1.5">
                    <label htmlFor="set-hide-delay" className="font-medium text-white">
                      Notch auto-hide delay after cursor leaves
                    </label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        aria-label="Notch auto-hide delay in milliseconds"
                        type="number"
                        min={0}
                        max={3000}
                        step={50}
                        disabled={settings.islandAlwaysShow}
                        value={settings.islandAutoHideDelayMs}
                        onChange={(e) =>
                          updateSettings({
                            islandAutoHideDelayMs: Math.max(
                              0,
                              Math.min(3000, Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-[74px] h-7 px-2 rounded-[7px] bg-[#1F1F26] border border-white/14 text-[12px] text-white text-right tabular-nums"
                      />
                      <span className="text-[11.5px] text-[#A8A8B3]">ms</span>
                    </div>
                  </div>
                  <input
                    id="set-hide-delay"
                    type="range"
                    min={0}
                    max={3000}
                    step={50}
                    disabled={settings.islandAlwaysShow}
                    value={settings.islandAutoHideDelayMs}
                    onChange={(e) =>
                      updateSettings({ islandAutoHideDelayMs: Number(e.target.value) })
                    }
                    className="w-full accent-[#0066D6]"
                  />
                  {settings.islandAlwaysShow && (
                    <p className="text-[11px] text-[#8E8E9B] mt-1">
                      Enable Auto-Hide When Cursor Leaves above to configure auto-hide delay and idle reveal.
                    </p>
                  )}
                </div>

                {/* Idle Reveal strictly for Dynamic Island when Auto-Hide is ON */}
                <div className="pt-1 border-t border-white/8">
                  <ToggleSwitch
                    id="set-island-idle-reveal"
                    label="Show Dynamic Island When Idle"
                    description="Automatically reveal the hidden Dynamic Island when idle, then hide it again as soon as activity resumes."
                    checked={settings.islandRevealOnIdle}
                    disabled={settings.islandAlwaysShow}
                    onChange={(v) => updateSettings({ islandRevealOnIdle: v })}
                  />
                  <div className="pt-2">
                    <div className="flex items-center justify-between gap-3 text-[12.5px] mb-1.5">
                      <label htmlFor="set-island-idle-sec" className="font-medium text-white">
                        Idle time before showing Dynamic Island
                      </label>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          aria-label="Dynamic Island idle time in seconds"
                          type="number"
                          min={3}
                          max={120}
                          step={1}
                          disabled={settings.islandAlwaysShow || !settings.islandRevealOnIdle}
                          value={settings.islandRevealIdleSeconds}
                          onChange={(e) =>
                            updateSettings({
                              islandRevealIdleSeconds: Math.max(
                                3,
                                Math.min(120, Number(e.target.value) || 3)
                              ),
                            })
                          }
                          className="w-[68px] h-7 px-2 rounded-[7px] bg-[#1F1F26] border border-white/14 text-[12px] text-white text-right tabular-nums"
                        />
                        <span className="text-[11.5px] text-[#A8A8B3]">sec</span>
                      </div>
                    </div>
                    <input
                      id="set-island-idle-sec"
                      type="range"
                      min={3}
                      max={120}
                      step={1}
                      disabled={settings.islandAlwaysShow || !settings.islandRevealOnIdle}
                      value={settings.islandRevealIdleSeconds}
                      onChange={(e) =>
                        updateSettings({ islandRevealIdleSeconds: Number(e.target.value) })
                      }
                      className="w-full accent-[#0066D6]"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4">
                <h3 className="text-[13px] font-semibold text-white mb-3">
                  Pomodoro Session Durations (Minutes)
                </h3>
                <div className="grid grid-cols-3 gap-3">
                  {(
                    [
                      {
                        id: 'pomo-focus',
                        label: 'Pomodoro',
                        key: 'pomodoroFocusMinutes',
                        val: settings.pomodoroFocusMinutes,
                      },
                      {
                        id: 'pomo-short',
                        label: 'Short Break',
                        key: 'pomodoroShortBreakMinutes',
                        val: settings.pomodoroShortBreakMinutes,
                      },
                      {
                        id: 'pomo-long',
                        label: 'Long Break',
                        key: 'pomodoroLongBreakMinutes',
                        val: settings.pomodoroLongBreakMinutes,
                      },
                    ] as const
                  ).map((item) => (
                    <div key={item.id}>
                      <label htmlFor={item.id} className="text-[11.5px] text-[#A8A8B3] block mb-1">
                        {item.label}
                      </label>
                      <input
                        id={item.id}
                        type="number"
                        min={1}
                        max={90}
                        value={item.val}
                        onChange={(e) =>
                          updateSettings({
                            [item.key]: Math.max(1, Math.min(90, Number(e.target.value) || 1)),
                          })
                        }
                        className="w-full h-9 px-3 rounded-[9px] bg-[#1F1F26] border border-white/14 text-[13px] text-white tabular-nums"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {section === 'dock' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[16px] font-semibold text-white">Dock & Themes</h2>
                <p className="text-[12px] text-[#A8A8B3] mt-0.5">
                  Choose surface glass material, Auto-Hide behavior, widgets, and hover magnification.
                </p>
              </div>

              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <ToggleSwitch
                  id="set-tab-enable-dock"
                  label="Enable Dock"
                  description="Turn off to disable the Dock completely and automatically restore the built-in Windows taskbar."
                  checked={settings.dockEnabled}
                  onChange={(v) => updateSettings({ dockEnabled: v })}
                />
              </div>

              {/* 3 Dock Themes */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4">
                <p className="text-[13px] font-semibold text-white mb-2.5">Dock Theme</p>
                <div className="grid grid-cols-3 gap-2.5">
                  {(
                    [
                      {
                        id: 'frosted',
                        title: 'Frosted Glass',
                        desc: 'Soft translucent blur',
                        previewClass: 'dock-theme-frosted',
                      },
                      {
                        id: 'liquid',
                        title: 'Liquid Glass',
                        desc: 'Refractive glossy rim',
                        previewClass: 'dock-theme-liquid',
                      },
                      {
                        id: 'pitch',
                        title: 'Pitch Black',
                        desc: 'Matches Dynamic Island',
                        previewClass: 'dock-theme-pitch',
                      },
                    ] as { id: DockTheme; title: string; desc: string; previewClass: string }[]
                  ).map((t) => {
                    const active = settings.dockTheme === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => updateSettings({ dockTheme: t.id })}
                        className={`p-3 rounded-[14px] text-left border transition-colors ${
                          active
                            ? 'bg-[#0066D6]/20 border-[#5AC8FA]'
                            : 'bg-[#1F1F26] border-white/10 hover:bg-[#2B2B35]'
                        }`}
                      >
                        <div className="h-9 rounded-[10px] mb-2.5 flex items-center justify-center bg-gradient-to-r from-[#263248] via-[#403450] to-[#1D353A] p-1.5">
                          <div className={`w-full h-5 rounded-full ${t.previewClass}`} />
                        </div>
                        <p className="text-[12.5px] font-semibold text-white">{t.title}</p>
                        <p className="text-[11px] text-[#A8A8B3] mt-0.5">{t.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Visibility Mode */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4">
                <p className="text-[13px] font-semibold text-white mb-2.5">Visibility Behavior</p>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      {
                        id: 'auto-hide',
                        label: 'Auto-Hide',
                        desc: 'Hides cleanly until your cursor reaches the bottom edge',
                      },
                      {
                        id: 'always',
                        label: 'Always Visible',
                        desc: 'Stays anchored at the bottom edge of your screen',
                      },
                    ] as { id: DockVisibilityMode; label: string; desc: string }[]
                  ).map((mode) => {
                    const active = settings.dockVisibilityMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => updateSettings({ dockVisibilityMode: mode.id })}
                        className={`p-3 rounded-[12px] text-left border transition-colors ${
                          active
                            ? 'bg-[#0066D6] text-white border-[#5AC8FA]'
                            : 'bg-[#1F1F26] text-white border-white/10 hover:bg-[#2B2B35]'
                        }`}
                      >
                        <p className="text-[12.5px] font-semibold">{mode.label}</p>
                        <p
                          className={`text-[11px] mt-1 leading-snug ${
                            active ? 'text-white/90' : 'text-[#A8A8B3]'
                          }`}
                        >
                          {mode.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Dock Auto-Hide Delay (ms) */}
                <div className="mt-4 pt-3.5 border-t border-white/8">
                  <div className="flex items-center justify-between gap-3 text-[12.5px] mb-1.5">
                    <label htmlFor="set-dock-hide-delay" className="font-medium text-white">
                      Dock auto-hide delay after cursor leaves
                    </label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        aria-label="Dock auto-hide delay in milliseconds"
                        type="number"
                        min={0}
                        max={3000}
                        step={50}
                        disabled={settings.dockVisibilityMode === 'always'}
                        value={settings.dockAutoHideDelayMs}
                        onChange={(e) =>
                          updateSettings({
                            dockAutoHideDelayMs: Math.max(
                              0,
                              Math.min(3000, Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-[74px] h-7 px-2 rounded-[7px] bg-[#1F1F26] border border-white/14 text-[12px] text-white text-right tabular-nums"
                      />
                      <span className="text-[11.5px] text-[#A8A8B3]">ms</span>
                    </div>
                  </div>
                  <input
                    id="set-dock-hide-delay"
                    type="range"
                    min={0}
                    max={3000}
                    step={50}
                    disabled={settings.dockVisibilityMode === 'always'}
                    value={settings.dockAutoHideDelayMs}
                    onChange={(e) =>
                      updateSettings({ dockAutoHideDelayMs: Number(e.target.value) })
                    }
                    className="w-full accent-[#0066D6]"
                  />
                  <p className="text-[11px] text-[#8E8E9B] mt-1">
                    {settings.dockVisibilityMode === 'always'
                      ? 'Switch to Auto-Hide to use auto-hide delay.'
                      : 'Wait time before the Dock slides down after your cursor moves away.'}
                  </p>
                </div>

                {/* Idle Reveal strictly for Dock when Auto-Hide is active */}
                <div className="mt-3 pt-1 border-t border-white/8">
                  <ToggleSwitch
                    id="set-dock-idle-reveal"
                    label="Show Dock When Idle"
                    description="Automatically reveal the auto-hidden Dock while idle, then slide it back down as soon as activity resumes."
                    checked={settings.dockRevealOnIdle}
                    disabled={settings.dockVisibilityMode === 'always'}
                    onChange={(v) => updateSettings({ dockRevealOnIdle: v })}
                  />
                  <div className="pt-2 pb-1">
                    <div className="flex items-center justify-between gap-3 text-[12.5px] mb-1.5">
                      <label htmlFor="set-dock-idle-sec" className="font-medium text-white">
                        Idle time before showing Dock
                      </label>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          aria-label="Dock idle time in seconds"
                          type="number"
                          min={3}
                          max={120}
                          step={1}
                          disabled={
                            settings.dockVisibilityMode === 'always' || !settings.dockRevealOnIdle
                          }
                          value={settings.dockRevealIdleSeconds}
                          onChange={(e) =>
                            updateSettings({
                              dockRevealIdleSeconds: Math.max(
                                3,
                                Math.min(120, Number(e.target.value) || 3)
                              ),
                            })
                          }
                          className="w-[68px] h-7 px-2 rounded-[7px] bg-[#1F1F26] border border-white/14 text-[12px] text-white text-right tabular-nums"
                        />
                        <span className="text-[11.5px] text-[#A8A8B3]">sec</span>
                      </div>
                    </div>
                    <input
                      id="set-dock-idle-sec"
                      type="range"
                      min={3}
                      max={120}
                      step={1}
                      disabled={
                        settings.dockVisibilityMode === 'always' || !settings.dockRevealOnIdle
                      }
                      value={settings.dockRevealIdleSeconds}
                      onChange={(e) =>
                        updateSettings({ dockRevealIdleSeconds: Number(e.target.value) })
                      }
                      className="w-full accent-[#0066D6]"
                    />
                  </div>
                </div>

                {/* Keep Dock Behind Open Windows (only when Dock is Always Visible) */}
                <div className="mt-3 pt-1 border-t border-white/8">
                  <ToggleSwitch
                    id="set-dock-windows-above"
                    label="Keep Dock Behind Open Windows"
                    description={
                      settings.dockVisibilityMode === 'always'
                        ? 'Allow open app windows to cover the Dock instead of keeping the Dock always floating on top.'
                        : 'Available only when Visibility Behavior is set to Always Visible.'
                    }
                    checked={settings.dockAllowWindowsAbove}
                    disabled={settings.dockVisibilityMode !== 'always'}
                    onChange={(v) => updateSettings({ dockAllowWindowsAbove: v })}
                  />
                </div>
              </div>

              {/* Windows Taskbar, Full-Screen Work Area & Notification Badges */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <ToggleSwitch
                  id="set-hide-taskbar"
                  label="Hide Built-in Windows Taskbar"
                  description="Hide the native Windows taskbar while MacWannaBe runs. Automatically restored on exit or Panic Exit (Ctrl + Shift + Alt + K)."
                  checked={settings.hideWindowsTaskbar}
                  onChange={(v) => updateSettings({ hideWindowsTaskbar: v })}
                />
                <ToggleSwitch
                  id="set-expand-workarea"
                  label="Expand Windows to Full Screen"
                  description="Let open and maximized windows stretch from the very top edge to the very bottom edge (removes the 48px empty taskbar gap). Restored automatically on exit."
                  checked={settings.expandWorkAreaFullScreen}
                  onChange={(v) =>
                    updateSettings(
                      v && !settings.hideWindowsTaskbar
                        ? { expandWorkAreaFullScreen: true, hideWindowsTaskbar: true }
                        : { expandWorkAreaFullScreen: v }
                    )
                  }
                />
                <ToggleSwitch
                  id="set-dock-badges"
                  label="Show App Notification Badges"
                  description="Display unread notification count badges on the top-right corner of Dock app icons (e.g., WhatsApp, Discord)."
                  checked={settings.dockShowNotificationBadges}
                  onChange={(v) => updateSettings({ dockShowNotificationBadges: v })}
                />
              </div>

              {/* Dock Widgets Picker (8 selectable widgets) */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4">
                <p className="text-[13px] font-semibold text-white">Dock Widgets</p>
                <p className="text-[11.5px] text-[#A8A8B3] mt-0.5 mb-3">
                  Choose which Windows utilities and status widgets appear on your Dock.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { key: 'start', label: 'Start', desc: 'Windows Start Menu button' },
                      { key: 'search', label: 'Search', desc: 'Quick Windows Search (Win + S)' },
                      { key: 'taskView', label: 'Task View', desc: 'Virtual desktops & open windows' },
                      { key: 'recycleBin', label: 'Recycle Bin', desc: 'Quick access to deleted files' },
                      { key: 'trayIcons', label: 'Tray Icons', desc: 'Expandable System Tray icons' },
                      {
                        key: 'systemStatus',
                        label: 'Network, Volume & Battery',
                        desc: 'Wi-Fi, audio & battery status',
                      },
                      { key: 'clockDate', label: 'Time & Date', desc: 'Live clock and calendar date' },
                      { key: 'showDesktop', label: 'Show Desktop', desc: 'Minimize all windows (Win + D)' },
                    ] as { key: keyof DockWidgetsSettings; label: string; desc: string }[]
                  ).map((item) => {
                    const enabled = settings.dockWidgets[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        onClick={() =>
                          updateSettings({
                            dockWidgets: {
                              ...settings.dockWidgets,
                              [item.key]: !enabled,
                            },
                          })
                        }
                        className={`flex items-center justify-between gap-2.5 p-2.5 rounded-[11px] text-left border transition-colors ${
                          enabled
                            ? 'bg-[#0066D6]/20 border-[#5AC8FA] text-white'
                            : 'bg-[#1F1F26] border-white/10 text-white hover:bg-[#2B2B35]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-[12px] font-semibold leading-tight truncate">
                            {item.label}
                          </p>
                          <p className="text-[10.5px] text-[#A8A8B3] mt-0.5 truncate">{item.desc}</p>
                        </div>
                        <span
                          aria-hidden="true"
                          className={`w-2.5 h-2.5 rounded-full shrink-0 transition-colors ${
                            enabled ? 'bg-[#30D158]' : 'bg-white/20'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Magnification & Size */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4 pb-4">
                <ToggleSwitch
                  id="set-dock-mag"
                  label="Hover Magnification"
                  description="Smoothly enlarge icons as your cursor glides across the Dock."
                  checked={settings.dockMagnificationEnabled}
                  onChange={(v) => updateSettings({ dockMagnificationEnabled: v })}
                />

                <div className="grid grid-cols-2 gap-4 pt-3">
                  <div>
                    <div className="flex justify-between text-[12px] mb-1">
                      <label htmlFor="set-dock-size" className="text-white font-medium">
                        Base icon size
                      </label>
                      <span className="tabular-nums text-[#A8A8B3]">{settings.dockIconSize} px</span>
                    </div>
                    <input
                      id="set-dock-size"
                      type="range"
                      min={40}
                      max={60}
                      value={settings.dockIconSize}
                      onChange={(e) => updateSettings({ dockIconSize: Number(e.target.value) })}
                      className="w-full accent-[#0066D6]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[12px] mb-1">
                      <label htmlFor="set-dock-scale" className="text-white font-medium">
                        Magnification scale
                      </label>
                      <span className="tabular-nums text-[#A8A8B3]">
                        {settings.dockMagnificationScale.toFixed(1)}x
                      </span>
                    </div>
                    <input
                      id="set-dock-scale"
                      type="range"
                      min={1.2}
                      max={2.8}
                      step={0.1}
                      disabled={!settings.dockMagnificationEnabled}
                      value={settings.dockMagnificationScale}
                      onChange={(e) =>
                        updateSettings({ dockMagnificationScale: Number(e.target.value) })
                      }
                      className="w-full accent-[#0066D6]"
                    />
                  </div>
                </div>
              </div>

              {/* Taskbar Pinned Apps Import (clean single-action import like Poni) */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-white">Windows Taskbar Pinned Apps</p>
                  <p className="text-[11.5px] text-[#A8A8B3] mt-0.5">
                    Import the exact pinned shortcuts from your built-in Windows taskbar into the left side of your Dock.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {taskbarSyncDone && (
                    <span className="text-[11.5px] font-medium text-[#30D158]">Synced</span>
                  )}
                  <button
                    type="button"
                    onClick={handleCopyFromTaskbar}
                    className="px-3.5 py-2 rounded-[10px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[12px] font-semibold transition-colors whitespace-nowrap"
                  >
                    Copy Pinned Apps from Windows Taskbar
                  </button>
                </div>
              </div>
            </div>
          )}

          {section === 'record' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[16px] font-semibold text-white">Screen Record</h2>
                <p className="text-[12px] text-[#A8A8B3] mt-0.5">
                  Configure video quality, audio sources, and capture privacy defaults.
                </p>
              </div>

              {/* FPS & Resolution */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-[13px] font-medium text-white">Frame rate (FPS)</p>
                    <p className="text-[11.5px] text-[#A8A8B3]">
                      30 FPS keeps files lightweight; 60 FPS is smoother for UI demos and video.
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1 p-1 rounded-[10px] bg-[#1F1F26] shrink-0">
                    {([30, 60] as ScreenRecordFps[]).map((fps) => (
                      <button
                        key={fps}
                        type="button"
                        onClick={() => updateSettings({ screenRecordFps: fps })}
                        className={`px-3 py-1 rounded-[8px] text-[12px] font-semibold tabular-nums transition-colors ${
                          settings.screenRecordFps === fps
                            ? 'bg-[#0066D6] text-white'
                            : 'text-[#A8A8B3] hover:text-white'
                        }`}
                      >
                        {fps} FPS
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 pt-3 border-t border-white/8">
                  <div>
                    <p className="text-[13px] font-medium text-white">Resolution</p>
                    <p className="text-[11.5px] text-[#A8A8B3]">
                      Match your monitor natively or cap output size for faster sharing.
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1 p-1 rounded-[10px] bg-[#1F1F26] shrink-0">
                    {(
                      [
                        { id: 'native', label: 'Original' },
                        { id: '1080p', label: '1080p' },
                        { id: '720p', label: '720p' },
                      ] as { id: ScreenRecordResolution; label: string }[]
                    ).map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => updateSettings({ screenRecordResolution: res.id })}
                        className={`px-2.5 py-1 rounded-[8px] text-[12px] font-semibold transition-colors ${
                          settings.screenRecordResolution === res.id
                            ? 'bg-[#0066D6] text-white'
                            : 'text-[#A8A8B3] hover:text-white'
                        }`}
                      >
                        {res.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 pt-3 border-t border-white/8">
                  <div>
                    <p className="text-[13px] font-medium text-white">Start countdown</p>
                    <p className="text-[11.5px] text-[#A8A8B3]">
                      Optional 3-second countdown before capture begins.
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1 p-1 rounded-[10px] bg-[#1F1F26] shrink-0">
                    {([0, 3] as const).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => updateSettings({ screenRecordCountdownSec: sec })}
                        className={`px-3 py-1 rounded-[8px] text-[12px] font-semibold transition-colors ${
                          settings.screenRecordCountdownSec === sec
                            ? 'bg-[#0066D6] text-white'
                            : 'text-[#A8A8B3] hover:text-white'
                        }`}
                      >
                        {sec === 0 ? 'Instant' : '3 sec'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Audio & Privacy Toggles */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <ToggleSwitch
                  id="set-rec-sys-audio"
                  label="Record System Audio"
                  description="Capture desktop sound from apps, music, and browser tabs."
                  checked={settings.screenRecordSystemAudio}
                  onChange={(v) => updateSettings({ screenRecordSystemAudio: v })}
                />
                <ToggleSwitch
                  id="set-rec-mic"
                  label="Record Microphone"
                  description="Include your voice narration alongside screen video."
                  checked={settings.screenRecordMicAudio}
                  onChange={(v) => updateSettings({ screenRecordMicAudio: v })}
                />
                <ToggleSwitch
                  id="set-rec-hide-island"
                  label="Hide Dynamic Island from Recording"
                  description="Excludes Dynamic Island from the saved video file in Windows Host while keeping the timer visible to you."
                  checked={settings.screenRecordHideIsland}
                  onChange={(v) => updateSettings({ screenRecordHideIsland: v })}
                />
                <ToggleSwitch
                  id="set-rec-cursor"
                  label="Show Mouse Cursor"
                  description="Include the pointer cursor in recorded videos."
                  checked={settings.screenRecordShowCursor}
                  onChange={(v) => updateSettings({ screenRecordShowCursor: v })}
                />
              </div>

              {/* Output Folder (Windows Host) */}
              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4">
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <label htmlFor="set-rec-folder" className="text-[13px] font-medium text-white">
                    Save folder
                  </label>
                  {isNative && (
                    <button
                      type="button"
                      onClick={openScreenRecordFolder}
                      className="text-[11.5px] font-medium text-[#5AC8FA] hover:underline"
                    >
                      Open folder
                    </button>
                  )}
                </div>
                <p className="text-[11.5px] text-[#A8A8B3] mb-2.5">
                  Choose where MP4 screen recordings are saved automatically.
                </p>
                <div className="flex items-center gap-2">
                  <input
                    id="set-rec-folder"
                    type="text"
                    value={settings.screenRecordOutputFolder}
                    onChange={(e) => updateSettings({ screenRecordOutputFolder: e.target.value })}
                    placeholder="Videos\\MacWannaBe"
                    className="flex-1 min-w-0 h-9 px-3 rounded-[9px] bg-[#1F1F26] border border-white/14 text-[12.5px] text-white"
                  />
                  {isNative && (
                    <button
                      type="button"
                      onClick={pickScreenRecordFolder}
                      className="h-9 px-3.5 rounded-[9px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[12px] font-semibold transition-colors shrink-0"
                    >
                      Browse...
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'cursor' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[16px] font-semibold text-white">Cursor Locator</h2>
                <p className="text-[12px] text-[#A8A8B3] mt-0.5">
                  Temporarily enlarges the cursor like macOS using a safe overlay without altering Windows system cursors.
                </p>
              </div>

              <div className="rounded-[14px] bg-[#141418] border border-white/10 px-4">
                <ToggleSwitch
                  id="set-cursor-enabled"
                  label="Enable Cursor Locator"
                  description="Display a temporary enlarged cursor overlay so you immediately spot your pointer."
                  checked={settings.cursorLocatorEnabled}
                  onChange={(v) => updateSettings({ cursorLocatorEnabled: v })}
                />
                <ToggleSwitch
                  id="set-cursor-idle"
                  label="Enlarge when moving after idle"
                  description="Trigger smoothly when you move the mouse after it has been still."
                  checked={settings.cursorLocatorOnIdleWake}
                  onChange={(v) => updateSettings({ cursorLocatorOnIdleWake: v })}
                />
                <ToggleSwitch
                  id="set-cursor-shake"
                  label="Enlarge on rapid mouse shake"
                  description="Shake the mouse back and forth quickly to locate it instantly."
                  checked={settings.cursorLocatorOnShake}
                  onChange={(v) => updateSettings({ cursorLocatorOnShake: v })}
                />
              </div>

              <div className="rounded-[14px] bg-[#141418] border border-white/10 p-4 space-y-4">
                <div>
                  <div className="flex justify-between text-[12.5px] mb-1">
                    <label htmlFor="set-cursor-idle-sec" className="text-white font-medium">
                      Idle threshold before wake enlarge
                    </label>
                    <span className="tabular-nums text-[#A8A8B3]">
                      {settings.cursorLocatorIdleSeconds} seconds
                    </span>
                  </div>
                  <input
                    id="set-cursor-idle-sec"
                    type="range"
                    min={3}
                    max={30}
                    value={settings.cursorLocatorIdleSeconds}
                    onChange={(e) =>
                      updateSettings({ cursorLocatorIdleSeconds: Number(e.target.value) })
                    }
                    className="w-full accent-[#0066D6]"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[12.5px] mb-1">
                    <label htmlFor="set-cursor-scale" className="text-white font-medium">
                      Enlargement scale
                    </label>
                    <span className="tabular-nums text-[#A8A8B3]">
                      {settings.cursorLocatorScale.toFixed(1)}x
                    </span>
                  </div>
                  <input
                    id="set-cursor-scale"
                    type="range"
                    min={2.0}
                    max={4.0}
                    step={0.2}
                    value={settings.cursorLocatorScale}
                    onChange={(e) =>
                      updateSettings({ cursorLocatorScale: Number(e.target.value) })
                    }
                    className="w-full accent-[#0066D6]"
                  />
                </div>

                <button
                  type="button"
                  onClick={triggerCursorLocatorDemo}
                  className="px-4 py-2 rounded-[10px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[12.5px] font-semibold transition-colors"
                >
                  Preview Cursor Enlargement Now
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );

  if (standalone) {
    return shell;
  }

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[4px] flex items-center justify-center p-4"
    >
      {shell}
    </div>
  );
};
