"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { api, unwrap } from "@/lib/api/client";
import type { SpeechCatalog } from "@/lib/api/types";
import { API_BASE_URL } from "@/lib/config";

import { setMouth } from "./mouth";
import { NaturalSpeech, type ClipRequest, type Line } from "./natural-speech";
import { getSpeechSynthesis, SpeechPlayer } from "./speech-synthesis";
import { useSpeechSynthesis } from "./use-speech-synthesis";
import { readVoiceSettings, useVoiceSettings } from "./voice-settings";

/**
 * The tutor's voice, whichever engine provides it. Used for lesson narration AND for previews, so
 * what a student hears in a preview is what the lesson sounds like.
 *
 * Natural voice (backend) when it is available and wanted; otherwise, or if a line fails or is too
 * slow, the browser's voice with the personality's rate and pitch. After two failures in a row the
 * rest of the visit uses the browser's voice, so a lesson never stalls on speech.
 */

/** Rate and pitch for the browser's voice: each personality differs, and tone shifts it. */
const BROWSER_VOICE: Record<string, { rate: number; pitch: number }> = {
  supportive_friend: { rate: 0.97, pitch: 1.12 },
  playful_savage: { rate: 1.14, pitch: 0.9 },
  juicy_gossip: { rate: 1.12, pitch: 1.32 },
  professional_teacher: { rate: 0.92, pitch: 1.0 },
  exam_focused: { rate: 1.06, pitch: 0.82 },
};
const TONE_SHIFT: Record<string, { rate: number; pitch: number }> = {
  celebrating: { rate: 0.1, pitch: 0.18 },
  playful: { rate: 0.05, pitch: 0.12 },
  encouraging: { rate: -0.02, pitch: 0.06 },
  curious: { rate: -0.06, pitch: 0.1 },
  serious: { rate: -0.06, pitch: -0.1 },
};

export function browserVoiceFor(personality: string | undefined, tone: string | undefined, speed = 1) {
  const base = BROWSER_VOICE[personality ?? ""] ?? { rate: 1, pitch: 1 };
  const shift = TONE_SHIFT[tone ?? ""] ?? { rate: 0, pitch: 0 };
  return {
    rate: Math.min(1.6, Math.max(0.6, (base.rate + shift.rate) * speed)),
    pitch: Math.min(1.8, Math.max(0.5, base.pitch + shift.pitch)),
  };
}

export type NarrationCallbacks = {
  onStart?: () => void;
  onProgress?: (share: number) => void;
  onDone?: (succeeded: boolean) => void;
};

const MAX_FAILURES = 2;

