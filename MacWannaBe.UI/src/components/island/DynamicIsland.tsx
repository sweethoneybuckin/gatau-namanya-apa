import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../../context/AppContext';
import { useNativeGlassSync } from '../../hooks/useNativeGlassSync';
import { useSmoothRemaining } from '../../hooks/useSmoothRemaining';
import { sendHostCommand } from '../../lib/bridge';
import { rgbCss } from '../../lib/colorExtract';
import type { IslandTab } from '../../types';
import { formatClock, formatDayAndDate } from '../../lib/priority';
import {
  ControlIcon,
  HomeIcon,
  NotesIcon,
  SettingsGearIcon,
  ShelfIcon,
  SystemIcon,
  TimeIcon,
  TodoIcon,
} from '../Icons';
import { CollapsedPill } from './CollapsedPill';
import { HudPill } from './HudPill';
import { DropChoiceView, DropOcrResultView, isImageFileObject } from './DropActionOverlay';
import { HomePanel } from './panels/HomePanel';
import { ControlPanel } from './panels/ControlPanel';
import { ShelfPanel } from './panels/ShelfPanel';
import { TodoPanel } from './panels/TodoPanel';
import { NotesPanel } from './panels/NotesPanel';
import { TimePanel } from './panels/TimePanel';
import { SystemPanel } from './panels/SystemPanel';

const TABS: { id: IslandTab; label: string; icon: React.ReactNode }[] = [
  { id: 'home', label: 'Home', icon: <HomeIcon size={16} /> },
  { id: 'control', label: 'Control', icon: <ControlIcon size={16} /> },
  { id: 'shelf', label: 'Shelf', icon: <ShelfIcon size={16} /> },
  { id: 'todo', label: 'To-Do', icon: <TodoIcon size={16} /> },
  { id: 'notes', label: 'Notes', icon: <NotesIcon size={16} /> },
  { id: 'time', label: 'Time', icon: <TimeIcon size={16} /> },
  { id: 'system', label: 'System', icon: <SystemIcon size={16} /> },
];

const TAB_VIEWPORT_HEIGHT: Record<IslandTab, number> = {
  home: 248,
  control: 262,
  shelf: 196,
  todo: 244,
  notes: 264,
  time: 174,
  system: 146,
};

interface CollapsedProgressBorderProps {
  width: number;
  height: number;
  progress: number; // 0..1 remaining fraction
  color: string;
  glowRgbaStrong: string;
  glowRgbaSoft: string;
}

/**
 * Traces a mathematically concentric outer stadium perimeter clockwise from 12 o'clock
 * sitting cleanly OUTSIDE the collapsed Dynamic Island capsule and draining at 60fps.
 */
const CollapsedProgressBorder: React.FC<CollapsedProgressBorderProps> = ({
  width,
  height,
  progress,
  color,
  glowRgbaStrong,
  glowRgbaSoft,
}) => {
  if (width <= 0 || height <= 0) return null;

  const stroke = 1.8;
  const offset = 0.7; // sits cleanly outside the pill rim with 0.2px seamless kiss
  const pad = 4;
  const svgW = width + pad * 2;
  const svgH = height + pad * 2;

  const r = height / 2 + offset;
  const topY = pad - offset;
  const bottomY = pad + height + offset;
  const leftArcX = pad + height / 2;
  const rightArcX = pad + width - height / 2;
  const midX = pad + width / 2;
  const clamped = Math.max(0, Math.min(1, progress));

  // Clockwise concentric outer stadium path starting at top-center (12 o'clock)
  const pathD = [
    `M ${midX.toFixed(2)} ${topY.toFixed(2)}`,
    `L ${rightArcX.toFixed(2)} ${topY.toFixed(2)}`,
    `A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${rightArcX.toFixed(2)} ${bottomY.toFixed(2)}`,
    `L ${leftArcX.toFixed(2)} ${bottomY.toFixed(2)}`,
    `A ${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${leftArcX.toFixed(2)} ${topY.toFixed(2)}`,
    'Z',
  ].join(' ');

  return (
    <motion.svg
      width={svgW}
      height={svgH}
      viewBox={`0 0 ${svgW} ${svgH}`}
      style={{ left: '50%', marginLeft: -(svgW / 2), top: -pad }}
      initial={{ opacity: 0 }}
      animate={{
        opacity: 1,
        transition: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
      }}
      exit={{
        opacity: 0,
        transition: { duration: 0.05, ease: 'easeOut' },
      }}
      className="pointer-events-none absolute overflow-visible z-20 origin-center"
      aria-hidden="true"
    >
      {/* Thin, tight-spread luminous draining outer border (no background track) */}
      <path
        d={pathD}
        fill="none"
        stroke={color}
        strokeOpacity={clamped > 0.002 ? 1 : 0}
        strokeWidth={stroke}
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray={`${clamped} 1`}
        strokeDashoffset={0}
        style={{
          filter: `drop-shadow(0 0 2.5px ${glowRgbaStrong}) drop-shadow(0 0 5.5px ${glowRgbaSoft})`,
        }}
      />
    </motion.svg>
  );
};

