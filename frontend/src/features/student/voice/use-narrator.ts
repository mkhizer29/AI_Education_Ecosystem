"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api, unwrap } from "@/lib/api/client";
import type { SpeechCatalog } from "@/lib/api/types";
import { API_BASE_URL } from "@/lib/config";

import { setMouth } from "./mouth";
import { NaturalSpeech, type ClipRequest, type Line } from "./natural-speech";
import { browserSpeakerFor, getSpeechSynthesis, SpeechPlayer } from "./speech-synthesis";
import { useSpeechSynthesis } from "./use-speech-synthesis";
import { readVoiceSettings, useVoiceSettings } from "./voice-settings";

/**
 * The tutor's voice, whichever engine provides it. Used for lesson narration AND for previews, so
 * what a student hears in a preview is what the lesson sounds like.
 *
 * Two modes, chosen by the student: Natural (the backend's voice, Kokoro) and Smooth (this
 * browser's own voice, a different installed speaker per personality where there are enough, with
 * the personality's rate and pitch). The mode is fixed when the first line is said and never
 * changes by itself mid-lesson: if the natural voice can't say a line, that line is shown as text
 * with reading time, and the student is told, so they can switch to Smooth mode themselves. Only
 * the student's own choice changes it. `diagnose` reports what really produces the sound.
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
      engine: request.engine ?? "natural",
    }),
    signal,
  });
  if (response.status === 204) throw new Error("speech cancelled");
  if (!response.ok) {
    // The reason matters: a used-up free allowance won't come back during this lesson.
    const reason = await response
      .json()
      .then((body: { error?: { details?: { reason?: string } } }) => body?.error?.details?.reason ?? "")
      .catch(() => "");
    throw new Error(`speech ${response.status} ${reason}`.trim());
  }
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

/** Ask the server again next time (e.g. after the voice model has measured its speed). */
export function forgetSpeechCatalog(): void {
  catalogRequest = null;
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

/** Above this the natural voice can't keep up with a lesson (measured on this computer). */
export const MAX_REALTIME_FACTOR = 1.0;

export function useSpeechCatalog(): SpeechCatalog | null {
  const [catalog, setCatalog] = useState<SpeechCatalog | null>(null);
  useEffect(() => {
    let live = true;
    const timers: number[] = [];
    const accept = (c: unknown) => {
      if (!live || !c || typeof c !== "object" || !("available" in c)) return;
      const value = c as SpeechCatalog;
      setCatalog(value);
      // The warm-up measures how fast the voice is; ask again until that measurement is in.
      if (value.available && value.realtime_factor == null && timers.length < 4) {
        timers.push(
          window.setTimeout(() => {
            catalogRequest = null;
            loadSpeechCatalog().then(accept).catch(() => {});
          }, 5000),
        );
      }
    };
    // In tests (and offline) there may be no such endpoint: the browser's voice is used.
    Promise.resolve()
      .then(loadSpeechCatalog)
      .then(accept)
      .catch(() => {});
    return () => {
      live = false;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);
  return catalog;
}

/** What the student is told about the voice: never a voice that isn't the one producing audio. */
export type VoiceDiagnostic = {
  mode: "natural" | "expressive" | "smooth" | "none";
  voice: string;
  provider: string;
  status: string;
  reason: string | null;
};

type Locked = { mode: "natural" | "expressive" | "browser"; reason: string | null };

const CLOUD_NAMES: Record<string, string> = { orpheus: "Orpheus (Groq, cloud)", gemini: "Gemini (Google, cloud)" };

/** Rough reading pace for a line said without sound (ms per character). */
const SILENT_MS_PER_CHAR = 62;

export function useNarrator() {
  const settings = useVoiceSettings();
  const catalog = useSpeechCatalog();
  const synthesis = useSpeechSynthesis();
  const naturalRef = useRef<NaturalSpeech | null>(null);
  const failures = useRef(0);
  const run = useRef(0);
  const [naturalId, setNaturalId] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  /** The natural voice failed twice in a row: lines are being shown as text. */
  const [failing, setFailing] = useState(false);
  /** A natural clip has really played in this lesson. */
  const [heard, setHeard] = useState(false);

  // Natural when the server has a voice and the student wants it; fixed at the first line.
  const known = catalog !== null;
  const available = Boolean(catalog?.available);
  const unavailable = catalog?.reason ?? null;
  const rtf = catalog?.realtime_factor ?? null;
  const expressiveReady = Boolean(catalog?.expressive?.available);
  const expressiveReason = catalog?.expressive?.reason ?? "no expressive voice is set up";
  const wanted = useMemo<Locked>(() => {
    if (settings.engine === "browser") return { mode: "browser", reason: "Smooth mode chosen" };
    if (settings.engine === "expressive" && expressiveReady) return { mode: "expressive", reason: null };
    const local: Locked = !available
      ? { mode: "browser", reason: known ? (unavailable ?? "local synthesis unavailable") : "local synthesis not reachable" }
      : rtf !== null && rtf > MAX_REALTIME_FACTOR
        ? {
            mode: "browser",
            reason: `the natural voice takes ${rtf.toFixed(1)} s to make each second of speech on this computer right now (e.g. on battery), so this lesson uses Smooth mode`,
          }
        : { mode: "natural", reason: null };
    // Expressive was chosen but can't be used: say that first, then what is used instead.
    if (settings.engine !== "expressive") return local;
    const instead = local.mode === "natural" ? "the Natural voice is used" : "Smooth mode is used";
    return { mode: local.mode, reason: `Expressive voice unavailable (${expressiveReason}), so ${instead}` };
  }, [available, expressiveReady, expressiveReason, known, rtf, settings.engine, unavailable]);
  const lockRef = useRef<Locked | null>(null);
  const [locked, setLocked] = useState<Locked | null>(null);
  // Only the student's own choice re-opens it (a late catalog never switches a running lesson).
  const engineRef = useRef(settings.engine);
  useEffect(() => {
    if (engineRef.current === settings.engine) return;
    engineRef.current = settings.engine;
    lockRef.current = null;
    failures.current = 0;
    const id = window.setTimeout(() => {
      setLocked(null);
      setFailing(false);
    }, 0);
    return () => window.clearTimeout(id);
  }, [settings.engine]);
  const current = locked ?? wanted;
  const natural = current.mode === "natural";
  const expressive = current.mode === "expressive";
  const server = natural || expressive; // the line is made by the backend (local or cloud voice)
  const supported = server || synthesis.supported;
  useEffect(() => {
    if (natural) warmNaturalVoice();
  }, [natural]);

  const lock = useCallback((): Locked => {
    if (!lockRef.current) {
      lockRef.current = wanted;
      setLocked(wanted);
    }
    return lockRef.current;
  }, [wanted]);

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

  const toRequest = (line: Line, mode: Locked["mode"] = "natural"): ClipRequest => {
    const { voiceId, rate } = readVoiceSettings();
    // A voice picked for the local voice means nothing to the cloud one (and the other way round).
    return mode === "expressive" ? { ...line, voiceId: null, rate, engine: "expressive" } : { ...line, voiceId, rate };
  };

  const { speak: browserSpeak, stop: browserStop, clearError } = synthesis;
  const speakWithBrowser = useCallback(
    (id: string, line: Line, text: string, cb: NarrationCallbacks, base: number): boolean =>
      browserSpeak(
        id,
        text,
        (succeeded) => cb.onDone?.(succeeded ?? true),
        { ...browserVoiceFor(line.personality, line.tone, readVoiceSettings().rate), personality: line.personality, tone: line.tone },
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
      const mode = lock().mode;
      if (mode === "browser" || line.language) return speakWithBrowser(id, line, line.text, cb, 0);
      const token = run.current;
      const mine = () => token === run.current;
      setNaturalId(id);
      setPreparing(true);
      const clean = line.text.replace(/\s+/g, " ").trim();
      // The rest of a line the natural voice couldn't say: shown as text, with time to read it.
      const silently = (from: number) => {
        const base = from / Math.max(1, clean.length);
        const ms = Math.max(700, (clean.length - from) * SILENT_MS_PER_CHAR);
        const began = Date.now();
        if (from === 0) cb.onStart?.();
        const tick = () => {
          if (!mine()) return;
          const share = Math.min(1, (Date.now() - began) / ms);
          cb.onProgress?.(base + share * (1 - base));
          if (share >= 1) cb.onDone?.(false);
          else window.setTimeout(tick, 200);
        };
        window.setTimeout(tick, 200);
      };
      const ok = engine().speak(toRequest({ ...line, text: clean }, mode), {
        onStart: () => {
          if (!mine()) return;
          failures.current = 0;
          setFailing(false);
          setHeard(true);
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
          // A used-up free allowance won't recover mid-lesson: switch now, no silent line first.
          if (mode === "expressive" && /speech_quota|speech_unavailable/.test(engine().lastError ?? "")) {
            failures.current = MAX_FAILURES;
          }
          setNaturalId(null);
          setPreparing(false);
          if (failures.current >= MAX_FAILURES && synthesis.supported) {
            // The voice can't keep up (or the cloud voice's free limit is used up): switch ONCE to
            // the browser's voice for the rest of the lesson (never back and forth), and say so.
            const which = mode === "expressive" ? "the expressive voice wasn't available (free limit or connection)" : "the natural voice wasn't keeping up";
            const switched: Locked = { mode: "browser", reason: `${which}, so this lesson switched to Smooth mode` };
            lockRef.current = switched;
            setLocked(switched);
            const base = from / Math.max(1, clean.length);
            if (speakWithBrowser(id, line, clean.slice(from), cb, base)) return;
          }
          if (failures.current >= MAX_FAILURES) setFailing(true);
          silently(from); // one slow line: shown as text with reading time, the lesson goes on
        },
      });
      if (!ok) {
        setNaturalId(null);
        setPreparing(false);
      }
      return ok;
    },
    [engine, lock, speakWithBrowser, stop, synthesis.supported],
  );

  /** Get the next lines ready while the current one is being said. */
  const prefetch = useCallback(
    (lines: Line[]) => {
      const mode = lockRef.current?.mode ?? current.mode;
      if (mode !== "browser") engine().prefetch(lines.filter((l) => !l.language).map((l) => toRequest({ ...l, text: l.text.replace(/\s+/g, " ").trim() }, mode)));
    },
    [current.mode, engine],
  );

  const naturalVoiceName = (personality: string): string => {
    const id = settings.voiceId ?? catalog?.defaults?.find((d) => d.personality === personality)?.voice_id ?? null;
    return catalog?.voices?.find((v) => v.voice_id === id)?.name ?? id ?? "the personality's voice";
  };
  const voiceName = natural ? naturalVoiceName("supportive_friend") : null;

  /** The real voice, provider and status for this personality's lines. */
  const diagnose = (personality: string): VoiceDiagnostic => {
    if (expressive) {
      const cloud = catalog?.expressive;
      const id = cloud?.defaults?.find((d) => d.personality === personality)?.voice_id ?? null;
      return {
        mode: "expressive",
        voice: cloud?.voices?.find((v) => v.voice_id === id)?.name ?? id ?? "the personality's voice",
        provider: CLOUD_NAMES[cloud?.provider ?? ""] ?? "Cloud voice",
        status: failing ? "Not responding, lines shown as text" : preparing ? "Preparing" : heard ? "Active" : "Ready",
        reason: null,
      };
    }
    if (natural) {
      const provider = catalog?.provider ? catalog.provider.charAt(0).toUpperCase() + catalog.provider.slice(1) : "Natural voice";
      return {
        mode: "natural",
        voice: naturalVoiceName(personality),
        provider,
        status: failing ? "Not responding, lines shown as text" : preparing ? "Preparing" : heard ? "Active" : catalog?.loaded ? "Ready" : "Ready (loads on the first line)",
        reason: failing ? "switch to Smooth mode to hear the browser's voice" : current.reason,
      };
    }
    if (!synthesis.supported) {
      return { mode: "none", voice: "None", provider: "None", status: "Text only", reason: "this browser can't speak" };
    }
    const speaker = browserSpeakerFor(personality);
    return {
      mode: "smooth",
      voice: speaker ? speaker.name : "Browser default voice",
      provider: settings.engine === "browser" ? "Browser (Smooth mode)" : "Browser fallback",
      status: synthesis.error ? `Error: ${synthesis.error}` : "Active",
      reason: current.reason,
    };
  };

  return {
    supported,
    /** "natural" (server), "browser", or "none" (text only). */
    mode: expressive
      ? ("expressive" as const)
      : natural
        ? ("natural" as const)
        : synthesis.supported
          ? ("browser" as const)
          : ("none" as const),
    catalog,
    /** The natural voice keeps failing: lines are shown as text until the student switches. */
    failing,
    preparing,
    voiceName,
    diagnose,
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
