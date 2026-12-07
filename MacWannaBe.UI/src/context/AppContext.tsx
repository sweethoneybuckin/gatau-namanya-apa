import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AlarmItem,
  AlarmSnoozeMinutes,
  AppSettings,
  CollapsedActivity,
  ControlState,
  ControlSubPage,
  DockAppItem,
  DropOcrState,
  FileDragOverlayState,
  HudPayload,
  IslandTab,
  LyricsState,
  MediaTrack,
  NoteItem,
  NotificationItem,
  PomodoroPhase,
  PomodoroState,
  RingingAlarmState,
  ScreenRecordState,
  ShelfItem,
  StopwatchState,
  SyncedLyricLine,
  SystemMetricsHistory,
  SystemMetricsSnapshot,
  TimerState,
  TodoItem,
  WallpaperPreset,
} from '../types';
import {
  findDueAlarm,
  getAlarmMinuteKey,
  normalizeAlarmDays,
} from '../lib/alarms';
import { extractTextFromImage } from '../lib/ocr';
import {
  isNativeHostAvailable,
  sendHostCommand,
  subscribeHostMessages,
} from '../lib/bridge';
import { resolveCollapsedActivity } from '../lib/priority';
import {
  extractDominantColor,
  getCachedDominantColor,
  type RgbColor,
} from '../lib/colorExtract';
import {
  loadAlarms,
  loadFocusSecondsToday,
  loadNotes,
  loadSettings,
  loadShelf,
  loadTodos,
  saveAlarms,
  saveFocusSecondsToday,
  saveNotes,
  saveSettings,
  saveShelf,
  saveTodos,
} from '../lib/storage';

const PREVIEW_TRACKS: (MediaTrack & { previewLyrics: string[] })[] = [
  {
    title: 'Thinkin Bout You',
    artist: 'Frank Ocean',
    album: 'channel ORANGE',
    coverUrl: './assets/albums/channel-orange.jpg',
    isPlaying: false,
    positionSec: 68,
    durationSec: 201,
    previewLyrics: [
      'A tornado flew around my room before you came',
      'Excuse the mess it made, it usually does not rain',
      'In Southern California, much like Arizona',
      'My eyes do not shed tears, but boy they bawl',
      'When I am thinkin bout you',
      'Ooh, no, no, no',
      'I have been thinkin bout you',
      'Do you think about me still, do ya, do ya?',
    ],
  },
  {
    title: 'Hold Up',
    artist: 'Beyonce',
    album: 'Lemonade',
    coverUrl: './assets/albums/lemonade.png',
    isPlaying: false,
    positionSec: 54,
    durationSec: 221,
    previewLyrics: [
      'Hold up, they do not love you like I love you',
      'Slow down, they do not love you like I love you',
      'Back up, they do not love you like I love you',
      'Step down, they do not love you like I love you',
      'Can not you see there is no other man above you?',
      'What a wicked way to treat the girl that loves you',
      'Hold up, they do not love you like I love you',
    ],
  },
  {
    title: 'Runaway',
    artist: 'Kanye West',
    album: 'My Beautiful Dark Twisted Fantasy',
    coverUrl: './assets/albums/mbdtf.jpg',
    isPlaying: false,
    positionSec: 124,
    durationSec: 548,
    previewLyrics: [
      'And I always find, yeah, I always find something wrong',
      'You been putting up with my ways just way too long',
      'I am so gifted at finding what I do not like the most',
      'So I think it is time for us to have a toast',
      'Let us have a toast for the douchebags',
      'Let us have a toast for the assholes',
      'Baby, I got a plan',
      'Run away fast as you can',
    ],
  },
];

const INITIAL_DOCK_APPS: DockAppItem[] = [
  {
    id: 'edge',
    name: 'Microsoft Edge',
    iconKey: 'edge',
    iconDataUrl: './assets/dock/microsoftedge.webp',
    isPinned: true,
    isRunning: true,
  },
  {
    id: 'explorer',
    name: 'File Explorer',
    iconKey: 'explorer',
    iconDataUrl: './assets/dock/fileexplorer.png',
    isPinned: true,
    isRunning: false,
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    iconKey: 'whatsapp',
    iconDataUrl: './assets/dock/whatsapp.webp',
    isPinned: true,
    isRunning: true,
    badgeCount: 34,
  },
  {
    id: 'discord',
    name: 'Discord',
    iconKey: 'discord',
    iconDataUrl: './assets/dock/discord.png',
    isPinned: true,
    isRunning: true,
    badgeCount: 9,
  },
  {
    id: 'vscode',
    name: 'VS Code',
    iconKey: 'vscode',
    iconDataUrl: './assets/dock/vscode.png',
    isPinned: true,
    isRunning: true,
    isFocused: true,
  },
  {
    id: 'cmd',
    name: 'Command Prompt',
    iconKey: 'cmd',
    iconDataUrl: './assets/dock/cmd.ico',
    isPinned: false,
    isRunning: true,
  },
  {
    id: 'photos',
    name: 'Photos',
    iconKey: 'photos',
    iconDataUrl: './assets/dock/photo.png',
    isPinned: false,
    isRunning: true,
  },
];

const INITIAL_NATIVE_CONTROL: ControlState = {
  brightness: 75,
  volume: 50,
  wifiEnabled: true,
  bluetoothEnabled: false,
  airplaneMode: false,
  darkMode: true,
  micEnabled: true,
  lastPickedColor: null,
  wifiScanStatus: 'loading',
  wifiNetworks: [],
  bluetoothScanStatus: 'loading',
  bluetoothDevices: [],
};

const INITIAL_CONTROL: ControlState = {
  brightness: 78,
  volume: 62,
  wifiEnabled: true,
  bluetoothEnabled: true,
  airplaneMode: false,
  darkMode: true,
  micEnabled: true,
  lastPickedColor: null,
  wifiScanStatus: 'ready',
  wifiNetworks: [
    { id: 'wifi-1', name: 'Home_5G (Preview)', connected: true, signalStrength: 4 },
    { id: 'wifi-2', name: 'Studio_Guest (Preview)', connected: false, signalStrength: 3 },
    { id: 'wifi-3', name: 'CoffeeShop_Free (Preview)', connected: false, signalStrength: 2 },
  ],
  bluetoothScanStatus: 'ready',
  bluetoothDevices: [
    { id: 'bt-1', name: 'AirPods Pro (Preview)', connected: true, deviceType: 'Audio', batteryPercent: 86 },
    { id: 'bt-2', name: 'MX Master 3S (Preview)', connected: true, deviceType: 'Mouse', batteryPercent: 72 },
    { id: 'bt-3', name: 'Keychron K2 (Preview)', connected: false, deviceType: 'Keyboard' },
  ],
};

interface AppContextValue {
  isNative: boolean;
  now: Date;
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  resetSettings: () => void;

  // Island shell state
  activeTab: IslandTab;
  setActiveTab: (tab: IslandTab) => void;
  controlSubPage: ControlSubPage;
  setControlSubPage: (page: ControlSubPage) => void;
  islandExpanded: boolean;
  setIslandExpanded: (open: boolean) => void;
  islandVisible: boolean;
  setIslandVisible: (visible: boolean) => void;
  hud: HudPayload | null;
  triggerHud: (payload: HudPayload) => void;
  dismissHud: () => void;
  collapsedActivity: CollapsedActivity;
  islandBackdropTone: 'light' | 'dark';
  liquidUsesDarkInk: boolean;
  islandIdleRevealed: boolean;
  dockIdleRevealed: boolean;
  desktopBackdropFrostedUrl: string | null;
  desktopBackdropLiquidUrl: string | null;
  dockBottomInsetPx: number;
  recycleBinIconUrl: string | null;

  // Settings window modal in preview or native trigger
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  openSettingsApp: () => void;

  // Preview simulation controls
  simulatedFullscreen: boolean;
  setSimulatedFullscreen: (v: boolean) => void;
  simulatedWindowTouchesBottom: boolean;
  setSimulatedWindowTouchesBottom: (v: boolean) => void;
  wallpaper: WallpaperPreset;
  setWallpaper: (w: WallpaperPreset) => void;
  dragOverTopActive: boolean;
  setDragOverTopActive: (v: boolean) => void;
  cursorPulseNonce: number;
  triggerCursorLocatorDemo: () => void;

  // Home / Media & Notifications
  media: MediaTrack | null;
  mediaAccentColor: RgbColor;
  lyrics: LyricsState;
  togglePlayPause: () => void;
  nextTrack: () => void;
  prevTrack: () => void;
  seekMedia: (positionSec: number) => void;
  clearMediaPreview: () => void;
  restoreMediaPreview: () => void;
  refetchLyrics: () => void;
  syncLyricsToPlayback: () => void;
  notifications: NotificationItem[];
  windowsToastsSuppressed: boolean;
  dismissNotification: (id: string) => void;
  clearAllNotifications: () => void;
  openNotificationApp: (appId: string) => void;
  refreshNotifications: () => void;
  sendTestNotification: () => void;

  // Drag-and-Drop Overlay & Drop Pict-to-Text
  fileDragOverlay: FileDragOverlayState;
  setFileDragOverlay: React.Dispatch<React.SetStateAction<FileDragOverlayState>>;
  dropOcr: DropOcrState | null;
  setDropOcr: React.Dispatch<React.SetStateAction<DropOcrState | null>>;
  runDropOcrOnFile: (file: File) => Promise<void>;
  clearDropOcr: () => void;

  // Control
  control: ControlState;
  setBrightness: (val: number, showHud?: boolean) => void;
  setVolume: (val: number, showHud?: boolean) => void;
  toggleWifi: () => void;
  toggleBluetooth: () => void;
  toggleAirplane: () => void;
  toggleDarkMode: () => void;
  toggleMic: () => void;
  rescanWifi: () => void;
  connectWifi: (id: string) => void;
  rescanBluetooth: () => void;
  toggleBluetoothDevice: (id: string) => void;
  pickScreenColor: () => Promise<void>;
  lockWorkstation: () => void;

  // Screen Record
  screenRecord: ScreenRecordState;
  toggleScreenRecord: () => Promise<void>;
  stopScreenRecord: () => void;
  pickScreenRecordFolder: () => void;
  openScreenRecordFolder: () => void;

  // Shelf
  shelfItems: ShelfItem[];
  addShelfFiles: (files: FileList | File[]) => void;
  addSimulatedShelfFile: () => void;
  removeShelfItem: (id: string) => void;
  clearShelf: () => void;

  // To-Do
  todos: TodoItem[];
  addTodo: (text: string) => void;
  toggleTodo: (id: string) => void;
  deleteTodo: (id: string) => void;
  clearDoneTodos: () => void;

  // Notes
  notes: NoteItem[];
  selectedNoteId: string | null;
  setSelectedNoteId: (id: string | null) => void;
  createNote: () => void;
  createNoteWithContent: (title: string, content: string) => void;
  updateNote: (id: string, patch: Partial<Pick<NoteItem, 'title' | 'content'>>) => void;
  deleteNote: (id: string) => void;

