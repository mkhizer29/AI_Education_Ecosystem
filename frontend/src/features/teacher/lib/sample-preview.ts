"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * "Preview with sample data" switch, persisted per browser.
 *
 * When ON, read endpoints that answer 501 (not implemented yet) render clearly labelled sample
 * data so the teacher UI can be demonstrated before P07–P10/P15 land. It never affects real
 * responses, other errors, or actions (uploads, questions, assignments always hit the backend).
 */
const STORAGE_KEY = "teacher.samplePreview";
const listeners = new Set<() => void>();
let memoryValue = false; // fallback when localStorage is unavailable (private mode, blocked)

function read(): boolean {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === null ? memoryValue : stored === "1";
  } catch {
    return memoryValue;
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useSamplePreview(): [enabled: boolean, setEnabled: (value: boolean) => void] {
  const enabled = useSyncExternalStore(subscribe, read, () => false);
  const setEnabled = useCallback((value: boolean) => {
    memoryValue = value;
    try {
      window.localStorage.setItem(STORAGE_KEY, value ? "1" : "0");
    } catch {
      // storage blocked: the in-memory value still applies for this tab
    }
    listeners.forEach((listener) => listener());
  }, []);
  return [enabled, setEnabled];
}
