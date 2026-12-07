export type AppViewMode = 'preview' | 'desktop' | 'island' | 'dock' | 'settings';

export type IslandTab =
  | 'home'
  | 'control'
  | 'shelf'
  | 'todo'
  | 'notes'
  | 'time'
  | 'system';

export type ControlSubPage = 'main' | 'wifi' | 'bluetooth' | 'ocr';

export type PomodoroPhase = 'Pomodoro' | 'Short Break' | 'Long Break';

export type DockTheme = 'frosted' | 'liquid' | 'pitch';

export type DockVisibilityMode = 'auto-hide' | 'always';

export type WallpaperPreset = 'retro' | 'obsidian' | 'midnight' | 'daylight';

export type ScreenRecordFps = 30 | 60;

export type ScreenRecordResolution = 'native' | '1080p' | '720p';

export interface ScreenRecordState {
  status: 'idle' | 'countdown' | 'recording';
  countdownSec: number;
  elapsedSec: number;
  errorMessage: string | null;
}

export interface MediaTrack {
  title: string;
  artist: string;
  album: string;
  coverUrl: string | null;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
  playbackRate?: number;
  positionTimestampMs?: number;
}

export interface SyncedLyricLine {
  timeSec: number;
  text: string;
}

export interface LyricsState {
  status: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
  lines: string[];
  syncedLines?: SyncedLyricLine[];
  isTimestamped?: boolean;
  sourceLabel?: string;
  errorMessage?: string;
}

export interface NetworkDevice {
  id: string;
  name: string;
  connected: boolean;
  signalStrength?: number; // 1..4 for Wi-Fi
  deviceType?: string; // Headphones, Mouse, Keyboard, etc. for Bluetooth
  batteryPercent?: number;
}

export interface ControlState {
  brightness: number; // 0..100
  volume: number; // 0..100
  batteryPercent?: number; // 0..100
  batteryCharging?: boolean;
  wifiEnabled: boolean;
  bluetoothEnabled: boolean;
  airplaneMode: boolean;
  darkMode: boolean;
  micEnabled: boolean;
  lastPickedColor: string | null;
  wifiScanStatus: 'idle' | 'loading' | 'ready' | 'error';
  wifiNetworks: NetworkDevice[];
  bluetoothScanStatus: 'idle' | 'loading' | 'ready' | 'error';
  bluetoothDevices: NetworkDevice[];
}

export interface ShelfItem {
  id: string;
  name: string;
  sizeBytes: number;
  extension: string;
  path?: string;
  addedAt: number;
}

export interface NotificationItem {
  id: string;
  appId: string;
  appName: string;
  title: string;
  body: string;
  timestampMs: number;
  iconUrl?: string | null;
}

export interface FileDragOverlayState {
  active: boolean;
  isImage: boolean;
  hoverZone: 'shelf' | 'ocr' | null;
  fileName: string;
  fileCount: number;
}

export interface DropOcrState {
  status: 'loading' | 'ready' | 'error';
  fileName: string;
  text: string;
  progress: number;
  errorMessage: string | null;
}

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
  createdAt: number;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
}

export interface PomodoroState {
  phase: PomodoroPhase;
  remainingSec: number;
  isRunning: boolean;
  completedFocusSessions: number;
}

export interface TimerState {
  totalSec: number;
  remainingSec: number;
  isRunning: boolean;
}

export interface StopwatchState {
  elapsedMs: number;
  isRunning: boolean;
  laps: number[];
}

export type AlarmSnoozeMinutes = 5 | 10 | 30;

export interface AlarmItem {
  id: string;
  label: string;
  hour: number; // 0..23
  minute: number; // 0..59
  days: number[]; // empty = one-time; subset of 0..6 (0 = Sun .. 6 = Sat)
  snoozeMinutes: AlarmSnoozeMinutes;
  enabled: boolean;
  snoozedUntilMs?: number | null;
  lastTriggeredKey?: string | null;
}

