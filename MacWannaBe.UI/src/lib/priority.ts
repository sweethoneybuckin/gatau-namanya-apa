import type {
  CollapsedActivity,
  MediaTrack,
  PomodoroState,
  ScreenRecordState,
  TimerState,
} from '../types';

/**
 * Resolves the Collapsed Dynamic Island Live Activity strictly by priority:
 * 0. Screen Recording (when actively recording) -> Apple Red
 * 1. Pomodoro (when running) -> Apple Green
 * 2. Music (when currently playing) -> Album cover + animated audio wave
 * 3. Timer (when running) -> Apple Yellow
 * 4. Idle (clock only)
 */
export function resolveCollapsedActivity(
  pomodoro: PomodoroState,
  media: MediaTrack | null,
  timer: TimerState,
  screenRecord?: ScreenRecordState
): CollapsedActivity {
  if (screenRecord && screenRecord.status === 'recording') {
    return {
      kind: 'recording',
      elapsedSec: screenRecord.elapsedSec,
    };
  }

  if (pomodoro.isRunning && pomodoro.remainingSec > 0) {
    return {
      kind: 'pomodoro',
      phase: pomodoro.phase,
      remainingSec: pomodoro.remainingSec,
    };
  }

  if (media && media.isPlaying) {
    return {
      kind: 'music',
      title: media.title,
      artist: media.artist,
      coverUrl: media.coverUrl,
    };
  }

  if (timer.isRunning && timer.remainingSec > 0) {
    return {
      kind: 'timer',
      remainingSec: timer.remainingSec,
    };
  }

  return { kind: 'idle' };
}

export function formatMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatStopwatch(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const mins = Math.floor(safe / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const centis = Math.floor((safe % 1000) / 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

export function formatClock(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDayAndDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
