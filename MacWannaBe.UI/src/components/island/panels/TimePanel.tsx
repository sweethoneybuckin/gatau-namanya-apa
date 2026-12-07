import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../../../context/AppContext';
import { useSmoothRemaining } from '../../../hooks/useSmoothRemaining';
import type { AlarmItem, AlarmSnoozeMinutes, PomodoroPhase } from '../../../types';
import { formatClock, formatMMSS, formatStopwatch } from '../../../lib/priority';
import {
  ALARM_SNOOZE_OPTIONS,
  ALARM_WEEKDAYS,
  formatAlarmSchedule,
  formatAlarmTime,
} from '../../../lib/alarms';
import { AlarmClockIcon, PauseIcon, PlayIcon, PlusIcon, TrashIcon } from '../../Icons';

type TimeSubTab = 'pomodoro' | 'timer' | 'stopwatch' | 'alarm';

const POMODORO_PHASES: { id: PomodoroPhase; label: string }[] = [
  { id: 'Pomodoro', label: 'Focus' },
  { id: 'Short Break', label: 'Short Break' },
  { id: 'Long Break', label: 'Long Break' },
];

const ITEM_HEIGHT = 34;

interface DialCapsuleProps {
  progress: number;
  color: string;
  width?: number;
  height?: number;
  strokeWidth?: number;
  children: React.ReactNode;
}

/**
 * Sleek horizontal capsule progress gauge draining clockwise from top-center at 60fps.
 * Allows substantially larger countdown numerals inside while echoing the Dynamic Island silhouette.
 */
const DialCapsule: React.FC<DialCapsuleProps> = ({
  progress,
  color,
  width = 194,
  height = 84,
  strokeWidth = 6.5,
  children,
}) => {
  const inset = strokeWidth / 2;
  const r = Math.max(1, (height - strokeWidth) / 2);
  const clamped = Math.max(0, Math.min(1, progress));

  const midX = width / 2;
  const leftArcX = inset + r;
  const rightArcX = width - inset - r;
  const topY = inset;
  const bottomY = height - inset;

  const pathD = [
    `M ${midX.toFixed(2)} ${topY.toFixed(2)}`,
    `L ${rightArcX.toFixed(2)} ${topY.toFixed(2)}`,
    `A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${rightArcX.toFixed(2)} ${bottomY.toFixed(2)}`,
    `L ${leftArcX.toFixed(2)} ${bottomY.toFixed(2)}`,
    `A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${leftArcX.toFixed(2)} ${topY.toFixed(2)}`,
    'Z',
  ].join(' ');

  return (
    <div
      style={{ width, height }}
      className="relative flex items-center justify-center shrink-0"
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="absolute inset-0 overflow-visible"
        aria-hidden="true"
      >
        <path
          d={pathD}
          fill="none"
          stroke="var(--mw-island-track)"
          strokeWidth={strokeWidth}
        />
        <path
          d={pathD}
          fill="none"
          stroke={color}
          strokeOpacity={clamped > 0.002 ? 1 : 0}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={`${clamped} 1`}
          strokeDashoffset={0}
        />
      </svg>
      <div className="relative z-10 flex flex-col items-center justify-center px-4">
        {children}
      </div>
    </div>
  );
};

interface WheelColumnProps {
  ariaLabel: string;
  unit?: string;
  unitWidthClass?: string;
  accentClass?: string;
  max: number;
  value: number;
  onChange: (next: number) => void;
}

/**
 * Precision 1-step-per-tick wheel spinner using a non-passive wheel listener
 * and Framer Motion spring offset (zero native scroll overshoot / multi-number jumps).
 * Supports optional inline unit labels positioned beside the selected numeral.
 */
