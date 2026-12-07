import type { AlarmItem, AppSettings, NoteItem, ShelfItem, TodoItem } from '../types';

const KEYS = {
  settings: 'macwannabe.settings.v1',
  todos: 'macwannabe.todos.v1',
  notes: 'macwannabe.notes.v1',
  shelf: 'macwannabe.shelf.v1',
  focusToday: 'macwannabe.focusToday.v1',
  alarms: 'macwannabe.alarms.v1',
} as const;

export const DEFAULT_SETTINGS: AppSettings = {
  islandEnabled: true,
  dockEnabled: true,
  globalShortcut: 'Alt + Space',
  fullscreenAutoSuppress: true,
  runOnStartup: false,
  islandAlwaysShow: false,
  islandVisibleInScreenshots: true,
  dockVisibleInScreenshots: true,
  islandRevealOnIdle: false,
  islandRevealIdleSeconds: 10,
  dockRevealOnIdle: false,
  dockRevealIdleSeconds: 10,
  hideWindowsTaskbar: false,
  expandWorkAreaFullScreen: true,
  islandHoverSensitivityPx: 14,
  islandAutoHideDelayMs: 320,
  islandScalePercent: 100,
  islandTheme: 'pitch',
  islandShowVolumeBrightnessHud: true,
  islandNotificationsEnabled: true,
  islandSuppressWindowsToasts: true,
  pomodoroFocusMinutes: 25,
  pomodoroShortBreakMinutes: 5,
  pomodoroLongBreakMinutes: 15,
  dockTheme: 'frosted',
  dockVisibilityMode: 'always',
  dockAutoHideDelayMs: 450,
  dockAllowWindowsAbove: false,
  dockShowNotificationBadges: true,
  dockWidgets: {
    start: true,
    search: false,
    taskView: false,
    recycleBin: true,
    trayIcons: false,
    systemStatus: false,
    clockDate: false,
    showDesktop: true,
  },
  dockMagnificationEnabled: true,
  dockMagnificationScale: 1.9,
  dockIconSize: 48,
  cursorLocatorEnabled: true,
  cursorLocatorOnIdleWake: true,
  cursorLocatorOnShake: true,
  cursorLocatorIdleSeconds: 6,
  cursorLocatorScale: 2.8,
  screenRecordFps: 30,
  screenRecordResolution: 'native',
  screenRecordSystemAudio: true,
  screenRecordMicAudio: false,
  screenRecordHideIsland: true,
  screenRecordShowCursor: true,
  screenRecordCountdownSec: 0,
  screenRecordOutputFolder: 'Videos\\MacWannaBe',
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage quota or restricted context
  }
}

export function loadSettings(): AppSettings {
  const saved = safeRead<Partial<AppSettings> & { dockVisibilityMode?: string }>(KEYS.settings, {});
  const migratedMode: AppSettings['dockVisibilityMode'] =
    saved.dockVisibilityMode === 'always'
      ? 'always'
      : saved.dockVisibilityMode === 'auto-hide' || saved.dockVisibilityMode === 'smart'
        ? 'auto-hide'
        : DEFAULT_SETTINGS.dockVisibilityMode;
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    dockVisibilityMode: migratedMode,
    dockWidgets: {
      ...DEFAULT_SETTINGS.dockWidgets,
      ...(saved.dockWidgets ?? {}),
    },
  };
}

export function saveSettings(settings: AppSettings): void {
  safeWrite(KEYS.settings, settings);
}

export function loadTodos(): TodoItem[] {
  return safeRead<TodoItem[]>(KEYS.todos, []);
}

export function saveTodos(todos: TodoItem[]): void {
  safeWrite(KEYS.todos, todos);
}

export function loadNotes(): NoteItem[] {
  return safeRead<NoteItem[]>(KEYS.notes, []);
}

export function saveNotes(notes: NoteItem[]): void {
  safeWrite(KEYS.notes, notes);
}

export function loadShelf(): ShelfItem[] {
  return safeRead<ShelfItem[]>(KEYS.shelf, []);
}

export function saveShelf(items: ShelfItem[]): void {
  safeWrite(KEYS.shelf, items);
}

function getTodayDateKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export function loadFocusSecondsToday(): number {
  const saved = safeRead<{ date: string; seconds: number } | null>(KEYS.focusToday, null);
  if (!saved || saved.date !== getTodayDateKey()) return 0;
  return Math.max(0, Math.floor(saved.seconds));
}

export function saveFocusSecondsToday(seconds: number): void {
  safeWrite(KEYS.focusToday, { date: getTodayDateKey(), seconds: Math.max(0, Math.floor(seconds)) });
}

export function loadAlarms(): AlarmItem[] {
  const raw = safeRead<AlarmItem[]>(KEYS.alarms, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item) =>
      item &&
      typeof item.id === 'string' &&
      typeof item.hour === 'number' &&
      typeof item.minute === 'number'
  );
}

export function saveAlarms(alarms: AlarmItem[]): void {
  safeWrite(KEYS.alarms, alarms);
}
