import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useApp } from '../context/AppContext';
import { AppleCursorIcon } from './Icons';

/**
 * Safe macOS-style Cursor Locator overlay.
 * Enlarges a temporary click-through pointer at cursor coordinates on:
 * 1. Moving after idle threshold
 * 2. Rapid mouse shake (direction reversals within 420ms)
 * Never modifies Windows system cursor files or registry.
 */
export const CursorLocatorOverlay: React.FC = () => {
  const { settings, cursorPulseNonce } = useApp();
  const [active, setActive] = useState(false);
  const [pos, setPos] = useState({ x: window.innerWidth / 2, y: window.innerHeight / 2 });

  const lastMoveAtRef = useRef<number>(Date.now());
  const lastXRef = useRef<number>(0);
  const lastDirRef = useRef<number>(0);
  const reversalsRef = useRef<number[]>([]);
  const hideTimerRef = useRef<number | null>(null);

  const triggerEnlarge = () => {
    setActive(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => setActive(false), 1100);
  };

  useEffect(() => {
    if (cursorPulseNonce > 0 && settings.cursorLocatorEnabled) {
      triggerEnlarge();
    }
  }, [cursorPulseNonce, settings.cursorLocatorEnabled]);

  useEffect(() => {
    if (!settings.cursorLocatorEnabled) {
      setActive(false);
      return;
    }

    const onMouseMove = (e: MouseEvent) => {
      const now = Date.now();
      setPos({ x: e.clientX, y: e.clientY });

      // 1. Wake from idle detection
      if (
        settings.cursorLocatorOnIdleWake &&
        now - lastMoveAtRef.current >= settings.cursorLocatorIdleSeconds * 1000
      ) {
        triggerEnlarge();
      }
      lastMoveAtRef.current = now;

      // 2. Rapid shake detection
      if (settings.cursorLocatorOnShake) {
        const dx = e.clientX - lastXRef.current;
        if (Math.abs(dx) > 16) {
          const dir = dx > 0 ? 1 : -1;
          if (lastDirRef.current !== 0 && dir !== lastDirRef.current) {
            reversalsRef.current = [...reversalsRef.current.filter((t) => now - t < 420), now];
            if (reversalsRef.current.length >= 3) {
              reversalsRef.current = [];
              triggerEnlarge();
            }
          }
          lastDirRef.current = dir;
          lastXRef.current = e.clientX;
        }
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [
    settings.cursorLocatorEnabled,
    settings.cursorLocatorIdleSeconds,
    settings.cursorLocatorOnIdleWake,
    settings.cursorLocatorOnShake,
  ]);

  const sizePx = Math.round(28 * settings.cursorLocatorScale);

  return (
    <AnimatePresence>
      {active && (
        <motion.div
          aria-hidden="true"
          initial={{ scale: 0.45, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.45, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 24 }}
          style={{
            left: pos.x - 10,
            top: pos.y - 6,
          }}
          className="fixed z-[100] pointer-events-none drop-shadow-[0_6px_18px_rgba(0,0,0,0.65)]"
        >
          <AppleCursorIcon size={sizePx} />
        </motion.div>
      )}
    </AnimatePresence>
  );
};