export interface RingingAlarmState {
  alarmId: string;
  label: string;
  hour: number;
  minute: number;
  snoozeMinutes: AlarmSnoozeMinutes;
  isSnoozedRing: boolean;
  triggeredAtMs: number;
}

export interface SystemMetricsSnapshot {
  cpuPercent: number;
  cpuThreads: number;
  memoryPercent: number;
  memoryUsedGb: number;
  memoryTotalGb: number;
  diskPercent: number;
  diskFreeGb: number;
  temperatureC: number | null;
  temperatureNote?: string;
  isSimulated: boolean;
}

export interface SystemMetricsHistory {
  cpu: number[];
  memory: number[];
  disk: number[];
  temperature: number[];
}

export interface DockAppItem {
  id: string;
  name: string;
  executablePath?: string;
  iconKey: string;
  iconDataUrl?: string;
  isPinned: boolean;
  isRunning: boolean;
  isFocused?: boolean;
  badgeCount?: number;
}

export interface HudPayload {
  kind: 'volume' | 'brightness' | 'color' | 'lock' | 'info' | 'notification';
  label: string;
  sublabel?: string;
  value?: number; // 0..100
  colorHex?: string;
  iconUrl?: string | null;
}

export interface DockWidgetsSettings {
  start: boolean;
  search: boolean;
  taskView: boolean;
  recycleBin: boolean;
  trayIcons: boolean;
  systemStatus: boolean;
  clockDate: boolean;
  showDesktop: boolean;
}

export interface AppSettings {
  islandEnabled: boolean;
  dockEnabled: boolean;
  globalShortcut: string;
  fullscreenAutoSuppress: boolean;
  runOnStartup: boolean;
  islandAlwaysShow: boolean;
  islandVisibleInScreenshots: boolean;
  dockVisibleInScreenshots: boolean;
  islandRevealOnIdle: boolean;
  islandRevealIdleSeconds: number;
  dockRevealOnIdle: boolean;
  dockRevealIdleSeconds: number;
  hideWindowsTaskbar: boolean;
  expandWorkAreaFullScreen: boolean;
  islandHoverSensitivityPx: number;
  islandAutoHideDelayMs: number;
  islandScalePercent: number; // 75 .. 140 (collapsed pill only)
  islandTheme: DockTheme;
  islandShowVolumeBrightnessHud: boolean;
  islandNotificationsEnabled: boolean;
  islandSuppressWindowsToasts: boolean;
  pomodoroFocusMinutes: number;
  pomodoroShortBreakMinutes: number;
  pomodoroLongBreakMinutes: number;
  dockTheme: DockTheme;
  dockVisibilityMode: DockVisibilityMode;
  dockAutoHideDelayMs: number;
  dockAllowWindowsAbove: boolean;
  dockShowNotificationBadges: boolean;
  dockWidgets: DockWidgetsSettings;
  dockMagnificationEnabled: boolean;
  dockMagnificationScale: number; // 1.2 .. 2.8
  dockIconSize: number; // 40 .. 60
  cursorLocatorEnabled: boolean;
  cursorLocatorOnIdleWake: boolean;
  cursorLocatorOnShake: boolean;
  cursorLocatorIdleSeconds: number;
  cursorLocatorScale: number; // 2.0 .. 4.0
  screenRecordFps: ScreenRecordFps;
  screenRecordResolution: ScreenRecordResolution;
  screenRecordSystemAudio: boolean;
  screenRecordMicAudio: boolean;
  screenRecordHideIsland: boolean;
  screenRecordShowCursor: boolean;
  screenRecordCountdownSec: 0 | 3;
  screenRecordOutputFolder: string;
}

export type CollapsedActivity =
  | {
      kind: 'recording';
      elapsedSec: number;
    }
  | {
      kind: 'pomodoro';
      phase: PomodoroPhase;
      remainingSec: number;
    }
  | {
      kind: 'music';
      title: string;
      artist: string;
      coverUrl: string | null;
    }
  | {
      kind: 'timer';
      remainingSec: number;
    }
  | {
      kind: 'idle';
    };