async function fetchClip(request: ClipRequest, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(`${API_BASE_URL}/api/v1/instructor/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: request.text,
      personality: request.personality,
      tone: request.tone,
      voice_id: request.voiceId,
      rate: request.rate,
      priority: request.priority ?? "now",
    }),
    signal,
  });
  if (response.status === 204) throw new Error("speech cancelled");
  if (!response.ok) throw new Error(`speech ${response.status}`);
  return response.blob();
}

/** The server's voices; null until known (or when it can't be reached). Asked once per page. */
let catalogRequest: Promise<SpeechCatalog> | null = null;
export function loadSpeechCatalog(): Promise<SpeechCatalog> {
  catalogRequest ??= unwrap(api.GET("/api/v1/instructor/speech/catalog")).catch((error: unknown) => {
    catalogRequest = null;
    throw error;
  });
  return catalogRequest;
}

/** Load the voice model in the background, once per page, when the natural voice will be used. */
let warmed = false;
export function warmNaturalVoice(): void {
  if (warmed) return;
  warmed = true;
  void fetch(`${API_BASE_URL}/api/v1/instructor/speech/catalog?warm=true`).catch(() => {
    warmed = false;
  });
}

export function useSpeechCatalog(): SpeechCatalog | null {
  const [catalog, setCatalog] = useState<SpeechCatalog | null>(null);
  useEffect(() => {
    let live = true;
    // In tests (and offline) there may be no such endpoint: the browser's voice is used.
    Promise.resolve()
      .then(loadSpeechCatalog)
      .then((c) => live && c && typeof c === "object" && "available" in c && setCatalog(c))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return catalog;
}

export function useNarrator() {
  const settings = useVoiceSettings();
  const catalog = useSpeechCatalog();
  const synthesis = useSpeechSynthesis();
  const naturalRef = useRef<NaturalSpeech | null>(null);
  const failures = useRef(0);
  const run = useRef(0);
  const [naturalId, setNaturalId] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [fellBack, setFellBack] = useState(false);

  const natural = Boolean(catalog?.available) && settings.engine === "auto" && !fellBack;
  const supported = natural || synthesis.supported;
  useEffect(() => {
    if (natural) warmNaturalVoice();
  }, [natural]);

  const engine = useCallback(() => {
    naturalRef.current ??= new NaturalSpeech(fetchClip);
    return naturalRef.current;
  }, []);

  useEffect(
    () => () => {
      naturalRef.current?.dispose();
      naturalRef.current = null;
      setMouth(null);
    },
    [],
  );

  const toRequest = (line: Line): ClipRequest => {
    const { voiceId, rate } = readVoiceSettings();
    return { ...line, voiceId, rate };
  };

  const { speak: browserSpeak, stop: browserStop, clearError } = synthesis;
  const speakWithBrowser = useCallback(
    (id: string, line: Line, text: string, cb: NarrationCallbacks, base: number): boolean =>
      browserSpeak(
        id,
        text,
        (succeeded) => cb.onDone?.(succeeded ?? true),
        browserVoiceFor(line.personality, line.tone, readVoiceSettings().rate),
        {
          language: line.language,
          onStart: () => base === 0 && cb.onStart?.(),
          onProgress: (share) => cb.onProgress?.(base + share * (1 - base)),
        },
      ),
    [browserSpeak],
  );

  const stop = useCallback(() => {
    run.current += 1;
    naturalRef.current?.stop();
    browserStop();
    setNaturalId(null);
    setPreparing(false);
  }, [browserStop]);

  /** Say one line. False when it can't be said at all (then nothing is called back). */
  const speak = useCallback(
    (id: string, line: Line, cb: NarrationCallbacks = {}): boolean => {
      stop();
      if (!natural || line.language) return speakWithBrowser(id, line, line.text, cb, 0);
      const token = run.current;
      const mine = () => token === run.current;
      setNaturalId(id);
      setPreparing(true);
      const clean = line.text.replace(/\s+/g, " ").trim();
      const ok = engine().speak(toRequest({ ...line, text: clean }), {
        onStart: () => {
          if (!mine()) return;
          failures.current = 0;
          setPreparing(false);
          cb.onStart?.();
        },
        onProgress: (share) => mine() && cb.onProgress?.(share),
        onDone: () => {
          if (!mine()) return;
          setNaturalId(null);
          cb.onDone?.(true);
        },
        onFail: (from) => {
          if (!mine()) return;
          failures.current += 1;
          setNaturalId(null);
          setPreparing(false);
          if (failures.current >= MAX_FAILURES) setFellBack(true);
          const base = from / Math.max(1, clean.length);
          if (!speakWithBrowser(id, line, clean.slice(from), cb, base)) {
            cb.onStart?.();
            cb.onDone?.(false);
          }
        },
      });
      if (!ok) {
        setNaturalId(null);
        setPreparing(false);
      }
      return ok;
    },
    [engine, natural, speakWithBrowser, stop],
  );

  /** Get the next lines ready while the current one is being said. */
  const prefetch = useCallback(
    (lines: Line[]) => {
      if (natural) engine().prefetch(lines.filter((l) => !l.language).map((l) => toRequest({ ...l, text: l.text.replace(/\s+/g, " ").trim() })));
    },
    [engine, natural],
  );

  const voiceName = natural
    ? (catalog?.voices?.find((v) => v.voice_id === settings.voiceId)?.name ?? null)
    : null;

  return {
    supported,
    /** "natural" (server), "browser", or "none" (text only). */
    mode: natural ? ("natural" as const) : synthesis.supported ? ("browser" as const) : ("none" as const),
    catalog,
    fellBack,
    preparing,
    voiceName,
    speakingId: naturalId ?? synthesis.speakingId,
    error: synthesis.error,
    speak,
    prefetch,
    stop,
    clearError,
  };
}

export type Narrator = ReturnType<typeof useNarrator>;
export { getSpeechSynthesis, SpeechPlayer };
