import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../../context/AppContext';
import { useNativeGlassSync } from '../../hooks/useNativeGlassSync';
import { sendHostCommand, subscribeHostMessages } from '../../lib/bridge';
import { formatClock, formatDayAndDate } from '../../lib/priority';
import type { DockAppItem } from '../../types';
import {
  BatteryIcon,
  ChevronUpIcon,
  DesktopIcon,
  DockAppGlyph,
  SearchIcon,
  TaskViewIcon,
  VolumeIcon,
  WifiIcon,
  WindowsStartIcon,
} from '../Icons';

interface DockContextMenuState {
  appId: string;
  x: number;
}

interface DockIconSlotProps {
  slotIndex: number;
  label: string;
  baseSize: number;
  isRunning?: boolean;
  isFocused?: boolean;
  badgeCount?: number;
  registerSlot: (index: number, slotEl: HTMLDivElement | null, btnEl: HTMLButtonElement | null) => void;
  onHoverChange: (index: number, entered: boolean) => void;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}

/**
 * Pure GPU-transformed Dock icon slot:
 * - Static CSS width & height (baseSize x baseSize) -> ZERO Flexbox layout reflow during hover!
 * - Outer slot translates horizontally via translate3d(dx, 0, 0) so icons, dividers, and running
 *   dots glide apart symmetrically without overlap.
 * - Inner button scales from bottom-center (50% 100%) via scale(s) so icons and badges pop
 *   smoothly above the top rim of the Dock at locked 60-144fps.
 */
