import React from 'react';
import { motion } from 'framer-motion';
import { useApp } from '../../context/AppContext';
import { formatClock, formatMMSS } from '../../lib/priority';
import { rgbCss, type RgbColor } from '../../lib/colorExtract';
import { ScreenRecordIcon, TimeIcon } from '../Icons';

const AudioWave: React.FC<{ color: RgbColor }> = ({ color }) => {
  const heights = [
    [5, 14, 7, 13, 5],
    [12, 6, 15, 8, 12],
    [8, 15, 6, 14, 8],
    [14, 7, 12, 5, 14],
  ];

  const barBg = rgbCss(color);
  const barGlow = `0 0 7px ${rgbCss(color, 0.85)}`;

  return (
    <div className="flex items-center gap-[2.5px] h-4" aria-hidden="true">
      {heights.map((seq, idx) => (
        <motion.span
          key={idx}
          className="w-[2.5px] rounded-full transition-colors duration-300"
          style={{
            backgroundColor: barBg,
            boxShadow: barGlow,
          }}
          animate={{ height: seq }}
          transition={{
            duration: 0.9 + idx * 0.14,
            repeat: Infinity,
            ease: 'easeInOut',
          }}
        />
      ))}
    </div>
  );
};

interface CollapsedPillProps {
  onExpand: () => void;
}

export const CollapsedPill: React.FC<CollapsedPillProps> = ({ onExpand }) => {
  const { now, collapsedActivity, mediaAccentColor } = useApp();
  const clockText = formatClock(now);

  if (collapsedActivity.kind === 'recording') {
    return (
      <button
        type="button"
        onClick={onExpand}
        aria-label={`Open Dynamic Island. Screen recording ${formatMMSS(
          collapsedActivity.elapsedSec
        )}`}
        className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 h-[38px] min-w-[228px] rounded-full bg-transparent text-[var(--mw-island-fg)] select-none transition-transform active:scale-[0.98]"
      >
        <span className="flex items-center justify-start text-[var(--mw-island-red)]">
          <ScreenRecordIcon size={17} />
        </span>
        <span className="text-[13px] font-semibold tabular-nums text-[var(--mw-island-fg)] text-center">
          {clockText}
        </span>
        <span className="text-[12.5px] font-semibold tabular-nums text-[var(--mw-island-red)] text-right">
          {formatMMSS(collapsedActivity.elapsedSec)}
        </span>
      </button>
    );
  }

  if (collapsedActivity.kind === 'pomodoro') {
    return (
      <button
        type="button"
        onClick={onExpand}
        aria-label={`Open Dynamic Island. ${collapsedActivity.phase}, ${formatMMSS(
          collapsedActivity.remainingSec
        )} remaining`}
        className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 h-[38px] min-w-[228px] rounded-full bg-transparent text-[var(--mw-island-fg)] select-none transition-transform active:scale-[0.98]"
      >
        <span className="flex items-center justify-start text-[var(--mw-island-green)]">
          <TimeIcon size={16} />
        </span>
        <span className="text-[13px] font-semibold tabular-nums text-[var(--mw-island-fg)] text-center">
          {clockText}
        </span>
        <span className="text-[12.5px] font-semibold tabular-nums text-[var(--mw-island-green)] text-right">
          {formatMMSS(collapsedActivity.remainingSec)}
        </span>
      </button>
    );
  }

  if (collapsedActivity.kind === 'music') {
    return (
      <button
        type="button"
        onClick={onExpand}
        aria-label={`Open Dynamic Island. Playing ${collapsedActivity.title} by ${collapsedActivity.artist}`}
        className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-3.5 h-[38px] min-w-[228px] rounded-full bg-transparent text-[var(--mw-island-fg)] select-none transition-transform active:scale-[0.98]"
      >
        <div className="flex items-center justify-start">
          {collapsedActivity.coverUrl ? (
            <img
              src={collapsedActivity.coverUrl}
              alt=""
              width={22}
              height={22}
              className="w-[22px] h-[22px] rounded-[6px] object-cover ring-1 ring-white/15"
            />
          ) : (
            <span className="w-[22px] h-[22px] rounded-[6px] bg-white/15 block" aria-hidden="true" />
          )}
        </div>
        <span className="text-[13px] font-semibold tabular-nums text-[var(--mw-island-fg)] text-center">
          {clockText}
        </span>
        <div className="flex items-center justify-end">
          <AudioWave color={mediaAccentColor} />
        </div>
      </button>
    );
  }

  if (collapsedActivity.kind === 'timer') {
    return (
      <button
        type="button"
        onClick={onExpand}
        aria-label={`Open Dynamic Island. Timer ${formatMMSS(
          collapsedActivity.remainingSec
        )} remaining`}
        className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 h-[38px] min-w-[228px] rounded-full bg-transparent text-[var(--mw-island-fg)] select-none transition-transform active:scale-[0.98]"
      >
        <span className="flex items-center justify-start text-[var(--mw-island-yellow)]">
          <TimeIcon size={16} />
        </span>
        <span className="text-[13px] font-semibold tabular-nums text-[var(--mw-island-fg)] text-center">
          {clockText}
        </span>
        <span className="text-[12.5px] font-semibold tabular-nums text-[var(--mw-island-yellow)] text-right">
          {formatMMSS(collapsedActivity.remainingSec)}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onExpand}
      aria-label={`Open Dynamic Island. Current time ${clockText}`}
      className="flex items-center justify-center px-5 h-[36px] min-w-[116px] rounded-full bg-transparent text-[var(--mw-island-fg)] select-none transition-transform active:scale-[0.98]"
    >
      <span className="text-[13px] font-semibold tabular-nums tracking-tight text-[var(--mw-island-fg)]">
        {clockText}
      </span>
    </button>
  );
};
