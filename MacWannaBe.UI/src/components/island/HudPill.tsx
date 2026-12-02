import React from 'react';
import { motion } from 'framer-motion';
import type { HudPayload } from '../../types';
import { BellIcon, EyedropperIcon, LockIcon, ScreenRecordIcon, SunIcon, VolumeIcon } from '../Icons';

interface HudPillProps {
  hud: HudPayload;
  onNotificationClick?: () => void;
}

export const HudPill: React.FC<HudPillProps> = ({ hud, onNotificationClick }) => {
  const showBar = hud.kind === 'volume' || hud.kind === 'brightness';
  const pct = Math.max(0, Math.min(100, hud.value ?? 0));

  if (hud.kind === 'notification') {
    return (
      <button
        type="button"
        onClick={onNotificationClick}
        aria-label={`Open notification: ${hud.label}`}
        className="flex items-center gap-2.5 px-3.5 h-[44px] w-full rounded-full bg-transparent text-left text-[var(--mw-island-fg)] select-none"
      >
        {hud.iconUrl ? (
          <img
            src={hud.iconUrl}
            alt=""
            width={24}
            height={24}
            className="w-6 h-6 rounded-[7px] object-cover shrink-0 bg-[#1F1F26]"
          />
        ) : (
          <span className="w-6 h-6 rounded-[7px] bg-[#1F1F26] text-[var(--mw-island-fg)] flex items-center justify-center shrink-0">
            <BellIcon size={13} />
          </span>
        )}
        <div className="min-w-0 flex-1 leading-tight">
          <p className="text-[12px] font-semibold text-[var(--mw-island-fg)] truncate">
            {hud.label}
          </p>
          {hud.sublabel && (
            <p className="text-[11px] text-[var(--mw-island-fg-muted)] truncate mt-0.5">
              {hud.sublabel}
            </p>
          )}
        </div>
      </button>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center gap-3 px-4 h-[42px] min-w-[258px] rounded-full bg-transparent text-[var(--mw-island-fg)] select-none"
    >
      <span className="text-[var(--mw-island-fg)] shrink-0">
        {hud.kind === 'volume' && <VolumeIcon size={17} level={pct} />}
        {hud.kind === 'brightness' && <SunIcon size={17} />}
        {hud.kind === 'color' && <EyedropperIcon size={17} />}
        {hud.kind === 'lock' && <LockIcon size={16} />}
        {hud.kind === 'info' && <ScreenRecordIcon size={17} className="text-[var(--mw-island-green)]" />}
      </span>

      {showBar ? (
        <>
          <span className="text-[12px] font-medium text-[var(--mw-island-fg-muted)] w-[62px] shrink-0">
            {hud.label}
          </span>
          <div className="flex-1 h-[6px] rounded-full bg-[var(--mw-island-track)] overflow-hidden">
            <motion.div
              className="h-full rounded-full bg-[var(--mw-island-fg)]"
              initial={false}
              animate={{ width: `${pct}%` }}
              transition={{ type: 'spring', stiffness: 460, damping: 36 }}
            />
          </div>
          <span className="text-[12px] font-semibold tabular-nums text-[var(--mw-island-fg)] w-[34px] text-right">
            {pct}%
          </span>
        </>
      ) : (
        <div className="flex items-center gap-2.5 pr-1">
          {hud.colorHex && (
            <span
              className="w-4 h-4 rounded-full border border-white/30 shrink-0"
              style={{ backgroundColor: hud.colorHex }}
              aria-hidden="true"
            />
          )}
          <span className="text-[12.5px] font-medium text-[var(--mw-island-fg)] whitespace-nowrap">
            {hud.label}
          </span>
        </div>
      )}
    </div>
  );
};