const DockIconSlot = memo<DockIconSlotProps>(
  ({
    slotIndex,
    label,
    baseSize,
    isRunning,
    isFocused,
    badgeCount,
    registerSlot,
    onHoverChange,
    onClick,
    onContextMenu,
    children,
  }) => {
    const slotRef = useRef<HTMLDivElement | null>(null);
    const btnRef = useRef<HTMLButtonElement | null>(null);

    useLayoutEffect(() => {
      registerSlot(slotIndex, slotRef.current, btnRef.current);
      return () => registerSlot(slotIndex, null, null);
    }, [slotIndex, registerSlot]);

    return (
      <div
        ref={slotRef}
        style={{ width: baseSize, height: baseSize }}
        className="relative z-10 flex flex-col items-center justify-end shrink-0"
      >
        <button
          ref={btnRef}
          type="button"
          onClick={onClick}
          onContextMenu={onContextMenu}
          onMouseEnter={() => onHoverChange(slotIndex, true)}
          onMouseLeave={() => onHoverChange(slotIndex, false)}
          onFocus={() => onHoverChange(slotIndex, true)}
          onBlur={() => onHoverChange(slotIndex, false)}
          aria-label={label}
          style={{
            width: baseSize,
            height: baseSize,
            transformOrigin: '50% 100%',
          }}
          className="relative flex items-center justify-center rounded-[12px] select-none active:brightness-90 focus-visible:z-20"
        >
          <div className="relative w-full h-full flex items-center justify-center p-[2px]">
            {children}

            {badgeCount !== undefined && badgeCount > 0 && (
              <span
                aria-label={`${badgeCount} notifications`}
                className="pointer-events-none absolute -top-1 -right-1 origin-top-right min-w-[19px] h-[19px] px-1.5 rounded-full bg-[#E42A20] text-white text-[10.5px] font-bold leading-none tabular-nums flex items-center justify-center shadow-[0_2px_8px_rgba(228,42,32,0.45)]"
              >
                {badgeCount > 99 ? '99+' : badgeCount}
              </span>
            )}
          </div>
        </button>

        {/* Running dot sits inside slotRef (translates by dx without scaling) */}
        {isRunning && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute -bottom-[8px] h-[4px] rounded-full transition-all ${
              isFocused
                ? 'w-[10px] bg-white shadow-[0_1px_4px_rgba(0,0,0,0.65)]'
                : 'w-[4px] bg-white/85 shadow-[0_1px_4px_rgba(0,0,0,0.65)]'
            }`}
          />
        )}
      </div>
    );
  }
);
DockIconSlot.displayName = 'DockIconSlot';

interface StaticShiftSlotProps {
  slotIndex: number;
  registerSlot: (index: number, slotEl: HTMLDivElement | null, btnEl: HTMLButtonElement | null) => void;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Non-magnifying Dock element (2px dividers & system/clock cluster) that still translates
 * horizontally by dx on the GPU so magnified neighbor icons never overlap it.
 */
const StaticShiftSlot: React.FC<StaticShiftSlotProps> = ({
  slotIndex,
  registerSlot,
  className = '',
  style,
  children,
}) => {
  const slotRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    registerSlot(slotIndex, slotRef.current, null);
    return () => registerSlot(slotIndex, null, null);
  }, [slotIndex, registerSlot]);

  return (
    <div ref={slotRef} style={style} className={className}>
      {children}
    </div>
  );
};

export const MacDock: React.FC = () => {
  const {
    isNative,
    now,
    settings,
    control,
    dockApps,
    dockStatusToast,
    clickDockApp,
    togglePinDockApp,
    openNewDockAppWindow,
    minimizeDockApp,
    closeDockApp,
    endTaskDockApp,
    triggerWindowsStart,
    triggerSearch,
    triggerTaskView,
    triggerRecycleBin,
    triggerShowDesktop,
    setActiveTab,
    setIslandVisible,
    setIslandExpanded,
    islandExpanded,
    dockIdleRevealed,
    dockBottomInsetPx,
    recycleBinIconUrl,
    simulatedFullscreen,
  } = useApp();

  const [bottomHover, setBottomHover] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<DockContextMenuState | null>(null);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const glassPillRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const tooltipTextRef = useRef<HTMLSpanElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  // Imperative GPU physics state (zero React state updates during 60-144fps hover/slide!)
  const slotElsRef = useRef<(HTMLDivElement | null)[]>([]);
  const btnElsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const slotLabelsRef = useRef<string[]>([]);
  const restCentersRef = useRef<number[]>([]);
  const restWidthsRef = useRef<number[]>([]);
  const scalesRef = useRef<number[]>([]);
  const scaleVelsRef = useRef<number[]>([]);
  const baseBarWidthRef = useRef<number>(480);

  const targetMouseXRef = useRef<number>(Infinity);
  const hoveredSlotRef = useRef<number>(-1);
  const slidePosRef = useRef<number>(0); // 0 = hidden offscreen, 1 = fully visible
  const slideVelRef = useRef<number>(0);
  const targetVisibleRef = useRef<boolean>(true);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number>(0);

  // Keep latest config readable inside rAF without restarting loop
  const cfgRef = useRef({
    isNative,
    baseSize: settings.dockIconSize,
    magEnabled: settings.dockMagnificationEnabled,
    magScale: settings.dockMagnificationScale,
    dockTheme: settings.dockTheme,
    bottomInset: isNative ? dockBottomInsetPx : 0,
    suppressTooltip: false,
  });

  const activeContextApp: DockAppItem | null = contextMenu
    ? dockApps.find((a) => a.id === contextMenu.appId) ?? null
    : null;

  cfgRef.current = {
    isNative,
    baseSize: settings.dockIconSize,
    magEnabled: settings.dockMagnificationEnabled,
    magScale: settings.dockMagnificationScale,
    dockTheme: settings.dockTheme,
    bottomInset: isNative ? dockBottomInsetPx : 0,
    suppressTooltip: Boolean(activeContextApp),
  };

  const clearHideTimer = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };

  const wakeAnimationLoop = useCallback(() => {
    if (rafIdRef.current !== null) return;
    lastFrameTsRef.current = performance.now();

    const step = (ts: number) => {
      const dt = Math.min(0.032, Math.max(0.004, (ts - lastFrameTsRef.current) / 1000));
      lastFrameTsRef.current = ts;

      const cfg = cfgRef.current;
      const shellEl = shellRef.current;
      const pillEl = glassPillRef.current;
      const tipEl = tooltipRef.current;
      if (!shellEl) {
        rafIdRef.current = null;
        return;
      }

      // 1. Advance luxury Dock slide-up / slide-down spring (critically damped, zero mount/unmount!)
      const targetSlide = targetVisibleRef.current ? 1 : 0;
      const slideStiff = targetSlide === 1 ? 155 : 185;
      const slideDamp = targetSlide === 1 ? 23 : 25;
      const slideAcc = (targetSlide - slidePosRef.current) * slideStiff - slideVelRef.current * slideDamp;
      slideVelRef.current += slideAcc * dt;
      slidePosRef.current += slideVelRef.current * dt;

      let slideSettled = false;
      if (Math.abs(targetSlide - slidePosRef.current) < 0.0015 && Math.abs(slideVelRef.current) < 0.004) {
        slidePosRef.current = targetSlide;
        slideVelRef.current = 0;
        slideSettled = true;
      }

      const p = Math.max(0, Math.min(1.04, slidePosRef.current));
      const slideOffsetY = (1 - p) * 96; // 0px when shown, +96px down when hidden
      const opacity = Math.max(0, Math.min(1, p * 1.25));

      if (p <= 0.002 && targetSlide === 0) {
        shellEl.style.visibility = 'hidden';
        shellEl.style.pointerEvents = 'none';
      } else {
        shellEl.style.visibility = 'visible';
        shellEl.style.pointerEvents = 'auto';
      }
      shellEl.style.opacity = opacity.toFixed(3);
      shellEl.style.transform = `translate3d(-50%, ${slideOffsetY.toFixed(2)}px, 0)`;

      // 2. Advance per-slot GPU magnification springs (zero DOM reads!)
      const slotEls = slotElsRef.current;
      const btnEls = btnElsRef.current;
      const centers = restCentersRef.current;
      const widths = restWidthsRef.current;
      const scales = scalesRef.current;
      const vels = scaleVelsRef.current;
      const n = slotEls.length;

      while (scales.length < n) {
        scales.push(1);
        vels.push(0);
      }

      const mx = targetMouseXRef.current;
      const pointerActive = Number.isFinite(mx) && p > 0.25;
      const maxScale = cfg.magEnabled ? cfg.magScale : 1;
      const radius = Math.max(155, cfg.baseSize * maxScale * 1.55);

      let totalExtra = 0;
      let magSettled = !pointerActive;
      const extras = new Array<number>(n);

      for (let i = 0; i < n; i++) {
        const canMag = btnEls[i] !== null;
        let targetS = 1;
        if (canMag && pointerActive && maxScale > 1.001 && centers[i] !== undefined) {
          const dist = Math.abs(mx - centers[i]);
          if (dist < radius) {
            const bell = 0.5 * (1 + Math.cos((Math.PI * dist) / radius));
            targetS = 1 + (maxScale - 1) * bell;
          }
        }

        const sAcc = (targetS - scales[i]) * 360 - vels[i] * 29;
        vels[i] += sAcc * dt;
        scales[i] += vels[i] * dt;

        if (Math.abs(targetS - scales[i]) < 0.001 && Math.abs(vels[i]) < 0.003) {
          scales[i] = targetS;
          vels[i] = 0;
        } else {
          magSettled = false;
        }

        const w = widths[i] ?? cfg.baseSize;
        const extra = canMag ? w * (scales[i] - 1) * 1.04 : 0;
        extras[i] = extra;
        totalExtra += extra;
      }

      // 3. Apply pure GPU translate3d(dx, 0, 0) + scale(s) to slots & buttons
      let prefix = 0;
      let activeTipX = 0;
      let activeTipLift = 0;
      const hovIdx = hoveredSlotRef.current;

      for (let i = 0; i < n; i++) {
        const extra = extras[i];
        const dx = prefix + 0.5 * extra - 0.5 * totalExtra;
        prefix += extra;

        const slotEl = slotEls[i];
        const btnEl = btnEls[i];
        const s = scales[i];

        if (slotEl) {
          slotEl.style.transform =
            Math.abs(dx) > 0.04 ? `translate3d(${dx.toFixed(2)}px, 0, 0)` : 'translate3d(0,0,0)';
        }
        if (btnEl) {
          btnEl.style.transform = s > 1.001 ? `scale(${s.toFixed(4)})` : 'scale(1)';
        }

        if (i === hovIdx && centers[i] !== undefined) {
          const winMid = window.innerWidth * 0.5;
          activeTipX = centers[i] - winMid + dx;
          activeTipLift = cfg.baseSize * (s - 1);
        }
      }

      // 4. Position single GPU-accelerated hover tooltip above hovered icon
      if (tipEl) {
        const showTip = hovIdx >= 0 && !cfg.suppressTooltip && p > 0.6 && btnEls[hovIdx] !== null;
        if (showTip) {
          tipEl.style.opacity = '1';
          tipEl.style.transform = `translate3d(calc(-50% + ${activeTipX.toFixed(1)}px), ${(-activeTipLift - 10).toFixed(1)}px, 0)`;
        } else {
          tipEl.style.opacity = '0';
        }
      }

      // 5. In web Preview Studio, scale the DOM pill via pure GPU scaleX.
      //    In native Windows mode, NativeOverlayForm renders BOTH blur & glossy rim in ONE unified GPU ContainerVisual.
      if (pillEl && !cfg.isNative) {
        const baseW = Math.max(180, baseBarWidthRef.current);
        const scaleX = Math.max(1, (baseW + totalExtra) / baseW);
        pillEl.style.transform =
          scaleX > 1.0005 ? `translate3d(-50%, 0, 0) scaleX(${scaleX.toFixed(4)})` : 'translate3d(-50%, 0, 0)';
      }

      if (!slideSettled || !magSettled) {
        rafIdRef.current = window.requestAnimationFrame(step);
      } else {
        rafIdRef.current = null;
      }
    };

    rafIdRef.current = window.requestAnimationFrame(step);
  }, []);

  const pushRestingGlassLayout = useCallback(() => {
    const cfg = cfgRef.current;
    if (!cfg.isNative) return;
    const barW = Math.max(180, baseBarWidthRef.current);
    const barH = cfg.baseSize + 24;
    const barX = window.innerWidth * 0.5 - barW * 0.5;
    const barY = window.innerHeight - cfg.bottomInset - 12 - barH;

    const btnEls = btnElsRef.current;
    const centers = restCentersRef.current;
    const widths = restWidthsRef.current;
    const magCenters: number[] = [];
    const magWidths: number[] = [];
    for (let i = 0; i < btnEls.length; i++) {
      if (btnEls[i] !== null && centers[i] !== undefined) {
        magCenters.push(Math.round(centers[i] * 10) / 10);
        magWidths.push(Math.round((widths[i] ?? cfg.baseSize) * 10) / 10);
      }
    }

    sendHostCommand('dock:glassLayout', {
      visible: targetVisibleRef.current,
      x: Math.round(barX * 2) / 2,
      y: Math.round(barY * 2) / 2,
      w: Math.round(barW * 2) / 2,
      h: barH,
      r: 22,
      baseSize: cfg.baseSize,
      magEnabled: cfg.magEnabled,
      magScale: cfg.magScale,
      slotCenters: magCenters,
      slotWidths: magWidths,
    });
  }, []);

  const measureRestingLayout = useCallback(() => {
    const rowEl = rowRef.current;
    if (!rowEl) return;

    // Temporarily read un-transformed resting positions via offsetLeft inside rowEl (zero viewport scale distortion!)
    const rowWidth = rowEl.offsetWidth;
    const barWidth = Math.max(180, rowWidth + 12); // rowEl already includes px-3.5 (14px each side)
    baseBarWidthRef.current = barWidth;

    if (glassPillRef.current) {
      glassPillRef.current.style.width = `${barWidth.toFixed(1)}px`;
    }

    const rowScreenLeft = window.innerWidth * 0.5 - rowWidth * 0.5;
    const slotEls = slotElsRef.current;
    const centers = new Array<number>(slotEls.length);
    const widths = new Array<number>(slotEls.length);

    for (let i = 0; i < slotEls.length; i++) {
      const el = slotEls[i];
      if (el) {
        const w = el.offsetWidth;
        widths[i] = w;
        centers[i] = rowScreenLeft + el.offsetLeft + w * 0.5;
      } else {
        widths[i] = cfgRef.current.baseSize;
        centers[i] = window.innerWidth * 0.5;
      }
    }

    restCentersRef.current = centers;
    restWidthsRef.current = widths;
    pushRestingGlassLayout();
    wakeAnimationLoop();
  }, [pushRestingGlassLayout, wakeAnimationLoop]);

  const registerSlot = useCallback(
    (index: number, slotEl: HTMLDivElement | null, btnEl: HTMLButtonElement | null) => {
      slotElsRef.current[index] = slotEl;
      btnElsRef.current[index] = btnEl;
    },
    []
  );

  const handleSlotHoverChange = useCallback(
    (index: number, entered: boolean) => {
      if (entered) {
        hoveredSlotRef.current = index;
        if (tooltipTextRef.current) {
          tooltipTextRef.current.textContent = slotLabelsRef.current[index] ?? '';
        }
      } else if (hoveredSlotRef.current === index) {
        hoveredSlotRef.current = -1;
      }
      wakeAnimationLoop();
    },
    [wakeAnimationLoop]
  );

  const resetMouseMagnification = useCallback(() => {
    targetMouseXRef.current = Infinity;
    hoveredSlotRef.current = -1;
    wakeAnimationLoop();
  }, [wakeAnimationLoop]);

  const revealDock = useCallback(() => {
    clearHideTimer();
    setBottomHover(true);
  }, []);

  const scheduleHideDock = useCallback(() => {
    clearHideTimer();
    const delay = Math.max(0, settings.dockAutoHideDelayMs);
    if (delay === 0) {
      setBottomHover(false);
      setTrayOpen(false);
      setContextMenu(null);
      return;
    }
    hideTimerRef.current = window.setTimeout(() => {
      setBottomHover(false);
      setTrayOpen(false);
      setContextMenu(null);
      hideTimerRef.current = null;
    }, delay);
  }, [settings.dockAutoHideDelayMs]);

  const openAppContextMenu = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>, app: DockAppItem) => {
      e.preventDefault();
      e.stopPropagation();
      clearHideTimer();
      setTrayOpen(false);
      resetMouseMagnification();
      const rowRect = rowRef.current?.getBoundingClientRect();
      const btnRect = e.currentTarget.getBoundingClientRect();
      const rawX = rowRect ? btnRect.left + btnRect.width / 2 - rowRect.left : 120;
      const clampedX = rowRect ? Math.max(96, Math.min(rowRect.width - 96, rawX)) : rawX;
      setContextMenu({ appId: app.id, x: clampedX });
    },
    [resetMouseMagnification]
  );

  useEffect(
    () => () => {
      clearHideTimer();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
      if (isNative) {
        sendHostCommand('glass:dock', { visible: false, x: 0, y: 0, w: 0, h: 0, r: 22, opacity: 0 });
      }
    },
    [isNative]
  );

  // Dismiss Dock context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (contextMenuRef.current && target && contextMenuRef.current.contains(target)) {
        return;
      }
      setContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setContextMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [contextMenu]);

  // Wake Dock smoothly when native host detects cursor at bottom edge, and reset magnification on leave
  useEffect(() => {
    if (!isNative) return;
    return subscribeHostMessages((msg) => {
      if (msg.type === 'dock:reveal') {
        clearHideTimer();
        setBottomHover(true);
      } else if (msg.type === 'dock:mouseLeave') {
        resetMouseMagnification();
        if (!contextMenu) {
          scheduleHideDock();
        }
      } else if (msg.type === 'dock:closeMenu') {
        setContextMenu(null);
      }
    });
  }, [isNative, contextMenu, resetMouseMagnification, scheduleHideDock]);

  const suppressed = !settings.dockEnabled || (simulatedFullscreen && settings.fullscreenAutoSuppress);
  const idleRevealed =
    settings.dockVisibilityMode === 'auto-hide' && settings.dockRevealOnIdle && dockIdleRevealed;

  const isVisible = (() => {
    if (suppressed) return false;
    if (settings.dockVisibilityMode === 'always') return true;
    return bottomHover || idleRevealed || Boolean(activeContextApp);
  })();

  // Trigger smooth GPU slide-up / slide-down ONCE on visibility change (zero 16ms IPC!)
  useEffect(() => {
    targetVisibleRef.current = isVisible;
    if (isNative) {
      sendHostCommand('dock:visibility', isVisible);
    }
    wakeAnimationLoop();
  }, [isNative, isVisible, wakeAnimationLoop]);

  // Re-sync resting Dock glass config ONLY when theme or magnification settings change
  useEffect(() => {
    pushRestingGlassLayout();
  }, [
    settings.dockTheme,
    settings.dockMagnificationEnabled,
    settings.dockMagnificationScale,
    pushRestingGlassLayout,
  ]);

  const pinnedApps = useMemo(() => dockApps.filter((a) => a.isPinned), [dockApps]);
  const runningOnlyApps = useMemo(
    () => dockApps.filter((a) => !a.isPinned && a.isRunning),
    [dockApps]
  );
  const w = settings.dockWidgets;
  const hasLeftWidgets = w.start || w.search || w.taskView;
  const hasSystemWidgets = w.trayIcons || w.systemStatus || w.clockDate;

  const layoutVersion = `${dockApps.map((a) => `${a.id}:${a.isPinned ? 1 : 0}:${a.isRunning ? 1 : 0}`).join(',')}|${settings.dockIconSize}|${Object.values(w).map((v) => (v ? 1 : 0)).join('')}`;

  useLayoutEffect(() => {
    measureRestingLayout();
    window.addEventListener('resize', measureRestingLayout, { passive: true });
    return () => window.removeEventListener('resize', measureRestingLayout);
  }, [layoutVersion, measureRestingLayout]);

  // Report resting Dock hit-box ONLY when structure changes
  useEffect(() => {
    if (!isNative) return;
    const leftCount = (w.start ? 1 : 0) + (w.search ? 1 : 0) + (w.taskView ? 1 : 0);
    const rightIconCount = (w.recycleBin ? 1 : 0) + (w.showDesktop ? 1 : 0);
    const sysExtra =
      (w.trayIcons ? 42 : 0) + (w.systemStatus ? 116 : 0) + (w.clockDate ? 90 : 0);
    const totalIcons = pinnedApps.length + runningOnlyApps.length + leftCount + rightIconCount;
    const estimatedBarWidth = Math.max(
      260,
      totalIcons * (settings.dockIconSize + 8) + sysExtra + 120
    );
    const baseHeight = settings.dockIconSize + 24;
    const maxMagHeight = settings.dockMagnificationEnabled
      ? Math.round(settings.dockIconSize * settings.dockMagnificationScale) + 56
      : baseHeight + 36;
    const menuOpen = Boolean(activeContextApp);

    sendHostCommand('dock:hitRect', {
      visible: isVisible,
      trayOpen,
      contextMenuOpen: menuOpen,
      barWidth: estimatedBarWidth,
      hoverWidth: estimatedBarWidth + (settings.dockMagnificationEnabled ? 220 : 32),
      barHeight: menuOpen ? baseHeight + 280 : baseHeight + 24,
      hoverHeight: menuOpen ? baseHeight + 290 : Math.max(baseHeight + 48, maxMagHeight),
    });
  }, [
    isNative,
    isVisible,
    trayOpen,
    activeContextApp,
    pinnedApps.length,
    runningOnlyApps.length,
    settings.dockIconSize,
    settings.dockMagnificationEnabled,
    settings.dockMagnificationScale,
    w,
  ]);

  // Sync GPU blur pill strictly for the popup right-click menu when open
  useNativeGlassSync(contextMenuRef, 'glass:menu', {
    enabled: isNative && settings.dockTheme !== 'pitch',
    visible: Boolean(activeContextApp && contextMenu),
    radius: 14,
    wakeKey: `${activeContextApp?.id ?? ''}-${contextMenu?.x ?? 0}-${settings.dockTheme}`,
  });

  const dockBehindWindows =
    settings.dockVisibilityMode === 'always' && settings.dockAllowWindowsAbove;

  const themeClass =
    settings.dockTheme === 'liquid'
      ? 'dock-theme-liquid'
      : settings.dockTheme === 'pitch'
        ? 'dock-theme-pitch'
        : 'dock-theme-frosted';

  const contextThemeClass =
    settings.dockTheme === 'liquid'
      ? 'dock-context-liquid'
      : settings.dockTheme === 'pitch'
        ? 'dock-context-pitch'
        : 'dock-context-frosted';

  const padY = 12;
  const dockBarHeight = settings.dockIconSize + padY * 2;

  // Build deterministic sequential slot indices & labels for this render
  let nextSlot = 0;
  const labels: string[] = [];
  const allocSlot = (label = '') => {
    const idx = nextSlot++;
    labels[idx] = label;
    return idx;
  };

  const startSlot = w.start ? allocSlot('Windows Start') : -1;
  const searchSlot = w.search ? allocSlot('Search') : -1;
  const taskViewSlot = w.taskView ? allocSlot('Task View') : -1;
  const leftDivSlot = hasLeftWidgets ? allocSlot('') : -1;

  const pinnedSlots = pinnedApps.map((a) => allocSlot(a.name));
  const runDivSlot = runningOnlyApps.length > 0 && pinnedApps.length > 0 ? allocSlot('') : -1;
  const runningSlots = runningOnlyApps.map((a) => allocSlot(a.name));

  const recycleDivSlot = w.recycleBin ? allocSlot('') : -1;
  const recycleSlot = w.recycleBin ? allocSlot('Recycle Bin') : -1;

  const sysDivSlot = hasSystemWidgets ? allocSlot('') : -1;
  const sysClusterSlot = hasSystemWidgets ? allocSlot('') : -1;

  const showDeskDivSlot = w.showDesktop ? allocSlot('') : -1;
  const showDeskSlot = w.showDesktop ? allocSlot('Show Desktop') : -1;

  slotLabelsRef.current = labels;
  if (slotElsRef.current.length > nextSlot) {
    slotElsRef.current.length = nextSlot;
    btnElsRef.current.length = nextSlot;
  }

  return (
    <div
      style={{ bottom: isNative ? dockBottomInsetPx : 0 }}
      className={`fixed left-0 right-0 ${
        dockBehindWindows ? 'z-[5]' : 'z-30'
      } pointer-events-none flex flex-col items-center`}
    >
      {/* Subtle Dock action confirmation toast */}
      <AnimatePresence>
        {dockStatusToast && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            style={{ marginBottom: dockBarHeight + 24 }}
            className="px-3 py-1 rounded-full bg-black/88 border border-white/15 text-[11.5px] font-medium text-white shadow-lg"
          >
            {dockStatusToast}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom hover catch zone when Dock is auto-hidden */}
      {!suppressed && (
        <div
          onMouseEnter={revealDock}
          onMouseLeave={scheduleHideDock}
          className="fixed bottom-0 left-1/2 -translate-x-1/2 w-[560px] max-w-[92vw] h-[18px] pointer-events-auto flex items-end justify-center pb-1"
        >
          {!isVisible && !isNative && (
            <button
              type="button"
              onClick={revealDock}
              aria-label="Reveal Dock"
              className="w-[110px] h-[4px] rounded-full bg-black/45 border border-white/40 hover:bg-black/70 transition-colors"
            />
          )}
        </div>
      )}

      {/* Persistent GPU-accelerated Dock shell (never unmounted so Auto-Hide wake is 0.01ms!) */}
      <nav
        ref={shellRef}
        aria-label="Application Dock"
        onMouseEnter={revealDock}
        onMouseMove={(e) => {
          if (!activeContextApp) {
            targetMouseXRef.current = e.clientX;
            wakeAnimationLoop();
          }
        }}
        onMouseLeave={() => {
          resetMouseMagnification();
          if (isNative) {
            sendHostCommand('dock:hoverEnd');
          }
          if (!activeContextApp) {
            scheduleHideDock();
          }
        }}
        style={{
          height: dockBarHeight,
          paddingBottom: padY,
          bottom: 12,
          left: '50%',
          transform: 'translate3d(-50%, 0, 0)',
        }}
        className="fixed overflow-visible flex items-end justify-center"
      >
        {/* Web Preview Studio Glass Pill (in native mode, unified DirectComposition GPU pill owns blur + rim!) */}
        {!isNative && (
          <div
            ref={glassPillRef}
            aria-hidden="true"
            style={{
              height: dockBarHeight,
              left: '50%',
              transformOrigin: '50% 50%',
              transform: 'translate3d(-50%, 0, 0)',
            }}
            className={`pointer-events-none absolute bottom-0 rounded-[22px] ${themeClass}`}
          />
        )}

        {/* Shared GPU-positioned hover tooltip */}
        <div
          ref={tooltipRef}
          aria-hidden="true"
          style={{
            opacity: 0,
            left: '50%',
            bottom: dockBarHeight,
            transform: 'translate3d(-50%, -10px, 0)',
            transition: 'opacity 110ms ease-out',
          }}
          className="pointer-events-none absolute px-2.5 py-1 rounded-[8px] bg-black/90 border border-white/15 text-[11.5px] font-medium text-white whitespace-nowrap shadow-lg z-40"
        >
          <span ref={tooltipTextRef} />
        </div>

        {/* Resting icon/widget row (fixed dimensions -> zero layout thrashing!) */}
        <div ref={rowRef} className="relative z-10 flex items-end px-3.5">
          {/* Right-click context menu matching active Dock theme */}
          <AnimatePresence>
            {activeContextApp && contextMenu && (
              <motion.div
                ref={contextMenuRef}
                role="menu"
                aria-label={`${activeContextApp.name} options`}
                initial={{ opacity: 0, y: 8, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.96 }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                style={{ left: contextMenu.x }}
                className={`absolute bottom-[calc(100%+18px)] -translate-x-1/2 w-[212px] rounded-[14px] p-1.5 z-50 text-white ${contextThemeClass} ${
                  isNative ? 'mw-native-surface' : ''
                }`}
                onContextMenu={(e) => e.preventDefault()}
              >
                <div className="flex items-center gap-2 px-2.5 py-1.5 mb-1 border-b border-white/10">
                  <div className="w-4 h-4 shrink-0 flex items-center justify-center">
                    {activeContextApp.iconDataUrl ? (
                      <img
                        src={activeContextApp.iconDataUrl}
                        alt=""
                        width={16}
                        height={16}
                        className="w-4 h-4 object-contain rounded-[3px]"
                      />
                    ) : (
                      <DockAppGlyph iconKey={activeContextApp.iconKey} size={15} />
                    )}
                  </div>
                  <span className="text-[12px] font-semibold text-white truncate flex-1">
                    {activeContextApp.name}
                  </span>
                </div>

                {activeContextApp.isRunning ? (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        clickDockApp(activeContextApp.id);
                        setContextMenu(null);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-[12.5px] font-medium text-white hover:bg-white/14 transition-colors"
                    >
                      Switch to Window
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        openNewDockAppWindow(activeContextApp.id);
                        setContextMenu(null);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-[12.5px] font-medium text-white hover:bg-white/14 transition-colors"
                    >
                      New Window
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        minimizeDockApp(activeContextApp.id);
                        setContextMenu(null);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-[12.5px] font-medium text-white hover:bg-white/14 transition-colors"
                    >
                      Minimize
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      clickDockApp(activeContextApp.id);
                      setContextMenu(null);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-[12.5px] font-medium text-white hover:bg-white/14 transition-colors"
                  >
                    Open
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    togglePinDockApp(activeContextApp.id);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-[12.5px] font-medium text-white hover:bg-white/14 transition-colors"
                >
                  {activeContextApp.isPinned ? 'Unpin from Dock' : 'Pin to Dock'}
                </button>

                {activeContextApp.isRunning && (
                  <>
                    <div className="my-1 border-t border-white/10" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeDockApp(activeContextApp.id);
                        setContextMenu(null);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-[12.5px] font-medium text-white hover:bg-white/14 transition-colors"
                    >
                      Close Window
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        endTaskDockApp(activeContextApp.id);
                        setContextMenu(null);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-[8px] text-[12.5px] font-semibold text-[#FF7A72] hover:bg-[#D9261C] hover:text-white transition-colors"
                    >
                      End Task
                    </button>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* 1. Left Utility Widgets: Start, Search, Task View */}
          {hasLeftWidgets && (
            <>
              <div className="flex items-end gap-1">
                {w.start && (
                  <DockIconSlot
                    slotIndex={startSlot}
                    label="Windows Start"
                    baseSize={settings.dockIconSize}
                    registerSlot={registerSlot}
                    onHoverChange={handleSlotHoverChange}
                    onClick={triggerWindowsStart}
                  >
                    <WindowsStartIcon
                      size={Math.round(settings.dockIconSize * 0.8)}
                      className="w-[78%] h-[78%] text-white"
                    />
                  </DockIconSlot>
                )}

                {w.search && (
                  <DockIconSlot
                    slotIndex={searchSlot}
                    label="Search"
                    baseSize={settings.dockIconSize}
                    registerSlot={registerSlot}
                    onHoverChange={handleSlotHoverChange}
                    onClick={triggerSearch}
                  >
                    <SearchIcon
                      size={Math.round(settings.dockIconSize * 0.64)}
                      className="w-[62%] h-[62%] text-white"
                    />
                  </DockIconSlot>
                )}

                {w.taskView && (
                  <DockIconSlot
                    slotIndex={taskViewSlot}
                    label="Task View"
                    baseSize={settings.dockIconSize}
                    registerSlot={registerSlot}
                    onHoverChange={handleSlotHoverChange}
                    onClick={triggerTaskView}
                  >
                    <TaskViewIcon
                      size={Math.round(settings.dockIconSize * 0.66)}
                      className="w-[66%] h-[66%] text-white"
                    />
                  </DockIconSlot>
                )}
              </div>

              <StaticShiftSlot
                slotIndex={leftDivSlot}
                registerSlot={registerSlot}
                style={{ height: settings.dockIconSize }}
                className="relative z-10 flex items-center justify-center mx-2.5 shrink-0"
              >
                <span
                  style={{ width: 2, minWidth: 2 }}
                  className="block h-7 rounded-full bg-white/38 shrink-0"
                />
              </StaticShiftSlot>
            </>
          )}

          {/* 2. Pinned Apps */}
          {pinnedApps.length > 0 && (
            <div className="flex items-end gap-1.5">
              {pinnedApps.map((app, i) => (
                <DockIconSlot
                  key={app.id}
                  slotIndex={pinnedSlots[i]}
                  label={app.name}
                  baseSize={settings.dockIconSize}
                  isRunning={app.isRunning}
                  isFocused={app.isFocused}
                  badgeCount={settings.dockShowNotificationBadges ? app.badgeCount : undefined}
                  registerSlot={registerSlot}
                  onHoverChange={handleSlotHoverChange}
                  onClick={() => {
                    setContextMenu(null);
                    clickDockApp(app.id);
                  }}
                  onContextMenu={(e) => openAppContextMenu(e, app)}
                >
                  {app.iconDataUrl ? (
                    <img
                      src={app.iconDataUrl}
                      alt=""
                      width={128}
                      height={128}
                      draggable={false}
                      className="w-full h-full object-contain rounded-[10px]"
                    />
                  ) : (
                    <DockAppGlyph iconKey={app.iconKey} size={settings.dockIconSize - 4} />
                  )}
                </DockIconSlot>
              ))}
            </div>
          )}

          {/* 3. Currently Running Unpinned Apps */}
          {runningOnlyApps.length > 0 && (
            <>
              {runDivSlot >= 0 && (
                <StaticShiftSlot
                  slotIndex={runDivSlot}
                  registerSlot={registerSlot}
                  style={{ height: settings.dockIconSize }}
                  className="relative z-10 flex items-center justify-center mx-2.5 shrink-0"
                >
                  <span
                    style={{ width: 2, minWidth: 2 }}
                    className="block h-7 rounded-full bg-white/38 shrink-0"
                  />
                </StaticShiftSlot>
              )}
              <div className="flex items-end gap-1.5">
                {runningOnlyApps.map((app, i) => (
                  <DockIconSlot
                    key={app.id}
                    slotIndex={runningSlots[i]}
                    label={app.name}
                    baseSize={settings.dockIconSize}
                    isRunning={app.isRunning}
                    isFocused={app.isFocused}
                    badgeCount={settings.dockShowNotificationBadges ? app.badgeCount : undefined}
                    registerSlot={registerSlot}
                    onHoverChange={handleSlotHoverChange}
                    onClick={() => {
                      setContextMenu(null);
                      clickDockApp(app.id);
                    }}
                    onContextMenu={(e) => openAppContextMenu(e, app)}
                  >
                    {app.iconDataUrl ? (
                      <img
                        src={app.iconDataUrl}
                        alt=""
                        width={128}
                        height={128}
                        draggable={false}
                        className="w-full h-full object-contain rounded-[10px]"
                      />
                    ) : (
                      <DockAppGlyph iconKey={app.iconKey} size={settings.dockIconSize - 4} />
                    )}
                  </DockIconSlot>
                ))}
              </div>
            </>
          )}

          {/* 4. Recycle Bin */}
          {w.recycleBin && (
            <>
              <StaticShiftSlot
                slotIndex={recycleDivSlot}
                registerSlot={registerSlot}
                style={{ height: settings.dockIconSize }}
                className="relative z-10 flex items-center justify-center mx-2.5 shrink-0"
              >
                <span
                  style={{ width: 2, minWidth: 2 }}
                  className="block h-7 rounded-full bg-white/38 shrink-0"
                />
              </StaticShiftSlot>
              <DockIconSlot
                slotIndex={recycleSlot}
                label="Recycle Bin"
                baseSize={settings.dockIconSize}
                registerSlot={registerSlot}
                onHoverChange={handleSlotHoverChange}
                onClick={triggerRecycleBin}
              >
                <img
                  src={recycleBinIconUrl ?? './assets/dock/recyclebin.webp'}
                  alt=""
                  width={128}
                  height={128}
                  draggable={false}
                  className="w-full h-full object-contain"
                />
              </DockIconSlot>
            </>
          )}

          {/* 5. Optional System Widgets: Tray Icons | Network, Volume & Battery | Time & Date */}
          {hasSystemWidgets && (
            <>
              <StaticShiftSlot
                slotIndex={sysDivSlot}
                registerSlot={registerSlot}
                style={{ height: settings.dockIconSize }}
                className="relative z-10 flex items-center justify-center mx-2.5 shrink-0"
              >
                <span
                  style={{ width: 2, minWidth: 2 }}
                  className="block h-7 rounded-full bg-white/38 shrink-0"
                />
              </StaticShiftSlot>
              <StaticShiftSlot
                slotIndex={sysClusterSlot}
                registerSlot={registerSlot}
                style={{ height: settings.dockIconSize }}
                className="relative z-10 flex items-center gap-1.5 shrink-0 text-white"
              >
                {w.trayIcons && (
                  <div className="relative flex items-center">
                    <AnimatePresence>
                      {trayOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: 8, scale: 0.94 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 6, scale: 0.95 }}
                          transition={{ duration: 0.16 }}
                          className="absolute bottom-[calc(100%+18px)] left-1/2 -translate-x-1/2 px-2.5 py-2 rounded-[12px] bg-[#101016]/94 backdrop-blur-[16px] shadow-xl flex items-center gap-2 whitespace-nowrap z-40"
                        >
                          <span className="px-1.5 py-0.5 rounded-[6px] bg-white/10 text-[10.5px] font-semibold text-white">
                            MW
                          </span>
                          <span className="px-1.5 py-0.5 rounded-[6px] bg-white/10 text-[10.5px] font-medium text-[#D2D2DC]">
                            Audio
                          </span>
                          <span className="px-1.5 py-0.5 rounded-[6px] bg-white/10 text-[10.5px] font-medium text-[#D2D2DC]">
                            Security
                          </span>
                        </motion.div>
                      )}
                    </AnimatePresence>
                    <button
                      type="button"
                      onClick={() => setTrayOpen((v) => !v)}
                      aria-label="Toggle System Tray icons"
                      aria-expanded={trayOpen}
                      title="System Tray"
                      className="w-8 h-9 rounded-[10px] hover:bg-white/14 flex items-center justify-center text-white transition-colors"
                    >
                      <ChevronUpIcon
                        size={15}
                        className={`transition-transform duration-200 ${
                          trayOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  </div>
                )}

                {w.systemStatus && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isNative) {
                        sendHostCommand('island:openTab', 'control');
                      } else {
                        setActiveTab('control');
                        setIslandVisible(true);
                        setIslandExpanded(true);
                      }
                    }}
                    aria-label="Open Network, Volume and Battery controls"
                    title={`Wi-Fi ${control.wifiEnabled ? 'On' : 'Off'}, Volume ${control.volume}%, Battery ${control.batteryPercent ?? 86}%`}
                    className="h-9 px-2.5 rounded-[11px] hover:bg-white/14 flex items-center gap-2 text-white transition-colors shrink-0"
                  >
                    <WifiIcon
                      size={14}
                      className={control.wifiEnabled ? 'text-white' : 'text-white/45'}
                    />
                    <VolumeIcon size={14} level={control.volume} className="text-white" />
                    <span className="flex items-center gap-1 text-[11px] font-semibold tabular-nums">
                      <BatteryIcon size={15} />
                      <span>{control.batteryPercent ?? 86}%</span>
                    </span>
                  </button>
                )}

                {w.clockDate && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isNative) {
                        sendHostCommand('island:toggleFromDock');
                      } else {
                        setIslandVisible(true);
                        setIslandExpanded(!islandExpanded);
                      }
                    }}
                    aria-label="Time and Date"
                    title="Toggle Dynamic Island"
                    className="h-10 px-2.5 rounded-[11px] hover:bg-white/14 flex flex-col items-end justify-center leading-tight text-white transition-colors shrink-0"
                  >
                    <span className="text-[12.5px] font-semibold tabular-nums">
                      {formatClock(now)}
                    </span>
                    <span className="text-[10px] font-medium text-white/85 whitespace-nowrap">
                      {formatDayAndDate(now)}
                    </span>
                  </button>
                )}
              </StaticShiftSlot>
            </>
          )}

          {/* 6. Show Desktop */}
          {w.showDesktop && (
            <>
              <StaticShiftSlot
                slotIndex={showDeskDivSlot}
                registerSlot={registerSlot}
                style={{ height: settings.dockIconSize }}
                className="relative z-10 flex items-center justify-center mx-2.5 shrink-0"
              >
                <span
                  style={{ width: 2, minWidth: 2 }}
                  className="block h-7 rounded-full bg-white/38 shrink-0"
                />
              </StaticShiftSlot>
              <DockIconSlot
                slotIndex={showDeskSlot}
                label="Show Desktop"
                baseSize={settings.dockIconSize}
                registerSlot={registerSlot}
                onHoverChange={handleSlotHoverChange}
                onClick={triggerShowDesktop}
              >
                <DesktopIcon
                  size={Math.round(settings.dockIconSize * 0.6)}
                  className="w-[62%] h-[62%] text-white"
                />
              </DockIconSlot>
            </>
          )}
        </div>
      </nav>
    </div>
  );
};
