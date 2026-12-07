import React from 'react';
import { motion } from 'framer-motion';
import type { RingingAlarmState } from '../../types';
import { formatAlarmTime } from '../../lib/alarms';
import { AlarmClockIcon } from '../Icons';

interface AlarmPopupPillProps {
  alarm: RingingAlarmState;
  isLiquid: boolean;
  onSnooze: () => void;
  onDismiss: () => void;
}

export const AlarmPopupPill: React.FC<AlarmPopupPillProps> = ({
  alarm,
  isLiquid,
  onSnooze,
  onDismiss,
}) => {
  const formattedTime = formatAlarmTime(alarm.hour, alarm.minute);
  const displayName = alarm.isSnoozedRing
    ? `${alarm.label} · Snoozed`
    : alarm.label;

  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      aria-label={`Alarm ringing: ${alarm.label} at ${formattedTime}`}
      className="w-full h-full px-3.5 flex items-center gap-3 select-none text-[var(--mw-island-fg)]"
    >
      {/* Left: Alarm Icon */}
      <motion.span
        aria-hidden="true"
        initial={{ rotate: 0 }}
        animate={{ rotate: [0, -14, 14, -10, 10, -5, 5, 0] }}
        transition={{ duration: 0.9, ease: 'easeInOut' }}
        className={`w-10 h-10 rounded-[11px] text-[#FF9F0A] flex items-center justify-center shrink-0 ${
          isLiquid ? 'liquid-frosted-surface' : 'bg-[#FF9F0A]/20'
        }`}
      >
        <AlarmClockIcon size={22} />
      </motion.span>

      {/* Center: Alarm Name (top) & Larger Time (bottom) */}
      <div className="min-w-0 flex-1 flex flex-col justify-center leading-none">
        <p className="text-[11.5px] font-semibold text-[var(--mw-island-fg-muted)] truncate">
          {displayName}
        </p>
        <p className="text-[24px] leading-none font-bold tabular-nums tracking-[-0.025em] text-[var(--mw-island-fg)] mt-1">
          {formattedTime}
        </p>
      </div>

      {/* Far Right: Horizontal Snooze & Dismiss Buttons */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onSnooze}
          title={`Snooze ${alarm.snoozeMinutes} min`}
          aria-label={`Snooze alarm for ${alarm.snoozeMinutes} minutes`}
          className="h-[34px] px-3 rounded-[10px] bg-[#FF9F0A] hover:bg-[#FFB340] active:scale-95 text-black text-[12px] font-semibold transition-all whitespace-nowrap"
        >
          Snooze
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss alarm"
          className={`h-[34px] px-3 rounded-[10px] text-[12px] font-semibold active:scale-95 transition-all whitespace-nowrap ${
            isLiquid
              ? 'liquid-frosted-btn text-white'
              : 'bg-[#26262E] hover:bg-[#343440] text-white'
          }`}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
};