  // Time (Pomodoro, Timer, Stopwatch)
  pomodoro: PomodoroState;
  focusSecondsToday: number;
  startPausePomodoro: () => void;
  resetPomodoro: () => void;
  endPomodoroSession: () => void;
  setPomodoroPhase: (phase: PomodoroPhase) => void;

  timer: TimerState;
  setTimerDuration: (seconds: number) => void;
  startPauseTimer: () => void;
  resetTimer: () => void;

  stopwatch: StopwatchState;
  startPauseStopwatch: () => void;
  resetStopwatch: () => void;
  lapStopwatch: () => void;

  alarms: AlarmItem[];
  ringingAlarm: RingingAlarmState | null;
  addAlarm: (draft: {
    label: string;
    hour: number;
    minute: number;
    days: number[];
    snoozeMinutes: AlarmSnoozeMinutes;
  }) => void;
  updateAlarm: (
    id: string,
    patch: Partial<
      Pick<AlarmItem, 'label' | 'hour' | 'minute' | 'days' | 'snoozeMinutes' | 'enabled'>
    >
  ) => void;
  toggleAlarm: (id: string) => void;
  deleteAlarm: (id: string) => void;
  snoozeRingingAlarm: () => void;
  dismissRingingAlarm: () => void;

  // System Monitor
  metrics: SystemMetricsSnapshot;
  metricsHistory: SystemMetricsHistory;

  // Dock
  dockApps: DockAppItem[];
  dockStatusToast: string | null;
  clickDockApp: (id: string) => void;
  togglePinDockApp: (id: string) => void;
  openNewDockAppWindow: (id: string) => void;
  minimizeDockApp: (id: string) => void;
  closeDockApp: (id: string) => void;
  endTaskDockApp: (id: string) => void;
  copyPinnedFromWindowsTaskbar: () => void;
  triggerWindowsStart: () => void;
  triggerSearch: () => void;
  triggerTaskView: () => void;
  triggerRecycleBin: () => void;
  triggerShowDesktop: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isNative = useMemo(() => isNativeHostAvailable(), []);
  const runsIslandOverlay = useMemo(() => {
    if (typeof window === 'undefined') return true;
    const mode = new URLSearchParams(window.location.search).get('mode');
    return mode !== 'dock' && mode !== 'settings';
  }, []);
  const [now, setNow] = useState(() => new Date());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  // Island & Settings Shell
  const [activeTab, setActiveTab] = useState<IslandTab>('home');
  const [controlSubPage, setControlSubPage] = useState<ControlSubPage>('main');
  const [islandExpanded, setIslandExpanded] = useState(false);
  const [islandVisible, setIslandVisible] = useState(true);
  const [hud, setHud] = useState<HudPayload | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Preview simulation
  const [simulatedFullscreen, setSimulatedFullscreen] = useState(false);
  const [simulatedWindowTouchesBottom, setSimulatedWindowTouchesBottom] = useState(false);
  const [wallpaper, setWallpaper] = useState<WallpaperPreset>('retro');
  const [islandBackdropTone, setIslandBackdropTone] = useState<'light' | 'dark'>('light');
  const [dragOverTopActive, setDragOverTopActive] = useState(false);
  const [cursorPulseNonce, setCursorPulseNonce] = useState(0);
  const [islandIdleRevealed, setIslandIdleRevealed] = useState(false);
  const [dockIdleRevealed, setDockIdleRevealed] = useState(false);
  const [desktopBackdropFrostedUrl, setDesktopBackdropFrostedUrl] = useState<string | null>(null);
  const [desktopBackdropLiquidUrl, setDesktopBackdropLiquidUrl] = useState<string | null>(null);
  const [dockBottomInsetPx, setDockBottomInsetPx] = useState(0);
  const [recycleBinIconUrl, setRecycleBinIconUrl] = useState<string | null>(null);

  // Media & Lyrics
  const [trackIndex, setTrackIndex] = useState(0);
  const [media, setMedia] = useState<MediaTrack | null>(() => {
    if (isNative) return null;
    const first = PREVIEW_TRACKS[0];
    return {
      title: first.title,
      artist: first.artist,
      album: first.album,
      coverUrl: first.coverUrl,
      isPlaying: false,
      positionSec: first.positionSec,
      durationSec: first.durationSec,
    };
  });
  const [mediaAccentColor, setMediaAccentColor] = useState<RgbColor>(() =>
    isNative
      ? { r: 255, g: 255, b: 255 }
      : (getCachedDominantColor(PREVIEW_TRACKS[0].coverUrl) ?? { r: 245, g: 122, b: 28 })
  );
  const [lyrics, setLyrics] = useState<LyricsState>(() =>
    isNative
      ? { status: 'empty', lines: [] }
      : {
          status: 'ready',
          lines: PREVIEW_TRACKS[0].previewLyrics,
          sourceLabel: 'Preview lyrics',
        }
  );
  const lastFetchedTrackKeyRef = useRef<string>('');

  // Windows Notifications (live from host in native mode; labelled preview samples in browser preview)
  const [notifications, setNotifications] = useState<NotificationItem[]>(() =>
    isNative
      ? []
      : [
          {
            id: 'preview-notif-1',
            appId: 'WhatsApp',
            appName: 'WhatsApp (Preview)',
            title: 'Design Team',
            body: 'Updated the Dynamic Island assets in the shared folder.',
            timestampMs: Date.now() - 2 * 60 * 1000,
            iconUrl: './assets/dock/whatsapp.webp',
          },
          {
            id: 'preview-notif-2',
            appId: 'Discord',
            appName: 'Discord (Preview)',
            title: '#general',
            body: 'New release build is ready to test.',
            timestampMs: Date.now() - 14 * 60 * 1000,
            iconUrl: './assets/dock/discord.png',
          },
        ]
  );
  const [windowsToastsSuppressed, setWindowsToastsSuppressed] = useState<boolean>(false);

  // Drag-and-Drop Photo -> Shelf / Pict to Text state
  const [fileDragOverlay, setFileDragOverlay] = useState<FileDragOverlayState>({
    active: false,
    isImage: false,
    hoverZone: null,
    fileName: '',
    fileCount: 0,
  });
  const [dropOcr, setDropOcr] = useState<DropOcrState | null>(null);

  // Extract & cache dominant color globally whenever coverUrl changes (no white flash on tab mount)
  useEffect(() => {
    const cover = media?.coverUrl ?? null;
    if (!cover) {
      setMediaAccentColor({ r: 255, g: 255, b: 255 });
      return;
    }
    const cached = getCachedDominantColor(cover);
    if (cached) {
      setMediaAccentColor(cached);
    }
    let cancelled = false;
    void extractDominantColor(cover).then((rgb) => {
      if (!cancelled) setMediaAccentColor(rgb);
    });
    return () => {
      cancelled = true;
    };
  }, [media?.coverUrl]);

  // Control
  const [control, setControl] = useState<ControlState>(() =>
    isNative ? INITIAL_NATIVE_CONTROL : INITIAL_CONTROL
  );

  // Screen Record
  const [screenRecord, setScreenRecord] = useState<ScreenRecordState>({
    status: 'idle',
    countdownSec: 0,
    elapsedSec: 0,
    errorMessage: null,
  });
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamsRef = useRef<MediaStream[]>([]);
  const recordChunksRef = useRef<Blob[]>([]);
  const countdownTimerRef = useRef<number | null>(null);

  // Shelf / Todo / Notes
  const [shelfItems, setShelfItems] = useState<ShelfItem[]>(() => loadShelf());
  const [todos, setTodos] = useState<TodoItem[]>(() => loadTodos());
  const [notes, setNotes] = useState<NoteItem[]>(() => loadNotes());
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(() => {
    const loaded = loadNotes();
    return loaded.length > 0 ? loaded[0].id : null;
  });

  // Time
  const [pomodoro, setPomodoro] = useState<PomodoroState>(() => ({
    phase: 'Pomodoro',
    remainingSec: loadSettings().pomodoroFocusMinutes * 60,
    isRunning: false,
    completedFocusSessions: 0,
  }));

  const [focusSecondsToday, setFocusSecondsToday] = useState<number>(() =>
    loadFocusSecondsToday()
  );

  const [timer, setTimer] = useState<TimerState>({
    totalSec: 300,
    remainingSec: 300,
    isRunning: false,
  });

  const [stopwatch, setStopwatch] = useState<StopwatchState>({
    elapsedMs: 0,
    isRunning: false,
    laps: [],
  });

  const [alarms, setAlarms] = useState<AlarmItem[]>(() => loadAlarms());
  const alarmsRef = useRef<AlarmItem[]>(alarms);
  alarmsRef.current = alarms;
  const [ringingAlarm, setRingingAlarm] = useState<RingingAlarmState | null>(null);
  const ringingAlarmRef = useRef<RingingAlarmState | null>(ringingAlarm);
  ringingAlarmRef.current = ringingAlarm;

  // System Monitor
  const [metrics, setMetrics] = useState<SystemMetricsSnapshot>(() => ({
    cpuPercent: 24,
    cpuThreads:
      typeof navigator !== 'undefined' && navigator.hardwareConcurrency
        ? navigator.hardwareConcurrency
        : 12,
    memoryPercent: 52,
    memoryUsedGb: 8.3,
    memoryTotalGb: 16,
    diskPercent: 64,
    diskFreeGb: 184,
    temperatureC: 54,
    temperatureNote: 'Preview simulation (live sensors run in Windows host)',
    isSimulated: !isNative,
  }));

  const [metricsHistory, setMetricsHistory] = useState<SystemMetricsHistory>(() =>
    isNative
      ? {
          cpu: [],
          memory: [],
          disk: [],
          temperature: [],
        }
      : {
          cpu: [18, 22, 20, 26, 25, 21, 24, 29, 27, 23, 25, 24],
          memory: [50, 51, 51, 52, 52, 53, 52, 52, 51, 52, 52, 52],
          disk: [63, 63, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64],
          temperature: [52, 52, 53, 54, 54, 53, 54, 55, 55, 54, 54, 54],
        }
  );
  const hasRealMetricsRef = useRef(false);

  // Dock
  const [dockApps, setDockApps] = useState<DockAppItem[]>(INITIAL_DOCK_APPS);
  const dockIconCacheRef = useRef<Map<string, string | undefined>>(new Map());
  const [dockStatusToast, setDockStatusToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showDockToast = useCallback((msg: string) => {
    setDockStatusToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setDockStatusToast(null), 2200);
  }, []);

  const triggerHud = useCallback(
    (payload: HudPayload) => {
      if (ringingAlarmRef.current) return;
      if (
        (payload.kind === 'volume' || payload.kind === 'brightness') &&
        !settings.islandShowVolumeBrightnessHud
      ) {
        return;
      }
      setHud(payload);
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      const durationMs = payload.kind === 'notification' ? 3800 : 1800;
      hudTimerRef.current = window.setTimeout(() => setHud(null), durationMs);
    },
    [settings.islandShowVolumeBrightnessHud]
  );

  const dismissHud = useCallback(() => {
    if (hudTimerRef.current) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    setHud(null);
  }, []);

