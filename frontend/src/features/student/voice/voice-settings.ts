"use client";

import { useSyncExternalStore } from "react";

import { preferredVoiceURI, setPreferredVoiceURI } from "./speech-synthesis";

/**
 * How the tutor sounds, chosen by the student and remembered in this browser. Independent of the
 * character and of the personality: `voiceId: null` means "the personality's own voice".
 */
export type VoiceSettings = {
  /**
   * auto (Natural): the local voice when the server has one and it keeps up, else the browser's.
   * expressive: the acted cloud voice (Orpheus / Gemini) when set up. browser (Smooth): always
   * the browser's.
   */
  engine: "auto" | "browser" | "expressive";
  bilingual: boolean;
  /** Natural voice ID, or null for the personality's own voice. */
  voiceId: string | null;
  /** Browser voice (voiceURI), or null for automatic. */
  browserVoice: string | null;
  /** Speed multiplier on top of the personality's pace. */
  rate: number;
};

const KEY = "classroom-voice-settings";
const EVENT = "classroom:voice-settings";
export const MIN_RATE = 0.7;
export const MAX_RATE = 1.3;
const DEFAULTS: VoiceSettings = { engine: "auto", bilingual: false, voiceId: null, browserVoice: null, rate: 1 };
let memory: Partial<VoiceSettings> = {};
let cache: { raw: string | null; value: VoiceSettings } | null = null;

function parse(raw: string | null): VoiceSettings {
  let stored: Partial<VoiceSettings> = {};
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (value && typeof value === "object") stored = value as Partial<VoiceSettings>;
  } catch {
    // Unreadable settings: use the defaults.
  }
  const merged = { ...DEFAULTS, ...memory, ...stored };
  return {
    bilingual: merged.bilingual === true,
    engine: merged.engine === "browser" || merged.engine === "expressive" ? merged.engine : "auto",
    voiceId: typeof merged.voiceId === "string" ? merged.voiceId : null,
    browserVoice: preferredVoiceURI() ?? memory.browserVoice ?? null,
    rate: typeof merged.rate === "number" ? Math.min(MAX_RATE, Math.max(MIN_RATE, merged.rate)) : 1,
  };
}

/** The current settings (a stable object until they change). */
export function readVoiceSettings(): VoiceSettings {
  let raw: string | null = null;
  try {
    raw = `${window.localStorage.getItem(KEY) ?? ""}`;
  } catch {
    // Storage blocked: `memory` keeps the choice until the page reloads.
  }
  const stamp = `${raw}|${preferredVoiceURI() ?? ""}|${JSON.stringify(memory)}`;
  if (!cache || cache.raw !== stamp) cache = { raw: stamp, value: parse(raw || null) };
  return cache.value;
}

export function updateVoiceSettings(change: Partial<VoiceSettings>): void {
  const next = { ...readVoiceSettings(), ...change };
  memory = next;
  setPreferredVoiceURI(next.browserVoice);
  try {
    const { engine, voiceId, rate, bilingual } = next;
    window.localStorage.setItem(KEY, JSON.stringify({ engine, voiceId, rate, bilingual }));
  } catch {
    // see readVoiceSettings
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useVoiceSettings(): VoiceSettings {
  return useSyncExternalStore(subscribe, readVoiceSettings, () => DEFAULTS);
}
