import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../../../context/AppContext';
import { formatMMSS } from '../../../lib/priority';
import { rgbCss } from '../../../lib/colorExtract';
import type { LyricsState, MediaTrack, NotificationItem } from '../../../types';
import {
  BellIcon,
  BellOffIcon,
  CloseIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  QuoteIcon,
  RefreshIcon,
} from '../../Icons';

interface MarqueeTextProps {
  text: string;
  className?: string;
}

function computeLivePosition(media: MediaTrack | null): number {
  if (!media) return 0;
  const base = Math.max(0, media.positionSec);
  if (!media.isPlaying) {
    return media.durationSec > 0 ? Math.min(media.durationSec, base) : base;
  }
  const rate = media.playbackRate && media.playbackRate > 0 ? media.playbackRate : 1;
  const elapsedSec = media.positionTimestampMs
    ? Math.max(0, (Date.now() - media.positionTimestampMs) / 1000)
    : 0;
  const live = base + elapsedSec * rate;
  return media.durationSec > 0 ? Math.min(media.durationSec, live) : live;
}

function findSyncedLineIndex(lyrics: LyricsState, posSec: number, durationSec: number): number {
  const synced = lyrics.syncedLines;
  if (synced && synced.length > 0) {
    // 0.18s perceptual look-ahead matches Apple Music / Spotify vocal onset timing
    const target = posSec + 0.18;
    let lo = 0;
    let hi = synced.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (synced[mid].timeSec <= target) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  if (lyrics.lines.length > 0 && durationSec > 0) {
    const ratio = Math.max(0, Math.min(0.9999, posSec / durationSec));
    return Math.floor(ratio * lyrics.lines.length);
  }
  return 0;
}

function formatRelativeTime(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return 'Now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return `${Math.floor(diffHr / 24)}d`;
}

/**
 * Automatically scrolls overflowing text smoothly like an iOS Dynamic Island marquee.
 * Stays perfectly still when text fits inside its container.
 */
const MarqueeText: React.FC<MarqueeTextProps> = ({ text, className = '' }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  const checkOverflow = useCallback(() => {
    const container = containerRef.current;
    const textEl = measureRef.current;
    if (!container || !textEl) return;
    const diff = Math.ceil(textEl.scrollWidth - container.clientWidth);
    setOverflowPx(diff > 4 ? diff : 0);
  }, []);

  useLayoutEffect(() => {
    checkOverflow();
  }, [text, checkOverflow]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(checkOverflow);
    ro.observe(container);
    return () => ro.disconnect();
  }, [checkOverflow]);

  const isOverflowing = overflowPx > 0;
  const travelDistance = overflowPx + 28;
  const durationSec = Math.max(5.5, travelDistance / 28);

  return (
    <div
      ref={containerRef}
      className="relative w-full overflow-hidden whitespace-nowrap"
      style={
        isOverflowing
          ? {
              maskImage:
                'linear-gradient(to right, transparent 0%, black 7%, black 90%, transparent 100%)',
              WebkitMaskImage:
                'linear-gradient(to right, transparent 0%, black 7%, black 90%, transparent 100%)',
            }
          : undefined
      }
    >
      <span
        ref={measureRef}
        aria-hidden="true"
        className={`invisible absolute top-0 left-0 whitespace-nowrap pointer-events-none ${className}`}
      >
        {text}
      </span>

      {isOverflowing ? (
        <motion.div
          key={text}
          initial={false}
          animate={{ x: [0, 0, -travelDistance, -travelDistance, 0] }}
          transition={{
            duration: durationSec + 3.2,
            times: [0, 0.22, 0.72, 0.88, 1],
            repeat: Infinity,
            ease: 'easeInOut',
          }}
          className={`inline-block whitespace-nowrap ${className}`}
        >
          {text}
        </motion.div>
      ) : (
        <span className={`inline-block whitespace-nowrap ${className}`}>{text}</span>
      )}
    </div>
  );
};

interface NotificationCardProps {
  item: NotificationItem;
  compact: boolean;
  isLiquid: boolean;
  nowMs: number;
  onOpen: (appId: string) => void;
  onDismiss: (id: string) => void;
}