export const DynamicIsland: React.FC = () => {
  const {
    isNative,
    now,
    settings,
    activeTab,
    setActiveTab,
    islandExpanded,
    setIslandExpanded,
    islandVisible,
    setIslandVisible,
    hud,
    dismissHud,
    collapsedActivity,
    liquidUsesDarkInk,
    islandIdleRevealed,
    media,
    mediaAccentColor,
    pomodoro,
    timer,
    openSettingsApp,
    simulatedFullscreen,
    dragOverTopActive,
    setDragOverTopActive,
    addShelfFiles,
    fileDragOverlay,
    setFileDragOverlay,
    dropOcr,
    runDropOcrOnFile,
    clearDropOcr,
  } = useApp();

  const hideTimeoutRef = useRef<number | null>(null);
  const islandRef = useRef<HTMLDivElement | null>(null);
  const settleFallbackRef = useRef<number | null>(null);
  const prevPillGeoRef = useRef<{
    expanded: boolean;
    hasHud: boolean;
    width: number;
    height: number;
  }>({
    expanded: islandExpanded,
    hasHud: Boolean(hud),
    width: 0,
    height: 0,
  });
  const [collapseSettled, setCollapseSettled] = useState(!islandExpanded && !hud);

  // 60fps fractional remaining time for draining collapsed border
  const smoothPomoSec = useSmoothRemaining(pomodoro.remainingSec, pomodoro.isRunning);
  const smoothTimerSec = useSmoothRemaining(timer.remainingSec, timer.isRunning);

  const pomodoroTotalSec =
    (pomodoro.phase === 'Pomodoro'
      ? settings.pomodoroFocusMinutes
      : pomodoro.phase === 'Short Break'
        ? settings.pomodoroShortBreakMinutes
        : settings.pomodoroLongBreakMinutes) * 60;

  const activePillBorder =
    !islandExpanded && !hud
      ? collapsedActivity.kind === 'recording'
        ? {
            color: '#FF453A',
            glowStrong: 'rgba(255, 69, 58, 0.96)',
            glowSoft: 'rgba(255, 69, 58, 0.65)',
            progress: 1,
          }
        : collapsedActivity.kind === 'pomodoro'
          ? {
              color: '#30D158',
              glowStrong: 'rgba(48, 209, 88, 0.96)',
              glowSoft: 'rgba(48, 209, 88, 0.65)',
              progress: pomodoroTotalSec > 0 ? smoothPomoSec / pomodoroTotalSec : 1,
            }
          : collapsedActivity.kind === 'timer'
            ? {
                color: '#FFD60A',
                glowStrong: 'rgba(255, 214, 10, 0.96)',
                glowSoft: 'rgba(255, 214, 10, 0.65)',
                progress: timer.totalSec > 0 ? smoothTimerSec / timer.totalSec : 1,
              }
            : null
      : null;

  const suppressed = !settings.islandEnabled || (simulatedFullscreen && settings.fullscreenAutoSuppress);
  const idleRevealed = !settings.islandAlwaysShow && settings.islandRevealOnIdle && islandIdleRevealed;
  const shouldShow =
    !suppressed &&
    (settings.islandAlwaysShow ||
      islandVisible ||
      islandExpanded ||
      Boolean(hud) ||
      dragOverTopActive ||
      idleRevealed);

  const collapsedScale = Math.max(0.75, Math.min(1.4, settings.islandScalePercent / 100));
  const hoverZonePx = Math.max(0, Math.min(100, settings.islandHoverSensitivityPx));
  // Keep Dynamic Island anchored cleanly near the top edge even when hover zone is tall (up to 100px)
  const islandTopMargin = 12;

  // Explicit target geometry for silky symmetric collapsed <-> expanded morph (zero layout rubber-stretch)
  const collapsedWidth = hud
    ? hud.kind === 'notification'
      ? 312
      : 266
    : collapsedActivity.kind === 'idle'
      ? 124
      : collapsedActivity.kind === 'recording'
        ? 236
        : collapsedActivity.kind === 'music'
          ? 234
          : 228;
  const collapsedHeight = hud ? (hud.kind === 'notification' ? 46 : 42) : 38;
  const activeViewportHeight = fileDragOverlay.active
    ? 208
    : dropOcr
      ? 264
      : TAB_VIEWPORT_HEIGHT[activeTab];
  const expandedWidth = 672;
  const expandedHeight = activeViewportHeight + 52;
  const targetWidth = islandExpanded ? expandedWidth : collapsedWidth;
  const targetHeight = islandExpanded ? expandedHeight : collapsedHeight;
  const targetRadius = islandExpanded ? 28 : Math.round(collapsedHeight / 2);

  // Keep the draining progress ring hidden while collapsing/morphing, and fade it in ONLY after
  // Dynamic Island has settled perfectly into its collapsed capsule geometry.
  useLayoutEffect(() => {
    if (settleFallbackRef.current !== null) {
      window.clearTimeout(settleFallbackRef.current);
      settleFallbackRef.current = null;
    }

    const prev = prevPillGeoRef.current;
    const isCollapsedPill = shouldShow && !islandExpanded && !hud;

    if (!isCollapsedPill) {
      setCollapseSettled(false);
    } else {
      const cameFromExpandedOrHud = prev.expanded || prev.hasHud;
      const pillResized =
        prev.width > 0 &&
        (Math.abs(prev.width - collapsedWidth) > 1 || Math.abs(prev.height - collapsedHeight) > 1);

      if (cameFromExpandedOrHud || pillResized) {
        setCollapseSettled(false);
        // Safety fallback in case Framer Motion skips onAnimationComplete on an interrupted spring
        settleFallbackRef.current = window.setTimeout(() => {
          settleFallbackRef.current = null;
          setCollapseSettled(true);
        }, 520);
      } else {
        setCollapseSettled(true);
      }
    }

    prevPillGeoRef.current = {
      expanded: islandExpanded,
      hasHud: Boolean(hud),
      width: collapsedWidth,
      height: collapsedHeight,
    };

    return () => {
      if (settleFallbackRef.current !== null) {
        window.clearTimeout(settleFallbackRef.current);
        settleFallbackRef.current = null;
      }
    };
  }, [shouldShow, islandExpanded, hud, collapsedWidth, collapsedHeight]);

  const handleCapsuleAnimationComplete = () => {
    if (!shouldShow || islandExpanded || hud) return;
    const el = islandRef.current;
    if (el) {
      const rect = el.getBoundingClientRect();
      const expectedW = collapsedWidth * collapsedScale;
      const expectedH = collapsedHeight * collapsedScale;
      if (Math.abs(rect.width - expectedW) > 4 || Math.abs(rect.height - expectedH) > 4) {
        return;
      }
    }
    if (settleFallbackRef.current !== null) {
      window.clearTimeout(settleFallbackRef.current);
      settleFallbackRef.current = null;
    }
    setCollapseSettled(true);
  };

  // Report lightweight interactive hit-box to native host without ever resizing the overlay window
  useEffect(() => {
    if (!isNative) return;
    if (!shouldShow) {
      sendHostCommand('island:hitRect', {
        state: 'hidden',
        width: 0,
        height: 0,
        topOffset: islandTopMargin,
      });
      return;
    }
    if (islandExpanded) {
      sendHostCommand('island:hitRect', {
        state: 'expanded',
        width: expandedWidth + 4,
        height: expandedHeight + 8,
        topOffset: islandTopMargin + 4,
      });
    } else if (hud) {
      sendHostCommand('island:hitRect', {
        state: 'hud',
        width: Math.ceil(collapsedWidth * collapsedScale) + 12,
        height: Math.ceil(collapsedHeight * collapsedScale) + 12,
        topOffset: islandTopMargin + 4,
      });
    } else {
      sendHostCommand('island:hitRect', {
        state: 'collapsed',
        width: Math.ceil(collapsedWidth * collapsedScale) + 12,
        height: Math.ceil(collapsedHeight * collapsedScale) + 12,
        topOffset: islandTopMargin + 4,
      });
    }
  }, [
    isNative,
    shouldShow,
    islandExpanded,
    hud,
    collapsedWidth,
    collapsedHeight,
    expandedWidth,
    expandedHeight,
    collapsedScale,
  ]);

  const themeClass =
    settings.islandTheme === 'liquid'
      ? 'island-theme-liquid'
      : settings.islandTheme === 'frosted'
        ? 'island-theme-frosted'
        : 'island-theme-pitch';

  useNativeGlassSync(islandRef, 'glass:island', {
    enabled: isNative && settings.islandTheme !== 'pitch',
    visible: shouldShow,
    radius: targetRadius,
    wakeKey: `${shouldShow}-${islandExpanded}-${activeTab}-${Boolean(hud)}-${fileDragOverlay.active}-${Boolean(dropOcr)}-${collapsedActivity.kind}-${settings.islandTheme}-${settings.islandScalePercent}`,
  });

  const clearHideTimer = () => {
    if (hideTimeoutRef.current) {
      window.clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }
  };

  const revealIsland = () => {
    if (suppressed) return;
    clearHideTimer();
    setIslandVisible(true);
  };

  const scheduleHideIsland = () => {
    if (settings.islandAlwaysShow || islandExpanded || dragOverTopActive) return;
    clearHideTimer();
    hideTimeoutRef.current = window.setTimeout(() => {
      setIslandVisible(false);
    }, settings.islandAutoHideDelayMs);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.code === 'Space' || e.key.toLowerCase() === 'n')) {
        if (suppressed) return;
        e.preventDefault();
        setIslandVisible(true);
        setIslandExpanded(!islandExpanded);
      } else if (e.key === 'Escape' && islandExpanded) {
        e.preventDefault();
        clearDropOcr();
        setIslandExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearDropOcr, islandExpanded, setIslandExpanded, setIslandVisible, suppressed]);

  useEffect(() => {
    if (!islandExpanded) {
      clearDropOcr();
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (islandRef.current && target && !islandRef.current.contains(target)) {
        clearDropOcr();
        setIslandExpanded(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [clearDropOcr, islandExpanded, setIslandExpanded]);

  // Browser preview drag-and-drop (native Windows uses WinForms OLE DragDrop in NativeOverlayForm)
  useEffect(() => {
    if (isNative) return;
    const onDragOver = (e: DragEvent) => {
      if (suppressed) return;
      const hasFiles = Array.from(e.dataTransfer?.types ?? []).includes('Files');
      if (!hasFiles) return;
      const inTopCenter =
        e.clientY <= 180 &&
        e.clientX >= window.innerWidth * 0.2 &&
        e.clientX <= window.innerWidth * 0.8;
      if (inTopCenter) {
        e.preventDefault();
        clearHideTimer();
        const items = Array.from(e.dataTransfer?.items ?? []);
        const isImage =
          items.length === 0 ||
          items.some((it) => it.type.startsWith('image/') || it.type === '');
        const hoverZone: 'shelf' | 'ocr' =
          isImage && e.clientX >= window.innerWidth / 2 ? 'ocr' : 'shelf';
        setDragOverTopActive(true);
        setIslandVisible(true);
        setIslandExpanded(true);
        setFileDragOverlay((prev) => ({
          active: true,
          isImage,
          hoverZone: prev.active ? prev.hoverZone ?? hoverZone : hoverZone,
          fileName: prev.fileName || 'Dropped photo',
          fileCount: Math.max(1, items.length),
        }));
      }
    };
    const onDragEndOrDrop = () => {
      setDragOverTopActive(false);
      setFileDragOverlay({
        active: false,
        isImage: false,
        hoverZone: null,
        fileName: '',
        fileCount: 0,
      });
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDragEndOrDrop);
    window.addEventListener('dragend', onDragEndOrDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDragEndOrDrop);
      window.removeEventListener('dragend', onDragEndOrDrop);
    };
  }, [
    isNative,
    setDragOverTopActive,
    setFileDragOverlay,
    setIslandExpanded,
    setIslandVisible,
    suppressed,
  ]);

  const handleWebDropTarget = (target: 'shelf' | 'ocr', files: FileList) => {
    setDragOverTopActive(false);
    setFileDragOverlay({
      active: false,
      isImage: false,
      hoverZone: null,
      fileName: '',
      fileCount: 0,
    });
    if (files.length === 0) return;

    if (target === 'ocr') {
      const imgFile = Array.from(files).find(isImageFileObject) ?? files[0];
      void runDropOcrOnFile(imgFile);
      return;
    }

    addShelfFiles(files);
    clearDropOcr();
    setIslandExpanded(false);
  };

  const handleDirectDrop = (e: React.DragEvent) => {
    if (isNative) return;
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const arr = Array.from(e.dataTransfer.files);
      const hasImage = arr.some(isImageFileObject);
      const target = hasImage && fileDragOverlay.hoverZone === 'ocr' ? 'ocr' : 'shelf';
      handleWebDropTarget(target, e.dataTransfer.files);
    }
  };

  return (
    <div
      style={{ paddingTop: islandTopMargin }}
      className="fixed top-0 left-0 right-0 z-40 pointer-events-none flex flex-col items-center"
    >
      {/* Top-center hover catch zone (independent of pill visual offset so 0-100px never pushes pill down) */}
      {!suppressed && hoverZonePx > 0 && (
        <div
          onMouseEnter={revealIsland}
          onMouseLeave={scheduleHideIsland}
          onDragEnter={revealIsland}
          style={{ height: hoverZonePx }}
          className="fixed top-0 left-1/2 -translate-x-1/2 w-[340px] max-w-[80vw] pointer-events-auto flex items-start justify-center z-30"
        >
          {!shouldShow && !isNative && (
            <button
              type="button"
              onClick={() => {
                revealIsland();
                setIslandExpanded(true);
              }}
              aria-label="Reveal Dynamic Island"
              className="mt-1 h-[4px] w-[72px] rounded-full bg-white/30 hover:bg-white/60 transition-colors shadow-sm"
            />
          )}
        </div>
      )}

      <AnimatePresence>
        {shouldShow && (
          <motion.div
            ref={islandRef}
            onMouseEnter={revealIsland}
            onMouseLeave={scheduleHideIsland}
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDirectDrop}
            initial={{
              y: -74,
              opacity: 0,
              scale: 0.86,
              width: targetWidth,
              height: targetHeight,
              borderRadius: targetRadius,
            }}
            animate={{
              y: 4,
              opacity: 1,
              scale: islandExpanded ? 1 : collapsedScale,
              width: targetWidth,
              height: targetHeight,
              borderRadius: targetRadius,
            }}
            exit={{ y: -74, opacity: 0, scale: 0.86 }}
            transition={{
              y: { type: 'spring', stiffness: 200, damping: 24, mass: 1.0 },
              opacity: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
              scale: islandExpanded
                ? { type: 'spring', stiffness: 280, damping: 27, mass: 0.86 }
                : { type: 'spring', stiffness: 340, damping: 33, mass: 0.8 },
              width: islandExpanded
                ? { type: 'spring', stiffness: 295, damping: 27, mass: 0.86 }
                : { type: 'spring', stiffness: 355, damping: 34, mass: 0.78 },
              height: islandExpanded
                ? { type: 'spring', stiffness: 280, damping: 26, mass: 0.88 }
                : { type: 'spring', stiffness: 355, damping: 34, mass: 0.78 },
              borderRadius: islandExpanded
                ? { type: 'spring', stiffness: 295, damping: 28, mass: 0.86 }
                : { type: 'spring', stiffness: 355, damping: 34, mass: 0.78 },
            }}
            onAnimationComplete={handleCapsuleAnimationComplete}
            className={`pointer-events-auto relative z-40 origin-top max-w-[94vw] overflow-visible ${themeClass} ${
              isNative ? 'mw-native-surface' : ''
            } ${liquidUsesDarkInk ? 'island-liquid-ink-dark' : ''}`}
            style={{
              border: activePillBorder && collapseSettled ? 'none' : undefined,
            }}
          >
            {/* 60fps Draining Glowing Border fading in strictly after the collapsed pill settles */}
            <AnimatePresence>
              {activePillBorder && collapseSettled && (
                <CollapsedProgressBorder
                  key={`ring-${collapsedActivity.kind}`}
                  width={collapsedWidth}
                  height={collapsedHeight}
                  progress={activePillBorder.progress}
                  color={activePillBorder.color}
                  glowRgbaStrong={activePillBorder.glowStrong}
                  glowRgbaSoft={activePillBorder.glowSoft}
                />
              )}
            </AnimatePresence>

            {/* Strict inner clip mask so morphing content NEVER spills outside shrinking rounded borders */}
            <div className="relative w-full h-full overflow-hidden rounded-[inherit]">
              {/* Seamless album cover ambient glow bleeding smoothly behind the top navbar on Home */}
              <AnimatePresence>
                {islandExpanded &&
                  !fileDragOverlay.active &&
                  !dropOcr &&
                  activeTab === 'home' &&
                  media?.coverUrl && (
                  <motion.div
                    key="home-ambient-glow"
                    aria-hidden="true"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.1 } }}
                    transition={{ duration: 0.22 }}
                    style={{
                      background: `radial-gradient(circle at 18% 48%, ${rgbCss(
                        mediaAccentColor,
                        0.46
                      )} 0%, ${rgbCss(mediaAccentColor, 0.2)} 34%, transparent 68%)`,
                      borderRadius: 'inherit',
                    }}
                    className="pointer-events-none absolute inset-0 z-[1]"
                  />
                )}
              </AnimatePresence>

              <AnimatePresence initial={false}>
                {islandExpanded ? (
                  <motion.div
                    key="expanded"
                    initial={{ opacity: 0, scale: 0.96, x: '-50%' }}
                    animate={{
                      opacity: 1,
                      scale: 1,
                      x: '-50%',
                      transition: { duration: 0.15, ease: [0.22, 1, 0.36, 1] },
                    }}
                    exit={{
                      opacity: 0,
                      scale: 0.93,
                      x: '-50%',
                      transition: { duration: 0.095, ease: [0.4, 0, 1, 1] },
                    }}
                    className="absolute top-0 left-1/2 z-10 w-[672px] max-w-[94vw] origin-top text-[var(--mw-island-fg)]"
                  >
                <header className="flex items-center justify-between gap-2 px-5 pt-3.5 pb-1.5">
                  <div className="flex items-baseline gap-2 min-w-0 shrink-0">
                    <span className="text-[15px] font-semibold tabular-nums text-[var(--mw-island-fg)] tracking-tight">
                      {formatClock(now)}
                    </span>
                    <span className="text-[12.5px] font-medium text-[var(--mw-island-fg-muted)] whitespace-nowrap">
                      {formatDayAndDate(now)}
                    </span>
                  </div>

                  <nav
                    aria-label="Dynamic Island features"
                    role="tablist"
                    className="flex items-center gap-1"
                  >
                    {TABS.map((tab) => {
                      const active = activeTab === tab.id;
                      const isLiquid = settings.islandTheme === 'liquid';
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          aria-label={tab.label}
                          title={tab.label}
                          onClick={() => {
                            clearDropOcr();
                            setActiveTab(tab.id);
                          }}
                          className={`relative flex items-center justify-center h-8 min-w-8 rounded-[10px] transition-colors ${
                            active
                              ? isLiquid
                                ? 'liquid-frosted-surface text-white px-2.5'
                                : 'bg-[var(--mw-island-active-bg)] text-[var(--mw-island-active-fg)] px-2.5'
                              : 'px-2 text-[var(--mw-island-fg-muted)] hover:text-[var(--mw-island-fg)] hover:bg-[var(--mw-island-chip-bg)]'
                          }`}
                        >
                          <span className="shrink-0">{tab.icon}</span>
                          <AnimatePresence initial={false}>
                            {active && (
                              <motion.span
                                key={tab.id}
                                initial={{ opacity: 0, width: 0, x: -8 }}
                                animate={{ opacity: 1, width: 'auto', x: 0 }}
                                exit={{ opacity: 0, width: 0, x: -6 }}
                                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                                className="inline-block overflow-hidden whitespace-nowrap text-[12px] font-semibold"
                              >
                                <span className="pl-1.5 inline-block">{tab.label}</span>
                              </motion.span>
                            )}
                          </AnimatePresence>
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={openSettingsApp}
                      aria-label="Open Settings"
                      title="Settings"
                      className="flex items-center justify-center w-8 h-8 rounded-[10px] text-[var(--mw-island-fg-muted)] hover:text-[var(--mw-island-fg)] hover:bg-[var(--mw-island-chip-bg)] transition-colors"
                    >
                      <SettingsGearIcon size={16} />
                    </button>
                  </nav>
                </header>

                <motion.div
                  initial={false}
                  animate={{ height: activeViewportHeight }}
                  transition={{
                    type: 'spring',
                    stiffness: 280,
                    damping: 26,
                    mass: 0.88,
                  }}
                  className={`px-4 pt-2 pb-4 ${
                    !fileDragOverlay.active && !dropOcr && activeTab === 'home'
                      ? 'overflow-visible'
                      : 'overflow-hidden'
                  }`}
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={
                        fileDragOverlay.active
                          ? 'drop-choices'
                          : dropOcr
                            ? 'drop-ocr-result'
                            : activeTab
                      }
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                      className="h-full"
                    >
                      {fileDragOverlay.active ? (
                        <DropChoiceView
                          onSelectZoneHover={(zone) =>
                            setFileDragOverlay((prev) =>
                              prev.active && prev.hoverZone !== zone
                                ? { ...prev, hoverZone: zone }
                                : prev
                            )
                          }
                          onWebDropTarget={handleWebDropTarget}
                        />
                      ) : dropOcr ? (
                        <DropOcrResultView />
                      ) : (
                        <>
                          {activeTab === 'home' && <HomePanel />}
                          {activeTab === 'control' && <ControlPanel />}
                          {activeTab === 'shelf' && <ShelfPanel />}
                          {activeTab === 'todo' && <TodoPanel />}
                          {activeTab === 'notes' && <NotesPanel />}
                          {activeTab === 'time' && <TimePanel />}
                          {activeTab === 'system' && <SystemPanel />}
                        </>
                      )}
                    </motion.div>
                  </AnimatePresence>
                </motion.div>
                </motion.div>
              ) : hud ? (
                <motion.div
                  key="hud"
                  initial={{ opacity: 0, scale: 0.93 }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    transition: { duration: 0.14, ease: [0.22, 1, 0.36, 1] },
                  }}
                  exit={{ opacity: 0, scale: 0.93, transition: { duration: 0.08 } }}
                  className="absolute inset-0 z-10 flex items-center justify-center"
                >
                  <HudPill
                    hud={hud}
                    onNotificationClick={() => {
                      dismissHud();
                      clearDropOcr();
                      setActiveTab('home');
                      setIslandVisible(true);
                      setIslandExpanded(true);
                    }}
                  />
                </motion.div>
              ) : (
                <motion.div
                  key="collapsed"
                  initial={{ opacity: 0, scale: 0.92 }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    transition: { delay: 0.085, duration: 0.14, ease: [0.22, 1, 0.36, 1] },
                  }}
                  exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.07 } }}
                  className="absolute inset-0 z-10 flex items-center justify-center"
                >
                  <CollapsedPill onExpand={() => setIslandExpanded(true)} />
                </motion.div>
              )}
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
