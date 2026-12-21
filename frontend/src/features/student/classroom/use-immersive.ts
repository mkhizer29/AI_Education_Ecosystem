"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/**
 * Full-screen classroom. Uses the browser's Fullscreen API on the classroom element; where that is
 * missing or refused, the same element is expanded to cover the page instead. Nothing is
 * re-mounted either way, so the lesson, narration and drafts carry on undisturbed.
 */
export type Immersive = "off" | "fullscreen" | "expanded";

export function useImmersive(ref: RefObject<HTMLElement | null>) {
  const [mode, setMode] = useState<Immersive>("off");
  const enteredAt = useRef(0);

  const enter = useCallback(async () => {
    const el = ref.current;
    if (!el) return;
    if (document.fullscreenEnabled !== false && typeof el.requestFullscreen === "function") {
      try {
        enteredAt.current = Date.now();
        // Some embedded browsers never answer the request: don't wait for them.
        await Promise.race([
          el.requestFullscreen({ navigationUI: "hide" }),
          new Promise((_, reject) => window.setTimeout(() => reject(new Error("no answer")), 1500)),
        ]);
        setMode(document.fullscreenElement ? "fullscreen" : "expanded");
        return;
      } catch {
        // Refused (embedded page, permissions): expand instead.
      }
    }
    setMode("expanded");
  }, [ref]);

  const exit = useCallback(async () => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Already out.
      }
    }
    setMode("off");
  }, []);

  // Escape (or the browser's own control) leaves real full screen.
  useEffect(() => {
    const onChange = () => {
      if (document.fullscreenElement) return;
      // Some embedded browsers accept full screen and drop it at once: expand instead of
      // silently doing nothing.
      const refused = Date.now() - enteredAt.current < 1000;
      setMode((m) => (m === "fullscreen" ? (refused ? "expanded" : "off") : m));
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // The expanded layout: Escape leaves it and the page behind doesn't scroll.
  useEffect(() => {
    if (mode !== "expanded") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setMode("off");
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [mode]);

  return { mode, active: mode !== "off", enter, exit };
}