  // Persist user data
  useEffect(() => {
    saveSettings(settings);
    sendHostCommand('settings:update', settings);
  }, [settings]);

  useEffect(() => {
    saveTodos(todos);
  }, [todos]);

  useEffect(() => {
    saveNotes(notes);
  }, [notes]);

  useEffect(() => {
    saveShelf(shelfItems);
  }, [shelfItems]);

  useEffect(() => {
    saveFocusSecondsToday(focusSecondsToday);
  }, [focusSecondsToday]);

  useEffect(() => {
    saveAlarms(alarms);
  }, [alarms]);

  // Always return Control Center to main view when leaving tab or collapsing island
  useEffect(() => {
    if (activeTab !== 'control' || !islandExpanded) {
      setControlSubPage('main');
    }
  }, [activeTab, islandExpanded]);

  // Alarm evaluator: runs only on the window hosting Dynamic Island so alarms fire once reliably
  useEffect(() => {
    if (!runsIslandOverlay) return;

    const evaluateAlarms = () => {
      if (ringingAlarmRef.current) return;
      const currentNow = new Date();
      const match = findDueAlarm(alarmsRef.current, currentNow);
      if (!match) return;

      const { alarm, isSnoozedRing, minuteKey } = match;
      setAlarms((prev) =>
        prev.map((item) =>
          item.id === alarm.id
            ? {
                ...item,
                snoozedUntilMs: null,
                lastTriggeredKey: minuteKey,
              }
            : item
        )
      );

      const nextRinging: RingingAlarmState = {
        alarmId: alarm.id,
        label: alarm.label.trim() || 'Alarm',
        hour: isSnoozedRing ? currentNow.getHours() : alarm.hour,
        minute: isSnoozedRing ? currentNow.getMinutes() : alarm.minute,
        snoozeMinutes: alarm.snoozeMinutes,
        isSnoozedRing,
        triggeredAtMs: currentNow.getTime(),
      };
      ringingAlarmRef.current = nextRinging;
      setRingingAlarm(nextRinging);
      dismissHud();
      setDropOcr(null);
      setIslandExpanded(false);
      setIslandVisible(true);
    };

    evaluateAlarms();
    const id = window.setInterval(evaluateAlarms, 1000);
    return () => window.clearInterval(id);
  }, [dismissHud, runsIslandOverlay]);

