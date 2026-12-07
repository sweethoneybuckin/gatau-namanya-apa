import type { AlarmItem, AlarmSnoozeMinutes } from '../types';

export const ALARM_SNOOZE_OPTIONS: AlarmSnoozeMinutes[] = [5, 10, 30];

export const ALARM_WEEKDAYS: { day: number; short: string; label: string }[] = [
  { day: 1, short: 'Mon', label: 'Monday' },
  { day: 2, short: 'Tue', label: 'Tuesday' },
  { day: 3, short: 'Wed', label: 'Wednesday' },
  { day: 4, short: 'Thu', label: 'Thursday' },
  { day: 5, short: 'Fri', label: 'Friday' },
  { day: 6, short: 'Sat', label: 'Saturday' },
  { day: 0, short: 'Sun', label: 'Sunday' },
];

const DAY_ORDER: Record<number, number> = {
  1: 0,
  2: 1,
  3: 2,
  4: 3,
  5: 4,
  6: 5,
  0: 6,
};

const DAY_SHORT: Record<number, string> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
};

export function normalizeAlarmDays(days: number[]): number[] {
  const unique = Array.from(new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)));
  unique.sort((a, b) => (DAY_ORDER[a] ?? 7) - (DAY_ORDER[b] ?? 7));
  return unique;
}

export function formatAlarmTime(hour: number, minute: number): string {
  const h = Math.max(0, Math.min(23, Math.floor(hour)));
  const m = Math.max(0, Math.min(59, Math.floor(minute)));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatAlarmSchedule(days: number[]): string {
  const normalized = normalizeAlarmDays(days);
  if (normalized.length === 0) return 'One time';
  if (normalized.length === 7) return 'Every day';

  const key = normalized.join(',');
  if (key === '1,2,3,4,5') return 'Weekdays';
  if (key === '6,0') return 'Weekends';

  return normalized.map((d) => DAY_SHORT[d]).join(', ');
}

export function getAlarmMinuteKey(date: Date): string {
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${mo}-${d}-${h}-${mi}`;
}

export interface DueAlarmMatch {
  alarm: AlarmItem;
  isSnoozedRing: boolean;
  minuteKey: string;
}

/**
 * Finds the first enabled alarm ready to ring at `now`.
 * Prioritizes due snoozed alarms, then scheduled time + repeat-day matches.
 */
export function findDueAlarm(alarms: AlarmItem[], now: Date): DueAlarmMatch | null {
  const nowMs = now.getTime();
  const minuteKey = getAlarmMinuteKey(now);
  const hour = now.getHours();
  const minute = now.getMinutes();
  const day = now.getDay();

  for (const alarm of alarms) {
    if (!alarm.enabled) continue;
    if (typeof alarm.snoozedUntilMs === 'number' && nowMs >= alarm.snoozedUntilMs) {
      return { alarm, isSnoozedRing: true, minuteKey };
    }
  }

  for (const alarm of alarms) {
    if (!alarm.enabled) continue;
    if (typeof alarm.snoozedUntilMs === 'number') continue;
    if (alarm.hour !== hour || alarm.minute !== minute) continue;
    if (alarm.days.length > 0 && !alarm.days.includes(day)) continue;
    if (alarm.lastTriggeredKey === minuteKey) continue;
    return { alarm, isSnoozedRing: false, minuteKey };
  }

  return null;
}