const NotificationCard: React.FC<NotificationCardProps> = ({
  item,
  compact,
  isLiquid,
  nowMs,
  onOpen,
  onDismiss,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const initial = (item.appName || item.title || 'W').trim().charAt(0).toUpperCase();
  const cardSurface = isLiquid ? 'liquid-frosted-btn' : 'bg-[#141418] hover:bg-[#1F1F26]';
  const iconSize = compact ? 28 : 32;

  return (
    <div
      role="listitem"
      className={`group flex items-start gap-2.5 rounded-[13px] transition-colors ${
        compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
      } ${cardSurface}`}
    >
      <button
        type="button"
        onClick={() => onOpen(item.appId)}
        aria-label={`Open ${item.appName}: ${item.title}`}
        className="flex-1 min-w-0 flex items-start gap-2.5 text-left"
      >
        {item.iconUrl && !imgFailed ? (
          <img
            src={item.iconUrl}
            alt=""
            width={iconSize}
            height={iconSize}
            onError={() => setImgFailed(true)}
            style={{ width: iconSize, height: iconSize }}
            className="rounded-[8px] object-cover shrink-0 bg-[#1F1F26] mt-0.5"
          />
        ) : (
          <span
            aria-hidden="true"
            style={{ width: iconSize, height: iconSize }}
            className="rounded-[8px] bg-[#22222C] text-white text-[12px] font-semibold flex items-center justify-center shrink-0 mt-0.5"
          >
            {initial}
          </span>
        )}

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-medium text-[#A8A8B3] truncate">
              {item.appName}
            </span>
            <span className="text-[10px] text-[#8E8E9B] tabular-nums shrink-0">
              {formatRelativeTime(item.timestampMs, nowMs)}
            </span>
          </div>
          <p className="text-[12.5px] font-semibold text-white truncate leading-snug mt-0.5">
            {item.title}
          </p>
          {item.body && (
            <p className="text-[11.5px] text-[#D2D2DC] truncate leading-snug mt-0.5">
              {item.body}
            </p>
          )}
        </div>
      </button>

      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label={`Dismiss ${item.title}`}
        title="Dismiss"
        className="w-6 h-6 rounded-[7px] flex items-center justify-center text-[#A8A8B3] hover:text-white hover:bg-white/10 opacity-75 group-hover:opacity-100 transition-all shrink-0 mt-0.5"
      >
        <CloseIcon size={12} />
      </button>
    </div>
  );
};

interface NotificationsFeedProps {
  compact: boolean;
}

const NotificationsFeed: React.FC<NotificationsFeedProps> = ({ compact }) => {
  const {
    isNative,
    now,
    settings,
    updateSettings,
    notifications,
    windowsToastsSuppressed,
    dismissNotification,
    clearAllNotifications,
    openNotificationApp,
    refreshNotifications,
  } = useApp();

  const isLiquid = settings.islandTheme === 'liquid';
  const enabled = settings.islandNotificationsEnabled;
  const mutedActive =
    enabled &&
    settings.islandSuppressWindowsToasts &&
    (isNative ? windowsToastsSuppressed : true);

  if (!enabled) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-5">
        <BellOffIcon size={22} className="text-[var(--mw-island-fg-muted)]" />
        <p className="text-[13.5px] font-semibold text-[var(--mw-island-fg)] mt-2">
          Notifications are off
        </p>
        <p className="text-[11.5px] text-[var(--mw-island-fg-muted)] mt-1 max-w-[280px]">
          Mirror Windows notifications here and hide bottom-right system popups.
        </p>
        <button
          type="button"
          onClick={() => updateSettings({ islandNotificationsEnabled: true })}
          className="mt-3 px-3.5 py-1.5 rounded-[10px] bg-[#0066D6] hover:bg-[#0052AD] text-white text-[12px] font-semibold transition-colors"
        >
          Enable Notifications
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="Windows Notifications"
      className="h-full flex flex-col min-h-0"
    >
      <div className="flex items-center justify-between gap-2 px-0.5 pb-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <BellIcon size={14} className="text-[var(--mw-island-fg)] shrink-0" />
          <h2 className="text-[12.5px] font-semibold text-[var(--mw-island-fg)] truncate">
            Notifications
          </h2>
          {notifications.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-[6px] bg-[var(--mw-island-chip-bg)] text-[10.5px] font-semibold tabular-nums text-[var(--mw-island-fg)]">
              {notifications.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!compact && mutedActive && (
            <span className="text-[10.5px] font-medium text-[var(--mw-island-fg-muted)] mr-1">
              Windows popups muted
            </span>
          )}
          <button
            type="button"
            onClick={refreshNotifications}
            aria-label="Refresh notifications"
            title="Refresh notifications"
            className="w-6 h-6 rounded-[7px] flex items-center justify-center text-[var(--mw-island-fg-muted)] hover:text-[var(--mw-island-fg)] hover:bg-[var(--mw-island-chip-bg)] transition-colors"
          >
            <RefreshIcon size={12} />
          </button>
          {notifications.length > 0 && (
            <button
              type="button"
              onClick={clearAllNotifications}
              className="px-2 py-0.5 rounded-[7px] text-[11px] font-medium text-[var(--mw-island-fg-muted)] hover:text-[var(--mw-island-fg)] hover:bg-[var(--mw-island-chip-bg)] transition-colors"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {notifications.length === 0 ? (
        <div
          className={`flex-1 flex flex-col items-center justify-center text-center px-5 rounded-[14px] ${
            isLiquid ? 'liquid-frosted-surface' : 'bg-[#141418]/70'
          }`}
        >
          <BellIcon size={20} className="text-[var(--mw-island-fg-muted)] opacity-80" />
          <p className="text-[13px] font-semibold text-[var(--mw-island-fg)] mt-2">
            All caught up
          </p>
          <p className="text-[11.5px] text-[var(--mw-island-fg-muted)] mt-1 max-w-[270px]">
            New Windows notifications will appear here automatically.
          </p>
        </div>
      ) : (
        <div
          role="list"
          className={`flex-1 overflow-y-auto mw-no-scrollbar pr-0.5 ${
            compact ? 'space-y-1.5' : 'grid grid-cols-2 gap-2 content-start'
          }`}
        >
          {notifications.map((item) => (
            <NotificationCard
              key={item.id}
              item={item}
              compact={compact}
              isLiquid={isLiquid}
              nowMs={now.getTime()}
              onOpen={openNotificationApp}
              onDismiss={dismissNotification}
            />
          ))}
        </div>
      )}
    </section>
  );
};

export const HomePanel: React.FC = () => {
  const {
    settings,
    media,
    mediaAccentColor,
    lyrics,
    togglePlayPause,
    nextTrack,
    prevTrack,
    refetchLyrics,
    syncLyricsToPlayback,
  } = useApp();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const wheelLockRef = useRef<number>(0);
  const manualOverrideUntilRef = useRef<number>(0);
  const syncToastTimerRef = useRef<number | null>(null);
  const hasInitializedOffsetRef = useRef<boolean>(false);

  const [showLyrics, setShowLyrics] = useState<boolean>(false);
  const [livePosSec, setLivePosSec] = useState<number>(() => computeLivePosition(media));
  const [manualLineIdx, setManualLineIdx] = useState<number | null>(null);
  const [justSynced, setJustSynced] = useState(false);
  const [lyricMotion, setLyricMotion] = useState<{ y: number; instant: boolean }>({
    y: 0,
    instant: true,
  });

  const isLiquid = settings.islandTheme === 'liquid';

  // Immediately reflect fresh SMTC position updates from host without restarting at 0
  useEffect(() => {
    setLivePosSec(computeLivePosition(media));
  }, [media]);

  // Smooth 120ms live playback clock interpolation while song is playing
  useEffect(() => {
    if (!media?.isPlaying) return;
    const id = window.setInterval(() => {
      const nowPos = computeLivePosition(media);
      setLivePosSec(nowPos);
      if (manualOverrideUntilRef.current > 0 && performance.now() > manualOverrideUntilRef.current) {
        manualOverrideUntilRef.current = 0;
        setManualLineIdx(null);
      }
    }, 120);
    return () => window.clearInterval(id);
  }, [media]);

  // Reset manual scroll override & allow clean instant snap strictly when track changes or lyrics view toggles on
  const trackKey = media ? `${media.artist}::${media.title}` : '';
  useEffect(() => {
    manualOverrideUntilRef.current = 0;
    setManualLineIdx(null);
    hasInitializedOffsetRef.current = false;
  }, [trackKey, showLyrics]);

  useEffect(
    () => () => {
      if (syncToastTimerRef.current !== null) {
        window.clearTimeout(syncToastTimerRef.current);
      }
    },
    []
  );

  const syncedLineIdx = findSyncedLineIndex(lyrics, livePosSec, media?.durationSec ?? 0);
  const activeLineIdx =
    manualLineIdx !== null && performance.now() < manualOverrideUntilRef.current
      ? Math.max(0, Math.min(lyrics.lines.length - 1, manualLineIdx))
      : syncedLineIdx;

  const recalcLyricOffset = useCallback(
    (forceInstant = false) => {
      const viewport = viewportRef.current;
      const activeEl = lineRefs.current[activeLineIdx];
      if (!viewport || !activeEl) return;
      const viewportH = viewport.clientHeight > 40 ? viewport.clientHeight : 224;
      const centerOfViewport = viewportH / 2;
      const centerOfLine = activeEl.offsetTop + activeEl.offsetHeight / 2;
      const targetY = centerOfViewport - centerOfLine;
      const shouldSnap = forceInstant || !hasInitializedOffsetRef.current;
      hasInitializedOffsetRef.current = true;
      setLyricMotion((prev) =>
        Math.abs(prev.y - targetY) < 0.5 && prev.instant === shouldSnap
          ? prev
          : { y: targetY, instant: shouldSnap }
      );
    },
    [activeLineIdx]
  );

  // Compute exact lyric position synchronously BEFORE paint so toggling lyrics has ZERO delayed bounce
  useLayoutEffect(() => {
    if (!showLyrics) return;
    recalcLyricOffset(false);
  }, [showLyrics, recalcLyricOffset, lyrics.lines, lyrics.status]);

  useEffect(() => {
    if (!showLyrics) return;
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => recalcLyricOffset(true));
    ro.observe(viewport);
    return () => ro.disconnect();
  }, [showLyrics, recalcLyricOffset]);

  const handleLyricsWheel = (e: React.WheelEvent) => {
    if (lyrics.status !== 'ready' || lyrics.lines.length === 0) return;
    e.preventDefault();
    const nowMs = performance.now();
    if (nowMs - wheelLockRef.current < 120) return;
    wheelLockRef.current = nowMs;
    const step = e.deltaY > 0 ? 1 : -1;
    manualOverrideUntilRef.current = nowMs + 4500;
    setManualLineIdx((prev) => {
      const base = prev ?? syncedLineIdx;
      return Math.max(0, Math.min(lyrics.lines.length - 1, base + step));
    });
  };

  const handleSyncClick = () => {
    manualOverrideUntilRef.current = 0;
    setManualLineIdx(null);
    syncLyricsToPlayback();
    setLivePosSec(computeLivePosition(media));
    setJustSynced(true);
    if (syncToastTimerRef.current !== null) {
      window.clearTimeout(syncToastTimerRef.current);
    }
    syncToastTimerRef.current = window.setTimeout(() => {
      setJustSynced(false);
      syncToastTimerRef.current = null;
    }, 1100);
  };

  // When no music is playing, dedicate the entire Home panel to Windows Notifications
  if (!media) {
    return (
      <div className="h-full px-1">
        <NotificationsFeed compact={false} />
      </div>
    );
  }

  const progressPct =
    media.durationSec > 0
      ? Math.min(100, Math.max(0, (livePosSec / media.durationSec) * 100))
      : 0;

  return (
    <div className="h-full grid grid-cols-12 gap-5 px-1">
      {/* Left: Album Cover + Track Identity + top-right Lyrics (") toggle + Progress + Controls */}
      <section
        aria-label="Now Playing"
        className="col-span-6 relative flex flex-col justify-between py-1"
      >
        {/* Top-right quote toggle (") switching right section between Notifications and Lyrics */}
        <button
          type="button"
          onClick={() => setShowLyrics((v) => !v)}
          aria-pressed={showLyrics}
          aria-label={showLyrics ? 'Hide lyrics and show notifications' : 'Show song lyrics'}
          title={showLyrics ? 'Show Notifications' : 'Show Lyrics'}
          className={`absolute top-0.5 right-0 z-20 w-7 h-7 rounded-[9px] flex items-center justify-center transition-colors ${
            showLyrics
              ? isLiquid
                ? 'liquid-frosted-surface text-white'
                : 'bg-[var(--mw-island-active-bg)] text-[var(--mw-island-active-fg)]'
              : 'bg-[var(--mw-island-chip-bg)] text-[var(--mw-island-fg-muted)] hover:text-[var(--mw-island-fg)] hover:bg-[var(--mw-island-chip-hover)]'
          }`}
        >
          <QuoteIcon size={14} />
        </button>

        <div className="flex items-center gap-3.5 min-w-0">
          {media.coverUrl ? (
            <img
              src={media.coverUrl}
              alt={`${media.title} album cover`}
              width={100}
              height={100}
              style={{
                boxShadow: `0 10px 26px ${rgbCss(mediaAccentColor, 0.52)}, 0 0 14px ${rgbCss(
                  mediaAccentColor,
                  0.36
                )}`,
              }}
              className="w-[100px] h-[100px] rounded-[16px] object-cover shrink-0 ring-1 ring-white/15 transition-shadow duration-300"
            />
          ) : (
            <div
              className="w-[100px] h-[100px] rounded-[16px] bg-[#1F1F26] shrink-0"
              aria-hidden="true"
            />
          )}

          <div className="flex-1 min-w-0 pr-8 flex flex-col justify-center gap-1.5">
            <MarqueeText
              text={media.title}
              className="text-[15.5px] font-semibold text-[var(--mw-island-fg)] tracking-tight"
            />
            <MarqueeText
              text={media.artist}
              className="text-[13px] font-medium text-[var(--mw-island-fg)] opacity-85"
            />
          </div>
        </div>

        {/* Glowing progress bar strictly scoped to filled width */}
        <div className="w-full px-0.5">
          <div className="relative h-[5px] w-full rounded-full bg-[var(--mw-island-track)]">
            <div
              className="relative h-full rounded-full transition-[width,background-color] duration-150 ease-linear"
              style={{
                width: `${progressPct}%`,
                backgroundColor: rgbCss(mediaAccentColor),
                boxShadow:
                  progressPct > 0
                    ? `0 0 8px ${rgbCss(mediaAccentColor, 0.95)}, 0 0 18px ${rgbCss(
                        mediaAccentColor,
                        0.6
                      )}`
                    : 'none',
              }}
            />
          </div>
          <div className="flex items-center justify-between mt-1.5 text-[11px] text-[var(--mw-island-fg-muted)] tabular-nums">
            <span>{formatMMSS(Math.floor(livePosSec))}</span>
            <span>{formatMMSS(Math.floor(media.durationSec))}</span>
          </div>
        </div>

        {/* Tactile Music Transport Controls */}
        <div className="flex items-center justify-center gap-5">
          <button
            type="button"
            onClick={prevTrack}
            aria-label="Previous track"
            className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--mw-island-fg)] hover:bg-[var(--mw-island-chip-bg)] active:scale-95 transition-all"
          >
            <PrevIcon size={21} />
          </button>
          <button
            type="button"
            onClick={togglePlayPause}
            aria-label={media.isPlaying ? 'Pause music' : 'Play music'}
            className="w-12 h-12 rounded-full bg-[var(--mw-island-active-bg)] text-[var(--mw-island-active-fg)] hover:opacity-90 active:scale-95 flex items-center justify-center shadow-lg transition-all"
          >
            {media.isPlaying ? <PauseIcon size={21} /> : <PlayIcon size={22} />}
          </button>
          <button
            type="button"
            onClick={nextTrack}
            aria-label="Next track"
            className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--mw-island-fg)] hover:bg-[var(--mw-island-chip-bg)] active:scale-95 transition-all"
          >
            <NextIcon size={21} />
          </button>
        </div>
      </section>

      {/* Right: Windows Notifications by default; switches to Synced Lyrics when (") is active */}
      <div className="col-span-6 relative h-full min-h-0 overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          {showLyrics ? (
            <motion.section
              key="home-lyrics"
              aria-label="Song Lyrics"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              className="relative h-full overflow-hidden"
            >
              <div
                ref={viewportRef}
                onWheel={handleLyricsWheel}
                className="relative w-full h-full overflow-hidden px-1"
                style={{
                  maskImage:
                    'linear-gradient(to bottom, transparent 0%, black 22%, black 78%, transparent 100%)',
                  WebkitMaskImage:
                    'linear-gradient(to bottom, transparent 0%, black 22%, black 78%, transparent 100%)',
                }}
              >
                {lyrics.status === 'loading' && (
                  <div className="h-full flex items-center justify-center text-[12.5px] text-[#A8A8B3] text-center">
                    Searching lyrics for {media.title}...
                  </div>
                )}

                {lyrics.status === 'error' && (
                  <div className="h-full flex flex-col items-center justify-center text-center px-4">
                    <p className="text-[12.5px] text-[#FF6961] font-medium">
                      {lyrics.errorMessage ?? 'Unable to load lyrics.'}
                    </p>
                    <button
                      type="button"
                      onClick={refetchLyrics}
                      className="mt-2.5 px-3 py-1 rounded-[8px] bg-[#1F1F26] hover:bg-[#2B2B35] text-white text-[12px]"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {lyrics.status === 'empty' && (
                  <div className="h-full flex flex-col items-center justify-center text-center px-4">
                    <p className="text-[12.5px] text-[#A8A8B3]">
                      No lyrics found for this song yet.
                    </p>
                  </div>
                )}

                {lyrics.status === 'ready' && (
                  <motion.div
                    initial={false}
                    animate={{ y: lyricMotion.y }}
                    transition={
                      lyricMotion.instant
                        ? { duration: 0 }
                        : {
                            type: 'spring',
                            stiffness: 165,
                            damping: 20,
                            mass: 0.9,
                          }
                    }
                    className="flex flex-col items-center gap-3.5 text-center will-change-transform"
                  >
                    {lyrics.lines.map((line, i) => {
                      const distance = Math.abs(i - activeLineIdx);
                      const isActive = distance === 0;
                      const targetOpacity = isActive ? 1 : distance === 1 ? 0.46 : 0.2;
                      const targetScale = isActive ? 1.05 : distance === 1 ? 0.95 : 0.9;
                      const targetBlur = isActive
                        ? 'blur(0px)'
                        : distance === 1
                          ? 'blur(0.4px)'
                          : 'blur(1px)';

                      return (
                        <motion.button
                          key={`${i}-${line}`}
                          ref={(el) => {
                            lineRefs.current[i] = el;
                          }}
                          type="button"
                          onClick={() => {
                            manualOverrideUntilRef.current = performance.now() + 4500;
                            setManualLineIdx(i);
                          }}
                          initial={false}
                          animate={{
                            opacity: targetOpacity,
                            scale: targetScale,
                            filter: targetBlur,
                          }}
                          transition={
                            lyricMotion.instant
                              ? { duration: 0 }
                              : {
                                  type: 'spring',
                                  stiffness: 200,
                                  damping: 22,
                                  mass: 0.85,
                                }
                          }
                          className={`w-full text-center leading-snug px-2 py-0.5 rounded-[8px] ${
                            isActive
                              ? 'text-[15px] font-semibold text-[var(--mw-island-fg)]'
                              : 'text-[13px] font-medium text-[var(--mw-island-fg)] hover:opacity-80'
                          }`}
                        >
                          {line}
                        </motion.button>
                      );
                    })}
                  </motion.div>
                )}
              </div>

              <button
                type="button"
                onClick={handleSyncClick}
                aria-label="Sync lyrics to current song position"
                title="Sync lyrics to current song position"
                className="absolute bottom-0 right-0 z-20 flex items-center gap-1 px-2.5 py-1 rounded-full bg-[var(--mw-island-chip-bg)] hover:bg-[var(--mw-island-chip-hover)] backdrop-blur-sm text-[11px] font-medium text-[var(--mw-island-fg)] transition-colors"
              >
                <RefreshIcon size={11} className={justSynced ? 'animate-spin' : ''} />
                <span>{justSynced ? 'Synced' : 'Sync'}</span>
              </button>
            </motion.section>
          ) : (
            <motion.div
              key="home-notifications"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
              className="h-full"
            >
              <NotificationsFeed compact />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