  // Clock tick: only trigger a React state update when the minute actually changes (HH:mm),
  // eliminating 59 unnecessary full-tree re-renders every minute during Dock hover animations!
  useEffect(() => {
    const id = window.setInterval(() => {
      setNow((prev) => {
        const next = new Date();
        return next.getMinutes() !== prev.getMinutes() || next.getHours() !== prev.getHours()
          ? next
          : prev;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Screen Record elapsed timer
  useEffect(() => {
    if (screenRecord.status !== 'recording') return;
    const id = window.setInterval(() => {
      setScreenRecord((prev) =>
        prev.status === 'recording' ? { ...prev, elapsedSec: prev.elapsedSec + 1 } : prev
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, [screenRecord.status]);

  // Pomodoro tick (+ track real Focus seconds today)
  useEffect(() => {
    if (!pomodoro.isRunning) return;
    const id = window.setInterval(() => {
      if (pomodoro.phase === 'Pomodoro') {
        setFocusSecondsToday((s) => s + 1);
      }
      setPomodoro((prev) => {
        if (prev.remainingSec > 1) {
          return { ...prev, remainingSec: prev.remainingSec - 1 };
        }
        // Session finished -> advance cleanly
        if (prev.phase === 'Pomodoro') {
          const completed = prev.completedFocusSessions + 1;
          const nextPhase: PomodoroPhase = completed % 4 === 0 ? 'Long Break' : 'Short Break';
          const nextMins =
            nextPhase === 'Long Break'
              ? settings.pomodoroLongBreakMinutes
              : settings.pomodoroShortBreakMinutes;
          return {
            phase: nextPhase,
            remainingSec: nextMins * 60,
            isRunning: false,
            completedFocusSessions: completed,
          };
        }
        return {
          ...prev,
          phase: 'Pomodoro',
          remainingSec: settings.pomodoroFocusMinutes * 60,
          isRunning: false,
        };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [
    pomodoro.isRunning,
    pomodoro.phase,
    settings.pomodoroFocusMinutes,
    settings.pomodoroShortBreakMinutes,
    settings.pomodoroLongBreakMinutes,
  ]);

  // Timer tick
  useEffect(() => {
    if (!timer.isRunning) return;
    const id = window.setInterval(() => {
      setTimer((prev) => {
        if (prev.remainingSec > 1) {
          return { ...prev, remainingSec: prev.remainingSec - 1 };
        }
        return { ...prev, remainingSec: 0, isRunning: false };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timer.isRunning]);

  // Stopwatch tick
  useEffect(() => {
    if (!stopwatch.isRunning) return;
    let last = performance.now();
    const id = window.setInterval(() => {
      const curr = performance.now();
      const delta = curr - last;
      last = curr;
      setStopwatch((prev) => ({ ...prev, elapsedMs: prev.elapsedMs + delta }));
    }, 45);
    return () => window.clearInterval(id);
  }, [stopwatch.isRunning]);

  // Media progress tick in preview mode
  useEffect(() => {
    if (isNative || !media?.isPlaying) return;
    const id = window.setInterval(() => {
      setMedia((prev) => {
        if (!prev || !prev.isPlaying) return prev;
        const nextPos = prev.positionSec + 1;
        if (nextPos >= prev.durationSec) {
          return { ...prev, positionSec: 0 };
        }
        return { ...prev, positionSec: nextPos };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [isNative, media?.isPlaying]);

  // Preview system telemetry simulation (only when native host is absent)
  useEffect(() => {
    if (isNative) return;
    const id = window.setInterval(() => {
      setMetrics((prev) => {
        const nextCpu = Math.min(92, Math.max(8, Math.round(prev.cpuPercent + (Math.random() * 10 - 5))));
        const nextMem = Math.min(86, Math.max(38, Math.round(prev.memoryPercent + (Math.random() * 2 - 1))));
        const nextDisk = Math.min(88, Math.max(40, prev.diskPercent));
        const nextTemp = Math.min(
          82,
          Math.max(42, Math.round((prev.temperatureC ?? 54) + (Math.random() * 2 - 1)))
        );
        setMetricsHistory((hist) => ({
          cpu: [...hist.cpu.slice(-23), nextCpu],
          memory: [...hist.memory.slice(-23), nextMem],
          disk: [...hist.disk.slice(-23), nextDisk],
          temperature: [...hist.temperature.slice(-23), nextTemp],
        }));
        return {
          ...prev,
          cpuPercent: nextCpu,
          memoryPercent: nextMem,
          memoryUsedGb: Number(((nextMem / 100) * prev.memoryTotalGb).toFixed(1)),
          diskPercent: nextDisk,
          temperatureC: nextTemp,
        };
      });
    }, 1800);
    return () => window.clearInterval(id);
  }, [isNative]);

  // Auto-sample backdrop luminance behind top-center Dynamic Island (strictly lightweight)
  useEffect(() => {
    if (isNative) return;
    if (simulatedFullscreen || (simulatedWindowTouchesBottom && islandExpanded)) {
      setIslandBackdropTone('dark');
      return;
    }
    if (wallpaper === 'obsidian' || wallpaper === 'midnight') {
      setIslandBackdropTone('dark');
      return;
    }
    if (wallpaper === 'daylight') {
      setIslandBackdropTone('light');
      return;
    }
    // For the Retro striped wallpaper, sample actual top-center pixels (16x6 grid)
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      try {
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 6;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        const sx = Math.floor(img.naturalWidth * 0.34);
        const sw = Math.floor(img.naturalWidth * 0.32);
        const sh = Math.max(8, Math.floor(img.naturalHeight * 0.14));
        ctx.drawImage(img, sx, 0, sw, sh, 0, 0, 16, 6);
        const data = ctx.getImageData(0, 0, 16, 6).data;
        let lumSum = 0;
        const n = data.length / 4;
        for (let i = 0; i < data.length; i += 4) {
          lumSum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        }
        setIslandBackdropTone(lumSum / Math.max(1, n) >= 0.5 ? 'light' : 'dark');
      } catch {
        setIslandBackdropTone('light');
      }
    };
    img.src = './assets/wallpaper-retro.jpg';
    return () => {
      cancelled = true;
    };
  }, [isNative, islandExpanded, simulatedFullscreen, simulatedWindowTouchesBottom, wallpaper]);

  // Idle detectors for Dynamic Island & Dock independently in Web Preview
  useEffect(() => {
    const trackIsland = !settings.islandAlwaysShow && settings.islandRevealOnIdle;
    const trackDock = settings.dockVisibilityMode === 'auto-hide' && settings.dockRevealOnIdle;
    if (!trackIsland) setIslandIdleRevealed(false);
    if (!trackDock) setDockIdleRevealed(false);
    if ((!trackIsland && !trackDock) || isNative) return;

    let islandTimer: number | null = null;
    let dockTimer: number | null = null;

    const armTimers = () => {
      setIslandIdleRevealed(false);
      setDockIdleRevealed(false);
      if (islandTimer !== null) window.clearTimeout(islandTimer);
      if (dockTimer !== null) window.clearTimeout(dockTimer);
      if (trackIsland) {
        islandTimer = window.setTimeout(
          () => setIslandIdleRevealed(true),
          Math.max(3, settings.islandRevealIdleSeconds) * 1000
        );
      }
      if (trackDock) {
        dockTimer = window.setTimeout(
          () => setDockIdleRevealed(true),
          Math.max(3, settings.dockRevealIdleSeconds) * 1000
        );
      }
    };

    armTimers();
    const events: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'wheel',
      'touchstart',
    ];
    for (const ev of events) {
      window.addEventListener(ev, armTimers, { passive: true });
    }
    return () => {
      if (islandTimer !== null) window.clearTimeout(islandTimer);
      if (dockTimer !== null) window.clearTimeout(dockTimer);
      for (const ev of events) {
        window.removeEventListener(ev, armTimers);
      }
    };
  }, [
    isNative,
    settings.islandAlwaysShow,
    settings.islandRevealOnIdle,
    settings.islandRevealIdleSeconds,
    settings.dockVisibilityMode,
    settings.dockRevealOnIdle,
    settings.dockRevealIdleSeconds,
  ]);

  // Sync settings and alarms across separate WebView2 windows (Settings <-> Overlay)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'macwannabe.settings.v1') {
        setSettings(loadSettings());
      } else if (e.key === 'macwannabe.alarms.v1') {
        setAlarms(loadAlarms());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Sync host-relevant settings to the native Windows overlay host
  useEffect(() => {
    if (!isNative) return;
    sendHostCommand('settings:sync', {
      islandEnabled: settings.islandEnabled,
      dockEnabled: settings.dockEnabled,
      islandAlwaysShow: settings.islandAlwaysShow,
      islandHoverSensitivityPx: settings.islandHoverSensitivityPx,
      islandTheme: settings.islandTheme,
      islandShowVolumeBrightnessHud: settings.islandShowVolumeBrightnessHud,
      islandNotificationsEnabled: settings.islandNotificationsEnabled,
      islandSuppressWindowsToasts: settings.islandSuppressWindowsToasts,
      islandVisibleInScreenshots: settings.islandVisibleInScreenshots,
      islandRevealOnIdle: !settings.islandAlwaysShow && settings.islandRevealOnIdle,
      islandRevealIdleSeconds: settings.islandRevealIdleSeconds,
      dockTheme: settings.dockTheme,
      dockVisibleInScreenshots: settings.dockVisibleInScreenshots,
      dockVisibilityMode: settings.dockVisibilityMode,
      dockRevealOnIdle: settings.dockVisibilityMode === 'auto-hide' && settings.dockRevealOnIdle,
      dockRevealIdleSeconds: settings.dockRevealIdleSeconds,
      hideWindowsTaskbar: settings.hideWindowsTaskbar,
      expandWorkAreaFullScreen: settings.expandWorkAreaFullScreen,
      dockAllowWindowsAbove:
        settings.dockVisibilityMode === 'always' && settings.dockAllowWindowsAbove,
      fullscreenAutoSuppress: settings.fullscreenAutoSuppress,
    });
  }, [
    isNative,
    settings.islandEnabled,
    settings.dockEnabled,
    settings.islandAlwaysShow,
    settings.islandHoverSensitivityPx,
    settings.islandTheme,
    settings.islandShowVolumeBrightnessHud,
    settings.islandNotificationsEnabled,
    settings.islandSuppressWindowsToasts,
    settings.islandVisibleInScreenshots,
    settings.islandRevealOnIdle,
    settings.islandRevealIdleSeconds,
    settings.dockTheme,
    settings.dockVisibleInScreenshots,
    settings.dockVisibilityMode,
    settings.dockRevealOnIdle,
    settings.dockRevealIdleSeconds,
    settings.hideWindowsTaskbar,
    settings.expandWorkAreaFullScreen,
    settings.dockAllowWindowsAbove,
    settings.fullscreenAutoSuppress,
  ]);

  // Native Host IPC listener
  useEffect(() => {
    if (!isNative) return;
    sendHostCommand('app:ready');
    return subscribeHostMessages((msg) => {
      switch (msg.type) {
        case 'island:toggle':
          if (ringingAlarmRef.current) return;
          setIslandExpanded((v) => !v);
          setIslandVisible(true);
          break;
        case 'island:collapse':
          setIslandExpanded(false);
          break;
        case 'island:visibility':
          if (typeof msg.payload === 'boolean') {
            if (ringingAlarmRef.current && !msg.payload) return;
            setIslandVisible(msg.payload);
            if (!msg.payload) setIslandExpanded(false);
          }
          break;
        case 'settings:changed':
          setSettings(loadSettings());
          break;
        case 'system:fullscreen':
          if (typeof msg.payload === 'boolean') {
            setSimulatedFullscreen(msg.payload);
          }
          break;
        case 'island:openShelf':
          setIslandVisible(true);
          setIslandExpanded(true);
          setActiveTab('shelf');
          break;
        case 'island:openTab':
          if (typeof msg.payload === 'string') {
            setIslandVisible(true);
            setIslandExpanded(true);
            setActiveTab(msg.payload as IslandTab);
          }
          break;
        case 'island:backdropTone':
          if (msg.payload === 'light' || msg.payload === 'dark') {
            setIslandBackdropTone(msg.payload);
          }
          break;
        case 'idle:state':
          if (msg.payload && typeof msg.payload === 'object') {
            const st = msg.payload as { island?: boolean; dock?: boolean };
            if (typeof st.island === 'boolean') setIslandIdleRevealed(st.island);
            if (typeof st.dock === 'boolean') setDockIdleRevealed(st.dock);
          }
          break;
        case 'desktop:backdrop':
          if (msg.payload && typeof msg.payload === 'object') {
            const p = msg.payload as { frostedUrl?: string | null; liquidUrl?: string | null };
            if (p.frostedUrl !== undefined) setDesktopBackdropFrostedUrl(p.frostedUrl);
            if (p.liquidUrl !== undefined) setDesktopBackdropLiquidUrl(p.liquidUrl);
          }
          break;
        case 'desktop:insets':
          if (msg.payload && typeof msg.payload === 'object') {
            const p = msg.payload as { dockBottomInsetPx?: number; recycleBinIconUrl?: string | null };
            if (typeof p.dockBottomInsetPx === 'number') setDockBottomInsetPx(p.dockBottomInsetPx);
            if (p.recycleBinIconUrl !== undefined) setRecycleBinIconUrl(p.recycleBinIconUrl);
          }
          break;
        case 'hud:show':
          if (msg.payload && typeof msg.payload === 'object') {
            triggerHud(msg.payload as HudPayload);
          }
          break;
        case 'media:update': {
          const incoming = (msg.payload as MediaTrack | null) ?? null;
          setMedia(
            incoming
              ? {
                  ...incoming,
                  positionTimestampMs: Date.now(),
                }
              : null
          );
          break;
        }
        case 'system:metrics':
          if (msg.payload && typeof msg.payload === 'object') {
            const snap = msg.payload as SystemMetricsSnapshot;
            setMetrics({ ...snap, isSimulated: false });
            setMetricsHistory((hist) => {
              const tempVal = snap.temperatureC ?? 0;
              if (!hasRealMetricsRef.current) {
                hasRealMetricsRef.current = true;
                return {
                  cpu: new Array<number>(16).fill(snap.cpuPercent),
                  memory: new Array<number>(16).fill(snap.memoryPercent),
                  disk: new Array<number>(16).fill(snap.diskPercent),
                  temperature: snap.temperatureC !== null ? new Array<number>(16).fill(tempVal) : [],
                };
              }
              return {
                cpu: [...hist.cpu.slice(-23), snap.cpuPercent],
                memory: [...hist.memory.slice(-23), snap.memoryPercent],
                disk: [...hist.disk.slice(-23), snap.diskPercent],
                temperature:
                  snap.temperatureC !== null
                    ? [...(hist.temperature.length > 0 ? hist.temperature.slice(-23) : new Array<number>(15).fill(tempVal)), tempVal]
                    : hist.temperature,
              };
            });
          }
          break;
        case 'dock:apps':
          if (Array.isArray(msg.payload)) {
            const incoming = msg.payload as DockAppItem[];
            const hydrated = incoming.map((item) => {
              if (item.iconDataUrl === '@cached') {
                return { ...item, iconDataUrl: dockIconCacheRef.current.get(item.id) };
              }
              if (item.iconDataUrl) {
                dockIconCacheRef.current.set(item.id, item.iconDataUrl);
              }
              return item;
            });
            setDockApps(hydrated);
          }
          break;
        case 'control:state':
          if (msg.payload && typeof msg.payload === 'object') {
            setControl((prev) => ({ ...prev, ...(msg.payload as Partial<ControlState>) }));
          }
          break;
        case 'control:colorPicked':
          if (msg.payload && typeof msg.payload === 'object') {
            const p = msg.payload as { hex?: string };
            if (p.hex) {
              const hex = p.hex.toUpperCase();
              setControl((prev) => ({ ...prev, lastPickedColor: hex }));
              triggerHud({ kind: 'color', label: `Copied ${hex}`, colorHex: hex });
            }
          }
          break;
        case 'screenRecord:saved':
          setScreenRecord({ status: 'idle', countdownSec: 0, elapsedSec: 0, errorMessage: null });
          if (msg.payload && typeof msg.payload === 'object') {
            const p = msg.payload as { fileName?: string };
            triggerHud({
              kind: 'info',
              label: p.fileName ? `Saved ${p.fileName}` : 'Screen recording saved',
            });
          } else {
            triggerHud({ kind: 'info', label: 'Screen recording saved' });
          }
          break;
        case 'screenRecord:error':
          if (msg.payload && typeof msg.payload === 'object') {
            const p = msg.payload as { error?: string };
            const errMsg = p.error || 'Screen recording failed';
            setScreenRecord({ status: 'idle', countdownSec: 0, elapsedSec: 0, errorMessage: errMsg });
            triggerHud({ kind: 'info', label: errMsg });
          }
          break;
        case 'screenRecord:folderPicked':
          if (typeof msg.payload === 'string' && msg.payload.trim().length > 0) {
            const chosen = msg.payload.trim();
            setSettings((prev) => {
              const next = { ...prev, screenRecordOutputFolder: chosen };
              saveSettings(next);
              return next;
            });
          }
          break;
        case 'shelf:added':
          if (Array.isArray(msg.payload)) {
            setShelfItems((prev) => [...(msg.payload as ShelfItem[]), ...prev]);
          }
          break;
        case 'notifications:update':
          if (msg.payload && typeof msg.payload === 'object') {
            const p = msg.payload as {
              items?: NotificationItem[];
              suppressingWindowsToasts?: boolean;
            };
            if (Array.isArray(p.items)) {
              setNotifications(p.items);
            }
            if (typeof p.suppressingWindowsToasts === 'boolean') {
              setWindowsToastsSuppressed(p.suppressingWindowsToasts);
            }
          }
          break;
        case 'island:fileDrag':
          if (msg.payload && typeof msg.payload === 'object') {
            const p = msg.payload as Partial<FileDragOverlayState>;
            if (p.active) {
              setDragOverTopActive(true);
              setIslandVisible(true);
              setIslandExpanded(true);
              setFileDragOverlay({
                active: true,
                isImage: Boolean(p.isImage),
                hoverZone: p.hoverZone === 'ocr' || p.hoverZone === 'shelf' ? p.hoverZone : 'shelf',
                fileName: typeof p.fileName === 'string' ? p.fileName : 'File',
                fileCount: typeof p.fileCount === 'number' ? p.fileCount : 1,
              });
            } else {
              setDragOverTopActive(false);
              setFileDragOverlay({
                active: false,
                isImage: false,
                hoverZone: null,
                fileName: '',
                fileCount: 0,
              });
              setIslandExpanded(false);
            }
          }
          break;
        case 'island:fileDrop':
          if (msg.payload && typeof msg.payload === 'object') {
            const p = msg.payload as {
              target?: 'shelf' | 'ocr';
              files?: ShelfItem[];
              fileName?: string;
            };
            setDragOverTopActive(false);
            setFileDragOverlay({
              active: false,
              isImage: false,
              hoverZone: null,
              fileName: '',
              fileCount: 0,
            });
            if (p.target === 'shelf') {
              if (Array.isArray(p.files) && p.files.length > 0) {
                setShelfItems((prev) => [...p.files!, ...prev]);
              }
              setDropOcr(null);
              setIslandExpanded(false);
            } else if (p.target === 'ocr') {
              setIslandVisible(true);
              setIslandExpanded(true);
              setDropOcr({
                status: 'loading',
                fileName: p.fileName || 'Image',
                text: '',
                progress: 35,
                errorMessage: null,
              });
            }
          }
          break;
        case 'island:dropOcrResult':
          if (msg.payload && typeof msg.payload === 'object') {
            const p = msg.payload as {
              ok?: boolean;
              text?: string;
              error?: string;
              fileName?: string;
            };
            const text = typeof p.text === 'string' ? p.text.trim() : '';
            if (p.ok && text.length > 0) {
              setDropOcr({
                status: 'ready',
                fileName: p.fileName || 'Scanned Image',
                text,
                progress: 100,
                errorMessage: null,
              });
            } else {
              setDropOcr({
                status: 'error',
                fileName: p.fileName || 'Scanned Image',
                text: '',
                progress: 100,
                errorMessage:
                  p.error || 'No readable text detected in this image.',
              });
            }
          }
          break;
        default:
          break;
      }
    });
  }, [isNative, triggerHud]);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        saveSettings(next);
        if (isNative) {
          sendHostCommand('settings:broadcast');
        }
        // If Pomodoro is not actively running, reflect updated duration immediately
        if (
          patch.pomodoroFocusMinutes !== undefined ||
          patch.pomodoroShortBreakMinutes !== undefined ||
          patch.pomodoroLongBreakMinutes !== undefined
        ) {
          setPomodoro((p) => {
            if (p.isRunning) return p;
            const mins =
              p.phase === 'Pomodoro'
                ? next.pomodoroFocusMinutes
                : p.phase === 'Short Break'
                  ? next.pomodoroShortBreakMinutes
                  : next.pomodoroLongBreakMinutes;
            return { ...p, remainingSec: mins * 60 };
          });
        }
        return next;
      });
    },
    [isNative]
  );

  const resetSettings = useCallback(() => {
    const fresh = loadSettings();
    localStorage.removeItem('macwannabe.settings.v1');
    const defaults = loadSettings();
    setSettings(defaults);
    setPomodoro({
      phase: 'Pomodoro',
      remainingSec: defaults.pomodoroFocusMinutes * 60,
      isRunning: false,
      completedFocusSessions: 0,
    });
    void fresh;
  }, []);

  const openSettingsApp = useCallback(() => {
    if (isNative) {
      sendHostCommand('settings:open');
    } else {
      setSettingsOpen(true);
    }
  }, [isNative]);

  // Parse standard LRC timestamps ([mm:ss.xx] or [mm:ss.xxx] or multi-tag lines)
  const parseSyncedLrc = (rawLrc: string): SyncedLyricLine[] => {
    const entries: SyncedLyricLine[] = [];
    const tagRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    for (const rawLine of rawLrc.split(/\r?\n/)) {
      const timestamps: number[] = [];
      let match: RegExpExecArray | null;
      tagRegex.lastIndex = 0;
      while ((match = tagRegex.exec(rawLine)) !== null) {
        const mins = Number.parseInt(match[1], 10);
        const secs = Number.parseInt(match[2], 10);
        const fracRaw = match[3] ?? '0';
        const frac =
          fracRaw.length === 3
            ? Number.parseInt(fracRaw, 10) / 1000
            : fracRaw.length === 2
              ? Number.parseInt(fracRaw, 10) / 100
              : Number.parseInt(fracRaw, 10) / 10;
        timestamps.push(mins * 60 + secs + frac);
      }
      if (timestamps.length === 0) continue;
      const text = rawLine.replace(tagRegex, '').trim();
      if (!text) continue;
      for (const timeSec of timestamps) {
        entries.push({ timeSec, text });
      }
    }
    entries.sort((a, b) => a.timeSec - b.timeSec);
    return entries;
  };

  const cleanSearchField = (value: string): string =>
    value
      .replace(/\s*[-|]\s*Topic$/i, '')
      .replace(/\s*\((?:Official|Lyrics?|Audio|Video|Music Video|HD|4K|Visualizer|Live|Remaster(?:ed)?|feat\.?[^)]*|ft\.?[^)]*)[^)]*\)/gi, '')
      .replace(/\s*\[(?:Official|Lyrics?|Audio|Video|HD|4K|Visualizer|Live|Remaster(?:ed)?)[^\]]*\]/gi, '')
      .trim();

  // Fetch synced LRC lyrics from LRCLIB (preferring timestamped syncedLyrics, with smart search fallback)
  const fetchLyricsForTrack = useCallback(async (track: MediaTrack | null, previewFallback?: string[]) => {
    if (!track) {
      setLyrics({ status: 'empty', lines: [] });
      return;
    }
    setLyrics({ status: 'loading', lines: [] });

    type LrcRecord = {
      plainLyrics?: string;
      syncedLyrics?: string;
      duration?: number;
    };

    const applyLrcRecord = (data: LrcRecord | null): boolean => {
      if (!data) return false;
      if (data.syncedLyrics) {
        const synced = parseSyncedLrc(data.syncedLyrics);
        if (synced.length > 0) {
          setLyrics({
            status: 'ready',
            lines: synced.map((s) => s.text),
            syncedLines: synced,
            isTimestamped: true,
            sourceLabel: 'LRCLIB Synced',
          });
          return true;
        }
      }
      if (data.plainLyrics) {
        const lines = data.plainLyrics
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length > 0) {
          setLyrics({
            status: 'ready',
            lines,
            syncedLines: undefined,
            isTimestamped: false,
            sourceLabel: 'LRCLIB',
          });
          return true;
        }
      }
      return false;
    };

    const fetchJsonWithTimeout = async <T,>(url: string, timeoutMs = 4000): Promise<T | null> => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return null;
        return (await res.json()) as T;
      } finally {
        window.clearTimeout(timeout);
      }
    };

    try {
      const cleanArtist = cleanSearchField(track.artist);
      const cleanTitle = cleanSearchField(track.title);
      const params = new URLSearchParams({
        artist_name: cleanArtist || track.artist,
        track_name: cleanTitle || track.title,
      });
      if (track.album) params.set('album_name', track.album);
      if (track.durationSec > 10) params.set('duration', String(Math.round(track.durationSec)));

      // 1. Exact LRCLIB lookup
      const exact = await fetchJsonWithTimeout<LrcRecord>(
        `https://lrclib.net/api/get?${params.toString()}`
      );
      if (exact?.syncedLyrics && applyLrcRecord(exact)) {
        return;
      }

      // 2. Smart search fallback (handles YouTube titles, remasters, featuring credits, & finds synced LRC)
      const searchParams = new URLSearchParams({
        track_name: cleanTitle || track.title,
      });
      if (cleanArtist && cleanArtist.toLowerCase() !== 'unknown artist') {
        searchParams.set('artist_name', cleanArtist);
      }
      const candidates = await fetchJsonWithTimeout<LrcRecord[]>(
        `https://lrclib.net/api/search?${searchParams.toString()}`
      );
      if (Array.isArray(candidates) && candidates.length > 0) {
        const withSynced = candidates.filter((c) => Boolean(c.syncedLyrics));
        const pool = withSynced.length > 0 ? withSynced : candidates.filter((c) => Boolean(c.plainLyrics));
        if (pool.length > 0) {
          let best = pool[0];
          if (track.durationSec > 10) {
            best = pool.reduce((acc, item) => {
              const accDiff = Math.abs((acc.duration ?? track.durationSec) - track.durationSec);
              const itemDiff = Math.abs((item.duration ?? track.durationSec) - track.durationSec);
              return itemDiff < accDiff ? item : acc;
            }, pool[0]);
          }
          if (applyLrcRecord(best)) return;
        }
      }

      // 3. Fall back to plain lyrics from exact match if search didn't find synced lyrics
      if (applyLrcRecord(exact)) return;

      if (previewFallback && previewFallback.length > 0) {
        setLyrics({ status: 'ready', lines: previewFallback, isTimestamped: false, sourceLabel: 'Preview lyrics' });
      } else {
        setLyrics({ status: 'empty', lines: [] });
      }
    } catch {
      if (previewFallback && previewFallback.length > 0) {
        setLyrics({ status: 'ready', lines: previewFallback, isTimestamped: false, sourceLabel: 'Preview lyrics (offline)' });
      } else {
        setLyrics({
          status: 'error',
          lines: [],
          errorMessage: 'Could not reach lyrics service. Check your connection and retry.',
        });
      }
    }
  }, []);

  // Auto-fetch live LRCLIB lyrics whenever the real Windows media track changes
  useEffect(() => {
    if (!isNative) return;
    if (!media) {
      lastFetchedTrackKeyRef.current = '';
      setLyrics({ status: 'empty', lines: [] });
      return;
    }
    const key = `${media.artist}::${media.title}`;
    if (key === lastFetchedTrackKeyRef.current) return;
    lastFetchedTrackKeyRef.current = key;
    void fetchLyricsForTrack(media);
  }, [fetchLyricsForTrack, isNative, media]);

  const togglePlayPause = useCallback(() => {
    if (isNative) {
      sendHostCommand('media:togglePlayPause');
      return;
    }
    setMedia((prev) => (prev ? { ...prev, isPlaying: !prev.isPlaying } : prev));
  }, [isNative]);

  const switchPreviewTrack = useCallback(
    (nextIdx: number) => {
      const wrapped = (nextIdx + PREVIEW_TRACKS.length) % PREVIEW_TRACKS.length;
      setTrackIndex(wrapped);
      const t = PREVIEW_TRACKS[wrapped];
      const nextTrackObj: MediaTrack = {
        title: t.title,
        artist: t.artist,
        album: t.album,
        coverUrl: t.coverUrl,
        isPlaying: true,
        positionSec: 0,
        durationSec: t.durationSec,
      };
      setMedia(nextTrackObj);
      setLyrics({ status: 'ready', lines: t.previewLyrics, sourceLabel: 'Preview lyrics' });
    },
    []
  );

  const nextTrack = useCallback(() => {
    if (isNative) {
      sendHostCommand('media:next');
      return;
    }
    switchPreviewTrack(trackIndex + 1);
  }, [isNative, switchPreviewTrack, trackIndex]);

  const prevTrack = useCallback(() => {
    if (isNative) {
      sendHostCommand('media:prev');
      return;
    }
    switchPreviewTrack(trackIndex - 1);
  }, [isNative, switchPreviewTrack, trackIndex]);

  const seekMedia = useCallback(
    (positionSec: number) => {
      const clamped = Math.max(0, positionSec);
      setMedia((prev) => {
        if (!prev) return prev;
        const safe = prev.durationSec > 0 ? Math.min(prev.durationSec, clamped) : clamped;
        return {
          ...prev,
          positionSec: safe,
          positionTimestampMs: Date.now(),
        };
      });
      if (isNative) {
        sendHostCommand('media:seek', clamped);
      }
    },
    [isNative]
  );

  const clearMediaPreview = useCallback(() => {
    setMedia(null);
    setLyrics({ status: 'empty', lines: [] });
  }, []);

  const restoreMediaPreview = useCallback(() => {
    switchPreviewTrack(trackIndex);
  }, [switchPreviewTrack, trackIndex]);

  const refetchLyrics = useCallback(() => {
    const fallback = PREVIEW_TRACKS[trackIndex]?.previewLyrics;
    void fetchLyricsForTrack(media, isNative ? undefined : fallback);
  }, [fetchLyricsForTrack, isNative, media, trackIndex]);

  const syncLyricsToPlayback = useCallback(() => {
    if (isNative) {
      sendHostCommand('media:refresh');
    }
    if (lyrics.status === 'empty' || lyrics.status === 'error' || !lyrics.isTimestamped) {
      const fallback = PREVIEW_TRACKS[trackIndex]?.previewLyrics;
      void fetchLyricsForTrack(media, isNative ? undefined : fallback);
    }
  }, [fetchLyricsForTrack, isNative, lyrics.isTimestamped, lyrics.status, media, trackIndex]);

  // Notifications actions
  const dismissNotification = useCallback(
    (id: string) => {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      if (isNative) {
        sendHostCommand('notifications:dismiss', id);
      }
    },
    [isNative]
  );

  const clearAllNotifications = useCallback(() => {
    setNotifications([]);
    if (isNative) {
      sendHostCommand('notifications:clearAll');
    }
  }, [isNative]);

  const openNotificationApp = useCallback(
    (appId: string) => {
      if (isNative && appId) {
        sendHostCommand('notifications:openApp', appId);
      }
    },
    [isNative]
  );

  const refreshNotifications = useCallback(() => {
    if (isNative) {
      sendHostCommand('notifications:refresh');
    }
  }, [isNative]);

  const sendTestNotification = useCallback(() => {
    if (isNative) {
      sendHostCommand('notifications:sendTest');
      return;
    }
    const nowMs = Date.now();
    const sample: NotificationItem = {
      id: `test-${nowMs}`,
      appId: 'WhatsApp',
      appName: 'WhatsApp (Test)',
      title: 'Test Notification',
      body: 'Ini contoh notifikasi dummy untuk cek tampilan Dynamic Island.',
      timestampMs: nowMs,
      iconUrl: './assets/dock/whatsapp.webp',
    };
    setNotifications((prev) => [sample, ...prev]);
    setIslandExpanded(false);
    setIslandVisible(true);
    triggerHud({
      kind: 'notification',
      label: sample.title,
      sublabel: sample.body,
      iconUrl: sample.iconUrl,
    });
  }, [isNative, triggerHud]);

  // Drag-and-Drop Pict to Text (browser preview & web drop fallback)
  const runDropOcrOnFile = useCallback(async (file: File) => {
    setIslandVisible(true);
    setIslandExpanded(true);
    setDropOcr({
      status: 'loading',
      fileName: file.name,
      text: '',
      progress: 12,
      errorMessage: null,
    });
    try {
      const res = await extractTextFromImage(file, (pct) => {
        setDropOcr((prev) => (prev ? { ...prev, progress: pct } : prev));
      });
      if (!res.text) {
        setDropOcr({
          status: 'error',
          fileName: file.name,
          text: '',
          progress: 100,
          errorMessage: 'No readable text detected in this image.',
        });
        return;
      }
      setDropOcr({
        status: 'ready',
        fileName: file.name,
        text: res.text,
        progress: 100,
        errorMessage: null,
      });
      try {
        await navigator.clipboard.writeText(res.text);
      } catch {
        // Ignore clipboard permission errors
      }
    } catch (err) {
      setDropOcr({
        status: 'error',
        fileName: file.name,
        text: '',
        progress: 100,
        errorMessage: err instanceof Error ? err.message : 'Failed to extract text from image.',
      });
    }
  }, []);

  const clearDropOcr = useCallback(() => {
    setDropOcr(null);
  }, []);

  // Control actions
  const setBrightness = useCallback(
    (val: number, showHud = true) => {
      const clamped = Math.max(0, Math.min(100, Math.round(val)));
      setControl((prev) => ({ ...prev, brightness: clamped }));
      sendHostCommand('control:brightness', clamped);
      if (showHud) triggerHud({ kind: 'brightness', label: 'Brightness', value: clamped });
    },
    [triggerHud]
  );

  const setVolume = useCallback(
    (val: number, showHud = true) => {
      const clamped = Math.max(0, Math.min(100, Math.round(val)));
      setControl((prev) => ({ ...prev, volume: clamped }));
      sendHostCommand('control:volume', clamped);
      if (showHud) triggerHud({ kind: 'volume', label: 'Volume', value: clamped });
    },
    [triggerHud]
  );

  const toggleWifi = useCallback(() => {
    setControl((prev) => {
      const next = !prev.wifiEnabled;
      sendHostCommand('control:wifi', next);
      return { ...prev, wifiEnabled: next, airplaneMode: next ? false : prev.airplaneMode };
    });
  }, []);

  const toggleBluetooth = useCallback(() => {
    setControl((prev) => {
      const next = !prev.bluetoothEnabled;
      sendHostCommand('control:bluetooth', next);
      return { ...prev, bluetoothEnabled: next, airplaneMode: next ? false : prev.airplaneMode };
    });
  }, []);

  const toggleAirplane = useCallback(() => {
    setControl((prev) => {
      const next = !prev.airplaneMode;
      sendHostCommand('control:airplane', next);
      return {
        ...prev,
        airplaneMode: next,
        wifiEnabled: next ? false : true,
        bluetoothEnabled: next ? false : prev.bluetoothEnabled,
      };
    });
  }, []);

  const toggleDarkMode = useCallback(() => {
    setControl((prev) => {
      const next = !prev.darkMode;
      sendHostCommand('control:darkMode', next);
      return { ...prev, darkMode: next };
    });
  }, []);

  const toggleMic = useCallback(() => {
    setControl((prev) => {
      const next = !prev.micEnabled;
      sendHostCommand('control:mic', next);
      return { ...prev, micEnabled: next };
    });
  }, []);

  const rescanWifi = useCallback(() => {
    setControl((prev) => ({ ...prev, wifiScanStatus: 'loading' }));
    sendHostCommand('control:wifiScan');
    if (!isNative) {
      window.setTimeout(() => {
        setControl((prev) => ({
          ...prev,
          wifiScanStatus: 'ready',
          wifiNetworks: [
            { id: 'wifi-1', name: 'Home_5G (Preview)', connected: prev.wifiNetworks[0]?.connected ?? true, signalStrength: 4 },
            { id: 'wifi-2', name: 'Studio_Guest (Preview)', connected: prev.wifiNetworks[1]?.connected ?? false, signalStrength: 3 },
            { id: 'wifi-3', name: 'CoffeeShop_Free (Preview)', connected: prev.wifiNetworks[2]?.connected ?? false, signalStrength: 2 },
            { id: 'wifi-4', name: 'iPhone_Hotspot (Preview)', connected: false, signalStrength: 4 },
          ],
        }));
      }, 650);
    }
  }, [isNative]);

  const connectWifi = useCallback((id: string) => {
    sendHostCommand('control:wifiConnect', id);
    setControl((prev) => ({
      ...prev,
      wifiEnabled: true,
      wifiNetworks: prev.wifiNetworks.map((n) => ({ ...n, connected: n.id === id })),
    }));
  }, []);

  const rescanBluetooth = useCallback(() => {
    setControl((prev) => ({ ...prev, bluetoothScanStatus: 'loading' }));
    sendHostCommand('control:bluetoothScan');
    if (!isNative) {
      window.setTimeout(() => {
        setControl((prev) => ({
          ...prev,
          bluetoothScanStatus: 'ready',
          bluetoothDevices: [
            { id: 'bt-1', name: 'AirPods Pro (Preview)', connected: prev.bluetoothDevices[0]?.connected ?? true, deviceType: 'Audio', batteryPercent: 86 },
            { id: 'bt-2', name: 'MX Master 3S (Preview)', connected: prev.bluetoothDevices[1]?.connected ?? true, deviceType: 'Mouse', batteryPercent: 72 },
            { id: 'bt-3', name: 'Keychron K2 (Preview)', connected: prev.bluetoothDevices[2]?.connected ?? false, deviceType: 'Keyboard' },
            { id: 'bt-4', name: 'WH-1000XM5 (Preview)', connected: false, deviceType: 'Audio' },
          ],
        }));
      }, 700);
    }
  }, [isNative]);

  const toggleBluetoothDevice = useCallback(
    (id: string) => {
      sendHostCommand('control:bluetoothToggleDevice', id);
      if (isNative) {
        setControl((prev) => ({
          ...prev,
          bluetoothEnabled: true,
          bluetoothScanStatus: 'loading',
        }));
        return;
      }
      setControl((prev) => ({
        ...prev,
        bluetoothEnabled: true,
        bluetoothDevices: prev.bluetoothDevices.map((d) =>
          d.id === id ? { ...d, connected: !d.connected } : d
        ),
      }));
    },
    [isNative]
  );

  const pickScreenColor = useCallback(async () => {
    if (isNative) {
      sendHostCommand('control:colorPicker');
      return;
    }
    const w = window as unknown as {
      EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
    };
    if (w.EyeDropper) {
      try {
        const dropper = new w.EyeDropper();
        const result = await dropper.open();
        const hex = result.sRGBHex.toUpperCase();
        setControl((prev) => ({ ...prev, lastPickedColor: hex }));
        try {
          await navigator.clipboard.writeText(hex);
        } catch {
          // Clipboard may require focus
        }
        triggerHud({ kind: 'color', label: `Copied ${hex}`, colorHex: hex });
        return;
      } catch {
        return;
      }
    }
    // Fallback for browsers without EyeDropper API
    const sampleHex = '#30D158';
    setControl((prev) => ({ ...prev, lastPickedColor: sampleHex }));
    try {
      await navigator.clipboard.writeText(sampleHex);
    } catch {
      // ignore
    }
    triggerHud({ kind: 'color', label: `Sampled ${sampleHex}`, colorHex: sampleHex });
  }, [isNative, triggerHud]);

  const lockWorkstation = useCallback(() => {
    if (isNative) {
      sendHostCommand('control:lock');
      return;
    }
    triggerHud({ kind: 'lock', label: 'Lock triggered (safe in Web Preview)' });
  }, [isNative, triggerHud]);

  const pickScreenRecordFolder = useCallback(() => {
    if (isNative) {
      sendHostCommand('screenRecord:pickFolder', settings.screenRecordOutputFolder);
    }
  }, [isNative, settings.screenRecordOutputFolder]);

  const openScreenRecordFolder = useCallback(() => {
    if (isNative) {
      sendHostCommand('screenRecord:openFolder', settings.screenRecordOutputFolder);
    }
  }, [isNative, settings.screenRecordOutputFolder]);

  const cleanupRecordStreams = useCallback(() => {
    recordStreamsRef.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    recordStreamsRef.current = [];
    mediaRecorderRef.current = null;
  }, []);

  const stopScreenRecord = useCallback(() => {
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (isNative) {
      sendHostCommand('screenRecord:stop');
      setScreenRecord({ status: 'idle', countdownSec: 0, elapsedSec: 0, errorMessage: null });
      return;
    }
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanupRecordStreams();
      setScreenRecord({ status: 'idle', countdownSec: 0, elapsedSec: 0, errorMessage: null });
    }
  }, [cleanupRecordStreams, isNative, triggerHud]);

  const beginRecordingCapture = useCallback(async () => {
    if (isNative) {
      sendHostCommand('screenRecord:start', {
        fps: settings.screenRecordFps,
        resolution: settings.screenRecordResolution,
        systemAudio: settings.screenRecordSystemAudio,
        micAudio: settings.screenRecordMicAudio,
        hideIsland: settings.screenRecordHideIsland,
        showCursor: settings.screenRecordShowCursor,
        outputFolder: settings.screenRecordOutputFolder,
      });
      setScreenRecord({ status: 'recording', countdownSec: 0, elapsedSec: 0, errorMessage: null });
      setIslandExpanded(false);
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setScreenRecord({
        status: 'idle',
        countdownSec: 0,
        elapsedSec: 0,
        errorMessage: 'Screen recording is not supported in this browser.',
      });
      triggerHud({ kind: 'info', label: 'Screen recording unsupported in browser' });
      return;
    }

    try {
      const videoConstraints: MediaTrackConstraints & { cursor?: string } = {
        frameRate: { ideal: settings.screenRecordFps, max: settings.screenRecordFps },
        cursor: settings.screenRecordShowCursor ? 'always' : 'never',
      };
      if (settings.screenRecordResolution === '1080p') {
        videoConstraints.width = { ideal: 1920 };
        videoConstraints.height = { ideal: 1080 };
      } else if (settings.screenRecordResolution === '720p') {
        videoConstraints.width = { ideal: 1280 };
        videoConstraints.height = { ideal: 720 };
      }

      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: videoConstraints,
        audio: settings.screenRecordSystemAudio,
      });

      const streamsToClean: MediaStream[] = [displayStream];
      const tracks: MediaStreamTrack[] = [...displayStream.getVideoTracks()];

      const audioTracks: MediaStreamTrack[] = [...displayStream.getAudioTracks()];
      if (settings.screenRecordMicAudio && navigator.mediaDevices.getUserMedia) {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          streamsToClean.push(micStream);
          audioTracks.push(...micStream.getAudioTracks());
        } catch {
          // Proceed cleanly without mic if permission denied
        }
      }

      if (audioTracks.length === 1) {
        tracks.push(audioTracks[0]);
      } else if (audioTracks.length > 1) {
        const audioCtx = new AudioContext();
        const dest = audioCtx.createMediaStreamDestination();
        audioTracks.forEach((tr) => {
          const src = audioCtx.createMediaStreamSource(new MediaStream([tr]));
          src.connect(dest);
        });
        tracks.push(...dest.stream.getAudioTracks());
      }

      const combinedStream = new MediaStream(tracks);
      recordStreamsRef.current = streamsToClean;
      recordChunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : '';

      const recorder = mimeType
        ? new MediaRecorder(combinedStream, { mimeType })
        : new MediaRecorder(combinedStream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const blob = new Blob(recordChunksRef.current, { type: mimeType || 'video/webm' });
        cleanupRecordStreams();
        setScreenRecord({ status: 'idle', countdownSec: 0, elapsedSec: 0, errorMessage: null });

        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          a.href = url;
          a.download = `MacWannaBe-Recording-${stamp}.webm`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          window.setTimeout(() => URL.revokeObjectURL(url), 4000);
          triggerHud({ kind: 'info', label: 'Recording downloaded (.webm)' });
        }
      };

      const videoTrack = displayStream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
          }
        };
      }

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setScreenRecord({ status: 'recording', countdownSec: 0, elapsedSec: 0, errorMessage: null });
      setIslandExpanded(false);
    } catch {
      cleanupRecordStreams();
      setScreenRecord({ status: 'idle', countdownSec: 0, elapsedSec: 0, errorMessage: null });
    }
  }, [
    cleanupRecordStreams,
    isNative,
    settings.screenRecordFps,
    settings.screenRecordHideIsland,
    settings.screenRecordMicAudio,
    settings.screenRecordOutputFolder,
    settings.screenRecordResolution,
    settings.screenRecordShowCursor,
    settings.screenRecordSystemAudio,
    triggerHud,
  ]);

  const toggleScreenRecord = useCallback(async () => {
    if (screenRecord.status === 'recording' || screenRecord.status === 'countdown') {
      stopScreenRecord();
      return;
    }

    if (settings.screenRecordCountdownSec > 0) {
      let remaining = settings.screenRecordCountdownSec;
      setScreenRecord({
        status: 'countdown',
        countdownSec: remaining,
        elapsedSec: 0,
        errorMessage: null,
      });
      countdownTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining > 0) {
          setScreenRecord({
            status: 'countdown',
            countdownSec: remaining,
            elapsedSec: 0,
            errorMessage: null,
          });
        } else {
          if (countdownTimerRef.current) {
            window.clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          void beginRecordingCapture();
        }
      }, 1000);
      return;
    }

    await beginRecordingCapture();
  }, [
    beginRecordingCapture,
    screenRecord.status,
    settings.screenRecordCountdownSec,
    stopScreenRecord,
  ]);

  // Shelf actions
  const addShelfFiles = useCallback((files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    const mapped: ShelfItem[] = arr.map((f) => {
      const parts = f.name.split('.');
      const ext = parts.length > 1 ? parts[parts.length - 1].toUpperCase() : 'FILE';
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: f.name,
        sizeBytes: f.size,
        extension: ext,
        addedAt: Date.now(),
      };
    });
    setShelfItems((prev) => [...mapped, ...prev]);
  }, []);

