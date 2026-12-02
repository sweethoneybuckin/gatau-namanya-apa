import { useEffect, useRef, useState } from 'react';

/**
 * Provides continuous 60fps fractional remaining seconds so SVG progress rings
 * and the collapsed Dynamic Island perimeter border sweep smoothly every frame.
 */
export function useSmoothRemaining(remainingSec: number, isRunning: boolean): number {
  const [smoothSec, setSmoothSec] = useState(remainingSec);
  const anchorSecRef = useRef(remainingSec);
  const anchorTimeRef = useRef(performance.now());

  useEffect(() => {
    anchorSecRef.current = remainingSec;
    anchorTimeRef.current = performance.now();
    setSmoothSec(remainingSec);
  }, [remainingSec]);

  useEffect(() => {
    if (!isRunning) return;
    anchorTimeRef.current = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsedSec = Math.min(1, Math.max(0, (now - anchorTimeRef.current) / 1000));
      setSmoothSec(Math.max(0, anchorSecRef.current - elapsedSec));
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isRunning, remainingSec]);

  return smoothSec;
}