const WheelColumn: React.FC<WheelColumnProps> = ({
  ariaLabel,
  unit,
  unitWidthClass = 'w-[30px]',
  accentClass = 'text-[#FFD60A]',
  max,
  value,
  onChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const lastWheelAtRef = useRef(0);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartValRef = useRef(value);

  valueRef.current = value;
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      // Latch 1 discrete notch -> exactly +1 or -1
      if (now - lastWheelAtRef.current < 55) return;
      if (Math.abs(e.deltaY) < 4) return;
      lastWheelAtRef.current = now;

      const step = e.deltaY > 0 ? 1 : -1;
      const next = Math.max(0, Math.min(max, valueRef.current + step));
      if (next !== valueRef.current) {
        onChangeRef.current(next);
      }
    };

    el.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleNativeWheel);
  }, [max]);

  const items = useMemo(() => Array.from({ length: max + 1 }, (_, i) => i), [max]);

  return (
    <div
      ref={containerRef}
      role="spinbutton"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      onPointerDown={(e) => {
        dragStartYRef.current = e.clientY;
        dragStartValRef.current = value;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (dragStartYRef.current === null) return;
        const dy = dragStartYRef.current - e.clientY;
        const deltaSteps = Math.round(dy / 22);
        const next = Math.max(0, Math.min(max, dragStartValRef.current + deltaSteps));
        if (next !== valueRef.current) {
          onChangeRef.current(next);
        }
      }}
      onPointerUp={() => {
        dragStartYRef.current = null;
      }}
      onPointerCancel={() => {
        dragStartYRef.current = null;
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          onChange(Math.max(0, value - 1));
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          onChange(Math.min(max, value + 1));
        }
      }}
      className="relative flex items-center select-none cursor-ns-resize rounded-[10px]"
    >
      <div
        style={{
          height: ITEM_HEIGHT * 3,
          maskImage:
            'linear-gradient(to bottom, transparent 0%, black 28%, black 72%, transparent 100%)',
          WebkitMaskImage:
            'linear-gradient(to bottom, transparent 0%, black 28%, black 72%, transparent 100%)',
        }}
        className={`relative overflow-hidden ${unit ? 'w-[44px]' : 'w-[54px]'}`}
      >
        <motion.div
          animate={{ y: -(value - 1) * ITEM_HEIGHT }}
          transition={{ type: 'spring', stiffness: 420, damping: 34, mass: 0.7 }}
          className="will-change-transform"
        >
          {items.map((num) => {
            const dist = Math.abs(num - value);
            const selected = dist === 0;
            return (
              <button
                key={num}
                type="button"
                tabIndex={-1}
                onClick={() => onChange(num)}
                style={{ height: ITEM_HEIGHT }}
                className={`w-full flex items-center tabular-nums transition-all duration-150 ${
                  unit ? 'justify-end pr-0.5' : 'justify-center'
                } ${
                  selected
                    ? `text-[24px] font-semibold ${accentClass} scale-105`
                    : dist === 1
                      ? 'text-[15.5px] font-medium text-[var(--mw-island-fg-muted)] opacity-75 hover:opacity-100'
                      : 'text-[14px] font-medium text-[var(--mw-island-fg-muted)] opacity-35'
                }`}
              >
                {String(num).padStart(2, '0')}
              </button>
            );
          })}
        </motion.div>
      </div>

      {unit && (
        <span
          aria-hidden="true"
          className={`pl-1.5 text-[13px] font-semibold leading-none tracking-[-0.01em] text-white/90 ${unitWidthClass}`}
        >
          {unit}
        </span>
      )}
    </div>
  );
};

