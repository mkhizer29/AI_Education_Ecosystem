"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Per-browser "read replies aloud" setting. Off by default; stored only in this browser. */
const KEY = "aiee.read-aloud";
const EVENT = "aiee:read-aloud-change";
let memory = false; // used when localStorage is unavailable (private mode, blocked storage)

function read(): boolean {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === null ? memory : value === "on";
  } catch {
    return memory;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

/** True once the student has switched the voice on or off themselves in this browser. */
export function hasReadAloudChoice(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function useReadAloudPreference(): [boolean, (on: boolean) => void] {
  const enabled = useSyncExternalStore(subscribe, read, () => false);
  const setEnabled = useCallback((on: boolean) => {
    memory = on;
    try {
      window.localStorage.setItem(KEY, on ? "on" : "off");
    } catch {
      // storage blocked: `memory` keeps the choice until the page reloads
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [enabled, setEnabled];
}