  const addSimulatedShelfFile = useCallback(() => {
    const sample: ShelfItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: `MacWannaBe_Draft_${Math.floor(Math.random() * 90 + 10)}.pdf`,
      sizeBytes: 1_480_200,
      extension: 'PDF',
      addedAt: Date.now(),
    };
    setShelfItems((prev) => [sample, ...prev]);
  }, []);

  const removeShelfItem = useCallback((id: string) => {
    sendHostCommand('shelf:remove', id);
    setShelfItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearShelf = useCallback(() => {
    sendHostCommand('shelf:clear');
    setShelfItems([]);
  }, []);

  // To-Do actions
  const addTodo = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const item: TodoItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text: clean,
      done: false,
      createdAt: Date.now(),
    };
    setTodos((prev) => [item, ...prev]);
  }, []);

  const toggleTodo = useCallback((id: string) => {
    setTodos((prev) =>
      prev.map((item) => (item.id === id ? { ...item, done: !item.done } : item))
    );
  }, []);

  const deleteTodo = useCallback((id: string) => {
    setTodos((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearDoneTodos = useCallback(() => {
    setTodos((prev) => prev.filter((item) => !item.done));
  }, []);

  // Notes actions
  const createNote = useCallback(() => {
    const item: NoteItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: 'Untitled note',
      content: '',
      updatedAt: Date.now(),
    };
    setNotes((prev) => [item, ...prev]);
    setSelectedNoteId(item.id);
  }, []);

  const createNoteWithContent = useCallback((title: string, content: string) => {
    const item: NoteItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: title.trim() || 'Scanned Text',
      content,
      updatedAt: Date.now(),
    };
    setNotes((prev) => [item, ...prev]);
    setSelectedNoteId(item.id);
  }, []);

  const updateNote = useCallback(
    (id: string, patch: Partial<Pick<NoteItem, 'title' | 'content'>>) => {
      setNotes((prev) =>
        prev.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: Date.now() } : n))
      );
    },
    []
  );

  const deleteNote = useCallback((id: string) => {
    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== id);
      setSelectedNoteId((curr) => (curr === id ? (next[0]?.id ?? null) : curr));
      return next;
    });
  }, []);

  // Pomodoro actions
  const startPausePomodoro = useCallback(() => {
    setPomodoro((prev) => ({ ...prev, isRunning: !prev.isRunning }));
  }, []);

  const setPomodoroPhase = useCallback(
    (phase: PomodoroPhase) => {
      const mins =
        phase === 'Pomodoro'
          ? settings.pomodoroFocusMinutes
          : phase === 'Short Break'
            ? settings.pomodoroShortBreakMinutes
            : settings.pomodoroLongBreakMinutes;
      setPomodoro((prev) => ({
        ...prev,
        phase,
        remainingSec: mins * 60,
        isRunning: false,
      }));
    },
    [
      settings.pomodoroFocusMinutes,
      settings.pomodoroShortBreakMinutes,
      settings.pomodoroLongBreakMinutes,
    ]
  );

  const resetPomodoro = useCallback(() => {
    setPomodoroPhase(pomodoro.phase);
  }, [pomodoro.phase, setPomodoroPhase]);

  const endPomodoroSession = useCallback(() => {
    setPomodoro((prev) => {
      if (prev.phase === 'Pomodoro') {
        const completed = prev.completedFocusSessions + 1;
        const nextPhase: PomodoroPhase = completed % 4 === 0 ? 'Long Break' : 'Short Break';
        const nextMins =
          nextPhase === 'Long Break'
            ? settings.pomodoroLongBreakMinutes
            : settings.pomodoroShortBreakMinutes;
        return {
          phase: nextPhase,
          remainingSec: nextMins * 60,
          isRunning: false,
          completedFocusSessions: completed,
        };
      }
      return {
        ...prev,
        phase: 'Pomodoro',
        remainingSec: settings.pomodoroFocusMinutes * 60,
        isRunning: false,
      };
    });
  }, [
    settings.pomodoroFocusMinutes,
    settings.pomodoroLongBreakMinutes,
    settings.pomodoroShortBreakMinutes,
  ]);

  // Timer actions
  const setTimerDuration = useCallback((seconds: number) => {
    const safe = Math.max(5, Math.min(35999, Math.floor(seconds)));
    setTimer({ totalSec: safe, remainingSec: safe, isRunning: false });
  }, []);

  const startPauseTimer = useCallback(() => {
    setTimer((prev) => {
      if (!prev.isRunning && prev.remainingSec === 0) {
        return { ...prev, remainingSec: prev.totalSec, isRunning: true };
      }
      return { ...prev, isRunning: !prev.isRunning };
    });
  }, []);

  const resetTimer = useCallback(() => {
    setTimer((prev) => ({ ...prev, remainingSec: prev.totalSec, isRunning: false }));
  }, []);

  // Stopwatch actions
  const startPauseStopwatch = useCallback(() => {
    setStopwatch((prev) => ({ ...prev, isRunning: !prev.isRunning }));
  }, []);

  const resetStopwatch = useCallback(() => {
    setStopwatch({ elapsedMs: 0, isRunning: false, laps: [] });
  }, []);

  const lapStopwatch = useCallback(() => {
    setStopwatch((prev) =>
      prev.elapsedMs > 0 ? { ...prev, laps: [prev.elapsedMs, ...prev.laps] } : prev
    );
  }, []);

  // Alarm actions
  const addAlarm = useCallback(
    (draft: {
      label: string;
      hour: number;
      minute: number;
      days: number[];
      snoozeMinutes: AlarmSnoozeMinutes;
    }) => {
      const hour = Math.max(0, Math.min(23, Math.floor(draft.hour)));
      const minute = Math.max(0, Math.min(59, Math.floor(draft.minute)));
      const days = normalizeAlarmDays(draft.days);
      const currentNow = new Date();
      const isCurrentMinute =
        currentNow.getHours() === hour && currentNow.getMinutes() === minute;

      const next: AlarmItem = {
        id: `alarm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        label: draft.label.trim(),
        hour,
        minute,
        days,
        snoozeMinutes: draft.snoozeMinutes,
        enabled: true,
        snoozedUntilMs: null,
        lastTriggeredKey: isCurrentMinute ? getAlarmMinuteKey(currentNow) : null,
      };
      setAlarms((prev) => [...prev, next]);
    },
    []
  );

  const updateAlarm = useCallback(
    (
      id: string,
      patch: Partial<
        Pick<AlarmItem, 'label' | 'hour' | 'minute' | 'days' | 'snoozeMinutes' | 'enabled'>
      >
    ) => {
      const currentNow = new Date();
      const currentMinuteKey = getAlarmMinuteKey(currentNow);
      setAlarms((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          const hour =
            patch.hour !== undefined
              ? Math.max(0, Math.min(23, Math.floor(patch.hour)))
              : item.hour;
          const minute =
            patch.minute !== undefined
              ? Math.max(0, Math.min(59, Math.floor(patch.minute)))
              : item.minute;
          const days = patch.days !== undefined ? normalizeAlarmDays(patch.days) : item.days;
          const enabled = patch.enabled !== undefined ? patch.enabled : item.enabled;
          const isCurrentMinute =
            currentNow.getHours() === hour && currentNow.getMinutes() === minute;

          return {
            ...item,
            label: patch.label !== undefined ? patch.label.trim() : item.label,
            hour,
            minute,
            days,
            snoozeMinutes: patch.snoozeMinutes ?? item.snoozeMinutes,
            enabled,
            snoozedUntilMs: null,
            lastTriggeredKey: enabled && isCurrentMinute ? currentMinuteKey : null,
          };
        })
      );
    },
    []
  );

  const toggleAlarm = useCallback((id: string) => {
    const currentNow = new Date();
    const currentMinuteKey = getAlarmMinuteKey(currentNow);
    setAlarms((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const nextEnabled = !item.enabled;
        const isCurrentMinute =
          currentNow.getHours() === item.hour && currentNow.getMinutes() === item.minute;
        return {
          ...item,
          enabled: nextEnabled,
          snoozedUntilMs: null,
          lastTriggeredKey: nextEnabled && isCurrentMinute ? currentMinuteKey : null,
        };
      })
    );
  }, []);

  const deleteAlarm = useCallback((id: string) => {
    setAlarms((prev) => prev.filter((item) => item.id !== id));
    if (ringingAlarmRef.current?.alarmId === id) {
      ringingAlarmRef.current = null;
      setRingingAlarm(null);
    }
  }, []);

  const snoozeRingingAlarm = useCallback(() => {
    const active = ringingAlarmRef.current;
    if (!active) return;
    const snoozeUntil = Date.now() + active.snoozeMinutes * 60 * 1000;
    setAlarms((prev) =>
      prev.map((item) =>
        item.id === active.alarmId
          ? {
              ...item,
              enabled: true,
              snoozedUntilMs: snoozeUntil,
            }
          : item
      )
    );
    ringingAlarmRef.current = null;
    setRingingAlarm(null);
  }, []);

  const dismissRingingAlarm = useCallback(() => {
    const active = ringingAlarmRef.current;
    if (!active) return;
    setAlarms((prev) =>
      prev.map((item) =>
        item.id === active.alarmId
          ? {
              ...item,
              snoozedUntilMs: null,
              enabled: item.days.length === 0 ? false : item.enabled,
            }
          : item
      )
    );
    ringingAlarmRef.current = null;
    setRingingAlarm(null);
  }, []);

  // Dock actions
  const clickDockApp = useCallback(
    (id: string) => {
      sendHostCommand('dock:activateApp', id);
      setDockApps((prev) =>
        prev.map((app) => {
          if (app.id !== id) return { ...app, isFocused: false };
          return { ...app, isRunning: true, isFocused: true, badgeCount: undefined };
        })
      );
      const found = dockApps.find((a) => a.id === id);
      if (found && !isNative) {
        showDockToast(`Focused ${found.name}`);
      }
    },
    [dockApps, isNative, showDockToast]
  );

  const togglePinDockApp = useCallback((id: string) => {
    sendHostCommand('dock:togglePin', id);
    setDockApps((prev) =>
      prev.map((app) => (app.id === id ? { ...app, isPinned: !app.isPinned } : app))
    );
  }, []);

  const openNewDockAppWindow = useCallback(
    (id: string) => {
      sendHostCommand('dock:newWindow', id);
      if (!isNative) {
        const found = dockApps.find((a) => a.id === id);
        if (found) showDockToast(`Opened new ${found.name} window`);
      }
    },
    [dockApps, isNative, showDockToast]
  );

  const minimizeDockApp = useCallback(
    (id: string) => {
      sendHostCommand('dock:minimizeApp', id);
      setDockApps((prev) =>
        prev.map((app) => (app.id === id ? { ...app, isFocused: false } : app))
      );
      if (!isNative) {
        const found = dockApps.find((a) => a.id === id);
        if (found) showDockToast(`Minimized ${found.name}`);
      }
    },
    [dockApps, isNative, showDockToast]
  );

  const closeDockApp = useCallback(
    (id: string) => {
      sendHostCommand('dock:closeApp', id);
      setDockApps((prev) =>
        prev
          .map((app) =>
            app.id === id ? { ...app, isRunning: false, isFocused: false } : app
          )
          .filter((app) => app.isPinned || app.isRunning)
      );
      if (!isNative) {
        const found = dockApps.find((a) => a.id === id);
        if (found) showDockToast(`Closed ${found.name}`);
      }
    },
    [dockApps, isNative, showDockToast]
  );

  const endTaskDockApp = useCallback(
    (id: string) => {
      sendHostCommand('dock:endTask', id);
      setDockApps((prev) =>
        prev
          .map((app) =>
            app.id === id ? { ...app, isRunning: false, isFocused: false } : app
          )
          .filter((app) => app.isPinned || app.isRunning)
      );
      if (!isNative) {
        const found = dockApps.find((a) => a.id === id);
        if (found) showDockToast(`Ended task: ${found.name}`);
      }
    },
    [dockApps, isNative, showDockToast]
  );

  const copyPinnedFromWindowsTaskbar = useCallback(() => {
    sendHostCommand('dock:syncTaskbarPinned');
    if (!isNative) showDockToast('Copied pinned apps from Windows Taskbar');
  }, [isNative, showDockToast]);

  const triggerWindowsStart = useCallback(() => {
    sendHostCommand('dock:startMenu');
    if (!isNative) showDockToast('Start Menu triggered');
  }, [isNative, showDockToast]);

  const triggerSearch = useCallback(() => {
    sendHostCommand('dock:search');
    if (!isNative) showDockToast('Windows Search opened');
  }, [isNative, showDockToast]);

  const triggerTaskView = useCallback(() => {
    sendHostCommand('dock:taskView');
    if (!isNative) showDockToast('Task View opened');
  }, [isNative, showDockToast]);

  const triggerRecycleBin = useCallback(() => {
    sendHostCommand('dock:recycleBin');
    if (!isNative) showDockToast('Recycle Bin opened');
  }, [isNative, showDockToast]);

  const triggerShowDesktop = useCallback(() => {
    sendHostCommand('dock:showDesktop');
    if (!isNative) {
      setSimulatedWindowTouchesBottom(false);
      showDockToast('Show Desktop: windows minimized');
    }
  }, [isNative, showDockToast]);

  const triggerCursorLocatorDemo = useCallback(() => {
    setCursorPulseNonce((n) => n + 1);
  }, []);

  const collapsedActivity = useMemo(
    () => resolveCollapsedActivity(pomodoro, media, timer, screenRecord),
    [pomodoro, media, timer, screenRecord]
  );

  const liquidUsesDarkInk =
    settings.islandTheme === 'liquid' && islandBackdropTone === 'light';

  const value: AppContextValue = {
    isNative,
    now,
    settings,
    updateSettings,
    resetSettings,
    activeTab,
    setActiveTab,
    controlSubPage,
    setControlSubPage,
    islandExpanded,
    setIslandExpanded,
    islandVisible,
    setIslandVisible,
    hud,
    triggerHud,
    dismissHud,
    collapsedActivity,
    islandBackdropTone,
    liquidUsesDarkInk,
    islandIdleRevealed,
    dockIdleRevealed,
    desktopBackdropFrostedUrl,
    desktopBackdropLiquidUrl,
    dockBottomInsetPx,
    recycleBinIconUrl,
    settingsOpen,
    setSettingsOpen,
    openSettingsApp,
    simulatedFullscreen,
    setSimulatedFullscreen,
    simulatedWindowTouchesBottom,
    setSimulatedWindowTouchesBottom,
    wallpaper,
    setWallpaper,
    dragOverTopActive,
    setDragOverTopActive,
    cursorPulseNonce,
    triggerCursorLocatorDemo,
    media,
    mediaAccentColor,
    lyrics,
    togglePlayPause,
    nextTrack,
    prevTrack,
    seekMedia,
    clearMediaPreview,
    restoreMediaPreview,
    refetchLyrics,
    syncLyricsToPlayback,
    notifications,
    windowsToastsSuppressed,
    dismissNotification,
    clearAllNotifications,
    openNotificationApp,
    refreshNotifications,
    sendTestNotification,
    fileDragOverlay,
    setFileDragOverlay,
    dropOcr,
    setDropOcr,
    runDropOcrOnFile,
    clearDropOcr,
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
    stopScreenRecord,
    pickScreenRecordFolder,
    openScreenRecordFolder,
    shelfItems,
    addShelfFiles,
    addSimulatedShelfFile,
    removeShelfItem,
    clearShelf,
    todos,
    addTodo,
    toggleTodo,
    deleteTodo,
    clearDoneTodos,
    notes,
    selectedNoteId,
    setSelectedNoteId,
    createNote,
    createNoteWithContent,
    updateNote,
    deleteNote,
    pomodoro,
    focusSecondsToday,
    startPausePomodoro,
    resetPomodoro,
    endPomodoroSession,
    setPomodoroPhase,
    timer,
    setTimerDuration,
    startPauseTimer,
    resetTimer,
    stopwatch,
    startPauseStopwatch,
    resetStopwatch,
    lapStopwatch,
    alarms,
    ringingAlarm,
    addAlarm,
    updateAlarm,
    toggleAlarm,
    deleteAlarm,
    snoozeRingingAlarm,
    dismissRingingAlarm,
    metrics,
    metricsHistory,
    dockApps,
    dockStatusToast,
    clickDockApp,
    togglePinDockApp,
    openNewDockAppWindow,
    minimizeDockApp,
    closeDockApp,
    endTaskDockApp,
    copyPinnedFromWindowsTaskbar,
    triggerWindowsStart,
    triggerSearch,
    triggerTaskView,
    triggerRecycleBin,
    triggerShowDesktop,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