export const TimePanel: React.FC = () => {
  const {
    settings,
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
    addAlarm,
    updateAlarm,
    toggleAlarm,
    deleteAlarm,
  } = useApp();

  const [subTab, setSubTab] = useState<TimeSubTab>('pomodoro');

  // Alarm editor local state
  const [alarmView, setAlarmView] = useState<'list' | 'editor'>('list');
  const [editingAlarmId, setEditingAlarmId] = useState<string | null>(null);
  const [draftHour, setDraftHour] = useState(7);
  const [draftMinute, setDraftMinute] = useState(0);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftDays, setDraftDays] = useState<number[]>([]);
  const [draftSnooze, setDraftSnooze] = useState<AlarmSnoozeMinutes>(5);

  const smoothPomoSec = useSmoothRemaining(pomodoro.remainingSec, pomodoro.isRunning);
  const smoothTimerSec = useSmoothRemaining(timer.remainingSec, timer.isRunning);

  const hours = Math.floor(timer.totalSec / 3600);
  const minutes = Math.floor((timer.totalSec % 3600) / 60);
  const seconds = timer.totalSec % 60;

  const isTimerActiveSession =
    timer.isRunning || (timer.remainingSec > 0 && timer.remainingSec < timer.totalSec);

  const updateWheel = (h: number, m: number, s: number) => {
    const total = h * 3600 + m * 60 + s;
    setTimerDuration(Math.max(5, total));
  };

  const pomodoroTotalSec =
    (pomodoro.phase === 'Pomodoro'
      ? settings.pomodoroFocusMinutes
      : pomodoro.phase === 'Short Break'
        ? settings.pomodoroShortBreakMinutes
        : settings.pomodoroLongBreakMinutes) * 60;
  const pomodoroProgress =
    pomodoroTotalSec > 0 ? smoothPomoSec / pomodoroTotalSec : 1;

  const timerProgress = timer.totalSec > 0 ? smoothTimerSec / timer.totalSec : 1;

  const completedInCycle =
    pomodoro.completedFocusSessions === 0
      ? 0
      : ((pomodoro.completedFocusSessions - 1) % 4) + 1;

  const focusMinutesToday = Math.floor(focusSecondsToday / 60);

  const swFormatted = formatStopwatch(stopwatch.elapsedMs);
  const [swMain, swCentis] = swFormatted.split('.');
  const hasLaps = stopwatch.laps.length > 0;
  const isLiquid = settings.islandTheme === 'liquid';
  const secondaryActionBtnClass = isLiquid
    ? 'h-9 px-4 rounded-full liquid-frosted-btn active:scale-95 text-[12px] font-semibold text-white transition-all'
    : 'h-9 px-4 rounded-full bg-[var(--mw-island-chip-bg)] hover:bg-[var(--mw-island-chip-hover)] active:scale-95 text-[12px] font-semibold text-[var(--mw-island-fg)] transition-all';

  const sortedAlarms = useMemo(
    () => [...alarms].sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute)),
    [alarms]
  );
  const enabledAlarmCount = useMemo(
    () => alarms.filter((a) => a.enabled).length,
    [alarms]
  );

  const openNewAlarmEditor = () => {
    const plusOneMin = new Date(Date.now() + 60 * 1000);
    setEditingAlarmId(null);
    setDraftHour(plusOneMin.getHours());
    setDraftMinute(plusOneMin.getMinutes());
    setDraftLabel('');
    setDraftDays([]);
    setDraftSnooze(5);
    setAlarmView('editor');
  };

  const openEditAlarmEditor = (alarm: AlarmItem) => {
    setEditingAlarmId(alarm.id);
    setDraftHour(alarm.hour);
    setDraftMinute(alarm.minute);
    setDraftLabel(alarm.label);
    setDraftDays(alarm.days);
    setDraftSnooze(alarm.snoozeMinutes);
    setAlarmView('editor');
  };

  const toggleDraftDay = (day: number) => {
    setDraftDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const handleSaveAlarm = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingAlarmId) {
      updateAlarm(editingAlarmId, {
        label: draftLabel,
        hour: draftHour,
        minute: draftMinute,
        days: draftDays,
        snoozeMinutes: draftSnooze,
        enabled: true,
      });
    } else {
      addAlarm({
        label: draftLabel,
        hour: draftHour,
        minute: draftMinute,
        days: draftDays,
        snoozeMinutes: draftSnooze,
      });
    }
    setAlarmView('list');
    setEditingAlarmId(null);
  };

  return (
    <div className="h-full flex items-center gap-4 px-1">
      {/* Left Section: Compact centered vertical buttons */}
      <nav
        role="tablist"
        aria-label="Time tools"
        className="w-[104px] shrink-0 flex flex-col justify-center gap-2"
      >
        {(
          [
            { id: 'pomodoro', label: 'Pomodoro' },
            { id: 'timer', label: 'Timer' },
            { id: 'stopwatch', label: 'Stopwatch' },
            { id: 'alarm', label: 'Alarm' },
          ] as { id: TimeSubTab; label: string }[]
        ).map((tab) => {
          const active = subTab === tab.id;
          const isRunningDot =
            (tab.id === 'pomodoro' && pomodoro.isRunning) ||
            (tab.id === 'timer' && timer.isRunning) ||
            (tab.id === 'stopwatch' && stopwatch.isRunning) ||
            (tab.id === 'alarm' && enabledAlarmCount > 0);
          const dotColor =
            tab.id === 'pomodoro'
              ? 'bg-[#30D158]'
              : tab.id === 'timer'
                ? 'bg-[#FFD60A]'
                : tab.id === 'stopwatch'
                  ? 'bg-[#5AC8FA]'
                  : 'bg-[#FF9F0A]';

          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setSubTab(tab.id);
                if (tab.id !== 'alarm') {
                  setAlarmView('list');
                  setEditingAlarmId(null);
                }
              }}
              className={`relative h-[34px] w-full rounded-[11px] px-3 text-[12px] font-semibold flex items-center justify-center text-center transition-all ${
                active
                  ? isLiquid
                    ? 'bg-white/92 text-black'
                    : 'bg-white text-black'
                  : isLiquid
                    ? 'liquid-frosted-btn text-[#E2E4EC] hover:text-white'
                    : 'bg-[#141418] text-[#A8A8B3] hover:text-white hover:bg-[#1F1F26]'
              }`}
            >
              <span>{tab.label}</span>
              {isRunningDot && (
                <span
                  className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${dotColor}`}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Right Section: Selected Time Tool */}
      <div className="flex-1 min-w-0 h-full flex items-center justify-center">
        {/* POMODORO: Left = Smooth Capsule + 4 Deep Orange Dots | Right = Phases, Controls, Daily Focus Stat */}
        {subTab === 'pomodoro' && (
          <div className="w-full h-full flex items-center justify-around gap-4 px-1">
            <div className="flex flex-col items-center justify-center gap-3 shrink-0">
              <DialCapsule progress={pomodoroProgress} color="#30D158" width={196} height={84} strokeWidth={6.5}>
                <span className="text-[40px] leading-none font-semibold tabular-nums text-[var(--mw-island-fg)] tracking-[-0.03em]">
                  {formatMMSS(pomodoro.remainingSec)}
                </span>
              </DialCapsule>

              <div
                aria-label={`${completedInCycle} of 4 Focus sessions completed`}
                className="flex items-center gap-2.5"
              >
                {[0, 1, 2, 3].map((dotIdx) => {
                  const filled = dotIdx < completedInCycle;
                  return (
                    <span
                      key={dotIdx}
                      aria-hidden="true"
                      className={`w-2.5 h-2.5 rounded-full transition-all ${
                        filled
                          ? 'bg-[#FF6B00] shadow-[0_0_8px_rgba(255,107,0,0.75)]'
                          : 'bg-[var(--mw-island-track)]'
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col items-center justify-center gap-3">
              <div className="flex items-center justify-center gap-1.5">
                {POMODORO_PHASES.map((phase) => {
                  const active = pomodoro.phase === phase.id;
                  return (
                    <button
                      key={phase.id}
                      type="button"
                      onClick={() => setPomodoroPhase(phase.id)}
                      className={`px-3 py-1 rounded-full text-[11.5px] font-semibold whitespace-nowrap transition-all ${
                        active
                          ? 'bg-[#30D158]/22 text-[var(--mw-island-green)] ring-1 ring-[#30D158]/50'
                          : 'text-[var(--mw-island-fg-muted)] hover:text-[var(--mw-island-fg)] hover:bg-[var(--mw-island-chip-bg)]'
                      }`}
                    >
                      {phase.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={resetPomodoro}
                  className={secondaryActionBtnClass}
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={startPausePomodoro}
                  aria-label={pomodoro.isRunning ? 'Pause Pomodoro' : 'Start Pomodoro'}
                  title={pomodoro.isRunning ? 'Pause' : 'Start'}
                  className="w-10 h-10 rounded-full bg-[#30D158] hover:bg-[#28B84C] active:scale-95 text-black flex items-center justify-center shadow-[0_6px_18px_rgba(48,209,88,0.34)] transition-all"
                >
                  {pomodoro.isRunning ? <PauseIcon size={17} /> : <PlayIcon size={18} />}
                </button>
                <button
                  type="button"
                  onClick={endPomodoroSession}
                  className={secondaryActionBtnClass}
                >
                  End
                </button>
              </div>

              {/* Daily Focus Stat */}
              <p className="text-[11.5px] text-[var(--mw-island-fg-muted)] tabular-nums">
                <span className="font-semibold text-[var(--mw-island-fg)]">{focusMinutesToday}</span>{' '}
                {focusMinutesToday === 1 ? 'minute' : 'minutes'} focused today
              </p>
            </div>
          </div>
        )}

        {/* TIMER: Wide Precision Wheel with inline hr/hrs, min, sec on LEFT; Play & End on RIGHT */}
        {subTab === 'timer' && (
          <div className="w-full h-full flex items-center justify-between gap-4 px-1">
            <div className="w-[356px] h-[126px] flex items-center justify-center shrink-0">
              <AnimatePresence mode="wait" initial={false}>
                {isTimerActiveSession ? (
                  <motion.div
                    key="timer-ring"
                    initial={{ opacity: 0, scale: 0.78, filter: 'blur(6px)' }}
                    animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                    exit={{ opacity: 0, scale: 0.82, filter: 'blur(6px)' }}
                    transition={{
                      scale: { type: 'spring', stiffness: 280, damping: 24 },
                      opacity: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
                      filter: { duration: 0.22, ease: 'easeOut' },
                    }}
                  >
                    <DialCapsule progress={timerProgress} color="#FFD60A" width={218} height={88} strokeWidth={6.5}>
                      <span
                        className={`${
                          timer.remainingSec >= 3600 ? 'text-[30px]' : 'text-[40px]'
                        } leading-none font-semibold tabular-nums text-[var(--mw-island-fg)] tracking-[-0.03em]`}
                      >
                        {formatMMSS(timer.remainingSec)}
                      </span>
                    </DialCapsule>
                  </motion.div>
                ) : (
                  <motion.div
                    key="timer-wheel"
                    initial={{ opacity: 0, scale: 0.9, filter: 'blur(6px)' }}
                    animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                    exit={{ opacity: 0, scale: 0.86, filter: 'blur(6px)' }}
                    transition={{
                      scale: { type: 'spring', stiffness: 280, damping: 24 },
                      opacity: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
                      filter: { duration: 0.2, ease: 'easeOut' },
                    }}
                    className="relative w-full flex items-center justify-center gap-5 px-5"
                  >
                    <div
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-[38px] rounded-full ${
                        isLiquid ? 'liquid-frosted-surface' : 'bg-[#1A1A22]'
                      }`}
                    />
                    <WheelColumn
                      ariaLabel="Hours"
                      unit={hours === 1 ? 'hr' : 'hrs'}
                      unitWidthClass="w-[28px]"
                      max={23}
                      value={hours}
                      onChange={(h) => updateWheel(h, minutes, seconds)}
                    />
                    <WheelColumn
                      ariaLabel="Minutes"
                      unit="min"
                      unitWidthClass="w-[30px]"
                      max={59}
                      value={minutes}
                      onChange={(m) => updateWheel(hours, m, seconds)}
                    />
                    <WheelColumn
                      ariaLabel="Seconds"
                      unit="sec"
                      unitWidthClass="w-[28px]"
                      max={59}
                      value={seconds}
                      onChange={(s) => updateWheel(hours, minutes, s)}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Play/Pause on LEFT, End on RIGHT */}
            <div className="flex items-center justify-center gap-3 shrink-0 pr-1">
              <button
                type="button"
                onClick={startPauseTimer}
                aria-label={timer.isRunning ? 'Pause Timer' : 'Start Timer'}
                title={timer.isRunning ? 'Pause' : 'Start'}
                className="w-11 h-11 rounded-full bg-[#FFD60A] hover:bg-[#E8C200] active:scale-95 text-black flex items-center justify-center shadow-[0_6px_18px_rgba(255,214,10,0.3)] transition-all"
              >
                {timer.isRunning ? <PauseIcon size={18} /> : <PlayIcon size={19} />}
              </button>
              <button
                type="button"
                onClick={resetTimer}
                className={secondaryActionBtnClass}
              >
                End
              </button>
            </div>
          </div>
        )}

        {/* STOPWATCH: Tight centered stack that glides smoothly left when Lap is recorded */}
        {subTab === 'stopwatch' && (
          <div className="w-full h-full flex items-center justify-center gap-5 px-2 overflow-hidden">
            <motion.div
              layout
              transition={{ type: 'spring', stiffness: 260, damping: 26, mass: 0.9 }}
              className="flex flex-col items-center justify-center gap-3.5 shrink-0"
            >
              <p className="leading-none font-medium tabular-nums tracking-[-0.03em]">
                <span className="text-[44px] text-[var(--mw-island-fg)]">{swMain}</span>
                <span className="text-[26px] text-[var(--mw-island-fg-muted)]">.{swCentis}</span>
              </p>

              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={resetStopwatch}
                  className={secondaryActionBtnClass}
                >
                  Reset
                </button>
                <button
                  type="button"
                  onClick={startPauseStopwatch}
                  aria-label={stopwatch.isRunning ? 'Pause Stopwatch' : 'Start Stopwatch'}
                  title={stopwatch.isRunning ? 'Pause' : 'Start'}
                  className="w-10 h-10 rounded-full bg-[var(--mw-island-active-bg)] hover:opacity-90 active:scale-95 text-[var(--mw-island-active-fg)] flex items-center justify-center shadow-md transition-all"
                >
                  {stopwatch.isRunning ? <PauseIcon size={16} /> : <PlayIcon size={17} />}
                </button>
                <button
                  type="button"
                  onClick={lapStopwatch}
                  disabled={stopwatch.elapsedMs === 0}
                  className={secondaryActionBtnClass}
                >
                  Lap
                </button>
              </div>
            </motion.div>

            <AnimatePresence initial={false}>
              {hasLaps && (
                <motion.div
                  key="stopwatch-laps"
                  initial={{ opacity: 0, x: 24, width: 0 }}
                  animate={{ opacity: 1, x: 0, width: 184 }}
                  exit={{ opacity: 0, x: 20, width: 0 }}
                  transition={{ type: 'spring', stiffness: 250, damping: 25, mass: 0.9 }}
                  className="h-[152px] flex flex-col overflow-hidden shrink-0 pl-4 border-l border-[var(--mw-island-track)]"
                >
                  <div className="flex items-center justify-between pb-1 shrink-0">
                    <span className="text-[11px] font-semibold text-[var(--mw-island-fg-muted)]">Laps</span>
                    <span className="text-[11px] text-[var(--mw-island-fg-muted)] tabular-nums">
                      {stopwatch.laps.length}
                    </span>
                  </div>
                  <div className="flex-1 overflow-y-auto mw-no-scrollbar divide-y divide-[var(--mw-island-track)]">
                    {stopwatch.laps.map((lapMs, idx) => (
                      <motion.div
                        key={`${stopwatch.laps.length - idx}-${lapMs}`}
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18 }}
                        className="flex items-center justify-between py-1 text-[12px] tabular-nums"
                      >
                        <span className="text-[var(--mw-island-fg-muted)]">
                          Lap {stopwatch.laps.length - idx}
                        </span>
                        <span className="text-[var(--mw-island-fg)] font-semibold">
                          {formatStopwatch(lapMs)}
                        </span>
                      </motion.div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* ALARM: List view & HH:MM Spinwheel Create/Edit Form */}
        {subTab === 'alarm' && (
          <div className="w-full h-full flex flex-col min-w-0">
            <AnimatePresence mode="wait" initial={false}>
              {alarmView === 'list' ? (
                <motion.div
                  key="alarm-list"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.14 }}
                  className="w-full h-full flex flex-col min-w-0"
                >
                  <div className="flex items-center justify-between pb-2 shrink-0">
                    <div className="flex items-baseline gap-2">
                      <h3 className="text-[13.5px] font-semibold text-[var(--mw-island-fg)]">
                        Alarms
                      </h3>
                      {enabledAlarmCount > 0 && (
                        <span className="text-[11px] font-medium text-[var(--mw-island-fg-muted)] tabular-nums">
                          {enabledAlarmCount} active
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={openNewAlarmEditor}
                      className="h-[28px] px-3 rounded-[9px] bg-[#FF9F0A] hover:bg-[#FFB340] active:scale-95 text-black text-[11.5px] font-semibold flex items-center gap-1.5 transition-all"
                    >
                      <PlusIcon size={13} />
                      <span>Add Alarm</span>
                    </button>
                  </div>

                  {sortedAlarms.length === 0 ? (
                    <div
                      className={`flex-1 rounded-[15px] flex flex-col items-center justify-center gap-2 px-5 text-center ${
                        isLiquid ? 'liquid-frosted-surface' : 'bg-[#141418]'
                      }`}
                    >
                      <span className="w-9 h-9 rounded-[11px] bg-[#FF9F0A]/16 text-[#FF9F0A] flex items-center justify-center">
                        <AlarmClockIcon size={19} />
                      </span>
                      <div className="space-y-0.5">
                        <p className="text-[12.5px] font-semibold text-white">No alarms set</p>
                        <p className="text-[11px] text-[#A8A8B3]">
                          Create a one-time or recurring alarm with custom snooze.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={openNewAlarmEditor}
                        className="mt-0.5 h-[28px] px-3.5 rounded-[9px] bg-white/12 hover:bg-white/20 text-white text-[11.5px] font-semibold transition-colors"
                      >
                        Create Alarm
                      </button>
                    </div>
                  ) : (
                    <div className="flex-1 min-h-0 overflow-y-auto mw-scroll space-y-1.5 pr-1">
                      {sortedAlarms.map((alarm) => {
                        const isSnoozed =
                          alarm.enabled &&
                          typeof alarm.snoozedUntilMs === 'number' &&
                          alarm.snoozedUntilMs > Date.now();
                        const snoozeLabel = isSnoozed
                          ? formatClock(new Date(alarm.snoozedUntilMs!))
                          : null;

                        return (
                          <div
                            key={alarm.id}
                            className={`rounded-[13px] px-3.5 py-2 flex items-center justify-between gap-3 transition-colors ${
                              isLiquid
                                ? 'liquid-frosted-surface'
                                : 'bg-[#141418] hover:bg-[#1B1B22]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => openEditAlarmEditor(alarm)}
                              aria-label={`Edit alarm ${alarm.label || 'Alarm'} at ${formatAlarmTime(alarm.hour, alarm.minute)}`}
                              className="flex-1 min-w-0 flex items-center gap-3 text-left rounded-[8px]"
                            >
                              <span
                                className={`text-[22px] leading-none font-semibold tabular-nums tracking-[-0.02em] shrink-0 transition-opacity ${
                                  alarm.enabled ? 'text-white' : 'text-white/45'
                                }`}
                              >
                                {formatAlarmTime(alarm.hour, alarm.minute)}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`text-[12.5px] font-semibold truncate ${
                                    alarm.enabled ? 'text-white' : 'text-white/55'
                                  }`}
                                >
                                  {alarm.label || 'Alarm'}
                                </p>
                                <p className="text-[11px] text-[#A8A8B3] truncate mt-0.5">
                                  <span>{formatAlarmSchedule(alarm.days)}</span>
                                  <span>{` · Snooze ${alarm.snoozeMinutes}m`}</span>
                                  {snoozeLabel && (
                                    <span className="text-[#FF9F0A] font-medium">
                                      {` · Snoozed ${snoozeLabel}`}
                                    </span>
                                  )}
                                </p>
                              </div>
                            </button>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => deleteAlarm(alarm.id)}
                                aria-label={`Delete alarm ${alarm.label || 'Alarm'}`}
                                title="Delete alarm"
                                className="w-7 h-7 rounded-[8px] text-[#A8A8B3] hover:text-[#FF453A] hover:bg-[#FF453A]/16 flex items-center justify-center transition-colors"
                              >
                                <TrashIcon size={14} />
                              </button>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={alarm.enabled}
                                aria-label={`Toggle alarm ${alarm.label || 'Alarm'}`}
                                onClick={() => toggleAlarm(alarm.id)}
                                className={`w-[38px] h-[22px] rounded-full p-0.5 transition-colors flex items-center ${
                                  alarm.enabled
                                    ? 'bg-[#30D158] justify-end'
                                    : 'bg-white/20 justify-start'
                                }`}
                              >
                                <span className="w-[18px] h-[18px] rounded-full bg-white shadow-sm block" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </motion.div>
              ) : (
                <motion.form
                  key="alarm-editor"
                  onSubmit={handleSaveAlarm}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.14 }}
                  className="w-full h-full flex items-center gap-4 min-w-0"
                >
                  {/* Left: HH:MM Spinwheeler */}
                  <div className="w-[164px] shrink-0 flex flex-col items-center justify-center gap-1.5">
                    <div className="relative w-full flex items-center justify-center gap-1 px-2.5">
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-[38px] rounded-full ${
                          isLiquid ? 'liquid-frosted-surface' : 'bg-[#1A1A22]'
                        }`}
                      />
                      <WheelColumn
                        ariaLabel="Alarm hour"
                        accentClass="text-[#FF9F0A]"
                        max={23}
                        value={draftHour}
                        onChange={setDraftHour}
                      />
                      <span
                        aria-hidden="true"
                        className="relative z-10 text-[22px] font-semibold text-[#FF9F0A] leading-none pb-0.5 select-none"
                      >
                        :
                      </span>
                      <WheelColumn
                        ariaLabel="Alarm minute"
                        accentClass="text-[#FF9F0A]"
                        max={59}
                        value={draftMinute}
                        onChange={setDraftMinute}
                      />
                    </div>
                    <span className="text-[10.5px] font-medium text-[var(--mw-island-fg-muted)]">
                      24-hour time
                    </span>
                  </div>

                  {/* Right: Name, Repeat Days / One time, Snooze 5/10/30, Save/Cancel */}
                  <div className="flex-1 min-w-0 h-full flex flex-col justify-between py-0.5 gap-2">
                    <div>
                      <label htmlFor="mw-alarm-name" className="sr-only">
                        Alarm name
                      </label>
                      <input
                        id="mw-alarm-name"
                        type="text"
                        maxLength={36}
                        value={draftLabel}
                        onChange={(e) => setDraftLabel(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation();
                            setAlarmView('list');
                            setEditingAlarmId(null);
                          }
                        }}
                        placeholder="Alarm name (e.g. Wake up)"
                        className={`h-[32px] w-full rounded-[9px] px-3 text-[12px] text-white placeholder:text-[#9A9AA8] border border-white/10 focus:border-[#FF9F0A] transition-colors ${
                          isLiquid ? 'liquid-frosted-surface' : 'bg-[#141418]'
                        }`}
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-medium text-[var(--mw-island-fg-muted)]">
                          Repeat
                        </span>
                        <button
                          type="button"
                          aria-pressed={draftDays.length === 0}
                          onClick={() => setDraftDays([])}
                          className={`px-2 py-0.5 rounded-[6px] text-[10.5px] font-semibold transition-colors ${
                            draftDays.length === 0
                              ? 'bg-[#FF9F0A] text-black'
                              : isLiquid
                                ? 'liquid-frosted-btn text-[#E2E4EC]'
                                : 'bg-[#1A1A22] text-[#B4B4BF] hover:text-white'
                          }`}
                        >
                          One time
                        </button>
                      </div>
                      <div className="grid grid-cols-7 gap-1">
                        {ALARM_WEEKDAYS.map((d) => {
                          const selected = draftDays.includes(d.day);
                          return (
                            <button
                              key={d.day}
                              type="button"
                              aria-label={d.label}
                              aria-pressed={selected}
                              onClick={() => toggleDraftDay(d.day)}
                              className={`h-[26px] rounded-[7px] text-[10.5px] font-semibold transition-colors ${
                                selected
                                  ? 'bg-[#FF9F0A] text-black'
                                  : isLiquid
                                    ? 'liquid-frosted-btn text-[#E2E4EC]'
                                    : 'bg-[#16161C] text-[#B4B4BF] hover:text-white hover:bg-[#23232D]'
                              }`}
                            >
                              {d.short}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--mw-island-fg-muted)]">
                        Snooze
                      </span>
                      <div
                        role="group"
                        aria-label="Snooze duration"
                        className={`inline-flex items-center gap-1 p-0.5 rounded-[9px] ${
                          isLiquid ? 'liquid-frosted-surface' : 'bg-[#141418]'
                        }`}
                      >
                        {ALARM_SNOOZE_OPTIONS.map((mins) => {
                          const selected = draftSnooze === mins;
                          return (
                            <button
                              key={mins}
                              type="button"
                              aria-pressed={selected}
                              onClick={() => setDraftSnooze(mins)}
                              className={`h-[24px] px-2.5 rounded-[7px] text-[11px] font-semibold transition-colors ${
                                selected
                                  ? 'bg-white text-black'
                                  : 'text-[#B4B4BF] hover:text-white'
                              }`}
                            >
                              {mins} min
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAlarmView('list');
                          setEditingAlarmId(null);
                        }}
                        className={`h-[30px] px-3.5 rounded-[9px] text-[11.5px] font-semibold transition-colors ${
                          isLiquid
                            ? 'liquid-frosted-btn text-white'
                            : 'bg-[#1C1C24] hover:bg-[#272732] text-white'
                        }`}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="h-[30px] px-4 rounded-[9px] bg-[#FF9F0A] hover:bg-[#FFB340] active:scale-95 text-black text-[11.5px] font-semibold transition-all"
                      >
                        {editingAlarmId ? 'Update Alarm' : 'Save Alarm'}
                      </button>
                    </div>
                  </div>
                </motion.form>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  );
};
