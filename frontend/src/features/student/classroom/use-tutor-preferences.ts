"use client";

import { useEffect, useState } from "react";

import { api, unwrap } from "@/lib/api/client";
import type { TutorCatalog, TutorPreferences } from "@/lib/api/types";

import type { SessionState } from "../lib/use-lesson-session";

/**
 * How the tutor teaches (personality, intensity, style, pace, the student's own wishes).
 * Remembered in this browser and used when a lesson starts; during a lesson every change is also
 * sent to the session, so the next thing the tutor says uses it. The server is the source of
 * truth for a running lesson.
 */

const KEY = "classroom-tutor-preferences";
export const PERSONALITIES = [
  ["supportive_friend", "Supportive best friend"],
  ["playful_savage", "Playful savage"],
  ["juicy_gossip", "Juicy tea"],
  ["professional_teacher", "Professional teacher"],
  ["exam_focused", "Exam-focused tutor"],
] as const;
export type Personality = (typeof PERSONALITIES)[number][0];

export type TutorPrefs = {
  personality: Personality;
  intensity: number;
  pace: NonNullable<TutorPreferences["pace"]>;
  teaching_style: TutorPreferences["teaching_style"] | null;
  custom_instructions: string | null;
  /** 18+ opt-in: occasional mild swearing about the situation or mistake. Off = school-safe. */
  mild_language: boolean;
};

const DEFAULTS: TutorPrefs = {
  personality: "supportive_friend",
  intensity: 2,
  pace: "auto",
  teaching_style: null,
  custom_instructions: null,
  mild_language: false,
};

function read(): TutorPrefs {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (value && typeof value === "object") {
      const merged = { ...DEFAULTS, ...(value as Partial<TutorPrefs>) };
      if (PERSONALITIES.some(([id]) => id === merged.personality)) return merged;
    }
  } catch {
    // Unreadable or blocked storage: the defaults.
  }
  return DEFAULTS;
}

function write(prefs: TutorPrefs) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Kept for this page only.
  }
}

export function useTutorPreferences(session: SessionState) {
  const [prefs, setPrefs] = useState<TutorPrefs>(DEFAULTS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** True when part of the student's own wishes was left out for safety. */
  const [adjusted, setAdjusted] = useState(false);
  const active = session.status === "active" ? session.session : null;
  const running = active?.tutor?.preferences ?? null;
  const sessionId = active?.session_id ?? null;

  // A running lesson knows how it is being taught; otherwise use what this browser remembers.
  const [loadedFor, setLoadedFor] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (loadedFor === sessionId) return;
    const next: TutorPrefs = running
      ? {
          personality: (running.personality ?? DEFAULTS.personality) as Personality,
          intensity: running.intensity ?? DEFAULTS.intensity,
          pace: running.pace ?? DEFAULTS.pace,
          teaching_style: running.teaching_style ?? null,
          custom_instructions: running.custom_instructions ?? null,
          mild_language: running.mild_language ?? false,
        }
      : read();
    // Deferred so server and first client render agree (storage is client-only).
    const id = window.setTimeout(() => {
      setPrefs(next);
      setLoadedFor(sessionId);
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadedFor, running, sessionId]);

  async function update(change: Partial<TutorPrefs>): Promise<void> {
    const before = prefs;
    const next = { ...prefs, ...change };
    setPrefs(next);
    write(next);
    setError(null);
    if (!active) return;
    setSaving(true);
    try {
      const state = await unwrap(
        api.PATCH("/api/v1/instructor/sessions/{session_id}/tutor", {
          params: { path: { session_id: active.session_id } },
          body: { student_id: active.student_id, ...change },
        }),
      );
      setAdjusted(state.custom_instructions_adjusted ?? false);
    } catch {
      setPrefs(before);
      write(before);
      setError("That change couldn't be saved. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  return { prefs, update, saving, error, adjusted };
}

export type TutorPreferencesApi = ReturnType<typeof useTutorPreferences>;

export function useTutorCatalog(enabled: boolean): TutorCatalog | null {
  const [catalog, setCatalog] = useState<TutorCatalog | null>(null);
  useEffect(() => {
    if (!enabled || catalog) return;
    let live = true;
    unwrap(api.GET("/api/v1/instructor/tutor/catalog"))
      .then((c) => live && setCatalog(c))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [catalog, enabled]);
  return catalog;
}
