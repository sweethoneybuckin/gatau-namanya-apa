import { useEffect, useRef, type RefObject } from 'react';
import { sendHostCommand } from '../lib/bridge';

interface GlassSyncOptions {
  enabled: boolean;
  visible: boolean;
  radius: number;
  /** Increment or change whenever an animation/hover starts to wake 60fps rect tracking briefly. */
  wakeKey: string | number;
  /** Keep tracking continuously while true (e.g., while pointer hovers the Dock). */
  continuous?: boolean;
}

/**
 * Keeps the Windows 11 hardware DirectComposition GPU blur pill strictly aligned
 * to a DOM glass element (Dynamic Island, Dock bar, or Dock context menu).
 * - Zero IPC/CPU cost at rest: automatically sleeps 220ms after geometry stops changing.
 * - During animations or Dock hover magnification, sends sub-pixel rect updates at 60fps.
 */
export function useNativeGlassSync(
  ref: RefObject<HTMLElement | null>,
  commandName: 'glass:island' | 'glass:dock' | 'glass:menu',
  options: GlassSyncOptions
): void {
  const { enabled, visible, radius, wakeKey, continuous = false } = options;
  const lastSentRef = useRef<string>('');

  useEffect(() => {
    if (!enabled) return;

    const sendHidden = () => {
      const sig = 'hidden';
      if (lastSentRef.current !== sig) {
        lastSentRef.current = sig;
        sendHostCommand(commandName, { visible: false, x: 0, y: 0, w: 0, h: 0, r: 0, opacity: 0 });
      }
    };

    let rafId: number | null = null;
    let lastChangeTs = performance.now();
    let disposed = false;

    const sampleAndPush = (now: number) => {
      if (disposed) return;
      const el = ref.current;
      if (!el) {
        sendHidden();
        return;
      }

      const rect = el.getBoundingClientRect();
      const computedStyle = window.getComputedStyle(el);
      const opacity = Number.parseFloat(computedStyle.opacity || '1');
      const cssRadius = Number.parseFloat(computedStyle.borderTopLeftRadius || String(radius));
      const effectiveRadius = Number.isFinite(cssRadius) && cssRadius > 0 ? cssRadius : radius;

      const rx = Math.round(rect.left * 2) / 2;
      const ry = Math.round(rect.top * 2) / 2;
      const rw = Math.round(rect.width * 2) / 2;
      const rh = Math.round(rect.height * 2) / 2;
      const rr = Math.round(effectiveRadius * 2) / 2;
      const ro = Math.round(Math.max(0, Math.min(1, opacity)) * 100) / 100;
      const onScreen =
        rw > 4 &&
        rh > 4 &&
        ro > 0.02 &&
        ry + rh > 0 &&
        ry < window.innerHeight;

      const sig = onScreen ? `${rx}|${ry}|${rw}|${rh}|${rr}|${ro}` : 'hidden';
      if (sig !== lastSentRef.current) {
        lastSentRef.current = sig;
        lastChangeTs = now;
        if (onScreen) {
          sendHostCommand(commandName, {
            visible: true,
            x: rx,
            y: ry,
            w: rw,
            h: rh,
            r: rr,
            opacity: ro,
          });
        } else {
          sendHostCommand(commandName, { visible: false, x: 0, y: 0, w: 0, h: 0, r: 0, opacity: 0 });
        }
      }

      // Keep tracking smoothly through Framer Motion entrance/exit/morph animations or while hovering
      if (continuous || now - lastChangeTs < 700) {
        rafId = window.requestAnimationFrame(sampleAndPush);
      } else {
        rafId = null;
      }
    };

    const wake = () => {
      if (disposed) return;
      lastChangeTs = performance.now();
      if (rafId === null) {
        rafId = window.requestAnimationFrame(sampleAndPush);
      }
    };

    wake();

    const ro =
      typeof ResizeObserver !== 'undefined' && ref.current
        ? new ResizeObserver(() => wake())
        : null;
    if (ro && ref.current) {
      ro.observe(ref.current);
    }

    return () => {
      disposed = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      ro?.disconnect();
    };
  }, [enabled, visible, radius, wakeKey, continuous, commandName, ref]);

  useEffect(() => {
    if (!enabled) return;
    return () => {
      sendHostCommand(commandName, { visible: false, x: 0, y: 0, w: 0, h: 0, r: 0, opacity: 0 });
    };
  }, [enabled, commandName]);
}
