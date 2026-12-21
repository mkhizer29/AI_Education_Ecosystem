"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

function subscribeMotion(onChange: () => void) {
  const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  mq?.addEventListener?.("change", onChange);
  return () => mq?.removeEventListener?.("change", onChange);
}

/** True when the student's device asks for reduced motion. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeMotion,
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
    () => false,
  );
}

/**
 * Sweeps one parameter from `min` to `max` and back (ping-pong) with requestAnimationFrame,
 * calling `onValue` each frame. Stops on `stop()`, on unmount, and never runs when the device
 * prefers reduced motion.
 */
export function useParameterAnimation(onValue: (name: string, value: number) => void) {
  const [animating, setAnimating] = useState<string | null>(null);
  const frame = useRef<number | null>(null);
  const onValueRef = useRef(onValue);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    onValueRef.current = onValue;
  }, [onValue]);

  const stop = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    setAnimating(null);
  }, []);

  const start = useCallback(
    (name: string, min: number, max: number, periodMs = 4000) => {
      if (reducedMotion) return;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      setAnimating(name);
      const t0 = performance.now();
      const tick = (now: number) => {
        const phase = ((now - t0) % periodMs) / periodMs; // 0..1
        const tri = phase < 0.5 ? phase * 2 : 2 - phase * 2; // 0 -> 1 -> 0
        const eased = (1 - Math.cos(Math.PI * tri)) / 2;
        onValueRef.current(name, Math.round((min + (max - min) * eased) * 100) / 100);
        frame.current = requestAnimationFrame(tick);
      };
      frame.current = requestAnimationFrame(tick);
    },
    [reducedMotion],
  );

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  return { animating, start, stop, reducedMotion };
}
