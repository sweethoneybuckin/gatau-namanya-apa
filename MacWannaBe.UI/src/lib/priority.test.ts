import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatMMSS,
  formatStopwatch,
  resolveCollapsedActivity,
} from './priority';
import type { MediaTrack, PomodoroState, TimerState } from '../types';

const idlePomodoro: PomodoroState = {
  phase: 'Pomodoro',
  remainingSec: 1500,
  isRunning: false,
  completedFocusSessions: 0,
};

const playingTrack: MediaTrack = {
  title: 'Nights',
  artist: 'Frank Ocean',
  album: 'Blonde',
  coverUrl: null,
  isPlaying: true,
  positionSec: 10,
  durationSec: 300,
};

const runningTimer: TimerState = {
  totalSec: 300,
  remainingSec: 185,
  isRunning: true,
};

describe('resolveCollapsedActivity priority order', () => {
  it('returns Screen Recording as top priority even while Pomodoro is active', () => {
    const activePomodoro: PomodoroState = {
      phase: 'Pomodoro',
      remainingSec: 1200,
      isRunning: true,
      completedFocusSessions: 0,
    };
    const res = resolveCollapsedActivity(activePomodoro, playingTrack, runningTimer, {
      status: 'recording',
      countdownSec: 0,
      elapsedSec: 18,
      errorMessage: null,
    });
    expect(res).toEqual({ kind: 'recording', elapsedSec: 18 });
  });

  it('returns Pomodoro as highest priority even when music and timer are active', () => {
    const activePomodoro: PomodoroState = {
      phase: 'Short Break',
      remainingSec: 245,
      isRunning: true,
      completedFocusSessions: 1,
    };
    const res = resolveCollapsedActivity(activePomodoro, playingTrack, runningTimer);
    expect(res).toEqual({
      kind: 'pomodoro',
      phase: 'Short Break',
      remainingSec: 245,
    });
  });

  it('returns Music as second priority over Timer when Pomodoro is not running', () => {
    const res = resolveCollapsedActivity(idlePomodoro, playingTrack, runningTimer);
    expect(res.kind).toBe('music');
  });

  it('returns Timer as third priority when neither Pomodoro nor Music is active', () => {
    const pausedTrack = { ...playingTrack, isPlaying: false };
    const res = resolveCollapsedActivity(idlePomodoro, pausedTrack, runningTimer);
    expect(res).toEqual({ kind: 'timer', remainingSec: 185 });
  });

  it('returns idle clock when nothing is active', () => {
    const idleTimer: TimerState = { totalSec: 300, remainingSec: 300, isRunning: false };
    const res = resolveCollapsedActivity(idlePomodoro, null, idleTimer);
    expect(res).toEqual({ kind: 'idle' });
  });
});

describe('format helpers', () => {
  it('formats MM:SS and HH:MM:SS cleanly', () => {
    expect(formatMMSS(0)).toBe('00:00');
    expect(formatMMSS(125)).toBe('02:05');
    expect(formatMMSS(3665)).toBe('01:01:05');
  });

  it('formats stopwatch milliseconds to MM:SS.cc', () => {
    expect(formatStopwatch(65230)).toBe('01:05.23');
  });

  it('formats file bytes to human-readable units', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(1_572_864)).toBe('1.5 MB');
  });
});
