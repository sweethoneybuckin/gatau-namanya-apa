import { describe, expect, it } from 'vitest';
import {
  findDueAlarm,
  formatAlarmSchedule,
  formatAlarmTime,
  getAlarmMinuteKey,
  normalizeAlarmDays,
} from './alarms';
import type { AlarmItem } from '../types';

const makeAlarm = (patch: Partial<AlarmItem> = {}): AlarmItem => ({
  id: 'alarm-1',
  label: 'Morning Standup',
  hour: 7,
  minute: 30,
  days: [],
  snoozeMinutes: 10,
  enabled: true,
  snoozedUntilMs: null,
  lastTriggeredKey: null,
  ...patch,
});

describe('alarm formatting and scheduling', () => {
  it('formats 24-hour alarm times with zero padding', () => {
    expect(formatAlarmTime(7, 5)).toBe('07:05');
    expect(formatAlarmTime(0, 0)).toBe('00:00');
    expect(formatAlarmTime(23, 59)).toBe('23:59');
  });

  it('summarizes repeat schedules cleanly', () => {
    expect(formatAlarmSchedule([])).toBe('One time');
    expect(formatAlarmSchedule([0, 1, 2, 3, 4, 5, 6])).toBe('Every day');
    expect(formatAlarmSchedule([5, 1, 3, 2, 4])).toBe('Weekdays');
    expect(formatAlarmSchedule([0, 6])).toBe('Weekends');
    expect(formatAlarmSchedule([5, 1, 3])).toBe('Mon, Wed, Fri');
    expect(normalizeAlarmDays([0, 2, 1, 2])).toEqual([1, 2, 0]);
  });

  it('triggers a one-time alarm on matching hour and minute once', () => {
    const now = new Date(2026, 11, 5, 7, 30, 0); // Sat Dec 5 2026 07:30:00
    const alarm = makeAlarm({ hour: 7, minute: 30, days: [] });

    const match = findDueAlarm([alarm], now);
    expect(match?.alarm.id).toBe('alarm-1');
    expect(match?.isSnoozedRing).toBe(false);

    const alreadyFired = makeAlarm({
      hour: 7,
      minute: 30,
      days: [],
      lastTriggeredKey: getAlarmMinuteKey(now),
    });
    expect(findDueAlarm([alreadyFired], now)).toBeNull();
  });

  it('respects weekday filters for recurring alarms', () => {
    const saturday = new Date(2026, 11, 5, 7, 30, 0); // Saturday = 6
    const weekdayAlarm = makeAlarm({ days: [1, 2, 3, 4, 5] });
    expect(findDueAlarm([weekdayAlarm], saturday)).toBeNull();

    const weekendAlarm = makeAlarm({ id: 'alarm-2', days: [6, 0] });
    expect(findDueAlarm([weekdayAlarm, weekendAlarm], saturday)?.alarm.id).toBe('alarm-2');
  });

  it('triggers snoozed alarms when snoozedUntilMs is reached and suppresses normal schedule until then', () => {
    const base = new Date(2026, 11, 5, 7, 30, 0);
    const snoozedAlarm = makeAlarm({
      hour: 7,
      minute: 30,
      snoozedUntilMs: base.getTime() + 5 * 60 * 1000,
    });

    // Still snoozing at 07:30 -> must not re-fire yet
    expect(findDueAlarm([snoozedAlarm], base)).toBeNull();

    // At 07:35 -> snoozed alarm fires
    const fiveMinLater = new Date(base.getTime() + 5 * 60 * 1000);
    const match = findDueAlarm([snoozedAlarm], fiveMinLater);
    expect(match?.alarm.id).toBe('alarm-1');
    expect(match?.isSnoozedRing).toBe(true);
  });

  it('ignores disabled alarms even if time matches', () => {
    const now = new Date(2026, 11, 5, 7, 30, 0);
    expect(findDueAlarm([makeAlarm({ enabled: false })], now)).toBeNull();
  });
});
